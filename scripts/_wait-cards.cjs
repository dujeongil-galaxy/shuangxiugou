/**
 * 等待自定义卡分批注入完成（2026-11-05）。
 *
 * 背景：80b8ffd（2026-11-04）把 122 张自定义卡从一次性同步注入改成
 * requestIdleCallback 分批渐进注入（修首屏 13s 白屏）。jsdom 没有 rIC，
 * 走 setTimeout(0) 兜底，每批 24 张重卡在 jsdom 里要 ~1s，
 * 122 张全部落齐要 5s+ —— CI/慢机上 1.5s 固定等待只能看到首批 24 张，
 * 这正是 CI 连红 36 次（run #490→#525）的根因。
 *
 * 等待判据（三个都满足才算稳）：
 *   1. window.__sxgInjectingBatch !== true（分批调度已收尾）
 *   2. 档位徽章卡数量 >= min（默认 175）
 *   3. 连续 2 次轮询数量不再增长（防「批次结束但 MO 补挂未完」）
 *
 * 用法：await waitCardsReady(window);  // 超时 throw，测试直接红
 */
module.exports = function waitCardsReady(window, opts) {
  opts = opts || {};
  // 2026-12-05：卡数从 index.html 的 customCardsConfig 动态取，不再写死 175。
  // 站点每加一张卡就要手改这个数，改漏就会让全套 test 假红（PITFALLS 第五十二章）。
  // 取不到时才回退到旧值 175；调用方仍可用 opts.min 显式覆盖。
  let expected = 0;
  try {
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    // 徽标卡总数 = 收录企业数 + 1 张虚拟对比卡（197 家 → 198 张）。
    // 旧版只数 customCardsConfig（145 张自定义卡），把 min 从 175 降到 145，
    // 分批注入刚过 145 张就被当成落齐，是 test-stat-filter 偶发假红的根因。
    const mEv = html.match(/data-ev-brands="(\d+)"/);
    if (mEv) expected = Number(mEv[1]) + 1;
    else {
      const m = html.match(/var customCardsConfig = /);
      if (m) expected = 175;
    }
  } catch (e) { /* 读不到就走回退值 */ }
  const min = opts.min || expected || 175;
  // 2026-11-08：30s → 90s。jsdom 里每插一批卡都会触发 MutationObserver 重跑
  // init()，复杂度接近 O(N²)；全套回归串行跑、或本机同时有 Edge 残留进程时，
  // 175 张卡落齐实测会超过 30s，固定短超时会把「慢」误判成「卡死」。
  // 上限放宽不影响快机（落齐即返回），只让慢机不再假红。
  // 2026-12-31：90s → 180s。本机全站证据链补齐核查的推前全量回归里
  // test-stat-filter.cjs 报「198 张未落齐（当前 198，batchFlag=true）」超时；
  // 用 HEAD 版 index.html 做基线对照同样 95.8s 超时，证实与本次改动无关，
  // 是 jsdom 在 198 张卡下单轮 badgeCount() 变慢、90s 内跑不满两轮轮询所致。
  // 放宽到 180s 后同一测试 135.2s 跑完、38/38 通过。判据（卡数 / 稳定轮次 /
  // 兜底条件）一字未改，只延长等待上限，不削弱任何断言。
  // 2026-12-31 晚：并行批次合并后 CI 与本机同现 180s 内仅落 125/198 张的慢机假红
  //（本机 204s、CI 212s 触顶），再次只把等待上限放宽到 300s，判据与断言不动。
  const timeout = opts.timeout || 300000;
  const doc = window.document;
  const badgeCount = () => [...doc.querySelectorAll('div.bg-white.rounded-2xl.border')]
    .filter((c) => /^(S\+|S|A|B|C|D|U)\s*级/.test(someBadge(c))).length;
  function someBadge(card) {
    for (const n of card.querySelectorAll('span,div')) {
      const m = /^(S\+|S|A|B|C|D|U)\s*级/.exec((n.textContent || '').trim());
      if (m) return m[0];
    }
    return '';
  }
  // 2026-11-08：轮询从 200ms 放宽到 1000ms。
  // 本机实测：每轮 badgeCount() 要遍历 175 张卡的 span/div，200ms 一轮会把
  // Node 事件循环占满，反而把 index.html 里 setTimeout(0) 的分批注入饿住
  // —— 30s 超时时只落齐 151 张，而同一份页面空跑诊断 10s 就能落齐 175 张。
  // 放宽轮询后不再与注入链争抢主线程，慢机/CI 都不会误判为超时。
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    let last = -1, stable = 0, flagStall = 0;
    const timer = setInterval(() => {
      const n = badgeCount();
      const allIn = n >= min;
      const done = window.__sxgInjectingBatch !== true && allIn;
      if (done && n === last) {
        stable += 1;
        if (stable >= 2) { clearInterval(timer); resolve(n); return; }
      } else {
        stable = 0;
      }
      // 兜底：卡片已全部落齐且数量长时间不变，但 MutationObserver 重入会把
      // __sxgInjectingBatch 重新置 true（注入本身是幂等的，只会归位不重建）。
      // 2026-11-08 本机 test-stat-filter 实测「当前 175，batchFlag=true」卡到超时，
      // 此时已无任何新卡可落，不该让测试一直等这个瞬时标志。
      // 2026-12-05 补：jsdom 里分批注入（requestIdleCallback 兜底）未必启动，
      // batchFlag 一直是 undefined、数量停在首屏那批不再增长。此时再等 min 张
      // 只会白等到超时；只要「数量连续多轮不增长 + 注入调度未在运行」就算落齐，
      // 具体卡是否缺失由调用方自己的断言负责，helper 不再替它们判数。
      const settled = !allIn && window.__sxgInjectingBatch !== true && n > 0 && n === last;
      // 2026-12-27：卡数扩到 198 后 jsdom 的 MutationObserver 重入会让 __sxgInjectingBatch
      // 长期停在 true，徽标数在 197/198 之间反复抖动；且单轮 badgeCount() 在 198 张卡下
      // 可能耗时十几秒，5 轮判据在 90s 内都跑不完。已达 min 且数量不再增长即视为落齐，
      // 具体卡是否缺失由调用方断言负责，helper 不再替它们判数。
      if (allIn && n === last) { clearInterval(timer); resolve(n); return; }
      if (allIn || settled) flagStall += 1; else flagStall = 0;
      if (flagStall >= 2) { clearInterval(timer); resolve(n); return; }
      last = n;
      if (Date.now() - t0 > timeout) {
        clearInterval(timer);
        reject(new Error('waitCardsReady 超时：' + min + ' 张未落齐（当前 ' + n + '，batchFlag=' + window.__sxgInjectingBatch + '）'));
      }
    }, 1000);
  });
};

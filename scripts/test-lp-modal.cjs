// 良配「蚂蚁阿福」推广弹窗行为测试（2026-12-07 按现行二层菜单设计重写）。
// 历史：2026-11-19 版本测的是「单页步骤 + 小程序 scheme 口令」，那条活动已下线；
// 现行 liangpei-ad.js 是「CTA → 福利菜单三选一 → 对应详情」，口令只在红包分支出现。
// 本测试钉死现行结构、复制反馈、返回菜单与三通道关闭，避免拿旧口径误判红。
// 跑法：node scripts/test-lp-modal.cjs（需 jsdom，仓库已装）
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'liangpei-ad.css'), 'utf8');
const jsSrc = fs.readFileSync(path.join(ROOT, 'liangpei-ad.js'), 'utf8');

let pass = 0, fail = 0;
const fails = [];
const check = (l, c, x) => {
  if (c) { pass++; console.log('  ✓', l); }
  else { fail++; fails.push(l); console.log('  ✗', l, x !== undefined ? JSON.stringify(x).slice(0, 140) : ''); }
};
const finish = () => {
  console.log('\n' + '='.repeat(52));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
  process.exit(fail ? 1 : 0);
};

console.log('=== 蚂蚁阿福推广弹窗行为验证（二层菜单） ===\n');

// ---------- 1. 静态结构 ----------
console.log('--- 弹窗结构 ---');
check('JS 用 showModal（旧 showToast 清零）',
  /showModal/.test(jsSrc) && !/showToast/.test(jsSrc));
check('旧 .lp-ad-toast 类名零残留',
  !/lp-ad-toast/.test(jsSrc) && !/lp-ad-toast/.test(css));
check('现行二层菜单：menu / detail / back 三件套齐备',
  /lp-modal__menu/.test(jsSrc) && /lp-modal__detail/.test(jsSrc)
  && /lp-modal__back/.test(jsSrc) && /data-activity="scale"/.test(jsSrc)
  && /data-activity="redpacket"/.test(jsSrc) && /data-activity="checkin"/.test(jsSrc));
check('口令只在红包分支渲染（CONFIG.copyPhrase），不再用失效小程序 scheme',
  /copyPhrase:\s*'10元红包'/.test(jsSrc)
  && /CONFIG\.copyPhrase/.test(jsSrc)
  && !/scheme:\s*'#小程序:/.test(jsSrc));
check('三通道关闭：× / 遮罩 / Esc',
  /lp-modal__close/.test(jsSrc) && /lp-modal__mask/.test(jsSrc) && /Escape/.test(jsSrc));
check('复制按钮有完成反馈态（is-done）', /is-done/.test(jsSrc));
check('弹窗 CSS 用 display:none↔flex 显隐（无 visibility 过渡）',
  /\.lp-modal\s*\{[^}]*display:\s*none/s.test(css)
    && /\.lp-modal\.is-show\s*\{[^}]*display:\s*flex/s.test(css)
    && !/\.lp-modal[^_]*\{[^}]*visibility:\s*hidden/s.test(css));
check('弹窗层级 10001（高于广告卡 9990，低于 .dyp 100000）',
  /z-index:\s*10001/.test(css.match(/\.lp-modal\s*\{[\s\S]*?\}/)[0]));

// ---------- 2. jsdom 真渲染 ----------
console.log('\n--- 浏览器行为实测 ---');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'https://dujeongil-galaxy.github.io/shuangxiugou/index.html',
});
const w = dom.window;
w.document.execCommand = () => true;
Object.defineProperty(w.navigator, 'userAgent', {
  value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
  configurable: true,
});
w.matchMedia = () => ({
  matches: false,
  addEventListener() {}, addListener() {},
  removeEventListener() {}, removeListener() {},
});
w.eval(jsSrc);

w.document.addEventListener('DOMContentLoaded', function () {
  const cta = w.document.querySelector('.lp-ad__cta');
  check('广告 CTA 存在', !!cta);
  if (!cta) return finish();
  cta.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  Promise.resolve().then(() => Promise.resolve()).then(() => {
    const modal = w.document.querySelector('.lp-modal');
    check('点击 CTA 后弹窗出现且可见', !!modal && modal.classList.contains('is-show'));
    const menu = modal && modal.querySelector('.lp-modal__menu');
    const detail = modal && modal.querySelector('.lp-modal__detail');
    check('先弹福利菜单（detail 默认隐藏）',
      !!menu && !menu.hidden && !!detail && detail.hidden);
    const options = modal ? [...modal.querySelectorAll('.lp-modal__option')] : [];
    check('菜单恰好三项活动（体脂秤 / 红包 / 打卡）',
      options.length === 3
      && options.map((o) => o.getAttribute('data-activity')).join(',') === 'scale,redpacket,checkin');

    // 红包分支：详情显示 + 口令 + 复制反馈
    const redpacket = options.find((o) => o.getAttribute('data-activity') === 'redpacket');
    if (redpacket) redpacket.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    check('点红包项切到详情（菜单收起）', !!detail && !detail.hidden && menu.hidden);
    const body = detail && detail.querySelector('.lp-modal__detail-body');
    check('红包详情写明在 APP 内对 AI 发送口令',
      !!body && /蚂蚁阿福 APP/.test(body.textContent) && /10元红包/.test(body.textContent));
    const code = detail && detail.querySelector('.lp-modal__code');
    check('口令渲染 CONFIG.copyPhrase 原文', !!code && code.textContent === '10元红包', code && code.textContent);
    const copyBtn = detail && detail.querySelector('.lp-modal__copy');
    check('复制按钮存在', !!copyBtn);
    if (!copyBtn) return finish();
    copyBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    Promise.resolve().then(() => Promise.resolve()).then(() => {
      check('复制后按钮出现「已复制」反馈', /已复制/.test(copyBtn.textContent), copyBtn.textContent);

      // 返回菜单
      const back = modal.querySelector('.lp-modal__back');
      if (back) back.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      check('点返回回到福利菜单', detail.hidden && !menu.hidden);

      // 三通道关闭
      modal.querySelector('.lp-modal__close').dispatchEvent(
        new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      check('点 × 关闭（is-show 移除）', !modal.classList.contains('is-show'));
      cta.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      Promise.resolve().then(() => Promise.resolve()).then(() => {
        check('再次点击 CTA 弹窗重开', modal.classList.contains('is-show'));
        modal.querySelector('.lp-modal__mask').dispatchEvent(
          new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        check('点遮罩关闭', !modal.classList.contains('is-show'));
        cta.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        Promise.resolve().then(() => Promise.resolve()).then(() => {
          check('第三次点击 CTA 弹窗重开', modal.classList.contains('is-show'));
          w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          check('Esc 关闭', !modal.classList.contains('is-show'));
          finish();
        });
      });
    });
  });
});

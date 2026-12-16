// notes.html 门禁行为测试（2026-12-15 起：纯 GitHub 本人身份，确认即自动解锁）
// 跑法：node scripts/test-notes-agree.cjs（需要 jsdom，与其它 test-*.cjs 一致）
//
// 历史沿革：
//   - 原测「我同意 / 我不同意」勾选门禁；
//   - 2026-12-14 收紧为「GitHub 本人 + 密码」双因子；
//   - 2026-12-15 站长指令删掉密码框，改为「登录确认本人 → Worker 下发 key → 自动解密」。
//     本文件同步改为覆盖新门禁：
//   1. 旧同意勾选 / 密码框 / 提交表单 DOM 残留清零
//   2. 未登录 / 复核中 → 不拉密文、不解密
//   3. 非本人 → 报错、不拉密文（证明门禁真在拦）
//   4. 本人但无 key → 报「服务端未返回解密密钥」，不拉密文
//   5. 本人且有 key → 到达解密环节（jsdom 无 WebCrypto，落到「解密失败」分支，
//      恰好证明请求穿透门禁、拉了密文）
//   6. 锁屏统一公告保留
//   7. 故障注入自检：本人但把 key 去掉后确实被拦，证明断言不是空绿灯
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'notes.html'), 'utf8');
// 2026-12-15 起密文外移到 notes.enc；jsdom 桩 fetch 返回容器（无 WebCrypto，
// 解密仍会抛错，落到「解密失败」分支证明身份门禁已穿透并拉了密文）。
const ENC = JSON.parse(fs.readFileSync(path.join(ROOT, 'notes.enc'), 'utf8'));

let pass = 0, fail = 0;
const failures = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓', label); }
  else {
    fail++; failures.push(label);
    console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : '');
  }
}

// 造一个指定身份结论的门禁桩。owner 时按 withKey 决定是否下发解密 key。
function gateStub(status, owner, withKey) {
  const state = {
    status: status, owner: owner,
    username: owner ? 'dujeongil-galaxy' : 'someone-else',
    uid: owner ? '230189353' : '999999999',
    key: (owner && withKey) ? 'test-key-placeholder' : ''
  };
  return {
    getState: () => state,
    isBusy: () => false,
    check: async () => state,
    getKey: () => (owner && withKey) ? state.key : ''
  };
}

// jsdom 不带 WebCrypto；页面脚本顶层不用它，只有解密时才用。
// 返回 { dom, fetchCount }，fetchCount 用来判定门禁是否放行到「拉密文」环节。
function makeDom(status, owner, withKey) {
  const box = { count: 0 };
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    url: 'file://' + ROOT + '/notes.html',
    beforeParse(w) {
      Object.defineProperty(w, 'SXGNotesOwnerGate', {
        configurable: true,
        value: gateStub(status, owner, withKey)
      });
      w.fetch = async () => {
        box.count++;
        return { ok: true, status: 200, json: async () => ENC };
      };
      // crypto.subtle 不存在 → derive() 抛错 → 落到「解密失败」分支
    }
  });
  // 页面 boot 可能挂在 DOMContentLoaded，显式触发一次确保 tryUnlock 跑起来
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  return { dom, box };
}

// 等微任务 + 网络桩跑完，再读 err / fetchCount
async function settle(ms) {
  await new Promise((r) => setTimeout(r, ms || 80));
}

;(async () => {
console.log('=== 1. 旧同意勾选 / 密码框 / 提交表单残留清零 ===');
await (async () => {
  const { dom } = makeDom('owner', true, true);
  const d = dom.window.document;
  check('无 agreeYes / agreeNo 按钮', !d.getElementById('agreeYes') && !d.getElementById('agreeNo'));
  check('无 agree-opt / lock__agree 勾选节点',
    d.querySelector('.agree-opt') === null && d.querySelector('.lock__agree') === null);
  check('源码无同意勾选脚本残留（agreeState/setAgree）',
    !/agreeState|setAgree/.test(HTML) && !HTML.includes('agree-opt'));
  check('密码框 #pw 已删除', d.getElementById('pw') === null && !/id="pw"/.test(HTML));
  check('提交表单 #f 已删除', d.getElementById('f') === null && !/id="f"/.test(HTML));
  check('错误提示容器 #err 保留', !!d.getElementById('err'));
  dom.window.close();
})();

console.log('=== 2. 未登录 / 复核中 → 不拉密文、不解密 ===');
for (const st of ['no-session', 'checking']) {
  await (async () => {
    const { dom, box } = makeDom(st, false, false);
    await settle();
    const msg = dom.window.document.getElementById('err').textContent;
    check(st + ' 不拉密文', box.count === 0, box.count);
    check(st + ' 不误报身份错误', !/不是站长本人|未确认是站长本人/.test(msg), msg);
    dom.window.close();
  })();
}

console.log('=== 3. 非本人 → 报错、不拉密文 ===');
await (async () => {
  const { dom, box } = makeDom('not-owner', false, false);
  await settle();
  const msg = dom.window.document.getElementById('err').textContent;
  check('提示身份未确认是站长本人', /站长本人/.test(msg), msg);
  check('非本人未拉密文', box.count === 0, box.count);
  dom.window.close();
})();

console.log('=== 4. 网络异常 → 报错、不拉密文 ===');
for (const st of ['error', 'unreachable']) {
  await (async () => {
    const { dom, box } = makeDom(st, false, false);
    await settle();
    const msg = dom.window.document.getElementById('err').textContent;
    check(st + ' 提示登录服务连不上', /连不上|网络不可达/.test(msg), msg);
    check(st + ' 未拉密文', box.count === 0, box.count);
    dom.window.close();
  })();
}

console.log('=== 5. 本人但无 key → 报「服务端未返回解密密钥」，不拉密文 ===');
await (async () => {
  const { dom, box } = makeDom('owner', true, false);
  await settle();
  const msg = dom.window.document.getElementById('err').textContent;
  check('提示服务端未返回解密密钥', /未返回解密密钥|NOTES_KEY/.test(msg), msg);
  check('本人无 key 不拉密文', box.count === 0, box.count);
  dom.window.close();
})();

console.log('=== 6. 本人且有 key → 到达解密环节（穿过门禁拉密文）===');
await (async () => {
  const { dom, box } = makeDom('owner', true, true);
  await settle();
  const msg = dom.window.document.getElementById('err').textContent;
  check('本人拉了密文（门禁放行）', box.count >= 1, box.count);
  check('进入解密环节（jsdom 无 WebCrypto → 解密失败提示）', /解密失败|解密/.test(msg), msg);
  dom.window.close();
})();

console.log('=== 7. 锁屏统一公告保留 ===');
await (async () => {
  const { dom } = makeDom('owner', true, true);
  const launchNote = dom.window.document.querySelector('.lock__launch-note');
  check('公告写明年内上线', !!launchNote && /年内一定|年内上线/.test(launchNote.textContent));
  check('正文公告不复读顶部进度说明（收尾打磨/休整一周/12月22日只在顶部出现一次）',
    !!launchNote && !/收尾打磨|休整一周|12 月 22 日/.test(launchNote.textContent)
    && /定稿即撤密公开/.test(launchNote.textContent));
  check('公告写清 GitHub Star 持有 7 天 + MBTI 全屏截图申请制',
    !!launchNote && /GitHub Star/.test(launchNote.textContent)
    && /持有天数/.test(launchNote.textContent) && /7 天/.test(launchNote.textContent)
    && /MBTI/.test(launchNote.textContent) && /全屏/.test(launchNote.textContent)
    && /审核通过/.test(launchNote.textContent));
  dom.window.close();
})();

console.log('=== 8. 故障注入自检：本人但去掉 key 后必须被拦 ===');
await (async () => {
  check('源码用 gate.getKey() 取密钥', /gate\.getKey\(\)/.test(HTML));
  check('源码用 gate.getState() 判身份', /gate\.getState\(\)/.test(HTML));
  check('无 key 分支有拦截提示', /未返回解密密钥/.test(HTML));
  const { dom, box } = makeDom('owner', true, false);
  await settle();
  check('桩本人但无 key 时不再拉密文（证明 key 门禁真在拦）', box.count === 0, box.count);
  dom.window.close();
})();

console.log('============================================================');
if (fail === 0) {
  console.log(`通过 ${pass} 项，全部通过`);
  process.exit(0);
} else {
  console.log(`通过 ${pass} 项，失败 ${fail} 项：`);
  failures.forEach((f) => console.log('  -', f));
  process.exit(1);
}
})();

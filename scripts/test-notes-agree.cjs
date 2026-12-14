// notes.html 锁屏门禁行为测试（2026-12-14 起：GitHub 本人 + 密码双因子）
// 跑法：node scripts/test-notes-agree.cjs（需要 jsdom，与其它 test-*.cjs 一致）
//
// 历史沿革：本文件原测「我同意 / 我不同意」勾选门禁；2026-12-14 门禁收紧为
// 「GitHub 登录且为站长本人 UID + 原密码」双因子后，同意勾选元素已整体删除，
// 用例同步改为覆盖新门禁：
//   1. 旧同意勾选 DOM / class / 脚本残留清零（agreeYes/agreeNo/agree-opt 等）
//   2. 密码为空 → 直接拦下，不进解密
//   3. GitHub 身份桩为站长本人 → 门禁放行到解密环节（jsdom 无 WebCrypto，
//      必然落到「密码不对。」，这恰好证明请求穿透了门禁）
//   4. GitHub 身份桩为非本人 → 拦下并提示身份未确认，不到解密
//   5. 锁屏统一公告保留（年内上线 + Star 7 天 + MBTI 申请制）
//   6. 故障注入自检：身份桩改为非本人后确实被拦，证明断言不是空绿灯
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'notes.html'), 'utf8');
// 2026-12-15 起密文外移到 notes.enc；jsdom 桩 fetch 返回容器（无 WebCrypto，
// 解密仍会抛错，恰好落到「密码不对。」分支证明身份门禁已穿透）。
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

// 造一个指定身份结论的门禁桩。owner=true 模拟站长本人，false 模拟其他账号。
function gateStub(owner) {
  const state = owner
    ? { status: 'owner', owner: true, username: 'dujeongil-galaxy', uid: '230189353' }
    : { status: 'not-owner', owner: false, username: 'someone-else', uid: '999999999' };
  return {
    getState: () => state,
    isBusy: () => false,
    check: async () => state,
  };
}

// jsdom 不带 WebCrypto；页面脚本顶层不用它，只有解密时才用，
// 所以锁屏交互可以直接跑。外链 top-button.js 默认不加载，也不参与门禁。
function makeDom(html, owner) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'file://' + ROOT + '/notes.html',
    beforeParse(w) {
      // GitHub 身份因子打桩：真实结论由 Worker /api/verify-owner 复核 sat 后给出，
      // 这里按用例注入本人 / 非本人两种状态；身份因子的服务端断言见 test-notes-auth-worker.cjs。
      Object.defineProperty(w, 'SXGNotesOwnerGate', {
        configurable: true,
        value: gateStub(owner)
      });
      w.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ENC,
      });
    }
  });
  return dom;
}

// 提交锁屏表单。门禁校验在 await 前后都有，解密失败写在 catch 里，
// 等一小段时间再读 err，两种情况都能拿到。
async function submit(dom) {
  const w = dom.window;
  w.document.getElementById('f').dispatchEvent(
    new w.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 80));
  return w.document.getElementById('err').textContent;
}

;(async () => {
console.log('=== 1. 旧同意勾选元素残留清零 ===');
await (async () => {
  const dom = makeDom(HTML, true);
  const d = dom.window.document;
  check('无 agreeYes / agreeNo 按钮', !d.getElementById('agreeYes') && !d.getElementById('agreeNo'));
  check('无 agree-opt / lock__agree 勾选节点',
    d.querySelector('.agree-opt') === null && d.querySelector('.lock__agree') === null);
  check('源码无同意勾选脚本残留（agreeState/setAgree）',
    !/agreeState|setAgree/.test(HTML) && !HTML.includes('agree-opt'));
  dom.window.close();
})();

console.log('=== 2. 密码为空 → 直接拦下 ===');
await (async () => {
  const dom = makeDom(HTML, true);
  const d = dom.window.document;
  d.getElementById('pw').value = '';
  const msg = await submit(dom);
  check('空密码不进解密环节（不是「密码不对。」）', !msg.includes('密码不对'), msg);
  dom.window.close();
})();

console.log('=== 3. GitHub 本人 + 密码 → 到达解密环节 ===');
await (async () => {
  const dom = makeDom(HTML, true);
  const d = dom.window.document;
  d.getElementById('pw').value = 'wrong-password-anyway';
  const msg = await submit(dom);
  // jsdom 没有 WebCrypto，解密必然抛错 →「密码不对。」。
  // 能看到这句话 = 请求已穿过 GitHub 身份门禁，走到解密环节。
  check('本人身份放行（到达解密环节）', msg.includes('密码不对'), msg);
  dom.window.close();
})();

console.log('=== 4. GitHub 非本人 → 拦下，不到解密 ===');
await (async () => {
  const dom = makeDom(HTML, false);
  const d = dom.window.document;
  d.getElementById('pw').value = 'wrong-password-anyway';
  const msg = await submit(dom);
  check('提示 GitHub 身份未确认是站长本人', msg.includes('站长本人') || msg.includes('GitHub'), msg);
  check('非本人未进入解密环节', !msg.includes('密码不对'), msg);
  dom.window.close();
})();

console.log('=== 5. 锁屏统一公告保留 ===');
await (async () => {
  const dom = makeDom(HTML, true);
  const launchNote = dom.window.document.querySelector('.lock__launch-note');
  check('公告写明年内上线', !!launchNote && /年内一定|年内上线/.test(launchNote.textContent));
  check('公告写清 GitHub Star 持有 7 天 + MBTI 全屏截图申请制',
    !!launchNote && /GitHub Star/.test(launchNote.textContent)
    && /持有天数/.test(launchNote.textContent) && /7 天/.test(launchNote.textContent)
    && /MBTI/.test(launchNote.textContent) && /全屏/.test(launchNote.textContent)
    && /审核通过/.test(launchNote.textContent));
  dom.window.close();
})();

console.log('=== 6. 故障注入自检：身份桩改非本人后必须被拦 ===');
await (async () => {
  // 源码里 GitHub 本人因子判据：!refreshed.owner 即拦下。把桩改成非本人，
  // 用例 4 已覆盖真实运行拦截；这里再断言页面确实引用了 gate.check() 复核，
  // 防止门禁调用被静默删掉变成空绿灯。
  check('提交处理里调用了 gate.check() 复核身份', /gate\.check\(\)/.test(HTML));
  check('身份非本人分支有拦截提示', /refreshed\.owner/.test(HTML));
  const dom = makeDom(HTML, false);
  const d = dom.window.document;
  d.getElementById('pw').value = 'wrong-password-anyway';
  const msg = await submit(dom);
  check('桩为非本人时不再到达解密环节（证明身份门禁真在拦）', !msg.includes('密码不对'), msg);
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

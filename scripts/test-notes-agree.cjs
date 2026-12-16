// notes.html 门禁行为测试（2026-12-15 起：纯 GitHub 本人身份，确认即自动解锁；
// 2026-12-16 站长加固：必须先由服务器确认是站长，才开始解密）
// 跑法：node scripts/test-notes-agree.cjs（需要 jsdom，与其它 test-*.cjs 一致）
//
// 历史沿革：
//   - 原测「我同意 / 我不同意」勾选门禁；
//   - 2026-12-14 收紧为「GitHub 本人 + 密码」双因子；
//   - 2026-12-15 站长指令删掉密码框，改为「登录确认本人 → Worker 下发 key → 自动解密」；
//   - 2026-12-16 站长指令「不允许解密抢在登录认证（服务器返回结果）之前」：
//     解密前置收敛为一次现场服务端授权 gate.authorize()，页面不再读 getState().owner /
//     getKey() 就动手。本文件同步覆盖：
//   1. 旧同意勾选 / 密码框 / 提交表单 DOM 残留清零
//   2. 未登录 / 复核中 → 连 authorize 都不调，不拉密文
//   3. 非本人 → authorize 被服务器拒绝 → 报「不是站长本人」、不拉密文
//   4. 网络异常 → 报「连不上」、不拉密文
//   5. 本人但无 key → 报「未返回解密密钥 / 未开始解密」、不拉密文
//   6. 本人且有 key → 认证返回前一个字节都不拉（抢跑拦截），返回后才拉密文进解密
//   7. 认证途中登录态失效（session-changed）→ 终止、不拉密文
//   8. 锁屏统一公告保留
//   9. 故障注入自检：源码改回读 getKey() / 门禁缺 authorize() 都必须被拦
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

function tagErr(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// 造一个「服务端现场授权」的门禁桩。
//   status/owner/withKey 决定 authorize() 的最终结论；
//   delay 模拟服务器往返耗时 —— 用来证明认证返回前不会去拉密文；
//   box.authCalls 记录授权被请求了几次，box.count 记录密文被拉了几次。
function gateStub(status, owner, withKey, box, opts) {
  const o = opts || {};
  const state = {
    status: status, owner: owner,
    username: owner ? 'dujeongil-galaxy' : 'someone-else',
    uid: owner ? '230189353' : '999999999',
    key: ''
  };
  const stub = {
    getState: () => state,
    isBusy: () => false,
    check: async () => state,
    // 老接口：2026-12-16 起页面不得再用它解密，桩故意返回空串
    getKey: () => ''
  };
  if (o.noAuthorize) return stub;
  stub.authorize = () => {
    if (box) box.authCalls++;
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (o.rejectCode) return reject(tagErr(o.rejectCode));
        if (status === 'no-session') return reject(tagErr('no-session'));
        if (status === 'error' || status === 'unreachable') return reject(tagErr('network'));
        if (!owner) return reject(tagErr('not-owner'));
        if (!withKey) return reject(tagErr('no-key'));
        resolve('test-key-placeholder');
      }, o.delay === undefined ? 30 : o.delay);
    });
  };
  return stub;
}

// jsdom 不带 WebCrypto；页面脚本顶层不用它，只有解密时才用。
function makeDom(status, owner, withKey, opts) {
  const box = { count: 0, authCalls: 0 };
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    url: 'file://' + ROOT + '/notes.html',
    beforeParse(w) {
      Object.defineProperty(w, 'SXGNotesOwnerGate', {
        configurable: true,
        value: gateStub(status, owner, withKey, box, opts)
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

console.log('=== 2. 未登录 / 复核中 → 连授权都不发，不拉密文 ===');
for (const st of ['no-session', 'checking']) {
  await (async () => {
    const { dom, box } = makeDom(st, false, false);
    await settle();
    const msg = dom.window.document.getElementById('err').textContent;
    check(st + ' 不请求授权（服务器一次都没被打扰）', box.authCalls === 0, box.authCalls);
    check(st + ' 不拉密文', box.count === 0, box.count);
    check(st + ' 不误报身份错误', !/不是站长本人|未确认是站长本人/.test(msg), msg);
    dom.window.close();
  })();
}

console.log('=== 3. 非本人 → 服务器拒绝授权、报错、不拉密文 ===');
await (async () => {
  const { dom, box } = makeDom('not-owner', false, false);
  await settle();
  const msg = dom.window.document.getElementById('err').textContent;
  check('授权请求确实发了（走了服务端判定，不是本地拍脑袋）', box.authCalls === 1, box.authCalls);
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

console.log('=== 5. 本人但无 key → 报「未返回解密密钥 / 未开始解密」，不拉密文 ===');
await (async () => {
  const { dom, box } = makeDom('owner', true, false);
  await settle();
  const msg = dom.window.document.getElementById('err').textContent;
  check('提示服务端未返回解密密钥', /未返回解密密钥|NOTES_KEY/.test(msg), msg);
  check('提示没开始解密', /未开始解密/.test(msg), msg);
  check('本人无 key 不拉密文', box.count === 0, box.count);
  dom.window.close();
})();

console.log('=== 6. 本人且有 key → 认证返回前不拉密文，返回后才解密 ===');
await (async () => {
  // 服务器往返模拟 150ms：这期间必须一个字节密文都没拉
  const { dom, box } = makeDom('owner', true, true, { delay: 150 });
  await settle(50);
  check('认证未返回时先发起了授权', box.authCalls === 1, box.authCalls);
  check('★ 认证返回前不拉密文（解密没有抢跑）', box.count === 0, box.count);
  const pendingMsg = dom.window.document.getElementById('err').textContent;
  check('认证返回前不预先报「解密失败」', !/解密失败/.test(pendingMsg), pendingMsg);
  await settle(250);
  check('认证返回后拉了密文（门禁放行）', box.count >= 1, box.count);
  check('进入解密环节（jsdom 无 WebCrypto → 解密失败提示）',
    /解密失败|解密/.test(dom.window.document.getElementById('err').textContent),
    dom.window.document.getElementById('err').textContent);
  dom.window.close();
})();

console.log('=== 7. 认证途中登录态失效（session-changed）→ 终止、不拉密文 ===');
await (async () => {
  const { dom, box } = makeDom('owner', true, true, { delay: 120, rejectCode: 'session-changed' });
  await settle(60);
  check('失效前已发起授权', box.authCalls === 1, box.authCalls);
  check('认证未返回时不拉密文', box.count === 0, box.count);
  await settle(200);
  const msg = dom.window.document.getElementById('err').textContent;
  check('提示登录态已失效、已终止解密', /登录态已失效/.test(msg), msg);
  check('失效后仍不拉密文', box.count === 0, box.count);
  dom.window.close();
})();

console.log('=== 8. 锁屏统一公告保留 ===');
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

console.log('=== 9. 故障注入自检：抢跑 / 旧接口回潮都必须被拦 ===');
await (async () => {
  check('源码解密前置是 gate.authorize()', /key = await gate\.authorize\(\)/.test(HTML));
  check('源码不再用 gate.getKey() 解密', !/gate\.getKey\(\)/.test(HTML));
  check('源码不再靠 st.owner 本地判定去解密',
    !/if \(!st\.owner\)[\s\S]{0,80}err\.textContent/.test(HTML));
  check('无 key 分支有拦截提示', /未开始解密/.test(HTML));

  // ① 门禁还是旧版（没有 authorize）→ 宁可不解锁，也不能退回读前端状态
  const old = makeDom('owner', true, true, { noAuthorize: true });
  await settle();
  const oldMsg = old.dom.window.document.getElementById('err').textContent;
  check('门禁缺 authorize() 时明确报「版本过旧」', /版本过旧/.test(oldMsg), oldMsg);
  check('门禁缺 authorize() 时绝不拉密文', old.box.count === 0, old.box.count);
  old.dom.window.close();

  // ② 本人但无 key：证明「有身份也得有服务器下发的钥匙」才动密文
  const noKey = makeDom('owner', true, false);
  await settle();
  check('桩本人但无 key 时不再拉密文（证明 key 门禁真在拦）', noKey.box.count === 0, noKey.box.count);
  noKey.dom.window.close();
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
#!/usr/bin/env node
// 2026-12-17 站长加固（服务端解密）契约测试
// 口径：浏览器端已经没有「解密」这件事 —— 没有钥匙、没有密文、没有 KDF。
//   唯一能拿到正文的入口是 window.SXGNotesOwnerGate.read()：
//   脚本把本标签页 sat POST 给 Worker /api/notes/read，Worker 复核站长 UID 后
//   自己在服务端解 PBKDF2 + AES-GCM，只回明文 HTML。
// 本脚本要盯死的点：
//   ① notes.html 源码里不允许再出现 notes.enc / crypto.subtle / PBKDF2 / loadPayload
//   ② 复核中 / 无会话 → 连 read() 都不调，DOM 一个字节都不动
//   ③ read() 被拒（非本人 / 无会话 / 未配置 / 取密文失败 / 网络）→ 只报错，不写 DOM
//   ④ read() 成功 → 写进 DOM 的必须正是服务端返回的那段明文，随后立刻 wipe()
//   ⑤ 门禁是旧版（只有 authorize、没有 read）→ 拒绝解锁，绝不退回前端解密
//   ⑥ Worker：/api/verify-owner 不再下发 key、/api/notes/read 存在且 no-store
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'notes.html'), 'utf8');
const GATE = fs.readFileSync(path.join(ROOT, 'notes-owner-gate.js'), 'utf8');
const WORKER = fs.readFileSync(path.join(ROOT, 'ai-worker', 'src', 'worker.js'), 'utf8');

let pass = 0;
const failed = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else {
    failed.push(label);
    console.log('  ✗ ' + label + (extra === undefined ? '' : ' ' + String(extra).slice(0, 140)));
  }
}

const PLAIN = '<!doctype html><html><body><article id="server-plain">服务端明文正文 ABC</article></body></html>';

// 门禁桩：status/owner 决定面板状态，opts 控制 read() 的返回
function gateStub(status, owner, box, opts) {
  opts = opts || {};
  const stub = {
    getState: () => ({ status, owner, username: owner ? 'dujeongil-galaxy' : '', uid: owner ? '230189353' : '' }),
    isBusy: () => status === 'checking',
    check: () => {},
    loginUrl: '#',
    wipe: () => { box.wipes++; box.order.push('wipe'); },
    read: () => {
      box.readCalls++;
      box.order.push('read');
      if (opts.never) return new Promise(() => {});       // 认证永不返回
      if (opts.reject) { const e = new Error('stub'); e.code = opts.reject; return Promise.reject(e); }
      return Promise.resolve(opts.html === undefined ? PLAIN : opts.html);
    }
  };
  if (opts.legacy) { delete stub.read; stub.authorize = () => Promise.resolve('OLD_KEY'); }
  return stub;
}

function makeDom(status, owner, opts) {
  const box = { readCalls: 0, fetches: 0, wipes: 0, order: [] };
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    url: 'file://' + ROOT + '/notes.html',
    beforeParse(w) {
      w.scrollTo = () => {};
      Object.defineProperty(w, 'SXGNotesOwnerGate', {
        configurable: true,
        value: gateStub(status, owner, box, opts)
      });
      w.fetch = () => { box.fetches++; return Promise.reject(new Error('页面不该再 fetch 任何东西')); };
    }
  });
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  return { dom, box };
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms || 90));

function errText(dom) {
  const el = dom.window.document.getElementById('err');
  return el ? String(el.textContent || '') : '';
}
function bodyText(dom) {
  return String(dom.window.document.body ? dom.window.document.body.textContent || '' : '');
}

;(async () => {
  console.log('=== 1. 页面源码里不再有任何「前端解密」的可能 ===');
  check('notes.html 不再请求 notes.enc', !/['"]\.?\/?notes\.enc['"]/.test(HTML) && !/fetch\(\s*['"][^'"]*notes\.enc/.test(HTML));
  check('notes.html 不再有 WebCrypto 解密调用', !/crypto\.subtle/.test(HTML));
  check('notes.html 不再有 PBKDF2 派生', !/deriveBits/.test(HTML) && !/importKey/.test(HTML) && !/derive\s*\(/.test(HTML));
  check('notes.html 不再有明文容器变量 PAYLOAD / loadPayload', !/PAYLOAD|loadPayload/.test(HTML));
  check('notes.html 取正文唯一入口是 gate.read()', /await gate\.read\(\)/.test(HTML));
  check('notes.html 已引用门禁 v12', /notes-owner-gate\.js\?v=12/.test(HTML));
  check('门禁脚本里没有任何口令字段 / 下发', !/state\.key|getKey|d\.key/.test(GATE));
  check('门禁对外只暴露 read（不再暴露 key / authorize）', /read:\s*read/.test(GATE) && !/getKey|authorize:/.test(GATE));

  console.log('=== 2. 复核中 / 无会话 → 连 read() 都不调，正文一个字节都不动 ===');
  for (const st of ['checking', 'no-session']) {
    const { dom, box } = makeDom(st, false);
    await settle();
    check('[' + st + '] 未发起任何 read()', box.readCalls === 0, box.readCalls);
    check('[' + st + '] DOM 里没有被写入正文', !bodyText(dom).includes('服务端明文正文'));
    check('[' + st + '] 没有报「解密失败」误导用户', !/解密失败|密钥无效/.test(errText(dom)), errText(dom));
    dom.window.close();
  }

  console.log('=== 3. read() 被服务端拒绝 → 只报错，DOM 不动 ===');
  {
    // no-session：会话刚失效，属于「等下一次触发」，静默返回而不是弹错
    const { dom, box } = makeDom('error', false, { reject: 'no-session' });
    await settle();
    check('[no-session] 只打了一次服务端', box.readCalls === 1, box.readCalls);
    check('[no-session] DOM 没被写入正文', !bodyText(dom).includes('服务端明文正文'));
    check('[no-session] 不弹误导性错误', !/解密失败|密钥无效/.test(errText(dom)), errText(dom));
    dom.window.close();
  }
  const rejects = [
    ['not-owner', /不是站长本人/],
    ['invalid-session', /没有有效登录态/],
    ['not-configured', /NOTES_KEY/],
    ['payload-unavailable', /解密正文失败|读取或解密/],
    ['network', /连不上/]
  ];
  for (const [code, re] of rejects) {
    const { dom, box } = makeDom('error', false, { reject: code });
    await settle();
    check('[' + code + '] 确实打了服务端一次（read 被调）', box.readCalls === 1, box.readCalls);
    check('[' + code + '] DOM 没被写入正文', !bodyText(dom).includes('服务端明文正文'));
    check('[' + code + '] 文案命中预期', re.test(errText(dom)), errText(dom));
    dom.window.close();
  }

  console.log('=== 4. 服务端确认通过 → 写入的就是服务端返回的明文，并立刻 wipe ===');
  {
    const { dom, box } = makeDom('owner', true, { html: PLAIN });
    await settle(150);
    check('read() 被调用且仅一次', box.readCalls === 1, box.readCalls);
    check('页面没有偷偷 fetch 任何资源', box.fetches === 0, box.fetches);
    check('DOM 里出现服务端明文', bodyText(dom).includes('服务端明文正文 ABC'));
    check('写入后立刻 wipe() 掉会话', box.wipes >= 1, box.wipes);
    check('wipe 发生在 read 之后', box.order.indexOf('wipe') >= box.order.indexOf('read'), box.order.join(','));
    dom.window.close();
  }

  console.log('=== 5. 认证永不返回（最坏情况）→ 页面绝不提前写明文 ===');
  {
    const { dom, box } = makeDom('owner', true, { never: true });
    await settle(150);
    check('read() 处于挂起状态', box.readCalls === 1, box.readCalls);
    check('认证未回 → DOM 里没有正文（不存在「先解密后确认」的窗口）',
      !bodyText(dom).includes('服务端明文正文'));
    dom.window.close();
  }

  console.log('=== 6. 门禁是旧版（只有 authorize、没有 read）→ 拒绝解锁 ===');
  {
    const { dom, box } = makeDom('owner', true, { legacy: true });
    await settle();
    check('没有走任何旧解密路径（不读 getState().owner 就解密）', !bodyText(dom).includes('服务端明文正文'));
    check('提示门禁版本过旧', /版本过旧/.test(errText(dom)), errText(dom));
    check('旧版门禁下也没有 read 调用', box.readCalls === 0);
    dom.window.close();
  }

  console.log('=== 7. Worker 侧：钥匙永不下发，正文只在服务端解 ===');
  check('/api/notes/read 路由已注册', /\/api\/notes\/read/.test(WORKER));
  check('存在 handleNotesRead 处理函数', /function handleNotesRead/.test(WORKER));
  const VF = WORKER.slice(WORKER.indexOf('function handleVerifyOwner'), WORKER.indexOf('async function handleNotesRead'));
  check('verify-owner 不再回带 key（只回 serverDecrypt 标记）', VF.length > 0 && !/out\.key\s*=/.test(VF) && /serverDecrypt/.test(VF), VF.length);
  check('服务端解密校验站长 UID', /OWNER_GITHUB_UID/.test(WORKER));
  check('服务端解密响应 no-store', /no-store/.test(WORKER.slice(WORKER.indexOf('function handleNotesRead'))));
  check('服务端解密用 PBKDF2-SHA256 + AES-GCM', /PBKDF2/.test(WORKER) && /AES-GCM/.test(WORKER));

  console.log('');
  if (failed.length) {
    console.log('通过 ' + pass + ' 项，失败 ' + failed.length + ' 项：');
    failed.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('全部通过：' + pass + ' 项（服务端解密契约）');
})();
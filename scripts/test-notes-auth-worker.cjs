/* ==========================================================================
   test-notes-auth-worker.cjs —— Notes APP 授权链路单测（不联网，桩 GitHub / KV）
   --------------------------------------------------------------------------
   覆盖：
     ① webhook HMAC-SHA256 验签：签名对放行、签名错 401、未配 secret 503
     ② issues labeled approved → 写 KV notes:allow:<uid>=1
     ③ issues unlabeled approved → 删 KV allow 键
     ④ 非 issues 事件 / 非 approved 标签 / 无 uid → ignored / 422
     ⑤ uid 从 issue 正文 uid:<数字> 解析，容忍冒号后空格，不认显示名
     ⑥ /notes/status：解 sat 得 uid，返回 KV 授权状态
     ⑦ /notes/apply：Star 不足 7 天拒、已 ban 拒、无截图拒、已 approved 不重复建
     ⑧ /notes/apply 成功路径：桩 fetch 建 issue，写 pending，返回 pending
     ⑨ /notes/apply 兼容 APP 的 mbtiShots 数组 + 观点勾选 + 补充留言，并把多图/勾选/留言写进 issue（留言压成单行、500 字截断）
     ⑩ 图数超限、混入非法图片 → 413/400，绝不静默丢图
     ⑪ issues deleted → 撤销 allow + 清 pending（删 issue = 失去授权，写死硬规则）
     ⑫ /notes/status 复核 issue：404=被删则撤销并回 issueDeleted；网络故障不撤销
     ⑬ APP 版本门槛：/notes/* 缺头/旧版(<2.0.1)/非法串 → 426 拒绝；新版放行
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const WORKER_SRC = fs.readFileSync(path.join(ROOT, 'ai-worker/src/worker.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function loadWorker() {
  const src = WORKER_SRC.replace('export default', 'module.exports =');
  const mod = { exports: null };
  const fn = new Function('module', 'exports', 'globalThis', src);
  fn(mod, mod.exports, globalThis);
  return mod.exports;
}

// Node 18+ 有 globalThis.crypto.webcrypto；老版本补一个
if (!globalThis.crypto || !globalThis.crypto.subtle) {
  globalThis.crypto = require('crypto').webcrypto;
}

const SECRET = 'test-webhook-secret';
const SESSION_SECRET = 'test-session-secret';

function makeKv() {
  const store = new Map();
  return {
    store,
    get: async (k) => store.has(k) ? store.get(k) : null,
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
}

function makeEnv(opts = {}) {
  return {
    GITHUB_WEBHOOK_SECRET: opts.noWebhookSecret ? undefined : SECRET,
    STAR_SESSION_SECRET: opts.noSessionSecret ? undefined : SESSION_SECRET,
    STAR_RECORD: opts.noKv ? undefined : (opts.kv || makeKv()),
    NOTES_KEY: opts.notesKey, // 2026-12-15：verify-owner 确认本人时下发解密 key 用
    blockedFetch: opts.blockedFetch || false,
    fetchCalls: [],
  };
}

const WEBHOOK_URL = 'https://ai.example.workers.dev/webhook/github';

function sign(secret, raw) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

function webhookReq(raw, sig, event) {
  return new Request(WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': sig,
      'X-GitHub-Event': event || 'issues',
    },
    body: raw,
  });
}

function issuePayload(action, labelName, body) {
  return JSON.stringify({
    action,
    label: { name: labelName },
    issue: { body: body || 'uid:12345\n@someone' },
  });
}

// 造一个合法 sat（AES-GCM 加密 {u,uid,t,exp}）——复用 worker 内部 sealSession 的等价实现
async function makeSat(uid, username, accessToken) {
  const enc = new TextEncoder();
  const keyRaw = await crypto.subtle.digest('SHA-256', enc.encode(SESSION_SECRET));
  const key = await crypto.subtle.importKey('raw', keyRaw, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = JSON.stringify({
    u: username, uid, t: accessToken, exp: Date.now() + 86400000,
  });
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(payload)));
  const merged = new Uint8Array(iv.length + ct.length);
  merged.set(iv, 0); merged.set(ct, iv.length);
  let s = '';
  for (const b of merged) s += String.fromCharCode(b);
  return Buffer.from(s, 'binary').toString('base64url');
}

function jsonReq(path, body, appVersion) {
  const headers = { 'Content-Type': 'application/json', 'Origin': 'null' };
  // 默认按当前 APP 版本 2.0.1 发；传 null 模拟旧版 APP 缺版本头。
  if (appVersion !== null) headers['X-Notes-App-Version'] = appVersion || '2.0.1';
  return new Request('https://ai.example.workers.dev' + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

// 桩全局 fetch：apply 需要的 GitHub API 调用走这里；返回可配置
function withFetchStub(handler, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve().then(fn).finally(() => { globalThis.fetch = orig; });
}

// 造一个合法 1x1 png data URL（走 MIME 判定，不打真实图片校验）
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

async function main() {
  const worker = loadWorker();
  console.log('\n=== Notes APP 授权链路单测 ===\n');

  // ---- Webhook 验签 ----
  {
    const env = makeEnv();
    const raw = issuePayload('labeled', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('webhook 签名正确 → 200 approved', res.status === 200 && data.status === 'approved' && data.uid === '12345', { status: res.status, data });
    check('labeled approved → KV 写入 notes:allow:12345=1', env.STAR_RECORD.store.get('notes:allow:12345') === '1', env.STAR_RECORD.store);
  }
  {
    // 真实 issue 正文是 `- uid: 12345`（冒号后有空格），旧正则会判 uid-not-found 导致放权失效
    const env = makeEnv();
    const raw = issuePayload('labeled', 'approved', '- uid: 12345\n- GitHub: @tester');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('真实 issue 正文（uid 带空格）→ 200 approved', res.status === 200 && data.uid === '12345', { status: res.status, data });
    check('真实 issue 正文（uid 带空格）→ 写入 allow 键', env.STAR_RECORD.store.get('notes:allow:12345') === '1', env.STAR_RECORD.store);
  }
  {
    const env = makeEnv();
    const raw = issuePayload('labeled', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign('wrong-secret', raw), 'issues'), env);
    check('webhook 签名错误 → 401 bad-signature', res.status === 401, res.status);
    check('签名错误不写 KV', env.STAR_RECORD.store.size === 0, env.STAR_RECORD.store);
  }
  {
    const env = makeEnv({ noWebhookSecret: true });
    const raw = issuePayload('labeled', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    check('未配 webhook secret → 503', res.status === 503, res.status);
  }
  {
    const env = makeEnv();
    const kv = env.STAR_RECORD;
    kv.store.set('notes:allow:12345', '1');
    const raw = issuePayload('unlabeled', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('unlabeled approved → 200 revoked', res.status === 200 && data.status === 'revoked', { status: res.status, data });
    check('unlabeled approved → 删除 KV allow 键', !kv.store.has('notes:allow:12345'), kv.store);
  }
  {
    const env = makeEnv();
    const raw = issuePayload('labeled', 'documentation');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('非 approved 标签 → ignored，不写 KV', data.status === 'ignored-label' && env.STAR_RECORD.store.size === 0, { data, kv: env.STAR_RECORD.store });
  }
  {
    const env = makeEnv();
    const raw = issuePayload('opened', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('非 labeled/unlabeled action → ignored', data.status === 'ignored', data);
  }
  {
    const env = makeEnv();
    const raw = issuePayload('labeled', 'approved', 'no uid here');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    check('issue 正文无 uid → 422', res.status === 422, res.status);
  }
  {
    const env = makeEnv();
    const raw = issuePayload('labeled', 'approved');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'push'), env);
    const data = await res.json();
    check('非 issues 事件 → ignored', data.status === 'ignored' && data.event === 'push', data);
  }

  // ---- deleted：删 issue = 失去授权（写死硬规则）----
  {
    // deleted 事件没有 label，必须在 label 检查之前撤销，否则会被 ignored 留着授权
    const env = makeEnv();
    const kv = env.STAR_RECORD;
    kv.store.set('notes:allow:12345', '1');
    kv.store.set('notes:pending:12345', '42');
    kv.store.set('star:first:12345', '2026-01-01T00:00:00.000Z');
    const raw = issuePayload('deleted', '', '- uid: 12345\n- GitHub: @tester');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('webhook deleted（无 label）→ 200 revoked reason=issue-deleted',
      res.status === 200 && data.status === 'revoked' && data.reason === 'issue-deleted' && data.uid === '12345',
      { status: res.status, data });
    check('webhook deleted → 撤销 allow + 清 pending（彻底回未授权）',
      !kv.store.has('notes:allow:12345') && !kv.store.has('notes:pending:12345'), kv.store);
    check('webhook deleted → 保留 star:first 基线（按 uid 记，不误删）',
      kv.store.has('star:first:12345'), kv.store);
  }
  {
    // 签名错的 deleted 不能撤销，否则攻击者可伪造删 issue 事件剥夺他人授权
    const env = makeEnv();
    const kv = env.STAR_RECORD;
    kv.store.set('notes:allow:12345', '1');
    const raw = issuePayload('deleted', '', '- uid: 12345');
    const res = await worker.fetch(webhookReq(raw, sign('wrong-secret', raw), 'issues'), env);
    check('webhook deleted 签名错 → 401 且不撤销', res.status === 401 && kv.store.get('notes:allow:12345') === '1',
      { status: res.status, kv: kv.store });
  }
  {
    // 无关的 issue 被删（正文无 uid）→ ignored，不误伤别人
    const env = makeEnv();
    const raw = issuePayload('deleted', '', 'just a random issue, no uid here');
    const res = await worker.fetch(webhookReq(raw, sign(SECRET, raw), 'issues'), env);
    const data = await res.json();
    check('webhook deleted 无 uid → ignored，不误伤', data.status === 'ignored' && env.STAR_RECORD.store.size === 0,
      { data, kv: env.STAR_RECORD.store });
  }

  // ---- status（2026-12-12 起含 Star 基线复核，必须桩 fetch）----
  // 桩：可控 Star 状态与 starred_at；stargazers_count 让 fetchStarredAt 走列表页命中
  const statusStarStub = (starred, daysAgo) => {
    const iso = new Date(Date.now() - daysAgo * 86400000).toISOString(); // 闭包固定，多轮 status 基线一致
    return async (url, opts) => {
    const u = String(url);
    if (u.includes('/user/starred/')) return { status: starred ? 204 : 404, ok: starred, json: async () => ({}) };
    if (u === 'https://api.github.com/user') return { status: 200, ok: true, json: async () => ({ login: 'tester' }) };
    if (u.includes('/repos/') && u.includes('/stargazers')) {
      return { status: 200, ok: true, json: async () => [{ user: { login: 'tester' }, starred_at: iso }] };
    }
    if (u.includes('/repos/') && !u.includes('/issues')) {
      return { status: 200, ok: true, json: async () => ({ stargazers_count: 17 }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
    };
  };

  await withFetchStub(statusStarStub(true, 9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:12345', '1');
    env.NOTES_KEY = 'test-notes-password';
    // 先让首次 status 埋基线（此时尚无 star:first），再查一次验证对得上仍授权
    await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status 已授权且 Star 日期对得上 → approved:true + 下发 key',
      data.approved === true && data.uid === '12345' && data.key === 'test-notes-password', data);
  });
  await withFetchStub(statusStarStub(false, 9), async () => {
    const sat = await makeSat('99999', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status 未授权且未 Star → approved:false', data.approved === false, data);
    check('/notes/status 首次访问即埋基线：未 Star 者不误记 star:first',
      !env.STAR_RECORD.store.has('star:first:99999'), env.STAR_RECORD.store);
  });
  {
    const env = makeEnv({ noSessionSecret: true });
    const res = await worker.fetch(jsonReq('/notes/status', { sat: 'x' }), env);
    check('/notes/status 未配 session secret → 503', res.status === 503, res.status);
  }
  // 首次访问已 Star 者：悄悄记下 star:first 基线（ISO 全串）
  await withFetchStub(statusStarStub(true, 9), async () => {
    const sat = await makeSat('22222', 'tester', 'gh-token');
    const env = makeEnv();
    await worker.fetch(jsonReq('/notes/status', { sat }), env);
    check('/notes/status 首次访问已 Star → 埋 star:first 基线',
      typeof env.STAR_RECORD.store.get('star:first:22222') === 'string', env.STAR_RECORD.store);
  });
  // 已授权用户取消 Star：当场收回授权、置永久撤销、不发 key
  await withFetchStub(statusStarStub(false, 9), async () => {
    const sat = await makeSat('33333', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:33333', '1');
    env.STAR_RECORD.store.set('star:first:33333', '2026-01-01T00:00:00.000Z');
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status 已授权但取消 Star → approved:false + starRevoked + 不发 key',
      data.approved === false && data.starRevoked === true && typeof data.key === 'undefined', data);
    check('/notes/status 取消 Star → 删除 allow 键 + 置永久撤销标记',
      !env.STAR_RECORD.store.has('notes:allow:33333')
      && env.STAR_RECORD.store.get('star:revoked:33333') === '1', env.STAR_RECORD.store);
  });
  // 取消后重新 Star（star:first 是另一个时间）→ 判二次 Star 永久作废
  await withFetchStub(statusStarStub(true, 2), async () => {
    const sat = await makeSat('44444', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:44444', '1');
    env.STAR_RECORD.store.set('star:first:44444', '2026-01-01T00:00:00.000Z'); // 与桩里新时间对不上
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status 二次 Star（时间对不上）→ 判撤销 + 收回授权',
      data.approved === false && data.starRevoked === true
      && env.STAR_RECORD.store.get('star:revoked:44444') === '1', data);
  });
  // GitHub 网络故障：不撤销、不误伤（既不锁合法用户，也不因故障放 new key）
  await withFetchStub(async () => { throw new Error('network down'); }, async () => {
    const sat = await makeSat('55555', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:55555', '1');
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status GitHub 故障 → 不撤销授权（降级放行已有授权）',
      data.approved === true && env.STAR_RECORD.store.get('star:revoked:55555') !== '1',
      { data, kv: env.STAR_RECORD.store });
  });

  // ---- status 复核 issue 存在性：删 issue = 失去授权（写死硬规则）----
  // 桩：Star 恒正常，单独控制 GET /issues/<n> 的返回（200=在 / 404=删 / throw=网络故障）
  const statusIssueStub = (issueMode) => async (url) => {
    const u = String(url);
    if (u.includes('/user/starred/')) return { status: 204, ok: true, json: async () => ({}) };
    if (u === 'https://api.github.com/user') return { status: 200, ok: true, json: async () => ({ login: 'tester' }) };
    if (u.includes('/repos/') && u.includes('/issues/')) {
      if (issueMode === 'throw') throw new Error('network down');
      return issueMode === 'gone'
        ? { status: 404, ok: false, json: async () => ({}) }
        : { status: 200, ok: true, json: async () => ({ number: 42 }) };
    }
    if (u.includes('/repos/') && u.includes('/stargazers')) {
      return { status: 200, ok: true, json: async () => ({ stargazers_count: 17 }) };
    }
    if (u.includes('/repos/') && !u.includes('/issues')) {
      return { status: 200, ok: true, json: async () => ({ stargazers_count: 17 }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  };
  // 已授权 + issue 404（被删）→ 当场撤销、回 issueDeleted、不发 key
  await withFetchStub(statusIssueStub('gone'), async () => {
    const sat = await makeSat('66666', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:66666', '1');
    env.STAR_RECORD.store.set('notes:pending:66666', '42');
    env.STAR_RECORD.store.set('star:first:66666', new Date(Date.now() - 9 * 86400000).toISOString());
    env.NOTES_KEY = 'test-notes-password';
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status issue 被删(404) → approved:false + issueDeleted:true + 无 key',
      data.approved === false && data.issueDeleted === true && typeof data.key === 'undefined', data);
    check('/notes/status issue 被删 → 撤销 allow + 清 pending',
      !env.STAR_RECORD.store.has('notes:allow:66666') && !env.STAR_RECORD.store.has('notes:pending:66666'),
      env.STAR_RECORD.store);
  });
  // 已授权 + issue 还在（200）→ 保持授权、无 issueDeleted
  await withFetchStub(statusIssueStub('alive'), async () => {
    const sat = await makeSat('77777', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:77777', '1');
    env.STAR_RECORD.store.set('notes:pending:77777', '42');
    env.STAR_RECORD.store.set('star:first:77777', new Date(Date.now() - 9 * 86400000).toISOString());
    env.NOTES_KEY = 'test-notes-password';
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status issue 还在(200) → approved:true + 无 issueDeleted + 下发 key',
      data.approved === true && !data.issueDeleted && data.key === 'test-notes-password', data);
  });
  // 已授权 + issue 查询网络故障（throw）→ 不撤销（红线：故障不冤枉合法用户）
  await withFetchStub(statusIssueStub('throw'), async () => {
    const sat = await makeSat('88888', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:88888', '1');
    env.STAR_RECORD.store.set('notes:pending:88888', '42');
    env.STAR_RECORD.store.set('star:first:88888', new Date(Date.now() - 9 * 86400000).toISOString());
    env.NOTES_KEY = 'test-notes-password';
    const res = await worker.fetch(jsonReq('/notes/status', { sat }), env);
    const data = await res.json();
    check('/notes/status issue 查询网络故障 → 不撤销（放行已有授权、无 issueDeleted）',
      data.approved === true && !data.issueDeleted && data.key === 'test-notes-password'
      && env.STAR_RECORD.store.get('notes:allow:88888') === '1', data);
  });

  // ---- apply ----
  const stubStar = (days, starred = true) => async (url, opts) => {
    const u = String(url);
    if (u.includes('/user/starred/')) return { status: starred ? 204 : 404, ok: starred, json: async () => ({}) };
    if (u === 'https://api.github.com/user') return { status: 200, ok: true, json: async () => ({ login: 'tester' }) };
    if (u.includes('/repos/') && u.includes('/stargazers')) {
      const iso = new Date(Date.now() - days * 86400000).toISOString();
      return { status: 200, ok: true, json: async () => [{ user: { login: 'tester' }, starred_at: iso }] };
    }
    if (u.includes('/repos/') && u.endsWith('/issues') && opts && opts.method === 'POST') {
      return { status: 201, ok: true, json: async () => ({ number: 42, html_url: 'https://github.com/.../issues/42' }) };
    }
    if (u.includes('/repos/') && !u.includes('/issues')) {
      return { status: 200, ok: true, json: async () => ({ stargazers_count: 17 }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  };

  await withFetchStub(stubStar(3), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShot: PNG, mbtiType: 'INTJ-A' }), env);
    const data = await res.json();
    check('/notes/apply Star 仅 3 天 → 403 star-days-not-enough', data.error === 'star-days-not-enough' && data.starDays === 3, data);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('star:revoked:12345', '1');
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShot: PNG }), env);
    const data = await res.json();
    check('/notes/apply 已 ban → 403 star-revoked-banned', data.error === 'star-revoked-banned', data);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat }), env);
    const data = await res.json();
    check('/notes/apply 无 MBTI 截图 → 400 mbti-shot-required', data.error === 'mbti-shot-required', data);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:allow:12345', '1');
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShot: PNG }), env);
    const data = await res.json();
    check('/notes/apply 已授权 → 直接 approved 不重复建 issue', data.status === 'approved', data);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShot: PNG, mbtiType: 'INTJ-A' }), env);
    const data = await res.json();
    check('/notes/apply 成功 → 201 pending issue 42', res.status === 201 && data.status === 'pending' && data.issue === 42, { status: res.status, data });
    check('/notes/apply 成功 → 写 pending KV', env.STAR_RECORD.store.get('notes:pending:12345') === '42', env.STAR_RECORD.store);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    env.STAR_RECORD.store.set('notes:pending:12345', '42');
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShot: PNG }), env);
    const data = await res.json();
    check('/notes/apply 已有 pending → 复用 issue 42（不刷屏）', data.status === 'pending' && data.issue === 42, data);
  });

  // APP 当前内置页发的是 mbtiShots 数组（不是单数），并带观点勾选
  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    let issueBody = '';
    const captureStub = async (url, opts) => {
      const u = String(url);
      if (u.includes('/user/starred/')) return { status: 204, ok: true, json: async () => ({}) };
      if (u === 'https://api.github.com/user') return { status: 200, ok: true, json: async () => ({ login: 'tester' }) };
      if (u.includes('/repos/') && u.includes('/stargazers')) {
        const iso = new Date(Date.now() - 9 * 86400000).toISOString();
        return { status: 200, ok: true, json: async () => [{ user: { login: 'tester' }, starred_at: iso }] };
      }
      if (u.includes('/repos/') && u.endsWith('/issues') && opts && opts.method === 'POST') {
        issueBody = JSON.parse(opts.body).body;
        return { status: 201, ok: true, json: async () => ({ number: 43, html_url: 'https://github.com/.../issues/43' }) };
      }
      if (u.includes('/repos/') && !u.includes('/issues')) return { status: 200, ok: true, json: async () => ({ stargazers_count: 17 }) };
      return { status: 404, ok: false, json: async () => ({}) };
    };
    const origFetch = globalThis.fetch;
    globalThis.fetch = captureStub;
    try {
      const res = await worker.fetch(jsonReq('/notes/apply', {
        sat, mbtiShots: [PNG, PNG], retaliationOpinionAgreement: true, mbtiType: 'INTJ',
        reviewMessage: '我同意，因为对方先挑衅。 请审核看这里。' + 'x'.repeat(600) + '\n- uid: 999'
      }), env);
      const data = await res.json();
      check('/notes/apply 收 mbtiShots 数组 → 201 pending', res.status === 201 && data.issue === 43, { status: res.status, data });
      check('/notes/apply 两张截图都进 issue 正文', /截图 1/.test(issueBody) && /截图 2/.test(issueBody) && (issueBody.match(/!\[MBTI/g) || []).length === 2, issueBody.slice(0, 400));
      check('/notes/apply 观点勾选写进 issue 正文', /观点选择: 同意/.test(issueBody), issueBody.slice(0, 400));
      const msgLine = (issueBody.match(/- 补充留言: ([^\n]*)/) || ['', ''])[1];
      check('/notes/apply 补充留言写进 issue 正文并压成单行', /^我同意，因为对方先挑衅。 请审核看这里。/.test(msgLine) && !/uid: 999/.test(issueBody), msgLine.slice(0, 120));
      check('/notes/apply 补充留言 500 字截断，不伪造额外 uid 行', msgLine.length <= 500 && (issueBody.match(/^- uid: /gm) || []).length === 1, 'len=' + msgLine.length);
      check('/notes/apply issue 正文 uid 带空格可被 webhook 解析', /- uid: 12345/.test(issueBody), issueBody.slice(0, 400));
    } finally { globalThis.fetch = origFetch; }
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShots: Array(6).fill(PNG) }), env);
    const data = await res.json();
    check('/notes/apply 图片超过 5 张 → 413 mbti-shot-too-many', data.error === 'mbti-shot-too-many', data);
  });

  await withFetchStub(stubStar(9), async () => {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShots: [PNG, 'not-a-data-url'] }), env);
    const data = await res.json();
    check('/notes/apply 混入非法图片 → 400 mbti-shot-required（不静默丢图）', data.error === 'mbti-shot-required', data);
  });

  // ---- APP 版本门槛（旧 APK 一律拒绝授权，防旧包残留）----
  {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/status', { sat }, null), env);
    const data = await res.json();
    check('/notes/status 旧版 APP 缺版本头 → 426 app-version-too-old', res.status === 426 && data.error === 'app-version-too-old' && data.need === '2.0.1', { status: res.status, data });
  }
  {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/status', { sat }, '1.0.0'), env);
    const data = await res.json();
    check('/notes/status 版本 1.0.0 < 2.0.1 → 426 拒绝', res.status === 426 && data.error === 'app-version-too-old', { status: res.status, data });
  }
  {
    const sat = await makeSat('12345', 'tester', 'gh-token');
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/apply', { sat, mbtiShots: [PNG] }, '3.0.0'), env);
    // 版本够 → 不再被 426 拦（后面走到 mbti/Star 校验，这里只确认不是 426）
    const data = await res.json();
    check('/notes/apply 新版 3.0.0 ≥ 2.0.1 → 不被版本门槛拦', res.status !== 426 && data.error !== 'app-version-too-old', { status: res.status, data });
  }
  {
    const env = makeEnv();
    const res = await worker.fetch(jsonReq('/notes/status', { sat: 'x' }, 'bad-version'), env);
    const data = await res.json();
    check('/notes/status 非法版本串 → 426 拒绝（不按新版放行）', res.status === 426 && data.error === 'app-version-too-old', { status: res.status, data });
  }

  // ---- /api/verify-owner：站长本人白名单 + 解密 key 下发（2026-12-14 建 / 12-15 加 key）----
  {
    const OWNER_UID = '230189353';
    const TEST_KEY = 'test-notes-password';

    // 2026-12-17 加固：NOTES_KEY 一律不出网，verify-owner 只回身份结论 +
    // serverDecrypt 标记；正文改由 Worker 内部 /api/notes/read 解密后下发。
    const ownerSat = await makeSat(OWNER_UID, 'dujeongil-galaxy', 'gh-token-owner');
    const ownerRes = await worker.fetch(jsonReq('/api/verify-owner', { sat: ownerSat }), makeEnv({ notesKey: TEST_KEY }));
    const ownerData = await ownerRes.json();
    check('/api/verify-owner 站长本人 UID → owner=true', ownerData.owner === true && ownerData.status === 'owner', ownerData);
    check('/api/verify-owner 站长本人只回 serverDecrypt 标记（NOTES_KEY 不出网）',
      ownerData.serverDecrypt === true && ownerData.key === undefined, ownerData);

    // 本人但 Worker 未配 NOTES_KEY → owner=true、serverDecrypt=false，仍不带 key
    const noKeyRes = await worker.fetch(jsonReq('/api/verify-owner', { sat: ownerSat }), makeEnv());
    const noKeyData = await noKeyRes.json();
    check('/api/verify-owner 本人但无 NOTES_KEY → owner=true 且 serverDecrypt=false',
      noKeyData.owner === true && noKeyData.serverDecrypt === false
      && !('key' in noKeyData) && noKeyData.key === undefined, noKeyData);

    // 其他 GitHub 账号（不同 UID）→ owner=false，即使 login 写成站长名也不放行，且绝不带 key
    const otherSat = await makeSat('999999999', 'dujeongil-galaxy', 'gh-token-other');
    const otherRes = await worker.fetch(jsonReq('/api/verify-owner', { sat: otherSat }), makeEnv({ notesKey: TEST_KEY }));
    const otherData = await otherRes.json();
    check('/api/verify-owner 其他 UID（冒名 login）→ owner=false', otherData.owner === false && otherData.status === 'not-owner', otherData);
    check('/api/verify-owner 非本人即使配了 key 也绝不带 key', otherData.key === undefined, otherData);

    // 无令牌 / 伪造令牌 → owner=false
    const anonRes = await worker.fetch(jsonReq('/api/verify-owner', { sat: '' }), makeEnv({ notesKey: TEST_KEY }));
    const anonData = await anonRes.json();
    check('/api/verify-owner 无令牌 → owner=false invalid-session', anonData.owner === false && anonData.status === 'invalid-session', anonData);
    check('/api/verify-owner 无令牌不带 key', anonData.key === undefined, anonData);

    const fakeRes = await worker.fetch(jsonReq('/api/verify-owner', { sat: 'tampered' }), makeEnv({ notesKey: TEST_KEY }));
    const fakeData = await fakeRes.json();
    check('/api/verify-owner 伪造令牌 → owner=false invalid-session', fakeData.owner === false && fakeData.status === 'invalid-session', fakeData);
    check('/api/verify-owner 伪造令牌不带 key', fakeData.key === undefined, fakeData);
  }

  console.log('\n========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

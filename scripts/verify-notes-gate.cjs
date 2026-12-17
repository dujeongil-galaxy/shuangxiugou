#!/usr/bin/env node
/**
 * notes 门禁自证 v12（服务端解密版）——不需要小号也能跑，小号可加 --sat 做最强自证
 *
 * 用法：
 *   node scripts/verify-notes-gate.cjs            // 匿名矩阵，全部应被拒且不含正文
 *   node scripts/verify-notes-gate.cjs --sat=<令牌>          // 追加真令牌组：站长应 200 text/html，非站长应 403 not-owner
 *
 * 取 sat：登录 notes 页后 F12 → Console → sessionStorage.getItem('sxg_notes_session')
 * 小号取的 sat 只能换来 403，泄露也不影响站长身份；站长本人的 sat 请勿外传。
 */
const crypto = require('crypto');
const WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
const SITE = 'https://dujeongil-galaxy.github.io';
const PAGE_ORIGIN = 'https://dujeongil-galaxy.github.io';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

async function call(path, opts = {}) {
  const { method = 'POST', body = {}, origin = PAGE_ORIGIN } = opts;
  const headers = { 'Content-Type': 'application/json', 'User-Agent': UA, Accept: '*/*' };
  if (origin) headers.Origin = origin;
  const res = await fetch(WORKER + path, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let json = null;
  try { json = JSON.parse(raw); } catch (e) {}
  return { status: res.status, json, raw, ctype: res.headers.get('content-type') || '', cache: res.headers.get('cache-control') || '' };
}

// 判定「是否漏了正文」：服务端解密的成功响应是 text/html 且体量较大；JSON 错误体绝不该含页面结构
function leaksBody(r) {
  if (r.json) return false;
  return /<html|<body|<div|<h1/i.test(r.raw) || r.raw.length > 2000;
}

(async () => {
  console.log('=== A. /api/notes/read 匿名 / 伪造矩阵（应一律拒绝、且不含正文）===');
  const randomSat = crypto.randomBytes(48).toString('base64url');
  const cases = [
    ['空 body', {}],
    ['空 sat', { sat: '' }],
    ['乱码 sat', { sat: 'abc' }],
    ['随机 48 字节 sat', { sat: randomSat }],
    ['自称站长的 JSON sat', { sat: JSON.stringify({ u: 'dujeongil-galaxy', uid: '230189353', t: 'x', exp: 9999999999999 }) }],
    ['超长垃圾 sat', { sat: 'A'.repeat(4096) }],
    ['注入 owner 字段', { sat: '', owner: true, uid: '230189353' }],
  ];
  for (const [name, body] of cases) {
    const r = await call('/api/notes/read', { body });
    record('read ' + name, (r.status === 401 || r.status === 403) && !leaksBody(r),
      `HTTP ${r.status} ${r.json ? JSON.stringify(r.json) : r.raw.slice(0, 60)}`);
  }

  console.log('\n=== B. 方法与来源约束 ===');
  const g = await call('/api/notes/read', { method: 'GET' });
  record('GET 不被接受', g.status === 405, `HTTP ${g.status} ${g.raw.slice(0, 60)}`);
  const noOrigin = await call('/api/notes/read', { origin: null, body: { sat: 'x' } });
  record('无 Origin 被拒', noOrigin.status === 403, `HTTP ${noOrigin.status} ${noOrigin.raw.slice(0, 60)}`);
  const evil = await call('/api/notes/read', { origin: 'https://evil.example.com', body: { sat: 'x' } });
  record('异域 Origin 被拒', evil.status === 403, `HTTP ${evil.status} ${evil.raw.slice(0, 60)}`);

  console.log('\n=== C. /api/verify-owner 不再下发口令 ===');
  const v = await call('/api/verify-owner', { body: { sat: randomSat } });
  const hasKey = !!(v.json && typeof v.json.key === 'string' && v.json.key.length > 0);
  record('响应体无 key 字段', !hasKey && !/NOTES_KEY/.test(v.raw), `HTTP ${v.status} ${v.raw.slice(0, 80)}`);

  console.log('\n=== D. 公开密文 notes.enc 无口令不可解 ===');
  try {
    const r = await fetch(SITE + '/shuangxiugou/notes.enc', { headers: { 'User-Agent': UA } });
    const payload = await r.json();
    const badKey = crypto.randomBytes(32);
    const salt = Buffer.from(payload.salt, 'base64');
    const iv = Buffer.from(payload.iv, 'base64');
    const tag = Buffer.from(payload.tag, 'base64');
    const data = Buffer.from(payload.data, 'base64');
    const derived = crypto.pbkdf2Sync(badKey, salt, payload.iter, 32, 'sha256');
    let opened = false;
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', derived, iv);
      d.setAuthTag(tag);
      const out = Buffer.concat([d.update(data), d.final()]);
      opened = out.length > 0;
    } catch (e) { opened = false; }
    record('错误口令解密失败（GCM 认证通过不了）', !opened && r.status === 200,
      `enc HTTP ${r.status} iter=${payload.iter} 解密=${opened ? '意外成功' : '失败'}`);
  } catch (e) {
    record('读取 notes.enc', false, '异常：' + e.message);
  }

  const satArg = process.argv.find(a => a.startsWith('--sat='));
  const sat = satArg ? satArg.slice('--sat='.length).trim() : '';
  if (!sat) {
    console.log('\n（未提供 --sat，跳过 E 组。小号登录后取 sessionStorage 的值加 --sat=<小号 sat>，可验证「已登录但非站长」这一关）');
  } else {
    console.log('\n=== E. 真令牌组 ===');
    const r = await call('/api/notes/read', { body: { sat } });
    if (r.status === 200 && /text\/html/i.test(r.ctype)) {
      record('站长令牌可取正文', r.raw.length > 500, `HTTP 200 text/html 长度=${r.raw.length} cache="${r.cache}"`);
    } else if (r.status === 403 && r.json && r.json.error === 'not-owner') {
      record('非站长令牌被秒拒（未取密文、无正文）', true, `HTTP 403 ${JSON.stringify(r.json)}`);
    } else {
      record('真令牌组结果异常', false, `HTTP ${r.status} ${r.raw.slice(0, 120)}`);
    }
  }

  const fail = results.filter(x => !x.ok).length;
  console.log('\n' + '='.repeat(60));
  console.log(fail === 0 ? `全部通过（${results.length} 项）` : `失败 ${fail} / ${results.length} 项`);
  process.exit(fail === 0 ? 0 : 1);
})();
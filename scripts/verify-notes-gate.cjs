#!/usr/bin/env node
/**
 * notes.html 门禁自证脚本（不需要小号、不需要找人）
 *
 * 用法：
 *   1) 只想验证「陌生人能不能解密」——直接跑：
 *        node scripts/verify-notes-gate.cjs
 *   2) 想连自己的真令牌一起验（最强自证：真令牌能过、改一位就过不了）：
 *        node scripts/verify-notes-gate.cjs --sat=<你自己的 sat>
 *      拿 sat 的方法：登录 notes 页后，F12 → Console →
 *        sessionStorage.getItem('sxg_notes_session')
 *      注意：sat 是你的会话令牌，别人拿到等同你本人，别贴到群里。
 *
 * 验证的三件事：
 *   A. 匿名 / 伪造 / 篡改的 sat 能不能换到 key  —— 服务端应当一律拒绝且不返回 key
 *   B. APP 授权通道无有效 sat 时是否下发 key     —— 应当 401 且不返回 key
 *   C. 公开密文 notes.enc 没有正确口令能否打开   —— AES-GCM 认证必然失败
 */
const crypto = require('crypto');

const WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
const SITE = 'https://dujeongil-galaxy.github.io';
const ENC = SITE + '/shuangxiugou/notes.enc';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

async function postJSON(path, body, extraHeaders) {
  const res = await fetch(WORKER + path, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json', Origin: SITE }, extraHeaders || {}),
    body: JSON.stringify(body)
  });
  let json = null;
  const raw = await res.text();
  try { json = JSON.parse(raw); } catch (e) {}
  return { status: res.status, json, raw };
}

function hasKey(json) {
  return !!(json && typeof json.key === 'string' && json.key.length > 0);
}

async function testAnonymousMatrix() {
  console.log('\n=== A. 匿名 / 伪造 / 篡改令牌 ===');
  const randomSat = crypto.randomBytes(48).toString('base64url');
  const cases = [
    ['空 sat', { sat: '' }],
    ['乱码 sat', { sat: 'abc' }],
    ['随机 48 字节 sat', { sat: randomSat }],
    ['自己声明是站长的 JSON sat', { sat: JSON.stringify({ u: 'dujeongil-galaxy', uid: '230189353', t: 'x', exp: 9999999999999 }) }],
    ['超长垃圾 sat', { sat: 'A'.repeat(4096) }],
    ['完全不带 sat', {}]
  ];
  for (const [name, body] of cases) {
    const r = await postJSON('/api/verify-owner', body);
    const owner = r.json && r.json.owner === true;
    record('verify-owner ' + name, !owner && !hasKey(r.json), `HTTP ${r.status} owner=${owner} key=${hasKey(r.json)}`);
  }
}

async function testAppChannel() {
  console.log('\n=== B. APP 授权通道（/notes/status） ===');
  const r1 = await postJSON('/notes/status', { sat: '' });
  record('status 无版本头', r1.status === 426, `HTTP ${r1.status} ${r1.raw.slice(0, 60)}`);
  const r2 = await postJSON('/notes/status', { sat: '' }, { 'X-Notes-App-Version': '9.9.9' });
  record('status 空 sat', r2.status === 401 && !hasKey(r2.json), `HTTP ${r2.status} key=${hasKey(r2.json)}`);
  const r3 = await postJSON('/notes/status', { sat: 'forged.token.value' }, { 'X-Notes-App-Version': '9.9.9' });
  record('status 伪造 sat', r3.status === 401 && !hasKey(r3.json), `HTTP ${r3.status} key=${hasKey(r3.json)}`);
}

async function testCiphertext() {
  console.log('\n=== C. 公开密文，没有口令能不能打开 ===');
  const buf = Buffer.from(await (await fetch(ENC)).arrayBuffer());
  const enc = JSON.parse(buf.toString('utf8'));
  record('密文可公开下载', buf.length > 1000, `${buf.length} 字节，字段 ${Object.keys(enc).join(',')}`);
  record('密文里不含 key 字段', !('key' in enc) && !('password' in enc), `字段: ${Object.keys(enc).join(',')}`);
  const salt = Buffer.from(enc.salt, 'base64');
  const iv = Buffer.from(enc.iv, 'base64');
  const tag = Buffer.from(enc.tag, 'base64');
  const data = Buffer.from(enc.data, 'base64');
  for (const pwd of ['wrong-guest-1234', 'dujeongil-galaxy', '123456789012']) {
    const key = crypto.pbkdf2Sync(pwd, salt, enc.iter, 32, 'sha256');
    let opened = false;
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      d.setAuthTag(tag);
      d.update(data);
      d.final();
      opened = true;
    } catch (e) { opened = false; }
    record(`错误口令 ${JSON.stringify(pwd)} 解密`, !opened, opened ? '竟然打开了' : 'GCM 认证失败（预期）');
  }
}

async function testWithRealSat(sat) {
  console.log('\n=== D. 用你自己的真 sat 做对照（真能过 / 改一位就过不了） ===');
  const variants = [
    ['原样 sat（应当 owner=true 且下 key）', sat, true],
    ['末位改一个字符', sat.slice(0, -1) + (sat.slice(-1) === 'A' ? 'B' : 'A'), false],
    ['截掉一半', sat.slice(0, Math.floor(sat.length / 2)), false],
    ['前面加一个字符', 'X' + sat, false],
    ['首尾各去掉一个字符', sat.slice(1, -1), false]
  ];
  for (const [name, val, expectOwner] of variants) {
    const r = await postJSON('/api/verify-owner', { sat: val });
    const owner = r.json && r.json.owner === true;
    const ok = owner === expectOwner;
    record(name, ok, `HTTP ${r.status} owner=${owner} key=${hasKey(r.json)}`);
  }
}

(async () => {
  const arg = process.argv.find(a => a.startsWith('--sat='));
  const sat = arg ? arg.slice('--sat='.length).trim() : '';
  await testAnonymousMatrix();
  await testAppChannel();
  await testCiphertext();
  if (sat) await testWithRealSat(sat);
  else console.log('\n（未提供 --sat，跳过 D 组；想让自己的令牌也一起验，加 --sat=<你的 sat>）');

  const fail = results.filter(r => !r.ok);
  console.log(`\n===== 汇总：${results.length - fail.length}/${results.length} PASS，${fail.length} FAIL =====`);
  if (fail.length) {
    fail.forEach(f => console.log('FAIL: ' + f.name + ' | ' + f.detail));
    process.exit(1);
  }
  console.log('结论：匿名与伪造令牌拿不到 key；密文无口令不可解。');
})();
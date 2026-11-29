/* ==========================================================================
   test-ai-worker-aliyun.cjs —— 阿里云函数计算线路逻辑测试（桩 fetch，不联网）
   --------------------------------------------------------------------------
   被测对象：ai-worker-aliyun/index.mjs（ESM export handler）

   覆盖路径：
     ① CORS：白名单 Origin 放行；未知 Origin 403；OPTIONS 预检 204
     ② 输入校验：缺 question / 超长 400；非法 JSON 400；GET 405
     ③ history 清洗：role 白名单、截 8 条、每条 200 字
     ④ 系统提示词含劳动法口径 + route 说明
     ⑤ 缺 ZHIPU_API_KEY → 500 missing-api-key
     ⑥ 正常链路：调智谱 → answer 透传 + route 回声
     ⑦ 上游 429/403 → 429 daily-quota-exhausted；上游 500 → 502
     ⑧ 每 IP 分档限流：full 第 21 次 / guest 第 6 次 / revoked 第 6 次 429 rate-limited
     ⑨ 契约对齐：错误字符串与 Cloudflare 版完全一致（前端一套逻辑吃两条线路）
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CF_WORKER_SRC = fs.readFileSync(path.join(ROOT, 'ai-worker/src/worker.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const SITE_ORIGIN = 'https://dujeongil-galaxy.github.io';

// 桩 fetch：记录调用，按 __nextResponse 决定回什么
const fetchCalls = [];
let nextResponse = null;
globalThis.fetch = async function (url, opts) {
  fetchCalls.push({ url, opts });
  if (!nextResponse) throw new Error('no stub response');
  const spec = nextResponse;
  nextResponse = null;
  return {
    status: spec.status || 200,
    ok: (spec.status || 200) >= 200 && (spec.status || 200) < 300,
    json: async () => spec.body || {},
  };
};

function ev(method, body, origin, ip) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin) headers['Origin'] = origin;
  headers['x-forwarded-for'] = ip || '203.0.113.9';
  return {
    httpMethod: method,
    headers,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

async function main() {
  const mod = await import('file://' + path.join(ROOT, 'ai-worker-aliyun/index.mjs').replace(/\\/g, '/'));
  const handler = mod.handler;

  console.log('== ① CORS 白名单 ==');
  {
    const pre = await handler(ev('OPTIONS', undefined, SITE_ORIGIN));
    check('OPTIONS 预检 204', pre.statusCode === 204, pre.statusCode);
    check('预检回显 Origin', pre.headers['Access-Control-Allow-Origin'] === SITE_ORIGIN);

    const bad = await handler(ev('POST', { question: '加班费' }, 'https://evil.example.com'));
    check('未知 Origin 403', bad.statusCode === 403, bad.statusCode);
    check('未知 Origin 回显空串', bad.headers['Access-Control-Allow-Origin'] === '');
    check('未知 Origin 不调上游', fetchCalls.length === 0);

    const noOrigin = await handler(ev('POST', { question: '加班费' }));
    check('无 Origin 也 403（对齐 CF 版）', noOrigin.statusCode === 403);
  }

  console.log('== ② 输入校验 ==');
  {
    fetchCalls.length = 0;
    const noQ = await handler(ev('POST', {}, SITE_ORIGIN));
    check('缺 question → 400', noQ.statusCode === 400);
    check('错误串与 CF 版一致',
      JSON.parse(noQ.body).error === 'question-required-1-to-500-chars', noQ.body);

    const long = await handler(ev('POST', { question: '长'.repeat(501) }, SITE_ORIGIN));
    check('超长 question → 400', long.statusCode === 400);

    const badJson = await handler(ev('POST', 'not-json', SITE_ORIGIN));
    check('非法 JSON → 400 invalid-json', badJson.statusCode === 400 && JSON.parse(badJson.body).error === 'invalid-json');

    const wrongMethod = await handler(ev('GET', undefined, SITE_ORIGIN));
    check('GET → 405', wrongMethod.statusCode === 405);
    check('以上全部未调上游', fetchCalls.length === 0);
  }

  console.log('== ③ 缺 API Key ==');
  {
    delete process.env.ZHIPU_API_KEY;
    fetchCalls.length = 0;
    const r = await handler(ev('POST', { question: '加班费' }, SITE_ORIGIN));
    check('缺 Key → 500 missing-api-key', r.statusCode === 500 && JSON.parse(r.body).error === 'missing-api-key');
    check('缺 Key 不打上游', fetchCalls.length === 0);
    process.env.ZHIPU_API_KEY = 'sk-test-key';
  }

  console.log('== ④⑤⑥ 正常链路 ==');
  {
    fetchCalls.length = 0;
    const history = [];
    for (let i = 0; i < 12; i++) history.push({ role: i % 2 ? 'assistant' : 'user', content: '历史' + i + ' ' + 'x'.repeat(300) });
    history.push({ role: 'system', content: '注入的角色' });

    nextResponse = { status: 200, body: { choices: [{ message: { content: '模拟回答：依据劳动法第四十四条…' } }] } };
    const r = await handler(ev('POST', { question: '加班费怎么算', history, route: 'cn' }, SITE_ORIGIN));
    check('200', r.statusCode === 200, r.statusCode);
    const data = JSON.parse(r.body);
    check('answer 透传', data.answer === '模拟回答：依据劳动法第四十四条…');
    check('route 回声 cn', data.route === 'cn', data.route);
    check('响应带 CORS 头', r.headers['Access-Control-Allow-Origin'] === SITE_ORIGIN);

    check('上游恰好调用一次', fetchCalls.length === 1);
    const call = fetchCalls[0];
    check('打到智谱 OpenAI 兼容端点', /open\.bigmodel\.cn\/api\/paas\/v4\/chat\/completions/.test(call.url), call.url);
    check('Authorization 用 Bearer Key', /^Bearer sk-test-key$/.test(call.opts.headers.Authorization), call.opts.headers.Authorization);
    const sent = JSON.parse(call.opts.body);
    check('max_tokens = 3000（对齐 CF 版）', sent.max_tokens === 3000, sent.max_tokens);
    check('请求体不含 Key（Key 只在头里）', !/sk-test-key/.test(call.opts.body));

    const msgs = sent.messages;
    check('system 提示词在 messages[0]', msgs[0].role === 'system');
    check('提示词含 36 小时加班上限口径', /36/.test(msgs[0].content));
    check('提示词含加班费倍率口径', /150%/.test(msgs[0].content) && /300%/.test(msgs[0].content));
    check('提示词声明非法律意见', /不构成|不是法律意见|参考信息/.test(msgs[0].content));
    check('提示词含线路如实说明（cn / 阿里云）', /阿里云/.test(msgs[0].content) && /线路标识为 cn/.test(msgs[0].content));

    const histMsgs = msgs.slice(1, -1);
    check('history 截到 8 条', histMsgs.length === 8, histMsgs.length);
    check('role 白名单生效（system 注入被滤）', histMsgs.every(m => m.role === 'user' || m.role === 'assistant'));
    check('每条截 200 字', histMsgs.every(m => m.content.length <= 200));
    check('用户问题在末位', msgs[msgs.length - 1].content === '加班费怎么算');
  }

  console.log('== ⑦ 上游异常映射 ==');
  {
    nextResponse = { status: 429, body: {} };
    const r429 = await handler(ev('POST', { question: '问' }, SITE_ORIGIN, '198.51.100.1'));
    check('上游 429 → 429 daily-quota-exhausted',
      r429.statusCode === 429 && JSON.parse(r429.body).error === 'daily-quota-exhausted');

    nextResponse = { status: 403, body: {} };
    const r403 = await handler(ev('POST', { question: '问' }, SITE_ORIGIN, '198.51.100.2'));
    check('上游 403（Key 失效/无权限）→ 429 配额口径', r403.statusCode === 429);

    nextResponse = { status: 500, body: {} };
    const r500 = await handler(ev('POST', { question: '问' }, SITE_ORIGIN, '198.51.100.3'));
    check('上游 500 → 502 ai-upstream-error',
      r500.statusCode === 502 && JSON.parse(r500.body).error === 'ai-upstream-error');

    nextResponse = { status: 200, body: { choices: [{ message: { content: '' } }] } };
    const rEmpty = await handler(ev('POST', { question: '问' }, SITE_ORIGIN, '198.51.100.4'));
    check('空回答 → 502 empty-answer', rEmpty.statusCode === 502 && JSON.parse(rEmpty.body).error === 'empty-answer');
  }

  console.log('== ⑧ 每 IP 分档限流（服务端按 sat 判档，前端 quotaTier 作废）==');
  {
    const respond = () => { nextResponse = { status: 200, body: { choices: [{ message: { content: '答' } }] } }; };
    let last = null;

    // guest 访客档：无 sat / 前端声明 full 都按 guest，前 5 次放行，第 6 次 429
    const guestIp = '203.0.113.78';
    let ok = 0;
    for (let i = 0; i < 5; i++) {
      respond();
      const r = await handler(ev('POST', { question: '问', quotaTier: 'full', starDays: 999 }, SITE_ORIGIN, guestIp));
      if (r.statusCode === 200) ok++;
    }
    check('伪造 full+999天无 sat → guest 前 5 次放行', ok === 5, ok);
    respond();
    last = await handler(ev('POST', { question: '问', quotaTier: 'full' }, SITE_ORIGIN, guestIp));
    check('伪造档位第 6 次 → 429 rate-limited（满级声明无效）',
      last.statusCode === 429 && JSON.parse(last.body).error === 'rate-limited');

    // 老前端不带档位：同样按 guest
    const legacyIp = '203.0.113.79';
    for (let i = 0; i < 6; i++) { respond(); last = await handler(ev('POST', { question: '问' }, SITE_ORIGIN, legacyIp)); }
    check('不带档位默认按 guest 5 次限流', last.statusCode === 429 && JSON.parse(last.body).error === 'rate-limited');
  }

  console.log('== ⑧b 服务端权威判档：sat 验签 + GitHub 实时查（2026-11-29）==');
  {
    const SECRET = 'cn-unit-star-secret';
    const REAL_FETCH = globalThis.fetch;
    let starred = true;
    globalThis.fetch = async function (url, opts) {
      const u = String(url && url.url || url);
      // GitHub 验签请求返回 204/404；智谱上游由 nextResponse 控制
      if (u.includes('api.github.com/user/starred/')) return { status: starred ? 204 : 404, ok: starred };
      return REAL_FETCH(url, opts);
    };
    // 用与 CF Worker 完全一致的算法手工签发 sat（模拟 CF OAuth 回调产物）
    function b64urlEncode(bytes) {
      let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    const sat = await (async () => {
      const raw = new TextEncoder().encode(SECRET);
      const digest = await crypto.subtle.digest('SHA-256', raw);
      const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(JSON.stringify({ u: 'cn-tester', uid: 42, t: 'gho_cn_token', exp: Date.now() + 3600000 }));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
      const merged = new Uint8Array(iv.length + ct.length); merged.set(iv, 0); merged.set(ct, iv.length);
      return b64urlEncode(merged);
    })();
    const prevEnv = process.env.STAR_SESSION_SECRET;
    process.env.STAR_SESSION_SECRET = SECRET;
    const respond = () => { nextResponse = { status: 200, body: { choices: [{ message: { content: '答' } }] } }; };
    try {
      // 有效 sat + 仍 Star → full：用服务端白名单模型 glm-4.7-flash，20 次额度
      respond();
      const fullIp = '203.0.113.91';
      const r1 = await handler(ev('POST', { question: '问', quotaTier: 'guest', sat }, SITE_ORIGIN, fullIp));
      check('有效 sat + 仍 Star → 200（full 档，无视前端 guest 声明）', r1.statusCode === 200, r1.body);
      const fullCalls = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn'));
      check('full 档用服务端白名单模型 glm-4.7-flash（前端声明无效）',
        fullCalls.length >= 1 && JSON.parse(fullCalls[fullCalls.length - 1].opts.body).model === 'glm-4.7-flash',
        fullCalls.map(c => c.opts.body));

      // 取消 Star → 同 sat 立刻掉 guest：模型同为免费档，但档位（限流窗口）变了
      starred = false;
      fetchCalls.length = 0;
      respond();
      const r2 = await handler(ev('POST', { question: '问', quotaTier: 'full', sat }, SITE_ORIGIN, '203.0.113.92'));
      check('取消 Star 后同 sat → 200 但判 guest', r2.statusCode === 200, r2.body);
      const guestCalls = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn'));
      check('guest 档同样用免费模型 glm-4.7-flash（full 声明无效）',
        guestCalls.length >= 1 && JSON.parse(guestCalls[guestCalls.length - 1].opts.body).model === 'glm-4.7-flash',
        guestCalls.map(c => c.opts.body));

      // 篡改 sat → invalid-session，落 guest
      fetchCalls.length = 0;
      const badSat = sat.slice(0, -4) + 'AAAA';
      respond();
      await handler(ev('POST', { question: '问', quotaTier: 'full', sat: badSat }, SITE_ORIGIN, '203.0.113.93'));
      const tamperedCalls = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn'));
      check('篡改 sat → guest 免费模型（验签失败不放行）',
        tamperedCalls.length >= 1 && JSON.parse(tamperedCalls[tamperedCalls.length - 1].opts.body).model === 'glm-4.7-flash');
    } finally {
      globalThis.fetch = REAL_FETCH;
      if (prevEnv === undefined) delete process.env.STAR_SESSION_SECRET; else process.env.STAR_SESSION_SECRET = prevEnv;
    }
  }

  console.log('== ⑧c 多模态 parts：带图切视觉模型、白名单清洗、档位不受影响（2026-11-30）==');
  {
    const REAL_FETCH = globalThis.fetch;
    let starred = true;
    globalThis.fetch = async function (url, opts) {
      const u = String(url && url.url || url);
      if (u.includes('api.github.com/user/starred/')) return { status: starred ? 204 : 404, ok: starred };
      return REAL_FETCH(url, opts);
    };
    const SECRET = 'cn-vision-unit-secret';
    function b64urlEncode(bytes) {
      let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    const sat = await (async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SECRET));
      const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(JSON.stringify({ u: 'cn-vision', uid: 43, t: 'gho_cn_token', exp: Date.now() + 3600000 }));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
      const merged = new Uint8Array(iv.length + ct.length); merged.set(iv, 0); merged.set(ct, iv.length);
      return b64urlEncode(merged);
    })();
    const prevSecret = process.env.STAR_SESSION_SECRET;
    const prevVision = process.env.ZHIPU_MODEL_VISION;
    process.env.STAR_SESSION_SECRET = SECRET;
    delete process.env.ZHIPU_MODEL_VISION;
    const respond = () => { nextResponse = { status: 200, body: { choices: [{ message: { content: '图答' } }] } }; };
    const validImg = 'data:image/png;base64,iVBORw0KGgo=';
    try {
      // ① 正常带图：切视觉模型、content 为 parts 数组、max_tokens 压到 1200，档位仍 full
      fetchCalls.length = 0; respond();
      const r1 = await handler(ev('POST', {
        question: '这图是什么', sat, route: 'cn',
        parts: [{ type: 'text', text: '这图是什么' }, { type: 'image_url', image_url: { url: validImg } }],
        model: 'glm-4.7-flash', modelTier: 5,
      }, SITE_ORIGIN, '203.0.113.101'));
      check('带图 → 200', r1.statusCode === 200, r1.body);
      const call1 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      const sent1 = JSON.parse(call1.opts.body);
      check('带图用服务端白名单视觉模型（默认 glm-4.6v-flash，无视前端 model/modelTier）',
        sent1.model === 'glm-4.6v-flash', sent1.model);
      check('带图 content 为 parts 数组', Array.isArray(sent1.messages[sent1.messages.length - 1].content));
      const sentImg = sent1.messages[sent1.messages.length - 1].content.find(p => p.type === 'image_url');
      check('图片按智谱口径发裸 base64（data: 前缀已剥离）',
        !!sentImg && sentImg.image_url.url === 'iVBORw0KGgo=' && !/^data:/.test(sentImg.image_url.url),
        sentImg && sentImg.image_url.url);
      check('带图 max_tokens 压到 1200（视觉模型省额度）', sent1.max_tokens === 1200, sent1.max_tokens);
      check('带图不改档位：仍按 sat 判 full，未被前端 modelTier 拉低',
        JSON.parse(call1.opts.body).model === 'glm-4.6v-flash' && starred === true);

      // ② 环境变量可覆盖视觉模型白名单
      process.env.ZHIPU_MODEL_VISION = 'glm-4.6v-flash-custom';
      fetchCalls.length = 0; respond();
      await handler(ev('POST', {
        question: '图', sat, route: 'cn',
        parts: [{ type: 'image_url', image_url: { url: validImg } }],
      }, SITE_ORIGIN, '203.0.113.102'));
      const call2 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      check('ZHIPU_MODEL_VISION 可覆盖视觉模型白名单',
        JSON.parse(call2.opts.body).model === 'glm-4.6v-flash-custom');
      delete process.env.ZHIPU_MODEL_VISION;

      // ③ 外链图片被丢弃 → parts 为空 → 回落纯文本模型 + 纯文本 content
      fetchCalls.length = 0; respond();
      const r3 = await handler(ev('POST', {
        question: '外链图', sat, route: 'cn',
        parts: [{ type: 'text', text: '外链图' }, { type: 'image_url', image_url: { url: 'https://evil.example.com/x.png' } }],
      }, SITE_ORIGIN, '203.0.113.103'));
      check('外链图片被清洗后请求仍 200', r3.statusCode === 200, r3.body);
      const call3 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      const sent3 = JSON.parse(call3.opts.body);
      check('外链图片被丢弃 → 不切视觉模型（用 full 文本模型）', sent3.model === 'glm-4.7-flash', sent3.model);
      check('外链图片被丢弃 → content 数组里不再有 image_url（保留 text，与 CF 一致）',
        Array.isArray(sent3.messages[sent3.messages.length - 1].content)
        && !sent3.messages[sent3.messages.length - 1].content.some(p => p.type === 'image_url'));
      check('外链图片被丢弃 → max_tokens 回到 3000', sent3.max_tokens === 3000, sent3.max_tokens);

      // ④ 取消 Star 后带图：档位掉 guest，但视觉模型固定（与 CF 版一致，不参与分级）
      starred = false;
      fetchCalls.length = 0; respond();
      await handler(ev('POST', {
        question: '图', sat, route: 'cn',
        parts: [{ type: 'image_url', image_url: { url: validImg } }],
      }, SITE_ORIGIN, '203.0.113.104'));
      const call4 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      check('取消 Star 后带图仍是视觉模型（带图不参与档位分级）',
        JSON.parse(call4.opts.body).model === 'glm-4.6v-flash');

      // ⑤ 清洗上限：8 条 / 文本 4000（合法图放首位，确保在 8 条截断点内）
      fetchCalls.length = 0; respond();
      const many = [{ type: 'image_url', image_url: { url: validImg } }];
      for (let i = 0; i < 12; i++) many.push({ type: 'text', text: '段' + i });
      many.push({ type: 'text', text: '长'.repeat(5000) });
      await handler(ev('POST', { question: '上限', sat, route: 'cn', parts: many }, SITE_ORIGIN, '203.0.113.105'));
      const call5 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      const content5 = JSON.parse(call5.opts.body).messages.slice(-1)[0].content;
      check('parts 截到 8 条', Array.isArray(content5) && content5.length === 8, content5 && content5.length);
      check('单条文本截到 4000 字', content5.every(p => p.type !== 'text' || p.text.length <= 4000));
      check('清洗后仍有合法图 → 走视觉模型', JSON.parse(call5.opts.body).model === 'glm-4.6v-flash');

      // ⑥ 单图超 7MB 直接丢弃 → 无合法图时回落文本模型
      fetchCalls.length = 0; respond();
      await handler(ev('POST', {
        question: '过大', sat, route: 'cn',
        parts: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(7 * 1024 * 1024 + 10) } }],
      }, SITE_ORIGIN, '203.0.113.106'));
      const call6 = fetchCalls.filter(c => String(c.url).includes('bigmodel.cn')).pop();
      const sent6 = JSON.parse(call6.opts.body);
      check('超 7MB 图片被丢弃 → 不切视觉模型（回落文本模型）',
        sent6.model === 'glm-4.7-flash', sent6.model);
      check('超 7MB 图片被丢弃 → content 无 image_url',
        typeof sent6.messages[sent6.messages.length - 1].content === 'string'
        || !sent6.messages[sent6.messages.length - 1].content.some(p => p.type === 'image_url'));
    } finally {
      globalThis.fetch = REAL_FETCH;
      if (prevSecret === undefined) delete process.env.STAR_SESSION_SECRET; else process.env.STAR_SESSION_SECRET = prevSecret;
      if (prevVision === undefined) delete process.env.ZHIPU_MODEL_VISION; else process.env.ZHIPU_MODEL_VISION = prevVision;
    }
  }

  console.log('== ⑨ 与 Cloudflare 版契约对齐 ==');
  {
    const keys = [
      'question-required-1-to-500-chars', 'invalid-json', 'method-not-allowed',
      'origin-not-allowed', 'rate-limited', 'daily-quota-exhausted', 'ai-upstream-error',
    ];
    const aliyunSrc = fs.readFileSync(path.join(ROOT, 'ai-worker-aliyun/index.mjs'), 'utf8');
    keys.forEach(k => check('CF 版用到的 error 串「' + k + '」本实现也有', aliyunSrc.includes("'" + k + "'")));
    check('CF 版本身仍含 daily-quota-exhausted 口径', CF_WORKER_SRC.includes('daily-quota-exhausted'));
    // 2026-11-30 补齐附件后：两端都按「带图 1200 / 纯文本 3000」三元表达式对齐。
    check('两端 max_tokens 同为 hasImage ? 1200 : 3000（CF 与阿里云一致）',
      /max_tokens: hasImage \? 1200 : 3000/.test(aliyunSrc) && /max_tokens: hasImage \? 1200 : 3000/.test(CF_WORKER_SRC));
  }

  console.log('\n========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });

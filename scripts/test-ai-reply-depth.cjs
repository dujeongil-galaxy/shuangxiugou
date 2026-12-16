/* ==========================================================================
   test-ai-reply-depth.cjs —— 前端「完整作答」指令注入测试（桩 fetch，不联网）
   --------------------------------------------------------------------------
   背景（2026-12-04）：站长反馈线上 AI 回答太简短。真正生效的提示词在 Worker 的
   systemPrompt，但改 Worker 必须 wrangler deploy，本机无 CF 凭据不能代部署。
   解法：在 labor-ai.html 的 askCF() 组 payload 时给 parts[0].text 注入同一条
   「回答要完整、不要只丢一句结论」要求——静态资源 push 即生效。

   覆盖：
     ① 发给模型的 parts[0].text 带完整度指令，正文仍原样保留
     ② question / history 字段保持原样（不被指令污染）
     ③ 传入的原始 parts 数组与对象不被改写（用户气泡/chatLog 取它，必须干净）
     ④ 带图请求同样注入（图片 part 原样保留）
     ⑤ 故障注入：把 payload 改回 parts:parts → 断言判红
     ⑥ 故障注入：改成原地改写 out=parts → 断言判红
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'labor-ai.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

// 语料文件：真读 legal-corpus.js，把 6 块注入桩 window，测试跑真实语料
const CORPUS_SRC = fs.readFileSync(path.join(ROOT, 'legal-corpus.js'), 'utf8');
const LEGAL_CHUNKS = JSON.parse(CORPUS_SRC.match(/window\.SXG_LEGAL_CORPUS\s*=\s*(\[[\s\S]*?\]);/)[1]);

function extract(src) {
  const c = src.match(/var SXG_REPLY_DEPTH_DIRECTIVE = '[^']*';/);
  const l = src.match(/function withLegalCorpus\(parts\)\{[\s\S]*?\n\}/);
  const f = src.match(/function withReplyDirective\(parts\)\{[\s\S]*?\n\}/);
  const a = src.match(/async function askCF\([\s\S]*?\n\}/);
  if (!c || !l || !f || !a) throw new Error('指令常量 / withLegalCorpus / withReplyDirective / askCF 未找到');
  return c[0] + '\n' + l[0] + '\n' + f[0] + '\n' + a[0] + '\nreturn askCF;';
}

// 桩 fetch：记录请求 body，回一个最小 SSE 流让 askCF 正常收尾
function makeAskCF(src, capture) {
  const CFG = { cf: { endpoint: 'https://worker.example/worker', route: 'cf' } };
  const starStatus = () => ({ logged: false, quotaTier: 'guest', days: 0 });
  const currentModelTier = () => 0;
  const fakeFetch = async (url, opt) => {
    capture.url = url;
    capture.body = JSON.parse(opt.body);
    const enc = new TextEncoder();
    return {
      status: 200, ok: true,
      headers: { get: k => (k.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
      json: async () => ({ answer: '答' }),
      body: { getReader() { let done = false; return { async read() { if (done) return { done: true }; done = true; return { done: false, value: enc.encode('data: {"response":"答"}\n\ndata: [DONE]\n\n') }; } }; } },
    };
  };
  // eslint-disable-next-line no-new-func
  // 2026-12-16 登录架构重写后 labor-ai.html 的 askCF 从页面全局 GATE 取 sat，
  // 抽取出的函数体引用了它；这里补一个门禁桩，让测试与线上代码口径一致。
  const GATE = { getSession: () => '' };
  const fn = new Function('CFG', 'starStatus', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'TextDecoder', 'currentModelTier', 'window', 'GATE', src);
  const win = { SXG_LEGAL_CORPUS: LEGAL_CHUNKS };
  return fn(CFG, starStatus, fakeFetch, AbortController, setTimeout, clearTimeout, TextDecoder, currentModelTier, win, GATE);
}

async function main() {
  console.log('== ① 纯文本请求：指令注入 ==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    const originalParts = [{ type: 'text', text: '加班费怎么算' }];
    await askCF('加班费怎么算', [{ role: 'user', content: '上一句' }], originalParts, () => {});
    const sent = cap.body.parts;
    check('发模型的 parts[0].text 带完整度指令',
      typeof sent[0].text === 'string' && sent[0].text.includes('【回答完整度要求】')
      && sent[0].text.includes('不要为了短只丢一句结论'), sent[0]);
    check('指令后仍保留用户原问题', sent[0].text.endsWith('加班费怎么算'), sent[0].text);
    check('question 字段保持原样', cap.body.question === '加班费怎么算', cap.body.question);
    check('history 字段保持原样', JSON.stringify(cap.body.history) === JSON.stringify([{ role: 'user', content: '上一句' }]), cap.body.history);
  }

  console.log('\n== ② 原始 parts 不被污染 ==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    const originalParts = [{ type: 'text', text: '原始问题' }];
    await askCF('原始问题', [], originalParts, () => {});
    check('传入 parts 数组未被改写', originalParts.length === 1 && originalParts[0].text === '原始问题', originalParts);
    check('传入 parts 对象未被替换', Object.keys(originalParts[0]).join(',') === 'type,text', originalParts[0]);
  }

  console.log('\n== ③ 带图请求：图片 part 原样保留 ==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    const parts = [
      { type: 'text', text: '这张图是什么' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ];
    await askCF('这张图是什么', [], parts, () => {});
    check('带图时仍注入指令', cap.body.parts[0].text.includes('【回答完整度要求】'), cap.body.parts[0]);
    const sentImg = cap.body.parts.filter(function (p) { return p.type === 'image_url'; });
    check('图片 part 原样保留', sentImg.length === 1
      && JSON.stringify(sentImg[0]) === JSON.stringify(parts[1]), sentImg);
    check('非流式端点（带图走 /）', cap.url === 'https://worker.example/worker', cap.url);
  }

  console.log('\n== ④ 劳动法全文语料注入 ==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    await askCF('加班费怎么算', [], [{ type: 'text', text: '加班费怎么算' }], () => {});
    const sent = cap.body.parts;
    const corpusParts = sent.filter(function (p) {
      return typeof p.text === 'string' && p.text.indexOf('【劳动法全文资料') === 0;
    });
    check('6 块全文语料注入 parts', corpusParts.length === 6, corpusParts.length);
    check('语料块排在提问之后', sent[0].text.includes('加班费怎么算')
      && sent[1].text.indexOf('【劳动法全文资料') === 0, sent[0].text.slice(0, 40));
    const all = corpusParts.map(function (p) { return p.text; }).join('');
    check('语料含三部法律全文标志', all.includes('第一百零七条')
      && all.includes('第九十八条') && all.includes('第三十八条')
      && all.includes('npc.gov.cn') && all.includes('mohrss.gov.cn'), all.length);
    check('每块 <=4000 字（Worker parts 上限）',
      corpusParts.every(function (p) { return p.text.length <= 4000 + 60; }),
      corpusParts.map(function (p) { return p.text.length; }));
    check('原始 parts 未被语料污染', sent.length === 7 && cap.body.question === '加班费怎么算');
  }
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    await askCF('看图', [], [
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ], () => {});
    const sent = cap.body.parts;
    check('带图时图片仍在、语料按 8-part 上限让位',
      sent.filter(function (p) { return p.type === 'image_url'; }).length === 1
      && sent.length <= 8 && sent.length >= 2, sent.length);
  }

  console.log('\n== ⑤ 故障注入 ==');
  {
    const noInject = HTML.replace('parts: withReplyDirective(parts), // 仅模型正文加完整度指令；question/history 原样', 'parts: parts,');
    const cap = {};
    const askCF = makeAskCF(extract(noInject), cap);
    await askCF('问题', [], [{ type: 'text', text: '问题' }], () => {});
    check('故障注入：payload 不注入后模型正文无指令',
      !cap.body.parts[0].text.includes('【回答完整度要求】'), cap.body.parts[0]);
  }
  {
    const mutate = HTML.replace(
      "function withReplyDirective(parts){\n  if (!Array.isArray(parts) || !parts.length) return parts;\n  var out = parts.slice();",
      "function withReplyDirective(parts){\n  if (!Array.isArray(parts) || !parts.length) return parts;\n  var out = parts;");
    const cap = {};
    const askCF = makeAskCF(extract(mutate), cap);
    const originalParts = [{ type: 'text', text: '会被污染' }];
    await askCF('会被污染', [], originalParts, () => {});
    check('故障注入：原地改写后原始 parts 被污染（判红）',
      originalParts[0].text.includes('【回答完整度要求】'), originalParts);
  }

  console.log(`\n========== 结果：${passed} 项通过，${failed} 项失败 ==========`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });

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

/* 2026-12-29：法条注入改成只给本题【命中条文】后，注入文本由 sxgHitBlock(question) 产出。
   检索层（条号直查 + 概念召回 + 词表 DF）本身已由 verify §108e 静态盯住，本测试只验
   「注入策略」——命中块排第一、全文块不再出现、提示块不被裁掉，所以检索层用桩替掉，
   免得把整条检索链抽出来让测试变脆。桩文本按真实格式带上三类提示块。 */
const HIT_STUB = [
  '【命中条文·本次回答只许引用下面这几条，共 1 条，均取自三部法律原文】',
  '《中华人民共和国劳动法》第四十四条：安排延长工作时间的，支付不低于工资的百分之一百五十的工资报酬。',
  '【引用规则】只能引用上面出现过的「法律名称 + 条号」，没出现的一律不许写。',
  '【条号核对】提问里点到的条号若不存在，第一句必须明说该法没有这一条。',
  '【时效提示】劳动仲裁申请时效现行一年，出自《劳动争议调解仲裁法》；库内「六十日内」为旧规定。',
].join('\n');

function extract(src) {
  // 2026-12-17/18 前端两次改口径：withLegalCorpus 多接一个 smallTalk 参数，
  // 寒暄/意图/多轮指令拆成独立常量，语料也改到提问之前。这里按「现行函数签名」
  // 抽出整条依赖链，而不是钉死旧形态，否则 Worker 没坏、测试自己先假红。
  const pick = (re, label) => {
    const m = src.match(re);
    if (!m) throw new Error(label + ' 未找到');
    return m[0];
  };
  const snippets = [
    pick(/var SXG_REPLY_DEPTH_DIRECTIVE = '[^']*';/, 'SXG_REPLY_DEPTH_DIRECTIVE'),
    pick(/var SXG_TURN_DIRECTIVE = '[^']*';/, 'SXG_TURN_DIRECTIVE'),
    pick(/var SXG_INTENT_DIRECTIVE = '[^']*';/, 'SXG_INTENT_DIRECTIVE'),
    pick(/var SXG_SMALLTALK_DIRECTIVE = '[^']*';/, 'SXG_SMALLTALK_DIRECTIVE'),
    pick(/var SXG_SMALLTALK_RE = \/.*?\/i;/, 'SXG_SMALLTALK_RE'),
    pick(/function isSmallTalk\(q\)\{[\s\S]*?\n\}/, 'isSmallTalk'),
    pick(/function withLegalCorpus\(parts[^)]*\)\{[\s\S]*?\n\}/, 'withLegalCorpus'),
    pick(/function withReplyDirective\(parts\)\{[\s\S]*?\n\}/, 'withReplyDirective'),
    pick(/async function askCF\([\s\S]*?\n\}/, 'askCF'),
  ];
  return snippets.join('\n') + '\nreturn askCF;';
}

// 桩 fetch：记录请求 body，回一个最小 SSE 流让 askCF 正常收尾
function makeAskCF(src, capture, hitStub) {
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
  // 条号校验链（sxgGuardCitations 及词典）与本测试关注点无关，用恒等桩替掉；
  // 否则为了跑 askCF 得把整个校验词典一起抽出来，测试反而更脆。
  const sxgSafeGuard = (t) => t;
  // 2026-12-29：withLegalCorpus 现在调 sxgHitBlock(question) 取本题命中条文，
  // 检索层用桩替掉（真实检索由 verify §108e 盯），默认返回带三类提示块的命中块。
  const sxgHitBlock = hitStub || function () { return HIT_STUB; };
  const fn = new Function('CFG', 'starStatus', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'TextDecoder', 'currentModelTier', 'window', 'GATE', 'sxgSafeGuard', 'sxgHitBlock', src);
  const win = { SXG_LEGAL_CORPUS: LEGAL_CHUNKS };
  return fn(CFG, starStatus, fakeFetch, AbortController, setTimeout, clearTimeout, TextDecoder, currentModelTier, win, GATE, sxgSafeGuard, sxgHitBlock);
}

async function main() {
  console.log('== ① 纯文本请求：指令注入 ==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    const originalParts = [{ type: 'text', text: '加班费怎么算' }];
    await askCF('加班费怎么算', [{ role: 'user', content: '上一句' }], originalParts, () => {});
    const sent = cap.body.parts;
    // 2026-12-18 起语料排在提问之前，用户正文固定在最后一条，不再是 parts[0]。
    const userPart = sent[sent.length - 1];
    check('发模型的用户正文带完整度指令',
      typeof userPart.text === 'string' && userPart.text.includes('【回答完整度要求】')
      && userPart.text.includes('不要为了短只丢一句结论'), userPart);
    // 末尾还会追加「先判意图 / 条号纪律」指令，所以不能再用 endsWith 钉死原问题。
    check('指令后仍保留用户原问题', userPart.text.includes('加班费怎么算'), userPart.text);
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
    const injected = cap.body.parts.find((p) => p.type === 'text' && p.text.includes('【回答完整度要求】'));
    check('带图时仍注入指令', !!injected, injected);
    const sentImg = cap.body.parts.filter(function (p) { return p.type === 'image_url'; });
    check('图片 part 原样保留', sentImg.length === 1
      && JSON.stringify(sentImg[0]) === JSON.stringify(parts[1]), sentImg);
    check('非流式端点（带图走 /）', cap.url === 'https://worker.example/worker', cap.url);
  }

  console.log('\n== ④ 法条注入：只给本题命中块（全文块已下线）==');
  {
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    await askCF('加班费怎么算', [], [{ type: 'text', text: '加班费怎么算' }], () => {});
    const sent = cap.body.parts;
    const corpusParts = sent.filter(function (p) {
      return typeof p.text === 'string' && p.text.indexOf('【劳动法全文资料') === 0;
    });
    check('不再注入 6 块全文语料', corpusParts.length === 0, corpusParts.length);
    check('请求只有 2 个 part：命中块 + 用户正文', sent.length === 2, sent.length);
    check('命中块排在最前，提问压在最后',
      sent[0].text.indexOf('【命中条文') === 0 && sent[sent.length - 1].text.includes('加班费怎么算'),
      String(sent[0].text).slice(0, 24));
    check('命中块保留条号核对 / 时效提示等提示块',
      sent[0].text.includes('【引用规则】') && sent[0].text.includes('【条号核对】')
      && sent[0].text.includes('【时效提示】') && sent[0].text.includes('第四十四条'),
      String(sent[0].text).slice(0, 60));
    check('原始 parts 未被语料污染', cap.body.question === '加班费怎么算');
  }
  {
    // 带图：命中块 + 用户正文 + 图片，图片必须原样保留
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    await askCF('看图', [], [
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ], () => {});
    const sent = cap.body.parts;
    check('带图时图片仍在、命中块让位不超过 8-part 上限',
      sent.filter(function (p) { return p.type === 'image_url'; }).length === 1
      && sent.length <= 8 && sent.length >= 2, sent.length);
  }
  {
    // 检索层异常：不给全文兜底，改给「条号无法确认」的提示块
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap, function () { throw new Error('检索层异常'); });
    await askCF('加班费怎么算', [], [{ type: 'text', text: '加班费怎么算' }], () => {});
    const sent = cap.body.parts;
    check('检索层抛错时给兜底提示块、不回退全文',
      sent.length === 2 && sent[0].text.indexOf('【命中条文') === 0
      && sent[0].text.includes('条号无法确认')
      && !sent.some(function (p) { return String(p.text).indexOf('【劳动法全文资料') === 0; }),
      String(sent[0].text).slice(0, 40));
  }
  {
    // 寒暄：一块法条/提示都不注入
    const cap = {};
    const askCF = makeAskCF(extract(HTML), cap);
    await askCF('你好', [], [{ type: 'text', text: '你好' }], () => {});
    check('寒暄不注入任何法条块', cap.body.parts.length === 1
      && cap.body.parts[0].text.indexOf('【命中条文') !== 0, cap.body.parts.length);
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

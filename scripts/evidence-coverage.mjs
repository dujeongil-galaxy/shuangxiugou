// 全站证据链补齐核查判据（2026-12-31）
//
// 背景：改档说明写了「证据出处：三批取证清单：工立方、牛小二JD，FY26报告确认苏州自有工厂」，
// 但页面证据来源三条全是 WLB 清单与广告致歉，降级依据没进证据链。
// 光补一次不够，下轮改档还会漏——把判据抽成纯函数，输入全部注入，
// verify.mjs §111 拿真实仓库跑，scripts/test-evidence-coverage.cjs 喂伪造数据做故障注入，
// 两处共用同一套判据，不会出现「测试绿了线上还是缺的」。
//
// 判据（与 README 评级政策 / 证据链公示口径一致）：
//   C1 改档说明点名的出处，必须在同页证据来源条目里按出处名称登记；
//   C2 改档说明里给出的可点原文链接，必须出现在同页证据来源条目的 href 里；
//   C3 与工时无关的证据必须保留并标注「不影响评级」（等价口径也算，不删条目）；
//   C4 本次补齐的条目必须有标题/日期/类型/口径说明，无链接的如实写「链接待站长确认」；
//   C5 补齐条目的链接不得伪造：只能是改档说明里已有的可点原文，占位符一律判红。

'use strict';

// 出处名称 → 证据条目里必须出现的特征词。只登记改档说明里真出现过的出处，不猜、不扩展。
export const SOURCE_TOKENS = {
  '工立方': '工立方',
  '牛小二': '牛小二',
  'FY26': 'FY26',
  '智联成都产线': '智联成都产线',
  '51job': '51job',
  '报道正文核验': '报道正文核验',
  '智联产线': '智联产线',
  '91wllm': '91wllm',
  '职Q点评': '职Q',
  '2026就业网': '2026 就业网',
  '三批取证清单': '三批取证清单',
};

// 明确与工时／双休评级无关的条目（slug → 页内证据序号）。
// 与工时相关的（放假通知、加班口径、JD 班次、红线事实）不在此列，绝不误标。
// 序号按页面当前顺序；新增条目一律追加在末尾，不动这里的编号。
export const UNRELATED_ITEMS = {
  'bozhi': [8],
  'byd': [3, 4, 7],
  'chabupu': [19],
  'chery': [4, 5],
  'gac-toyota': [3, 4, 5],
  'geely': [4, 5],
  'jml': [2, 3],
  'lingshiyouming': [1],
  'logitech': [2, 3],
  'master-kong': [1],
  'threesquirrel': [2, 3, 4, 5, 8, 9, 10],
  'tongyi': [4],
};

// 「不影响评级」的等价口径（站内历史标注措辞不统一，一视同仁）
const NO_GRADE_MARKS = [
  '不影响评级', '不涉及用工与双休认定', '不涉及用工', '不据此调整', '不改档',
  '不作定档依据', '不决定档位', '只用于品牌主体与沿革',
];
const PLACEHOLDER = /(xxx+|XXXX+|ARTIxxxxxxxx|example\.com|\.\.\.|待补|TODO)/i;
const NEW_ITEM = /复核检索登记|出处登记/;

const decode = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const stripTags = (s) => decode(String(s || '').replace(/<br\s*\/?>/g, ' ')
  .replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** 解析一个 brand 页 → { slug, changes, items, changeLinks, sourceTokens } */
export function parseBrandPage(slug, text) {
  const src = String(text || '');
  const changes = [];
  const changeRe = /<h2[^>]*>([^<]*(?:改档|复核)[^<]*)<\/h2>\s*<p[^>]*>([\s\S]*?)<\/p>/g;
  let m;
  while ((m = changeRe.exec(src)) !== null) changes.push({ h: m[1], p: m[2] });
  const changeText = changes.map((c) => stripTags(c.p)).join(' ');
  const changeLinks = [...changes.map((c) => c.p).join(' ').matchAll(/<a href="(https?:\/\/[^"]+)"/g)]
    .map((x) => decode(x[1]));

  const items = [];
  const sec = src.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/);
  if (sec) {
    const liRe = /<li style="margin:0 0 12px">([\s\S]*?)<\/li>/g;
    let li;
    while ((li = liRe.exec(sec[1])) !== null) {
      const body = li[1];
      const title = stripTags((body.match(/<strong>([\s\S]*?)<\/strong>/) || ['', ''])[1]);
      const tag = stripTags((body.match(/<span style="color:#6b7280;font-size:13px">（([\s\S]*?)）<\/span>/) || ['', ''])[1]);
      const segs = tag.split('·').map((x) => x.trim());
      const href = decode((body.match(/<a href="(https?:\/\/[^"]+)"/) || ['', ''])[1]);
      const summary = stripTags(body
        .replace(/<strong>[\s\S]*?<\/strong>/, '')
        .replace(/<span style="color:#6b7280;font-size:13px">（[\s\S]*?）<\/span>/, '')
        .replace(/<a href="[^"]*"[\s\S]*?<\/a>/, ''));
      items.push({ title, date: segs.length > 1 ? segs[0] : '', kind: segs[segs.length - 1] || '', href, summary });
    }
  }

  // 改档说明里真出现过的出处（键）→ 证据条目必须含对应特征词
  const sourceTokens = Object.keys(SOURCE_TOKENS).filter((k) => changeText.includes(k))
    .map((k) => ({ name: k, token: SOURCE_TOKENS[k] }));
  return { slug, changes, changeText, changeLinks, items, sourceTokens };
}

/** @returns {{problems:{code:string,msg:string}[], pages:object[], stats:object}} */
export function checkEvidenceCoverage(opts) {
  const { pages = [], unrelated = UNRELATED_ITEMS } = opts || {};
  const problems = [];
  const add = (code, msg) => problems.push({ code, msg });
  const stats = { pages: pages.length, items: 0, linked: 0, newItems: 0 };

  for (const page of pages) {
    const p = page.changes ? page : parseBrandPage(page.slug, page.text);
    const evText = p.items.map((i) => i.title + ' ' + i.summary).join(' ');
    const evLinks = p.items.map((i) => i.href).filter(Boolean);
    stats.items += p.items.length;
    stats.linked += evLinks.length;

    // C1 改档说明点名的出处未登记
    for (const s of p.sourceTokens) {
      if (!evText.includes(s.token)) {
        add('C1', `${p.slug}: 改档说明点名「${s.name}」，证据来源里没有该出处的条目`);
      }
    }
    // C2 改档说明里的可点原文链接未登记
    for (const u of p.changeLinks) {
      if (!evLinks.includes(u)) {
        add('C2', `${p.slug}: 改档说明给出了 ${u}，证据来源条目里没有这条可点链接`);
      }
    }
    // C3 与工时无关条目必须保留并标注不影响评级
    for (const idx of unrelated[p.slug] || []) {
      const it = p.items[idx - 1];
      if (!it) { add('C3', `${p.slug}: 第 ${idx} 条无关证据被删（不得删除，须保留并标注）`); continue; }
      const t = it.title + ' ' + it.summary;
      if (!NO_GRADE_MARKS.some((x) => t.includes(x))) {
        add('C3', `${p.slug}: 第 ${idx} 条无关证据未标注「不影响评级」`);
      }
    }
    // C4/C5 本次补齐条目的字段与链接诚实性
    for (const it of p.items) {
      if (!NEW_ITEM.test(it.title)) continue;
      stats.newItems++;
      if (!it.title || !it.date || !it.kind || !/【口径说明】/.test(it.summary)) {
        add('C4', `${p.slug}: 补齐条目「${it.title}」缺标题/日期/类型/口径说明`);
      }
      if (!it.href) {
        if (!/链接待站长确认/.test(it.title + it.summary)) {
          add('C4', `${p.slug}: 无链接补齐条目「${it.title}」未如实写「链接待站长确认」`);
        }
      } else if (PLACEHOLDER.test(it.href) || !p.changeLinks.includes(it.href)) {
        add('C5', `${p.slug}: 补齐条目「${it.title}」的链接不是改档说明原有可点原文（禁止伪造 URL）`);
      }
    }
  }
  return { problems, pages, stats };
}

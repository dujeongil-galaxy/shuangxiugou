/**
 * evidence-summary-rules.mjs —— 弹窗证据摘要统一规则的判据模块
 * ---------------------------------------------------------------------------
 * 背景（2026-12-31 站长定规）：企业详情弹窗的「证据来源」面板口径不统一——
 * 同一份证据板，罗技 6 条证据只显示 1 条，陆喜依 5 条全显示。根因是弹窗过去
 * 按「有没有可点外链」挑条目（无外链条目被静默跳过），读者以为证据只有一条，
 * 还得自己跳转到公示区才知道还有别的。
 *
 * 统一规则（README「弹窗证据摘要统一规则」一节写死，197 家一致，无例外名单）：
 *   1. 弹窗先报总数 N（= 公示区 data-n），再报「判定依据 A 条 / 可点原文 L 条」；
 *   2. 判据按维度列出：月休 / 单班 / 夜班晚班 / 大小周 / 红线相关 / 其他工时证据；
 *   3. 判据列表最多 5 条（MAX_BASIS），超出只写「另有 X 条」不留白；
 *   4. 与工时无关的证据不删、但折叠，统一标「不影响评级」；
 *   5. 面板底部固定给「全部 N 条证据链公示」与「完整详情页」两个入口。
 *
 * 本模块是规则的机器判据，被两处使用：
 *   - scripts/verify.mjs §113：拿真实仓库跑，与生成器 Python 侧独立实现对账
 *     （生成器和这里必须同口径，任一边改了而另一边没改，§113 判红）；
 *   - scripts/test-evidence-summary.cjs：故障注入，证明不一致真的会判红。
 */

/** 判据维度展示顺序（站长列举顺序，兜底维度垫最后）。 */
export const JUDGE_DIMS = [
  '月休',
  '单班',
  '夜班晚班',
  '大小周',
  '红线相关',
  '其他工时证据',
];

/** 与工时无关的标记维度。 */
export const JUDGE_OFF_DIM = '与工时无关';

/** 弹窗摘要里判据列表的最大条数（固定规则，不随品牌变化）。 */
export const MAX_BASIS = 5;

/** 弹窗面板必须出现的固定文案锚点（改文案就得同步改规则与本节断言）。 */
export const REQUIRED_UI_TEXT = {
  totalLine: '证据链公示',
  basisLabel: '判定依据',
  linkedLabel: '可点原文',
  offLabel: '不影响评级',
  seeAll: '全部',
  detailLink: '查看完整详情页与证据链',
};

/** 与工时无关的强特征（命中即折叠，不进判据列表）。 */
const OFF_PATTERN = new RegExp([
  '与工时(?:[、/][^，。；]{0,8})*(?:数据|评级|双休)?无关',
  '不影响评级',
  '与[^。；，]{0,12}评级无关',
  '属(?:于)?品牌营销',
  '消费者关系',
  '产品质量',
].join('|'));

/** 维度匹配规则（匹配顺序 = 越具体越优先，与生成器 Python 侧同序）。 */
const MATCH_RULES = [
  ['红线相关', /红线|法定工时|加班费|综合工时|违法|行政处罚|仲裁|判决|劳动监察/],
  ['大小周', /大小周|单休|单双休|隔周|六天工作制|6天工作制/],
  ['夜班晚班', /夜班|晚班|两班倒|三班倒|倒班|轮班|班次/],
  ['单班', /单班|每班|一班|小时工作制|工作制[^。；]{0,6}小时/],
  ['月休', /月休|周休|每月休息|休息天数|双休日/],
];

/**
 * 判定一条证据与评级的关系。口径：只看标题 + 摘要正文，
 * 不看类型字面与日期（同一类型既可能写工时也可能写营销争议）。
 * @param {string} title
 * @param {string} summary
 * @returns {{judge: boolean, dim: string}}
 */
export function classifyEvidence(title, summary) {
  const text = String(title || '') + ' ' + String(summary || '');
  if (OFF_PATTERN.test(text)) return { judge: false, dim: JUDGE_OFF_DIM };
  for (const [dim, re] of MATCH_RULES) {
    if (re.test(text)) return { judge: true, dim };
  }
  return { judge: true, dim: '其他工时证据' };
}

/* -------------------------------------------------------------- 解析 */

function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 独立解析 brand/*.html 的「证据来源」清单，按与生成器相同的口径复算
 * 证据条数 / 带链接条数 / 判据条数。用于和公示区 data-* 对账。
 * @param {string} page brand/xxx.html 全文
 */
export function parseBrandEvidencePage(page) {
  const text = String(page || '');
  const evBlock = text.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/);
  const items = evBlock
    ? [...evBlock[1].matchAll(/<li style="margin:0 0 12px">([\s\S]*?)<\/li>/g)]
    : [];
  let linked = 0;
  let basis = 0;
  let off = 0;
  const dims = {};
  for (const m of items) {
    const li = m[1];
    if (li.includes('<a href="')) linked++;
    const strong = li.match(/<strong>([\s\S]*?)<\/strong>/);
    const title = strong ? stripTags(strong[1]) : '';
    let body = li.replace(/<strong>[\s\S]*?<\/strong>/g, ' ');
    body = body.replace(/<span style="color:#6b7280;font-size:13px">（[\s\S]*?）<\/span>/g, ' ');
    body = body.replace(/<span style="color:#6b7280;font-size:13px">文号／编号：[\s\S]*?<\/span>/g, ' ');
    body = body.replace(/<a href="[^"]*"[\s\S]*?<\/a>/g, ' ');
    const summary = stripTags(body);
    const r = classifyEvidence(title, summary);
    if (r.judge) {
      basis++;
      dims[r.dim] = (dims[r.dim] || 0) + 1;
    } else {
      off++;
    }
  }
  return { n: items.length, linked, basis, off, dims };
}

/**
 * 解析 index.html 公示区的逐家明细（data-* 契约 + 每条 li 的 data-j/data-jt）。
 * @param {string} boardHtml 公示区块 HTML
 */
export function parseEvidenceBoard(boardHtml) {
  const html = String(boardHtml || '');
  const rows = [];
  const detailsRe = /<details id="ev-([^"]+)"[^>]*data-b="([^"]*)"[^>]*data-g="([^"]*)"[^>]*data-n="(\d+)"[^>]*data-l="(\d+)"([^>]*)>/g;
  let m;
  while ((m = detailsRe.exec(html))) {
    const attrs = m[6] || '';
    const jn = attrs.match(/data-jn="(\d+)"/);
    const jo = attrs.match(/data-jo="(\d+)"/);
    const headEnd = html.indexOf('</details>', detailsRe.lastIndex);
    const body = headEnd > 0 ? html.slice(detailsRe.lastIndex, headEnd) : '';
    const items = [...body.matchAll(/<li data-j="([01])" data-jt="([^"]*)">([\s\S]*?)<\/li>/g)]
      .map((li) => ({
        judge: li[1] === '1',
        dim: li[2],
        title: (stripTags((li[3].match(/<div class="t">([\s\S]*?)<\/div>/) || [])[1]) || ''),
        href: ((li[3].match(/<div class="u"><a href="([^"]+)"/) || [])[1] || ''),
      }));
    rows.push({
      slug: m[2],
      id: m[1],
      grade: m[3],
      n: Number(m[4]),
      linked: Number(m[5]),
      jn: jn ? Number(jn[1]) : null,
      jo: jo ? Number(jo[1]) : null,
      items,
    });
  }
  return rows;
}

/**
 * 校验公示区 + 弹窗脚本 + README 是否满足统一规则。
 * @param {object} input
 * @param {string} input.boardHtml  index.html 中 EVIDENCE-BOARD 区块
 * @param {Map<string,string>} input.brandPages slug -> brand/xxx.html 全文
 * @param {string} input.readme      README.md 全文
 * @param {string} input.cardSource  custom-card-actions.js 全文
 * @returns {string[]} 错误码列表（空数组 = 通过）
 */
export function checkEvidenceSummary(input) {
  const errors = [];
  const rows = parseEvidenceBoard(input.boardHtml || '');
  const brandPages = input.brandPages || new Map();
  const readme = String(input.readme || '');
  const cardSource = String(input.cardSource || '');

  if (!rows.length) {
    errors.push('E0 公示区解析不到任何 <details data-b> 条目（区块被删或结构变了）');
    return errors;
  }

  const allowedDims = new Set([...JUDGE_DIMS, JUDGE_OFF_DIM]);

  for (const r of rows) {
    if (r.jn === null || r.jo === null) {
      errors.push(`E1 ${r.slug}：缺 data-jn/data-jo（判定依据条数与无关条数必须公示）`);
      continue;
    }
    if (r.jn + r.jo !== r.n) {
      errors.push(`E2 ${r.slug}：判据 ${r.jn} + 无关 ${r.jo} ≠ 证据总数 ${r.n}`);
    }
    const jItems = r.items.filter((i) => i.judge).length;
    const oItems = r.items.length - jItems;
    if (r.items.length !== r.n) {
      errors.push(`E3 ${r.slug}：li 条数 ${r.items.length} ≠ data-n ${r.n}（有条目缺 data-* 标记）`);
    }
    if (jItems !== r.jn || oItems !== r.jo) {
      errors.push(`E4 ${r.slug}：li 标记统计（判据 ${jItems}/无关 ${oItems}）与 data-jn/data-jo（${r.jn}/${r.jo}）不一致`);
    }
    for (const i of r.items) {
      if (!allowedDims.has(i.dim)) {
        errors.push(`E5 ${r.slug}：维度「${i.dim}」不在固定集合内`);
        break;
      }
    }
    const page = brandPages.get(r.slug);
    if (page !== undefined) {
      const truth = parseBrandEvidencePage(page);
      if (truth.n !== r.n) {
        errors.push(`E6 ${r.slug}：详情页证据 ${truth.n} 条 ≠ 公示区 ${r.n} 条（未重跑生成器？）`);
      }
      if (truth.basis !== r.jn) {
        errors.push(`E7 ${r.slug}：独立复算判据 ${truth.basis} 条 ≠ 公示 data-jn ${r.jn} 条（分类口径漂移）`);
      }
      if (truth.off !== r.jo) {
        errors.push(`E8 ${r.slug}：独立复算无关 ${truth.off} 条 ≠ 公示 data-jo ${r.jo} 条（分类口径漂移）`);
      }
    }
  }

  // 弹窗脚本侧：规则必须落到实现里，不能只写在文档里
  if (!/var SUMMARY_MAX_BASIS = \d+/.test(cardSource)) {
    errors.push('E9 弹窗脚本缺 SUMMARY_MAX_BASIS 常量（摘要条数规则未落地）');
  }
  const maxMatch = cardSource.match(/var SUMMARY_MAX_BASIS = (\d+)/);
  if (maxMatch && Number(maxMatch[1]) !== MAX_BASIS) {
    errors.push(`E10 弹窗脚本 SUMMARY_MAX_BASIS=${maxMatch[1]} ≠ 规则 ${MAX_BASIS}`);
  }
  if (!/data-j/.test(cardSource)) {
    errors.push('E11 弹窗脚本没有读 li 的 data-j 标记（还在按外链挑条目）');
  }
  if (!/不影响评级/.test(cardSource)) {
    errors.push('E12 弹窗脚本缺「不影响评级」标注（无关证据必须标注后才能折叠）');
  }
  if (!/证据链公示：共 /.test(cardSource) && !/证据链公示：共/.test(cardSource)) {
    errors.push('E13 弹窗脚本缺「证据链公示：共 N 条」总数口径文案');
  }
  if (!/setHash\('evidence-board'\)/.test(cardSource) && !/evidence-board/.test(cardSource)) {
    errors.push('E14 弹窗脚本缺跳转「全部证据链公示」入口');
  }

  // README 侧：固定规则必须写死（只写代码不写规则，下轮就会被改回去）
  const readmeHits = [
    /弹窗证据摘要统一规则/,
    /判定依据/,
    /不影响评级/,
    /最多 \d+ 条/,
    /197 家/,
  ];
  for (const re of readmeHits) {
    if (!re.test(readme)) {
      errors.push(`E15 README 未写死统一规则（缺 ${re}）`);
    }
  }

  return errors;
}

/**
 * 内置卡（React bundle 渲染，如罗技）的详情弹窗不走 custom-card-actions，
 * 它们自带一段 bundle 内硬编码的 Timeline（往往只有 1 条），与 brand/ 证据链公示条数
 * 对不上。card-evidence-summary-patch.js 负责把同一口径的摘要面板插进去，
 * 且必须复用 window.__sxgSourceLinks.build，不许再写第二份分类规则。
 * 判据：E16 补丁缺失 / E17 未挂载 / E18 没复用同一口径 / E19 缺注入标记 /
 *       E20 缺跳转公示入口 / E21 README 没写清内置卡同口径。
 */
export function checkBuiltinCardPatch(input) {
  const errors = [];
  const patch = input && input.patchSource != null ? input.patchSource : null;
  const indexHtml = (input && input.indexHtml) || '';
  const readme = (input && input.readme) || '';
  const patchName = 'card-evidence-summary-patch.js';

  if (!patch) {
    errors.push('E16 缺 ' + patchName + '（内置卡弹窗没有统一摘要，197 家里 52 家内置卡仍是旧时间线）');
  } else {
    if (!/__sxgSourceLinks/.test(patch) || !/build\s*\(/.test(patch)) {
      errors.push('E18 ' + patchName + ' 没复用 custom-card-actions 的 __sxgSourceLinks.build（另写一份分类规则必然漂移）');
    }
    if (!/data-sxg-ev-summary/.test(patch)) {
      errors.push('E19 ' + patchName + ' 缺 data-sxg-ev-summary 注入标记（重复注入无法判断/幂等失效）');
    }
    if (!/Timeline/.test(patch)) {
      errors.push('E19 ' + patchName + ' 没有识别内置弹窗的 Timeline 区块（认不出内置详情弹窗）');
    }
    if (!/__sxgOpenEvidenceBoard|evidence-board/.test(patch)) {
      errors.push('E20 ' + patchName + ' 缺「查看全部证据链公示」跳转（读者没有出口）');
    }
    if (!/不影响评级|__sxgSourceLinks/.test(patch)) {
      errors.push('E20 ' + patchName + ' 没体现「不影响评级」口径');
    }
  }

  if (!new RegExp(patchName.replace('.', '\\.') + '\\?v=\\d+').test(indexHtml)) {
    errors.push('E17 index.html 未挂载 ' + patchName + '（文件在但页面不加载，等于没做）');
  }

  if (!/内置卡/.test(readme)) {
    errors.push('E21 README 没写清内置卡与自定义卡同一口径（只改一类卡等于没统一）');
  }

  return errors;
}

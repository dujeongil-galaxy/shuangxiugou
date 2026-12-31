/* 全站 meta description 长度下限判据（零依赖纯函数，供 verify.mjs 与故障注入测试共用）。
 *
 * 为什么需要：Bing / 搜索引擎对过短的 meta description 会自己截取正文拼摘要，
 * 页面在搜索结果里的描述就不可控了。站长 2026-12-30 要求：全站短于 150 字符的
 * description 一律补到 150–160，只用页面已有事实。
 *
 * 站长 2026-12-31 追加例外：sponsor.html 维持 145 字原样，**不放宽** §21r
 * 「搜索摘要原句逐字照抄 + 原开源署名句」整串等值锁。理由：那句描述是照抄
 * Bing AI 摘要原句、明确要求不优化，补长就等于改写。于是把打赏页登记为
 * 150 字下限的例外页，规则与例外同时写进本模块和 README（本模块会反查
 * README 是否逐个列名，只写脚本不写文档同样判红）。
 *
 * 例外页共 4 个，全部是「不能或不必补长」的页面：
 *   - sponsor.html                  打赏页，§21r 整串等值锁，补长 = 改写（145 字）
 *   - notes.html                    私密笔记，正文 AES 加密且声明 noindex，无 description
 *   - ua-check.html                 站长工具·UA 诊断页，noindex，不需要搜索摘要
 *   - googlea540a6c2cd5f0e6c.html    搜索引擎站点验证文件，无页面内容
 *
 * 用法：
 *   import { checkMetaDesc, META_DESC_MIN, META_DESC_EXEMPT } from './meta-desc-rules.mjs';
 *   const res = checkMetaDesc({ pages: [{ file, text }], readme: readmeText });
 */

/** 可见页 meta description 的字符数下限（站长口径 150–160，这里只卡下限） */
export const META_DESC_MIN = 150;

/** 150 字下限的例外页（必须与 README 规则段逐个列名一致，E6 会反查） */
export const META_DESC_EXEMPT = [
  'sponsor.html',
  'notes.html',
  'ua-check.html',
  'googlea540a6c2cd5f0e6c.html',
];

/** 例外名单上限：超了说明在扩大豁免面，必须停下来走人工评审而不是继续加名 */
export const META_DESC_EXEMPT_MAX = 6;

/**
 * 从 HTML 里取 description。属性顺序与引号风格都要兼容：
 *   <meta name="description" content="...">   ← 主流写法
 *   <meta content="..." name="description">   ← 少数页面把 content 写前面
 *   content='...'（单引号）                    ← 只按同名引号配对，避免描述里含
 *                                               apostrophe（Huawei's）时被截断
 * 返回 null 表示没有 description。
 */
export function extractDescription(html) {
  if (typeof html !== 'string' || !html) return null;
  const metaRe = /<meta\b[^>]*>/gi;
  let m;
  while ((m = metaRe.exec(html)) !== null) {
    const tag = m[0];
    if (!/\bname\s*=\s*(["'])description\1/i.test(tag)) continue;
    const dq = tag.match(/\bcontent\s*=\s*"([^"]*)"/i);
    if (dq) return dq[1];
    const sq = tag.match(/\bcontent\s*=\s*'([^']*)'/i);
    if (sq) return sq[1];
    return '';
  }
  return null;
}

/**
 * 全站 description 下限核查。
 * @param {{pages: Array<{file: string, text: string}>, readme?: string,
 *          exempt?: string[], min?: number, exemptMax?: number}} input
 *   exempt / min / exemptMax 仅供故障注入测试覆盖默认值；生产调用只传 pages + readme。
 * @returns {{problems: Array<{code: string, msg: string}>, stats: object}}
 */
export function checkMetaDesc({
  pages = [], readme = '', exempt = META_DESC_EXEMPT,
  min = META_DESC_MIN, exemptMax = META_DESC_EXEMPT_MAX,
} = {}) {
  const problems = [];
  const exemptSet = new Set(exempt);
  const fileSet = new Set(pages.map((p) => p.file));

  // E4 例外名单自身格式：必须是 .html 结尾的独立文件名、不得重复
  const seen = new Set();
  for (const f of exempt) {
    if (seen.has(f)) {
      problems.push({ code: 'E4', msg: `例外名单重复项：${f}` });
    }
    seen.add(f);
    if (!/\.html?$/i.test(f) || /[\\/]/.test(f)) {
      problems.push({ code: 'E4', msg: `例外名单必须是 .html 文件名（不带路径）：${f}` });
    }
  }
  if (exempt.length > exemptMax) {
    problems.push({
      code: 'E4',
      msg: `例外名单 ${exempt.length} 个，超过上限 ${exemptMax}：豁免面在扩大，先停下来评审`,
    });
  }

  // E3 例外页必须真实存在（防止页面改名后名单变僵尸条目，让别页偷偷借位逃检）
  for (const f of exempt) {
    if (!fileSet.has(f)) {
      problems.push({ code: 'E3', msg: `例外名单里的 ${f} 在仓库里不存在（页面改名或删除后要同步清理名单）` });
    }
  }

  // E6 例外必须同时写进 README：只改脚本不改文档，谁也不知道为什么这页可以不补
  for (const f of exempt) {
    if (!readme.includes(f)) {
      problems.push({ code: 'E6', msg: `README 规则里没有登记例外页 ${f}（脚本与文档必须双登记）` });
    }
  }

  let checked = 0;
  const lens = [];
  for (const { file, text } of pages) {
    if (exemptSet.has(file)) continue; // 例外页整页跳过下限判定
    checked += 1;
    const desc = extractDescription(text);
    // E1 非例外页必须有 description
    if (desc === null) {
      problems.push({ code: 'E1', msg: `${file} 没有 meta description（非例外页必须有，且 ≥${min} 字）` });
      continue;
    }
    lens.push(desc.length);
    // E2 非例外页 description 不得短于下限
    if (desc.length < min) {
      problems.push({ code: 'E2', msg: `${file} description ${desc.length} 字 < ${min}（补到 150–160，只用页面已有事实）` });
    }
  }

  return {
    problems,
    stats: {
      pages: pages.length,
      exempt: exempt.length,
      checked,
      min: lens.length ? Math.min(...lens) : 0,
      max: lens.length ? Math.max(...lens) : 0,
    },
  };
}

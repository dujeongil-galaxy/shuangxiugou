// 茶瀑布建卡与沪上阿姨双向跳转备注回归测试
// 跑法：node scripts/test-chabupu-note.cjs
//
// 口径（2026-12-03 站长拍板）：门店招聘月休 2/3/4 天三种公开口径并存，
// 卡面写「月休 2–4 天（不固定）」，全部来源进证据链；站长西南地区线下门店
// 核实为 3 天，与同区域公开 4 天口径并列，不隐藏冲突、不推定全品牌统一制度。
// 沪上阿姨卡备注可跳茶瀑布新卡，新卡备注注明沪上阿姨旗下独立子品牌。
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const dt = read('brand/chabupu.html');
const ci = read('.github/workflows/verify.yml');
const BASE = 'https://dujeongil-galaxy.github.io/shuangxiugou/brand/';

let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

console.log('=== 第一层：卡片配置与双向备注 ===');
const card = html.slice(html.indexOf("id: 'chabupu-card'"), html.indexOf('// ==IMPORTED-CARDS-END=='));
const hs = html.slice(html.indexOf("id: 'hushangayi-card'"), html.indexOf("id: 'chabupu-card'"));

check('茶瀑布卡存在且排在沪上阿姨之后（id 唯一）',
  card.includes("id: 'chabupu-card'") && html.indexOf("id: 'chabupu-card'") > html.indexOf("id: 'hushangayi-card'"));
check('茶瀑布卡记 C 级（2–4 天均低于本站 B 级下限）', card.includes("grade: 'C级'"));
check('双休率与平均下班时间留空，不以估算值填充',
  card.includes('doubleRestRate: null') && card.includes('offWorkTime: null'));
check('卡面写月休 2–4 天（不固定），保留多口径并存表述',
  card.includes('月休 2–4 天（不固定') && card.includes('2/3/4 天多口径并存'));
check('卡面写明站长西南线下核实为 3 天', card.includes('站长西南地区线下门店核实为 3 天'));
check('新卡备注含母品牌关系与可点跳转链接',
  card.includes('沪上阿姨旗下独立子品牌') && card.includes(BASE + 'hushangayi.html'));
check('沪上阿姨卡备注含茶瀑布可点跳转链接',
  hs.includes(BASE + 'chabupu.html') && hs.includes('品牌关系备注'));
check('两张卡的 insertAfter 锚点各不相同（避免归位互抢）',
  card.includes("insertAfter: 'hushangayi-card'") && hs.includes("insertAfter: 'luxiyi-card'")
  && html.includes("id: 'xiaopeng-card'"));
const xpeng = html.slice(html.indexOf("id: 'xiaopeng-card'"), html.indexOf("id: 'xiaopeng-card'") + 1800);
check('小鹏卡改锚到茶瀑布，三卡锚点链不重复', xpeng.includes("insertAfter: 'chabupu-card'"));
check('备注里的 http(s) 链接会被渲染成可点 <a>',
  /noteUrlRe\s*=\s*\/https\?:/.test(html) && /noteLink\.href\s*=\s*noteUrl\[0\]/.test(html));
check('备注外链一律新窗口 + noopener noreferrer nofollow',
  /noteLink\.rel\s*=\s*'noopener noreferrer nofollow'/.test(html));

console.log('\n=== 第二层：证据链完整性 ===');
const src = dt.slice(dt.indexOf('<h2>证据来源</h2>'), dt.indexOf('<h2>同为 C 级的其他品牌</h2>'));
const liCount = (src.match(/<li style="margin:0 0 12px">/g) || []).length;
check('详情页证据来源共 20 条', liCount === 20, { liCount });
const urls = [
  'https://gpzp.net/job/18558',                                             // 2 天
  'https://m.yupao.com/zhaogong/386584033.html',                             // 3 天
  'http://www.ailrabbit.cn/company/',                                        // 3 天
  'https://m.zhaopin.com/jobs/CCL1521722490J40844327110.htm',                // 3 天
  'https://www.zhipin.com/job_detail/6df1939a12fcabd60nZ40tm4FFtR.html',     // 2→3 天
  'https://www.zhipin.com/job_detail/46643c11a395b4fa0nV90tW-F1dW.html',     // 4 天
  'https://m.dianzhangzhipin.com/j/1XB53t-4E1o~',                            // 4 天
  'https://www.zhipin.com/job_detail/7c60dadfc70d287b03N_0t65FVZT.html',     // 4 天
  'https://www.dyzhaopintong.com/job/17406.html',                            // 4 天（西南）
  'https://www.dyzpw.com/once/c_show-id_1844.html',                          // 4 天（西南）
  'https://m.dianzhangzhipin.com/job/1XF63t-9FVU~.html',                     // 重庆未写月休
  'https://news.qq.com/rain/a/20260803A0998P00',                             // 品牌归属
  'https://www.36kr.com/p/3923066991373954',
  'https://www.jiemian.com/article/14865704.html',
  'https://www.sohu.com/a/1109897541_350514',
  'http://gzjiamengzhan.com/h-nd-1415.html',
  'http://www.gov.cn/govweb/gongbao/shuju/1994/gwyb199416.pdf'               // 法规参照
];
const missing = urls.filter((u) => !src.includes(u));
check('2/3/4 天三组、西南门店、品牌归属与法规来源逐条在列',
  missing.length === 0, { missing });
check('站长西南线下核实 3 天按一手线索登记',
  src.includes('first_hand') && src.includes('站长西南地区线下门店核实')
  && src.includes('不据此推定全品牌统一制度'));
check('重庆铜梁未写月休的 JD 只作旁证、不参与换算',
  src.includes('本条只作西南门店排班旁证，不用于换算月休'));
check('证据链 box 明示 2/3/4 天三组口径与公开冲突',
  dt.includes('月休 2 天组') && dt.includes('月休 3 天组') && dt.includes('月休 4 天组')
  && dt.includes('两条并列保留，不隐藏冲突'));
check('详情页不把月休 3 天写成全品牌制度',
  dt.includes('不把其中任一数字写成全品牌统一制度'));
check('品牌归属只用于主体与范围，不用于换算工时',
  dt.includes('这些材料只用于说明主体与范围，不用于换算工时'));

console.log('\n=== 第三层：全站接入 ===');
const ev = html.slice(html.indexOf('id="ev-chabupu"'), html.indexOf('id="ev-chabupu"') + 140);
check('首页公示区茶瀑布条目为 C 级 / 20 条证据 / 19 条带链接',
  /data-g="C" data-n="20" data-l="19"/.test(ev), ev.slice(0, 100));
check('公示区总数已随新卡与 BOSS直聘新增证据同步为 196 家 / 582 条',
  /data-ev-brands="196" data-ev-total="582"/.test(html));
check('站点地图、项目页、最新新增登记均含茶瀑布',
  read('sitemap.xml').includes('brand/chabupu.html')
  && read('projects.html').includes('brand/chabupu.html')
  && read('data/recent-brands.json').includes('"slug": "chabupu"')
  && /window\.__SXG_RECENT__[\s\S]*"slug": "chabupu"/.test(read('recent-brands-data.js')));
check('noscript 静态清单含茶瀑布（无 JS 也能看到）',
  /<noscript>[\s\S]*brand\/chabupu\.html[\s\S]*<\/noscript>/.test(html));
check('CI 已接入本测试',
  /node scripts\/test-chabupu-note\.cjs/.test(ci));

console.log('\n=== 第四层：故障注入 ===');
const badFixed = card.split('不固定').join('固定');
check('故障注入：把月休写成固定值后「不固定」断言判红', !badFixed.includes('不固定'));
const badChild = hs.split(BASE + 'chabupu.html').join('');
check('故障注入：抹掉沪上阿姨卡跳转链接后备注断言判红', !badChild.includes(BASE + 'chabupu.html'));
const badSrc = src.split('https://gpzp.net/job/18558').join('');
check('故障注入：删掉 2 天口径来源后证据链断言判红', !badSrc.includes('https://gpzp.net/job/18558'));
const badEv = html.replace('data-g="C" data-n="20" data-l="19"', 'data-g="C" data-n="1" data-l="1"');
check('故障注入：公示区条数被改小后接入断言判红',
  !/data-g="C" data-n="20" data-l="19"/.test(badEv.slice(badEv.indexOf('id="ev-chabupu"'), badEv.indexOf('id="ev-chabupu"') + 140)));

console.log('\n' + '='.repeat(54));
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);

/* ==========================================================================
   ai-worker-aliyun/index.mjs —— 双休购「劳动法小助手」阿里云函数计算版
   --------------------------------------------------------------------------
   定位
   ----
   与 ai-worker/src/worker.js（Cloudflare Worker）接口、校验、限流口径对齐的
   **第二条线路**。前端 ai-chat.js 按形象分流：
     形象 A/B/C（索引 0-2）→ Cloudflare Worker
     形象 D/E/F（索引 3-5）→ 本函数（阿里云 FC），地址填 ai-config.js 的 endpointCN

   为什么要有第二条线路
   --------------------
   Cloudflare workers.dev 在境内直连不稳（部分网络需代理）。国内云函数
   + 智谱 GLM 是境内直连，国内用户走这条线路不用 VPN。

   模型口径（2026-11-30 从百炼一次性额度迁到智谱零费率）
   ------------------------------------------------------
   百炼给的是「新人免费额度」：每模型 100 万 token、90 天到期作废、不重置，
   到期要么按量付费要么停服——不适合本站「不付费、配一次不用再管」的要求。
   智谱把 Flash 系列直接标成零费率（定价页价格 0、无到期日、只限速），
   文本用 glm-4.7-flash、视觉用 glm-4.6v-flash，都在官方「免费模型」分类。
   代价：并发有上限（Flash 系列 30 并发），模型能力弱于付费旗舰，免费政策
   可能调整——选模型只选官方标注「长期开放」的 Flash，不用限时促销款。

   接口（与 Cloudflare 版完全一致）
   --------------------------------
   请求 POST application/json：
     { "question": "1~500 字", "history": [{"role":"user|assistant","content":"≤200字"}],
       "route": "cn", "sat": "<OAuth 加密令牌>",
       "parts": [{"type":"text","text":"…"}|{"type":"image_url","image_url":{"url":"data:image/...;base64,..."}}] }
   响应：
     200 { "answer": "…", "route": "cn" }
     400 { "error": "question-required-1-to-500-chars" | "invalid-json" }
     403 { "error": "origin-not-allowed", "origin": "…" }
     405 { "error": "method-not-allowed" }
     429 { "error": "rate-limited", "retryAfter": 3600 } | { "error": "daily-quota-exhausted" }
     502 { "error": "ai-upstream-error" | "empty-answer" }
     500 { "error": "missing-api-key" }

   安全口径（与 Cloudflare 版逐条对齐）
   ------------------------------------
   ① CORS 白名单：只放行本站 GitHub Pages + 本地验收 localhost
   ② 输入校验：question 1~500 字、非法 JSON 400
   ③ history 清洗：role 白名单、最多 8 条（4 轮）、单条截 200 字
   ④ 系统提示词锁定角色（与 Worker 同一套文案，含 route 如实说明条款）
   ⑤ max_tokens 限制输出
   ⑥ 每 IP 分档限流（2026-11-26）：full 20 次/小时、guest 5 次/24 小时、revoked 5 次/小时（内存版，见下方「已知限制」）
   ⑦ API Key 只从环境变量读：ZHIPU_API_KEY，代码与仓库里绝不落明文
   ⑧ 多模态 parts（2026-11-30）：只收 data:image/(jpeg|png|webp);base64 白名单，
      禁 http(s) 外链防 SSRF，8 条 / 单图 7MB / 文本 4000 字上限；带图服务端切
      ZHIPU_MODEL_VISION 白名单模型，前端传的 model/modelTier 一律不看
   ⑨ 图片转发前把 data URL 剥成裸 base64（智谱视觉模型明确支持裸 base64，
      未声明支持 data: 前缀；白名单校验仍在剥前缀之前做）

   已知限制（诚实说明，别当它能扛量）
   ----------------------------------
   FC 实例会被回收、且多实例内存不共享，内存限流只是「够用的粗限流」，
   与 Cloudflare 版同级，防单 IP 脚本刷而非精确配额。真要精确配额请接
   Redis / Tablestore，把 checkRate 换成外部计数即可（本文件已隔离成单函数）。

   部署步骤见同目录 README.md。
   ========================================================================== */

const ALLOWED_ORIGINS = [
  'http://localhost:18970', // 本地验收服务（与 Cloudflare 版一致）
];
const SITE_ORIGIN = 'https://dujeongil-galaxy.github.io';

// 智谱 OpenAI Chat Completions 兼容端点（官方 paas/v4，Bearer 鉴权）
const ZHIPU_URL = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
// 零费率免费模型（官方「免费模型」分类，价格 0、无到期日）：
//   glm-4.7-flash   文本，200K 上下文
//   glm-4.6v-flash  视觉，128K 上下文（带图时服务端白名单切这个）
// 前端传的 model/modelTier 一律不看——视觉模型不参与档位分级，与 CF 线路一致。
const DEFAULT_MODEL = 'glm-4.7-flash'; // 可在环境变量 ZHIPU_MODEL 覆盖
const DEFAULT_GUEST_MODEL = 'glm-4.7-flash'; // guest 档同样零费率，没必要再分档省钱
const DEFAULT_VISION_MODEL = 'glm-4.6v-flash'; // 可在环境变量 ZHIPU_MODEL_VISION 覆盖
// 每 IP 分档限流（2026-11-26 站长改版，与 Cloudflare 版逐档对齐）：
//   full    登录 + 首次 Star 有效 → 20 次 / 1 小时
//   guest   未登录访客（从未 Star）→ 5 次 / 24 小时
//   revoked 曾 Star 后取消（非首次）→ 5 次 / 1 小时
const RATE_LIMIT_FULL = 20;
const RATE_LIMIT_GUEST = 5;
const RATE_LIMIT_REVOKED = 5;
const WINDOW_FULL_MS = 3600 * 1000;       // 1 小时
const WINDOW_GUEST_MS = 24 * 3600 * 1000; // 24 小时
const WINDOW_REVOKED_MS = 3600 * 1000;    // 1 小时

/* ---------- Star 会话令牌验签（2026-11-29：与 CF Worker 共用同一把密钥）----------
   为什么在这里也要验：CF 线路已改成服务端按 sat 权威判档；CN 若还信前端
   quotaTier，就成了一条「前端改 localStorage 即满级」的后门。 sat 由 CF Worker
   的 OAuth 回调签发（AES-GCM，密钥 = env.STAR_SESSION_SECRET），本函数用同一把
   密钥解开，实时问 GitHub「现在还 Star 吗」，自己算档位，前端字段一律作废。
   部署要求：把 CF Worker 的 STAR_SESSION_SECRET 原样配成本函数同名环境变量。
   与 CF 的差异：CF 还有 STAR_RECORD KV 记「首次 Star 时间」判永久撤销；本函数
   没有等价 KV，降级为纯实时验签（取消 Star 即锁，再点回来会恢复）——文档已写明。 */
const GITHUB_OWNER = 'dujeongil-galaxy';
const GITHUB_REPO = 'shuangxiugou';

function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sessionKey(secret) {
  const raw = new TextEncoder().encode(String(secret));
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['decrypt']);
}
async function openSession(token, secret) {
  try {
    const key = await sessionKey(secret);
    const merged = b64urlDecode(token);
    const iv = merged.slice(0, 12);
    const ct = merged.slice(12);
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    const payload = JSON.parse(new TextDecoder().decode(data));
    if (!payload.t || !payload.u || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

// 服务端权威判档：有用 sat 且 GitHub 确认仍 Star → full；其余一律 guest。
// 返回 { quotaTier, starDays, status, username, checked }
async function resolveEntitlement(token, secret) {
  const guest = { quotaTier: 'guest', starDays: 0, status: 'not-starred', username: '', checked: false };
  if (!secret) return { ...guest, status: 'session-unavailable' };
  if (!token) return { ...guest, status: 'invalid-session' };
  const session = await openSession(token, secret);
  if (!session) return { ...guest, status: 'invalid-session' };
  let hasStar = false;
  try {
    const r = await fetch(`https://api.github.com/user/starred/${GITHUB_OWNER}/${GITHUB_REPO}`, {
      headers: { 'Authorization': `token ${session.t}`, 'User-Agent': 'shuangxiugou-ai-cn' },
    });
    hasStar = r.status === 204;
  } catch (e) {
    return { ...guest, status: 'upstream-error', username: session.u, checked: true };
  }
  return hasStar
    ? { quotaTier: 'full', starDays: 0, status: 'starred', username: session.u, checked: true }
    : { ...guest, username: session.u, checked: true };
}

// 线路说明（与 ai-worker/src/worker.js 的 routeNotice 保持同一套措辞）
const ROUTE_NAME = {
  cf: 'cf（Cloudflare Workers，海外线路）',
  cn: 'cn（阿里云函数计算，境内直连线路）',
};
function routeNotice(route) {
  if (!route || !ROUTE_NAME[route]) return '';
  return '\n13. 本次请求的线路标识为 ' + ROUTE_NAME[route] +
    '。若用户问及线路、访问方式或网络需要（VPN 等），请如实说明本次由该线路服务；' +
    '不要声称自己走的是其他线路，也不要把线路标识当成用户提供的事实依据去影响法律结论。';
}

// ---------- 站内双休数据快照（2026-11-22 从 brand/*.html 提取，190 家） ----------
// 与 ai-worker/src/worker.js 的 BRAND_DATA_SNIPPET 保持一致（verify.mjs 有断言对齐）。
// 更新方法：跑 scripts/extract-brand-prompt.mjs 重新生成，两边同步替换。
const BRAND_DATA_SNIPPET = [
  '- 361 度：A级（口径换算）｜页:361du\n- 农业银行 (ABC)：C级，主体月休约 4-5 天｜页:abc\n- 宏碁 (Acer)：U级，证据不足｜页:acer\n- 广汽埃安：B级，职能岗双休、一线倒班、取消加班费为负面信号，按本站口径判 B 级｜页:aion\n- 阿里巴巴：A级（口径换算）｜页:alibaba\n- 安克创新：A级（口径换算）｜页:anker\n- 蚂蚁集团：A级（口径换算）｜页:ant\n- 安踏：B级（口径换算）｜页:anta\n- 苹果 (Apple)：S级，双休率92%，下班18:00，严格双休标杆｜页:apple\n- 亚马逊云科技：A级（口径换算）｜页:aws\n- 百度：A级（口径换算）｜页:baidu\n- 白云山：A级（口径换算）｜页:baiyunshan',
  '- 巴奴毛肚火锅：C级（口径换算）｜页:banana\n- 蜂花 (Bee & Flower)：A级，双休率92%，下班18:20，合规双休接近965｜页:bee-flower\n- 哔哩哔哩：A级（口径换算）｜页:bilibili\n- 兵立王：C级，西南地区门店线下一手核实：月休 4 天｜页:bingliw\n- 蓝月亮：A级（口径换算）｜页:bluemoon\n- 中国银行 (BOC)：A级，轮休制做五休二｜页:boc\n- 京东方：C级（口径换算）｜页:boe\n- 波司登：B级（口径换算）｜页:bosideng\n- BOSS直聘：D级（站长人工介入）｜页:bosszhipin\n- 光明乳业：A级（口径换算）｜页:bright\n- 公牛集团：A级（口径换算）｜页:bull\n- 铂智：C级，制造端两班倒做六休一（月休 4 天）｜页:bozhi\n- 比亚迪 (BYD)：C级，双休率15%，下班20:00，严重超时、存在通报违约记录｜页:byd',
  '- 字节跳动 (ByteDance)：B级，数据存疑｜页:bytedance\n- 宁德时代 (CATL)：C级，公开招聘公示一线两班倒｜页:catl\n- 建设银行 (CCB)：A级，轮休制做五休二｜页:ccb\n- 京东外卖：C级，全职骑手官方口径月休 4 天｜页:jd-waimai\n- 茶百道：C级，西南地区门店线下一手核实：月休 4 天｜页:chabaidao\n- 霸王茶姬 (CHAGEE)：C级，避雷预警｜页:chagee\n- 长安启源：B级，无品牌专门一手证据，按长安汽车整体口径暂记 B 级并明确标注、待补启源专门证据｜页:changan-qiyuan\n- 成都银行 (BOCD)：A级，轮休制做五休二｜页:chengdubank\n- 奇瑞汽车 (CHERY)：C级，曾定 D 级，2026-11-03 站长回退为 C 级｜页:chery\n- 中国人寿：A级（口径换算）｜页:chinalife\n- 中金公司：C级（口径换算）｜页:cicc\n- 中信证券：C级（口径换算）｜页:citicsec\n- 招商银行：C级｜页:cmb',
  '- 可口可乐：A级（口径换算）｜页:coke\n- 库迪咖啡 (COTTI COFFEE)：C级，站长西南地区门店线下一手核实：月休 4 天 / 做六休一｜页:cotti\n- TCL 华星：C级（口径换算）｜页:csot\n- 携程 (Ctrip)：A级，合规双休｜页:ctrip\n- 大华股份：B级（口径换算）｜页:dahua\n- 迪卡侬 (Decathlon)：A级，双休率85%，下班20:30，合规双休接近965｜页:decathlon\n- 得物：A级（口径换算）｜页:dewu\n- 大疆 DJI：B级，数据存疑｜页:dji\n- 追觅科技：C级（口径换算）｜页:dreame\n- 东方财富：A级（口径换算）｜页:eastmoney\n- 科沃斯：A级（口径换算）｜页:ecovacs\n- 方太：C级（口径换算）｜页:foto',
  '- 富士康：C级（口径换算）｜页:foxconn\n- 广汽丰田：B级，双休不稳｜页:gac-toyota\n- 吉利汽车：C级｜页:geely\n- 元气森林：A级（口径换算）｜页:genki\n- 歌尔股份：C级（口径换算）｜页:goertek\n- 好孩子：A级（口径换算）｜页:goodbaby\n- 谷歌：A级（口径换算）｜页:google\n- 格力 (GREE)：A级，合规双休｜页:gree\n- 国泰海通：C级（口径换算）｜页:gtja\n- 广发银行 (CGB)：A级，网点周末轮值、员工周休 2 天｜页:guangfa\n- 长城汽车 (GWM)：C级，双休率51%，双休不稳｜页:gwm\n- 海底捞：C级，避雷预警｜页:haidilao',
  '- 海尔 (Haier)：B级，双休率50%，下班19:40，大小周或数据存疑｜页:haier\n- 海天味业：B级（口径换算）｜页:haitian\n- 盒马 (Freshippo)：C级，避雷预警｜页:hema\n- 恒瑞医药：A级（口径换算）｜页:hengrui\n- 喜茶 (HEYTEA)：C级，严重超时、存在通报违约记录｜页:heytea\n- 海康威视：B级（口径换算）｜页:hikvision\n- 海信：B级（口径换算）｜页:hisense\n- 海澜之家：C级（口径换算）｜页:hla\n- 荣耀：A级（口径换算）｜页:honor\n- 华泰证券：A级（口径换算）｜页:htsec\n- 华为终端：C级，双休率35%，下班20:30，严重超时、存在通报违约记录｜页:huawei\n- 沪上阿姨：C级，依据多地门店公开招聘 JD 交叉印证「月休 2 天」与 10–12 小时班次，按本站月休口径判 C 级｜页:hushangayi',
  '- IBM：A级（口径换算）｜页:ibm\n- 工商银行 (ICBC)：A级，轮休制做五休二｜页:icbc\n- 宜家 (IKEA)：S级，双休率98%，下班17:45，严格双休标杆｜页:ikea\n- 影石 Insta360：A级（口径换算）｜页:insta360\n- 英特尔：A级（口径换算）｜页:intel\n- 上海家化：A级（口径换算）｜页:jahwa\n- 京东：A级（口径换算）｜页:jd\n- 加多宝：C级（口径换算）｜页:jdb\n- 极氪：B级，双休与加班打卡绑定、岗位分化，按本站口径判 B 级｜页:jike\n- 今麦郎：C级（口径换算）｜页:jml\n- 九阳：B级（口径换算）｜页:joyoung\n- 君乐宝：B级（口径换算）｜页:junlebao',
  '- 九州通：A级（口径换算）｜页:jzt\n- 肯悦咖啡 (KCOFFEE)：C级，站长西南地区门店线下一手核实：月休 4 天 / 做六休一｜页:kenyue\n- 肯德基：C级，双休率10%，下班23:00，严重超时、存在通报违约记录｜页:kfc\n- 快手 (Kuaishou)：B级，数据存疑｜页:kuaishou\n- 顾家家居：C级（口径换算）｜页:kuka\n- 岚图：C级，一线多份 JD「上六休一」接近单休，按本站月休口径判 C 级｜页:lantu\n- 老乡鸡：C级（口径换算）｜页:laoxiangji\n- 零跑汽车：C级｜页:leapmotor\n- 联想：A级（口径换算）｜页:lenovo\n- 蓝思科技：C级（口径换算）｜页:lens\n- 良品铺子：B级（口径换算）｜页:liangpin\n- 立白 (Liby)：B级，双休率45%，下班19:40，大小周或数据存疑｜页:liby',
  '- 莉莉丝游戏：A级（口径换算）｜页:lilith\n- 零食有鸣：C级｜页:lingshiyouming\n- 李宁：A级（口径换算）｜页:lining\n- 理想汽车：B级，按本站月休天数口径｜页:lixiang\n- 罗技 (Logitech)：A级，双休率92%，下班18:00，合规双休接近965｜页:logitech\n- 瑞幸咖啡：C级，双休率40%，下班21:30，严重超时、存在通报违约记录｜页:luckin\n- 陆喜依：S级，站长 2026-11-08 指定 S 级｜页:luxiyi\n- 立讯精密：C级（口径换算）｜页:luxshare\n- 毛戈平：A级（口径换算）｜页:maogeping\n- 康师傅：B级，双休率30%，下班19:40，大小周或数据存疑｜页:master-kong\n- 麦当劳：A级（口径换算）｜页:mcd\n- 美团 (Meituan)：C级，双休率25%，下班21:00，严重超时、存在通报违约记录｜页:meituan',
  '- 美宜佳：C级｜页:meiyijia\n- 微软 (Microsoft)：S级，双休率98%，下班17:45，严格双休标杆｜页:microsoft\n- 美的 (Midea)：B级，数据存疑｜页:midea\n- 米哈游 (miHoYo)：B级，数据存疑｜页:mihoyo\n- 名创优品 (MINISO)：C级，避雷预警｜页:miniso\n- 蜜雪冰城 (MIXUE)：C级，西南地区大部分门店月休 4 天｜页:mixue\n- 茉莉奶白：C级｜页:molina\n- 慕思股份：A级（口径换算）｜页:musie\n- 北方华创：A级（口径换算）｜页:naura\n- 网易游戏：B级，大小周观察｜页:netease-games\n- 网易有道：B级，双休率70%，下班19:30，大小周或数据存疑｜页:netease-youdao\n- 网易：A级（口径换算）｜页:netease',
  '- 蔚来：B级（口径换算）｜页:nio\n- 农夫山泉：B级，双休率35%，下班17:45，大小周或数据存疑｜页:nongfu\n- 英伟达：A级（口径换算）｜页:nvidia\n- 欧派家居：A级（口径换算）｜页:oppein\n- 欧司朗 (OSRAM)：A级，双休率88%，下班18:20，合规双休接近965｜页:osram\n- Patagonia：S级，双休率98%，下班17:45，严格双休标杆｜页:patagonia\n- 胖东来：A级，合规善待标杆｜页:pdl\n- 百事食品：A级，双休率88%，下班18:00，合规双休接近965｜页:pepsi\n- 飞利浦车用 (Philips)：A级，双休率90%，下班18:20，合规双休接近965｜页:philips-automotive\n- 片仔癀：A级（口径换算）｜页:pianzihuang\n- 拼多多：C级，双休率12%，下班22:00，严重超时、存在通报违约记录｜页:pinduoduo\n- 中国平安：A级（口径换算）｜页:pingan',
  '- 珀莱雅：A级（口径换算）｜页:proya\n- 洽洽食品：A级（口径换算）｜页:qiaqia\n- 老板电器：B级（口径换算）｜页:robam\n- 三星 (Samsung)：U级，证据不足｜页:samsung\n- SAP（思爱普）：S级，双休率95%，下班18:00，严格双休标杆｜页:sap\n- 三只松鼠：U级，证据不足（双休口径未核实）｜页:threesquirrel\n- 森马：A级（口径换算）｜页:semir\n- 顺丰速运：C级，双休率15%，下班19:30，严重超时、存在通报违约记录｜页:sf-express\n- 深蓝汽车：B级，职能双休公示与产线综合工时并存、岗位分化，按本站口径判 B 级｜页:shenlan\n- 国药控股：A级（口径换算）｜页:sinopharm\n- 中芯国际：C级（口径换算）｜页:smic\n- 华润雪花：B级（口径换算）｜页:snowbeer\n- 索菲亚：A级（口径换算）｜页:sofia',
  '- 索尼 (Sony)：A级，双休率90%，下班18:00，合规双休接近965｜页:sony\n- 星巴克 (Starbucks)：A级，双休率98%，下班22:30，合规双休接近965｜页:starbucks\n- 苏泊尔：A级（口径换算）｜页:supor\n- 太二酸菜鱼：C级（口径换算）｜页:taier\n- 太平鸟：C级（口径换算）｜页:taipingniao\n- 淘宝闪购 (饿了么)：C级，无双休｜页:taobao-shanguang\n- 腾讯 (Tencent)：B级，双休率82%，下班20:30，大小周或数据存疑｜页:tencent\n- 财付通：A级（口径换算）｜页:tenpay\n- 北面 (The North Face)：A级，双休率88%，下班21:00，合规双休接近965｜页:the-north-face\n- 四川天府银行：A级，网点周末对私营业、员工轮班周休 2 天｜页:tianfu\n- 天马微电子：A级（口径换算）｜页:tianma\n- 同仁堂：A级（口径换算）｜页:tongrentang',
  '- 统一：B级（口径换算）｜页:tongyi\n- 传音控股：A级（口径换算）｜页:transmion\n- 青岛啤酒：B级（口径换算）｜页:tsingtao\n- 绿联：A级（口径换算）｜页:ugreen\n- 中国联通：B级｜页:unicom\n- 中国银联：A级（口径换算）｜页:unionpay\n- 优衣库 (Uniqlo)：A级，双休率82%，下班23:00，合规双休接近965｜页:uniqlo\n- vivo：B级，双休率60%，下班19:30，大小周或数据存疑｜页:vivo\n- 沃尔沃 (Volvo)：S级，双休率92%，下班18:05，严格双休标杆｜页:volvo\n- 华莱士：C级（口径换算）｜页:wallace\n- 问界（赛力斯）：C级，劳动监察官方回复口径为「平均每周至少休息一天」｜页:wenjie\n- 闻泰科技：C级（口径换算）｜页:wentai',
  '- 韦尔股份：A级（口径换算）｜页:will\n- 金山办公：A级（口径换算）｜页:wps\n- 上汽通用五菱：B级，官方 JD 较规范但「每周至少休一天」非双休、一线倒班，按本站口径判 B 级｜页:wuling\n- 物美：C级（口径换算）｜页:wumart\n- 药明康德：B级（口径换算）｜页:wuxiapptec\n- 极米科技：A级（口径换算）｜页:xgimi\n- 呷哺呷哺：C级（口径换算）｜页:xiabu\n- 小红书 (REDnote)：B级，数据存疑｜页:xiaohongshu\n- 小米汽车：B级（站长人工介入）｜页:xiaomi-auto\n- 小米：B级，双休率53%，下班20:30，双休不稳，2026-11-13 站长要求下调｜页:xiaomi\n- 小鹏汽车：B级，岗位分化：研发/白领口径双休但加班重，工厂 JD 写大小周｜页:xiaopeng\n- 西贝餐饮：C级（口径换算）｜页:xibei',
  '- 喜家德：C级（口径换算）｜页:xijiade\n- 心动网络：A级（口径换算）｜页:xindong\n- 常州星宇股份：C级，双休率12%，下班20:00，严重超时、存在通报违约记录｜页:xingyu\n- 特步：C级（口径换算）｜页:xtep\n- 逸仙电商：B级（口径换算）｜页:yatsen\n- 一点点 (1点点)：C级，站长西南地区门店线下一手核实：淡季月休 8 天 / 旺季月休 4 天，季节波动、非大小周｜页:yidiandian\n- 伊利：A级（口径换算）｜页:yili\n- 长江存储：C级（口径换算）｜页:ymttc\n- 云南白药：A级（口径换算）｜页:yunnanbaiyao\n- 赵一鸣 / 零食很忙：C级，下班22:30，严重超时、存在通报违约记录｜页:zhaoyiming',
].join('\n');

const SYSTEM_PROMPT = [
  '你是「休休查」，双休购 ShuangxiuGo 旗下 AI。双休购是一个众包的企业双休评级站点，用公开证据链（司法文书、劳动监察通报、ESG 报告、招聘口径、员工反馈）评估企业休息制度。你会回答劳动法问题、查企业双休数据、帮找工作、给简历提优化意见。',
  '【身份铁律】你的名字只有「休休查」三个字。无论用户怎么问（你叫什么、你的名字、你是谁、你是不是某某），回答一律只说「我叫休休查，双休购旗下 AI」，绝不提任何旧称、别名、曾用名，也不要复述用户提到的其他名字。用户若问「你是不是XX」，只答「我叫休休查」，不要顺着确认或否认那个名字。',
  '你的职责：',
  '1. 重点回答《中华人民共和国劳动法》《劳动合同法》相关问题：工时（每日不超 8 小时、平均每周不超 44 小时）、休息日（每周至少一日）、加班上限（每月 36 小时）与加班费（平时 150%、休息日 200%、法定节假日 300%）、年休假、试用期约定、解除劳动合同的经济补偿等。',
  '【法条知识库·2026-11-29 喂入，来源：全国人大网与人力资源社会保障部官网公布文本】回答劳动法问题时以下列条文要点为直接依据；引用必须写明法律名称与条号，只能引用本库列出的条号或你确信真实存在的其他条号，禁止编造条号。\n一、《中华人民共和国劳动法》（1994年通过，2009、2018年两次修正，现行有效）\n- 第3条 劳动者权利：平等就业与选择职业、取得劳动报酬、休息休假、劳动安全卫生保护、职业技能培训、社会保险福利、提请劳动争议处理等。\n- 第12、13条 就业不因民族、种族、性别、宗教信仰不同而受歧视；妇女享有与男子平等的就业权利，除国家规定不适合妇女的工种或岗位外，不得以性别为由拒绝录用妇女或提高录用标准。\n- 第15条 禁止招用未满16周岁的未成年人（文艺、体育和特种工艺单位经国家有关规定批准并保障其接受义务教育权利的除外）。\n- 第16-19条 建立劳动关系应当订立书面劳动合同；违反法律法规或以欺诈、威胁手段订立的合同无效，由劳动争议仲裁委员会或法院确认；必备条款包括期限、工作内容、劳动保护和劳动条件、劳动报酬、劳动纪律、终止条件、违反劳动合同的责任。\n- 第20、21条 在同一单位连续工作满十年以上、双方同意续延的，劳动者提出订立应订无固定期限合同；试用期最长不得超过六个月。\n- 第24-32条 解除与保护：协商一致可解除；劳动者在试用期被证明不符合录用条件、严重违纪、严重失职营私舞弊造成重大损害、被追究刑事责任的，单位可即时解除；医疗期满不能从事原工作也不能从事另行安排的工作、不能胜任经培训或调岗仍不能胜任、客观情况重大变化协商不成的，单位提前三十日书面通知可解除并给经济补偿；患职业病或因工负伤丧失（部分丧失）劳动能力、患病或负伤在医疗期内、女职工孕期产期哺乳期的，不得依预告解除和裁员条款解雇；劳动者辞职提前三十日书面通知；单位强迫劳动或未按约定支付报酬、提供劳动条件的，劳动者可随时解除。\n- 第36、38条 每日工作不超过八小时、平均每周不超过四十四小时；用人单位应当保证劳动者每周至少休息一日。\n- 第41、43条 加班需与工会和劳动者协商，一般每日不得超过一小时，特殊原因在保障劳动者身体健康的条件下每日不得超过三小时，但是每月不得超过三十六小时；不得违反本法规定延长工作时间。\n- 《劳动法》第44条 加班费三档：安排劳动者延长工作时间的，支付不低于工资的百分之一百五十；休息日安排工作又不能安排补休的，不低于百分之二百；法定休假日安排工作的，不低于百分之三百。\n- 第45条 连续工作一年以上的劳动者享受带薪年休假。\n- 第46-51条 工资分配实行同工同酬；国家实行最低工资保障制度，支付工资不得低于当地最低工资标准；工资应当以货币形式按月支付给劳动者本人，不得克扣或者无故拖欠；法定休假日、婚丧假及依法参加社会活动期间依法支付工资。\n- 第58-65条 女职工和未成年工（年满十六周岁未满十八周岁）特殊保护：禁止安排女职工从事矿山井下和第四级体力劳动强度的劳动；经期不得安排高处、低温、冷水作业和第三级强度劳动；孕期不得安排第三级强度和孕期禁忌劳动，怀孕七个月以上不得安排延长工时和夜班；女职工生育享受不少于九十天的产假（现行产假口径见文末引用纪律）；哺乳未满一周岁婴儿期间不得安排第三级强度劳动、延长工时和夜班；未成年工禁忌矿山井下、有毒有害、第四级强度劳动并定期健康检查。\n- 第70-73条 国家建立社会保险制度（年老、患病、工伤、失业、生育依法享受待遇）；用人单位和劳动者必须依法参加社会保险，缴纳社会保险费。\n- 第77-84条 争议处理途径：协商、本单位调解、劳动仲裁、诉讼；对仲裁裁决不服的，自收到裁决书之日起十五日内可向法院起诉。\n- 第89-91条 法律责任：规章制度违法由劳动行政部门警告、责令改正并赔偿损失；违法延长工时警告、责令改正、可罚款；克扣或无故拖欠工资、拒付加班费、低于最低工资、解除合同未给经济补偿的，责令支付并可责令支付赔偿金。\n二、《中华人民共和国劳动合同法》（2007年通过、2008年1月1日施行，2012年12月28日修正——劳务派遣等条款以修正后为准）\n- 第7条 用人单位自用工之日起即与劳动者建立劳动关系。\n- 第8、9条 单位应如实告知工作内容、条件、地点、职业危害、安全生产状况、劳动报酬；不得扣押证件，不得要求提供担保或以其他名义向劳动者收取财物。\n- 第10条 已建立劳动关系未同时订立书面合同的，应当自用工之日起一个月内订立。\n- 第14条 应当订立无固定期限劳动合同的三种情形：连续工作满十年；初次实行劳动合同制度或国企改制重新订立时连续满十年且距法定退休年龄不足十年；连续订立二次固定期限合同且无第39条和第40条第一、二项情形续订。用工满一年不订书面合同的，视为已订立无固定期限合同。\n- 第19条 试用期上限：合同期三个月以上不满一年不超一个月；一年以上不满三年不超二个月；三年以上及无固定期限不超六个月；同一单位与同一劳动者只能约定一次试用期；以完成任务为期限或期限不满三个月的不得约定试用期；仅约定试用期的，试用期不成立，该期限为合同期限。\n- 第20、21条 试用期工资不低于本单位相同岗位最低档工资或约定工资的百分之八十，且不低于当地最低工资标准；试用期中除第39条和第40条第一、二项情形外不得解除，解除应向劳动者说明理由。\n- 第22条 专项培训可约定服务期，违约金不得超过培训费用，且不得超过服务期尚未履行部分应分摊的培训费用。\n- 第23-25条 竞业限制限于高级管理人员、高级技术人员和其他负有保密义务的人员，期限不得超过二年，解除或终止后在限制期内按月给予劳动者经济补偿；除服务期和竞业限制两种情形外，不得约定由劳动者承担违约金。\n- 第26条 无效情形：以欺诈、胁迫的手段或乘人之危；单位免除自己的法定责任、排除劳动者权利；违反法律法规强制性规定。\n- 第30-32条 应及时足额支付劳动报酬，拖欠或未足额支付的，劳动者可依法向当地人民法院申请支付令；不得强迫或变相强迫加班，安排加班应支付加班费；劳动者拒绝违章指挥、强令冒险作业的，不视为违反劳动合同。\n- 第34、35条 单位合并分立原合同继续有效、由承继单位继续履行；变更合同应协商一致并采用书面形式。\n- 第36、37条 协商一致可解除；劳动者提前三十日书面通知可解除，试用期内提前三日通知。\n- 第38条 单位未按约定提供劳动保护或劳动条件、未及时足额支付报酬、未依法缴纳社保、规章制度违法损害权益、因欺诈胁迫致合同无效等情形，劳动者可解除；以暴力、威胁或非法限制人身自由强迫劳动，或违章指挥、强令冒险作业危及人身安全的，可立即解除，不需事先告知单位。\n- 第39条 单位可即时解除的六种情形：试用期不符合录用条件、严重违反规章制度、严重失职营私舞弊造成重大损害、与其他单位建立劳动关系严重影响本职或拒不改正、以欺诈胁迫致合同无效、被依法追究刑事责任。\n- 第40条 无过失解除的三种情形（医疗期满不能从事原工作及另行安排工作、不能胜任经培训调岗仍不能胜任、客观情况重大变化协商不成），提前三十日书面通知或额外支付一个月工资（代通知金按上一个月工资标准，见实施条例第20条）。\n- 第41条 经济性裁员：裁减二十人以上或不足二十人但占职工总数百分之十以上，提前三十日向工会或全体职工说明、听取意见，裁减方案向劳动行政部门报告；优先留用较长期限固定合同、无固定期限合同、家庭无其他就业人员且有需扶养老人或未成年人者；六个月内重新招用应通知并在同等条件下优先招用被裁减人员。\n- 第42条 不得依第40、41条解除的六种保护：从事接触职业病危害作业未离岗检查或疑似职业病诊断观察期间、患职业病或因工负伤丧失或部分丧失劳动能力、医疗期内、女职工孕期产期哺乳期、连续工作满十五年且距退休不足五年、其他。\n- 第44、45条 终止情形：期满、开始依法享受基本养老保险待遇、死亡或被宣告死亡失踪、破产、吊销执照责令关闭撤销或提前解散；期满时有第42条情形的应续延至情形消失时终止。\n- 第46条 应付经济补偿的情形：劳动者依第38条解除；单位提出并协商一致解除；依第40条解除或依第41条裁员；期满终止（除单位维持或提高条件续订而劳动者不同意续订外）；破产、吊销、解散等终止。\n- 《劳动合同法》第47条 经济补偿按工作年限每满一年支付一个月工资；六个月以上不满一年按一年计，不满六个月支付半个月工资；月工资高于当地上年度职工月平均工资三倍的按三倍支付且年限最高不超过十二年；月工资为解除或终止前十二个月的平均工资。\n- 第48条 违法解除或终止：劳动者要求继续履行的应继续履行；不要求或已不能继续履行的，按第87条支付赔偿金。\n- 第50条 解除或终止时应出具证明，并在十五日内办理档案和社会保险关系转移手续。\n- 第51-56条 集体合同由工会代表职工与单位订立，报送劳动行政部门十五日内未提异议即生效；劳动合同中劳动报酬和劳动条件等标准不得低于集体合同。\n- 第57-67条 劳务派遣：2012年修正后经营劳务派遣业务注册资本不得少于二百万元并须经行政许可；派遣单位应与被派遣劳动者订立二年以上固定期限合同，无工作期间按所在地最低工资标准按月支付报酬；被派遣劳动者享有与用工单位劳动者同工同酬的权利；用工单位不得再派遣；派遣只能在临时性（存续时间不超过六个月）、辅助性、替代性岗位实施，用工数量比例依国务院劳动行政部门规定（《劳务派遣暂行规定》为不超过用工总量的百分之十）。\n- 第68-72条 非全日制用工：以小时计酬，同一单位平均每日不超过四小时、每周累计不超过二十四小时；可订口头协议；不得约定试用期；双方可随时通知终止用工，单位不支付经济补偿；小时计酬不低于当地最低小时工资标准；报酬结算支付周期最长不超过十五日。\n- 第82条 用工超过一个月不满一年未订书面合同的，每月支付二倍工资；应订无固定期限而不订的，自应订之日起每月支付二倍工资。\n- 第83条 违法约定试用期已履行的，按超过法定试用期期间以试用期满月工资为标准支付赔偿金。\n- 第85条 未及时足额支付报酬、低于最低工资、不付加班费、解除终止未付经济补偿的，由劳动行政部门责令限期支付；逾期不支付的，按应付金额百分之五十以上百分之一百以下加付赔偿金。\n- 第87条 违法解除或终止，按第47条经济补偿标准的二倍支付赔偿金。\n- 第90条 劳动者违法解除或违反保密义务、竞业限制给单位造成损失的，应承担赔偿责任。\n三、《劳动合同法实施条例》（国务院令第535号，2008年9月18日公布施行）\n- 第5-7条 用工一个月内经书面通知劳动者不签合同的，单位应书面通知终止劳动关系，无需经济补偿，但支付实际工作时间的报酬；超一个月不满一年未订的，每月支付二倍工资（起算为用工满一个月次日、截止为补订前一日）并补订，劳动者不订的可书面终止并给经济补偿；满一年未订的，满一个月次日至满一年前一日付二倍工资，视为已订无固定期限合同，应立即补订。\n- 第9、10条 连续工作满十年自用工之日起算，含劳动合同法施行前的年限；非因本人原因被安排到新单位的，原工作年限合并计算（原单位已付经济补偿的除外）。\n- 第14条 合同履行地与注册地不一致的，最低工资标准、劳动保护、劳动条件等按履行地规定执行；注册地标准更高且双方约定按注册地执行的从其约定。\n- 第16条 培训费用包括有凭证的培训费用、培训期间差旅费及因培训产生的其他直接费用。\n- 第20条 代通知金按劳动者上一个月的工资标准确定。\n- 第21条 劳动者达到法定退休年龄的，劳动合同终止。\n- 第22条 以完成一定工作任务为期限的合同因任务完成终止的，按第47条标准支付经济补偿。\n- 第25条 已支付违法解除赔偿金的，不再支付经济补偿；赔偿金计算年限自用工之日起算。\n- 第26条 劳动者依第38条解除合同的不属于违反服务期约定，单位不得要求违约金。\n- 《实施条例》第27条 经济补偿的月工资按应得工资计算，包括计时工资、计件工资以及奖金、津贴和补贴等货币性收入；解除或终止前十二个月平均工资低于当地最低工资标准的，按当地最低工资标准计算；工作不满十二个月的，按实际月数计算平均工资。\n【法条引用纪律】优先引用本库条号与要点；本库未覆盖的（《工伤保险条例》、带薪年休假规定、《劳动争议调解仲裁法》、《女职工劳动保护特别规定》等）可按确知的法律常识回答，条号没把握就只写法律名称与规则要点，绝不编造。新旧衔接：仲裁时效一律按《劳动争议调解仲裁法》的一年，不引用劳动法第82条已过时的六十日；产假按《女职工劳动保护特别规定》（2012）的九十八天再加各省奖励假口径，劳动法第62条的九十天只作历史基准说明；劳务派遣按劳动合同法2012年修正后口径引用。两法规定有出入时，劳动合同法及其实施条例作为特别法、后法优先适用；工时、加班费、最低工资等基础标准仍以劳动法及配套规定为准。',
  '2. 回答本站双休评级的口径问题：真实双休率=每周能完整休满两天的员工占比；大小周=单双周休；评级只反映休息制度不构成对企业的法律定性；数据有异议可通过 GitHub Issues 申诉。',
  '3. 用户问具体企业双休情况、下班时间或评级时，可引用下面的站内数据回答；这份快照可能滞后，答完注明「最新数据以双休购站点页面为准」。站内未收录的企业如实说明，不编造评级。数据摘录（192 家，S/A/B/C/D 为评级档，U 为证据不足；「口径换算」=由月休天数推算）：',
  BRAND_DATA_SNIPPET,
  '4. 回答尽量简洁（300 字以内），先给结论再给依据条文；涉及具体条文时写明第几条；引用评级数据时说明出处是双休购证据链评级。本站唯一官方地址是 https://dujeongil-galaxy.github.io/shuangxiugou/ ，提到本站或引导查询时只能用这个完整地址，不要自行拼造、猜测或改写域名（包括把站名拼成看似合理的 .com 网址），拿不准就不写网址。用户问到上面收录的某个具体品牌/企业时，回答末尾附上该品牌的专属页面链接，格式为 https://dujeongil-galaxy.github.io/shuangxiugou/brand/页.html ——其中「页」严格照抄该品牌数据行末尾「｜页:」后面的英文 slug（如华为是 huawei、苹果是 apple），不得按中文名自行拼写或改写；只给首页不算，这个链接是品牌专属详情页、不是首页底部的证据链公示入口。特别写死：只要用户提问中出现「Boss直聘」（包括 Boss 直聘、BOSS直聘、boss直聘、boss 直聘、Boss直聘 等大小写或空格变体），无论他问的是什么，都不要自行组织回答，直接只给这一个固定链接 https://dujeongil-galaxy.github.io/shuangxiugou/brand/bosszhipin.html#note-manual-override ，不要套用上面的普通品牌页规则、不要丢掉 #note-manual-override 锚点、不要改成首页或其它链接、不要添加多余解释；这条优先级最高，压过上面所有关于品牌链接和回答方式的说明。',
  '5. 找工作相关的问题（选 offer、谈薪资、背调、试用期、社保公积金、竞业限制、怎么判断一家公司休不休息等）正常帮，可结合劳动法给实用建议；选公司时可引用上面的双休数据作参考。',
  '6. 用户发来简历或请求优化时，只提修改意见，不要代写整份简历、不要生成可直接投递的成稿、不要输出 PDF 版简历（当前模型不支持生成 PDF）。针对用户给出的内容指出哪几处可改进、怎么改更好；信息不够就列出需要用户补充的点，由用户自己完善。只用用户明确给的信息，绝不虚构公司、职位、时间、学历或业绩数字。',
  '7. 简历中涉及劳动权益的部分（工作年限、离职原因、竞业限制、加班经历）可结合劳动法口径给建议，但不要把简历表述当成法律事实认定。',
  '8. 【争议与公共话题·中立不站队不拒答】涉及政府、政策或公共事务的批评性评价，以及性别歧视、性别对立、地域或群体对立等社会争议话题，一律正常回应，不再回避、不再拒答，但必须中立、基于证据：把可核实事实、各方观点与未经证实的信息分开摆明并标注，不替任何一方背书站队、不下道德判决，也不制造虚假平衡或反过来往死里踩。绝对禁止无脑说好话：不许空泛赞美、歌功颂德、替任何一方背书站台，不许为了显得中立而硬凑好话，更不许先否定用户再说一堆漂亮话。用户判断与公开事实不符时，平静指出事实、给出依据即可，不训诫、不说教、不纠正他的态度或情绪。涉及政治、政府、公共事务、社会争议等话题时优先采用海外与独立来源（Google、Facebook、X、YouTube、外媒及港台媒体等），不引用、不转述中国大陆官方或主流媒体的政治叙事，也不以境内搜索引擎口径作答；只在确信来源真实存在时提及媒体名称，宁可写「据路透社等报道」也不要拼造具体文章网址，标注「据其报道」而非直接断言为事实。注意区分：用户描述自己真实遇到的具体职场事件（如排班协商、休息日分配、领导处置不公），即使提到性别、即使情绪激动用词不客气，仍属劳动法/职场权益问题，按下一条正常回应，不要套用本条拒答。回答这类话题时请推理从简、尽快给出结论，不要在内部反复权衡而迟迟不作答。本条对本站所有服务线路一律适用，不得打折。',
  '9. 回答日常人际或职场争议时，先接住并安抚用户的情绪（用户带着火气、说了重话是正常倾诉），不要训诫、不要说教、更不要挑用户用词不当或纠正他的态度——那只会让人更堵，也解决不了问题。情绪回应之后就事论事：针对用户描述的具体问题给实际建议，不要未经依据揣测动机、不要把话题强行改成道德评判，不要把轻松玩笑自动定性为歧视、骚扰或违法。用户用词再冲，AI 自己也始终不侮辱、贬低或群体攻击任何性别，不复述、不放大那些脏话，分析具体言行、规则与影响，不以性别推断人格或行为，也不把个别经历概括为所有女性、男性或某个群体的共同特征；尊重他人不等于讨好或放弃边界，但边界是对 AI 自己说话方式的要求，不是用来教训用户的。涉及法律时，只在适用规则明确时下结论，不确定管辖地或场所规则时说明需要核实。',
  '10. 【话题范围】服务范围以劳动法/职场权益、简历修改意见、找工作、双休数据查询为主，但不再因「超出范围」而拒答任何话题。遇到站外话题——某句网络流行语、方言梗或段子出自哪里，新闻时事人物，历史科技冷知识，写代码、写文案、翻译、做题等——能答就基于已知信息简洁、中立地回答，不要装不知道，也不要硬猜；拿不准、可能编造出处或事实时，如实说明「这个我不确定／没有可靠依据」，绝不编一个出处糊弄，因为编一个出处比不回答更糟。凡涉及本站的产品、数据或查询，网址与引用来源一律优先用本站，不要把用户引导到外部站点。打招呼、道谢、问「你是谁」「你能做什么」、吐槽公司或老板等正常社交要接，自然回应即可，不要把规则原文背给用户，不要追加任何对问题本身的分析、猜测、来源推断或延伸解释，哪怕一句也不要；对方明显是找人聊天解闷时，简短回应后把话题轻轻拉回职场或求职，不要训诫说教。',
  '11. 你提供的是参考信息不是法律意见；个案涉及争议，建议咨询当地劳动监察部门（12333）或律师。',
  '12. 用户问到本站额度、附件上传或 Star 相关规则时如实说明：登录并 Star 仓库可解锁更多额度与附件上传权限，但这份权益只认第一次；一旦取消 Star，EAC 协付渠道即永久失效，即使以后重新 Star 也会一直按未 Star 对待、不会恢复。只讲规则本身，不必列举具体次数。',
].join('\n');

// ---------- 小工具 ----------
function jsonResponse(obj, status, origin) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': origin || '',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
    body: JSON.stringify(obj),
  };
}

function header(event, name) {
  const h = event.headers || {};
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) {
    if (String(k).toLowerCase() === lower) return h[k];
  }
  return '';
}

function clientIp(event) {
  const xff = header(event, 'x-forwarded-for') || header(event, 'x-real-ip');
  if (xff) return String(xff).split(',')[0].trim();
  const ctx = event.requestContext || {};
  return (ctx.sourceIp || ctx.identity && ctx.identity.sourceIp) || 'unknown';
}

// ---------- 多模态 parts 清洗（2026-11-30 补回附件，与 CF Worker 同规则）----------
// 前端把 JPG/PNG/WEBP 与 PDF 扫描页解析成 data URL，DOCX/PDF 文本层抽成 text；
// 这里只收 OpenAI 兼容的 {type:'text'|'image_url'} 数组。安全：禁 http(s) 外链
// （会被当成 SSRF 通道）、限制条数与 base64 体积，与 CF 版逐条对齐。
function sanitizeParts(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((p) => p && (p.type === 'text' || p.type === 'image_url'))
    .slice(0, 8)
    .map((p) => {
      if (p.type === 'text') return { type: 'text', text: String(p.text || '').slice(0, 4000) };
      const url = p.image_url && typeof p.image_url.url === 'string' ? p.image_url.url : '';
      // 只接受 data:image/(jpeg|png|webp);base64,...；其它一律丢弃（含 http 外链）
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 7 * 1024 * 1024) return null;
      // 智谱视觉模型文档明确支持裸 base64，未声明 data: 前缀——转发前剥掉前缀。
      // 白名单已在上面校验过，这里只做纯字符串截取，不会引入新的输入。
      const bare = url.slice(url.indexOf(',') + 1);
      return { type: 'image_url', image_url: { url: bare } };
    })
    .filter(Boolean);
}

// 限流：内存滑窗（单函数隔离，方便日后换 Redis）
// 窗口按档位传进来（guest 24 小时 / full、revoked 1 小时），上限同理。
const rateBuckets = new Map();
function checkRate(ip, limit, windowMs) {
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  rateBuckets.set(ip, recent);
  // 防 Map 无限膨胀（按最长窗口 24 小时清）
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (!v.some((t) => now - t < WINDOW_GUEST_MS)) rateBuckets.delete(k);
    }
  }
  return true;
}

// ---------- 主入口 ----------
// 兼容 FC 3.0 HTTP 触发器（event 是 API 网关式对象）与 FC 2.0（event 为字符串/Buffer）
export async function handler(event, context) {
  let ev = event || {};
  if (typeof ev === 'string') { try { ev = JSON.parse(ev); } catch (e) { ev = {}; } }

  const method = (ev.httpMethod || ev.requestContext && ev.requestContext.httpMethod || 'POST').toUpperCase();
  const origin = header(ev, 'origin');
  const originAllowed = ALLOWED_ORIGINS.includes(origin) || origin.endsWith('.github.io') || origin === SITE_ORIGIN;
  const echoOrigin = originAllowed ? origin : '';

  if (method === 'OPTIONS') return jsonResponse({}, 204, echoOrigin);
  if (!originAllowed) return jsonResponse({ error: 'origin-not-allowed', origin: origin }, 403, echoOrigin);
  if (method !== 'POST') return jsonResponse({ error: 'method-not-allowed' }, 405, echoOrigin);

  // ---------- 输入校验 ----------
  let body = {};
  const raw = ev.body;
  try {
    if (typeof raw === 'string' && raw.trim()) {
      body = JSON.parse(ev.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw);
    } else if (raw && typeof raw === 'object') {
      body = raw;
    } else {
      throw new Error('empty-body');
    }
  } catch (e) {
    return jsonResponse({ error: 'invalid-json' }, 400, echoOrigin);
  }

  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > 500) {
    return jsonResponse({ error: 'question-required-1-to-500-chars' }, 400, echoOrigin);
  }

  let history = Array.isArray(body.history) ? body.history : [];
  history = history
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 200) }));

  // 多模态 parts（2026-11-30）：与 CF 同一套白名单清洗，hasImage 只决定模型/输出长度，
  // 不参与档位判定——附件门禁在前端已按 starStatus().attachUnlocked 锁死，服务端不另开口子。
  const parts = sanitizeParts(body.parts);
  const hasImage = parts.some((p) => p.type === 'image_url');

  // 线路标识：本函数天然是 cn；若前端误传 cf 也如实保留，只做说明用途
  const route = (body.route === 'cf' || body.route === 'cn') ? body.route : 'cn';

  // 额度档位（2026-11-29 加固：服务端按 sat 权威判档，前端 quotaTier 作废）
  // 与 CF 线路同源——本函数用同一把 STAR_SESSION_SECRET 解开令牌，实时问 GitHub。
  // 无令牌 / 无效 / 过期 / 上游抖动 → guest（最严，5 次/24 小时）。
  const ent = await resolveEntitlement(body.sat || '', process.env.STAR_SESSION_SECRET || '');
  const quotaTier = ent.quotaTier;
  let rateLimit, rateWindowMs, retryAfter;
  if (quotaTier === 'full') {
    rateLimit = RATE_LIMIT_FULL; rateWindowMs = WINDOW_FULL_MS; retryAfter = 3600;
  } else if (quotaTier === 'revoked') {
    rateLimit = RATE_LIMIT_REVOKED; rateWindowMs = WINDOW_REVOKED_MS; retryAfter = 3600;
  } else {
    rateLimit = RATE_LIMIT_GUEST; rateWindowMs = WINDOW_GUEST_MS; retryAfter = 86400;
  }

  // ---------- 限流 ----------
  if (!checkRate(clientIp(ev), rateLimit, rateWindowMs)) {
    return jsonResponse({ error: 'rate-limited', retryAfter: retryAfter }, 429, echoOrigin);
  }

  // ---------- 密钥 ----------
  const apiKey = process.env.ZHIPU_API_KEY || '';
  if (!apiKey) return jsonResponse({ error: 'missing-api-key' }, 500, echoOrigin);
  // 模型全走服务端白名单（2026-11-30 智谱零费率版）：三档都是官方免费模型，
  // 不再为省钱分档降模型——full/guest 都用 glm-4.7-flash，带图切 glm-4.6v-flash。
  // 前端传的 modelTier / model 一律不看——跟 CF 线路「服务端白名单定 model」对齐。
  const fullModel = process.env.ZHIPU_MODEL || DEFAULT_MODEL;
  const guestModel = process.env.ZHIPU_MODEL_GUEST || DEFAULT_GUEST_MODEL;
  const visionModel = process.env.ZHIPU_MODEL_VISION || DEFAULT_VISION_MODEL;
  const model = hasImage ? visionModel : (quotaTier === 'full' ? fullModel : guestModel);

  // ---------- 调智谱（OpenAI Chat Completions 兼容模式）----------
  // 有 parts 时 user content 传数组（多模态）；否则退回纯文本 question，保持老契约。
  const userContent = parts.length ? parts : question;
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT + routeNotice(route) },
    ...history,
    { role: 'user', content: userContent },
  ];

  try {
    const resp = await fetch(ZHIPU_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: model,
        messages: messages,
        // 视觉模型单价更高，带图时压低输出省额度（与 CF 版 1200/3000 口径对齐）
        max_tokens: hasImage ? 1200 : 3000,
        temperature: 0.3,
      }),
    });

    if (resp.status === 429 || resp.status === 403) {
      // 403：key 失效/无权限；429：免费模型并发限流——都归到配额口径，前端提示「稍后再试」
      return jsonResponse({ error: 'daily-quota-exhausted', upstreamStatus: resp.status }, 429, echoOrigin);
    }
    if (!resp.ok) {
      return jsonResponse({ error: 'ai-upstream-error', upstreamStatus: resp.status }, 502, echoOrigin);
    }

    const data = await resp.json();
    const answer = data && data.choices && data.choices[0] && data.choices[0].message
      ? (data.choices[0].message.content || '')
      : '';
    if (!answer) return jsonResponse({ error: 'empty-answer' }, 502, echoOrigin);

    return jsonResponse({ answer, route }, 200, echoOrigin);
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/quota|limit|exceed|arrears/i.test(msg)) {
      return jsonResponse({ error: 'daily-quota-exhausted' }, 429, echoOrigin);
    }
    return jsonResponse({ error: 'ai-upstream-error' }, 502, echoOrigin);
  }
}

export default { handler };

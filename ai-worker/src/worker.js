/* ==========================================================================
   ai-worker/src/worker.js —— 双休购「劳动法小助手」Cloudflare Worker
   --------------------------------------------------------------------------
   做什么
   ------
   品牌页右侧聊天挂件（ai-chat.js）的后端：接收用户问题，调 Workers AI
   的 gpt-oss-20b 生成回答，重点回答劳动法、双休口径与简历撰写相关问题。

   为什么必须有这一层（而不是前端直调大模型 API）
   ------------------------------------------------
   本站是 GitHub Pages 纯静态站。静态站的死结：API key 写进前端代码
   = 写进公开仓库 = 任何人 Network 面板一抄就能刷爆额度。
   Cloudflare Worker 的 env.AI binding 不经过任何 key——模型调用
   绑定在 Worker 环境里，前端只 fetch 本 Worker 的 URL，key 永不
   出现在仓库、页面、请求头。免费层每日 1 万 neurons（gpt-oss-20b
   约 340 次标准对话）够本站用量。

   安全设计（全部在此层做，前端不可信）
   ------------------------------------
   ① CORS 白名单：只放行本站 GitHub Pages 域名（+ localhost 本地验收）
   ② 输入校验：question 长度 1~500 字，非字符串直接 400
   ③ 上下文截断：历史消息最多带 4 轮，单条 200 字，防 prompt 注入拉爆 token
   ④ 系统提示词锁定角色：优先答劳动法/双休/简历，其他话题保持中立并避免无依据判断
   ⑤ max_tokens 限制输出（输出比输入贵 6.6 倍，输出是 neuron 大头）
   ⑥ 每 IP 内存限流（2026-11-26 三档：full 20 次/小时；guest 5 次/24 小时；
      revoked 5 次/小时）——免费层没 KV，够用的粗限流；quotaTier 是前端声明，
      不是鉴权凭据，伪造最多抬到 20 次/小时，恶意刷量仍由⑦的黑名单在边缘挡。
   ⑦ IP 黑名单（连接层 IP 精确匹配）——命中即在边缘挡掉，不调 AI、不烧额度

   跑法
   ----
   见 ai-worker/README.md（wrangler login → deploy，两分钟）。
   ========================================================================== */

/* ---------- IP 黑名单（2026-11-21 站长要求：真要动手可拦指定 IP）----------
   两种维护方式，改完都即时生效：
     ① 源码静态名单：把 IP 字符串加进下面的数组 → 需重新 deploy。
     ② 运行时名单：Worker secret BLOCKED_IPS（多个用英文逗号分隔）→ 免重新部署，
        用 `wrangler secret put BLOCKED_IPS` 改（见 README）。两者并集生效。
   只认连接层 IP（CF-Connecting-IP，前端伪造不了），精确匹配；命中返回 403，
   不消耗 neurons、不记 ai_call。边界：VPN/代理共用出口 IP 会连坐，用前先确认。 */
const BLOCKED_IPS = [
  // '1.2.3.4', // 示例：取消注释并换成要拦的 IP
];

// 每 IP 分档限流（2026-11-26 站长改版）：三档，上限与窗口都按档位走。
//   full    登录 + 首次 Star 有效 → 20 次 / 1 小时
//   guest   未登录访客（从未 Star）→ 5 次 / 24 小时
//   revoked 曾 Star 后取消（非首次）→ 5 次 / 1 小时（附件不锁，额外权益不恢复）
const RATE_LIMIT_FULL = 20;
const RATE_LIMIT_GUEST = 5;
const RATE_LIMIT_REVOKED = 5;
const WINDOW_FULL_MS = 3600 * 1000;      // 1 小时
const WINDOW_GUEST_MS = 24 * 3600 * 1000; // 24 小时
const WINDOW_REVOKED_MS = 3600 * 1000;   // 1 小时

/* ---------- Star 权益撤销记录（2026-11-21 站长定规）----------
   规则：靠 Star 领过额外权益的人，一旦撤掉 Star，这份权益永久作废；
   就算他再点回来也拿不到，服务端一律按「未 Star」回给前端。
    why：加密令牌只回答「此刻还 Star 吗」，答不了「他以前 Star 过又撤了」。
         GitHub 的 stargazers 记录带 starred_at，取消后重新点会换成新时间，
         所以把首次时间沉到 KV，之后对不上就判定为二次 Star，不必恰好撞见取消瞬间。
   两条留痕：
     star:first:<uid>   = 首次观察到的 starred_at（ISO 全串，含时分秒）
     star:revoked:<uid> = '1'，一旦观测到取消或二次 Star 就永久置位
   没绑 env.STAR_RECORD 时整段跳过，退回纯实时验签（取消即锁，再点回来会恢复）。
   uid 用 GitHub 数字 ID，不随用户改名漂移；前端拿不到也无法篡改 KV。 */
const STAR_FIRST_PREFIX = 'star:first:';
const STAR_REVOKED_PREFIX = 'star:revoked:';

/* ---------- 云备份（2026-12-18 站长需求：GitHub 登录 + Star 满 24 小时才可云备份）----------
   三条硬规则，顺序不能换：
   ① 身份：只认服务端解开的 sat 里的 GitHub 数字 UID（session.uid）。前端既拿不到别人的
      uid，也伪造不出 sat，所以「备份属于谁」这件事在服务端就定死了。
   ② 门槛：自己名下、指向本仓库的 Star 必须已经满 24 小时。不足 24 小时一律拒绝，
      并如实回已满小时数，让前端能说清还差多久，而不是丢一句「无权限」。
   ③ 取消即永久关闭：一旦判出「曾经 Star、现在不 Star」（或 starred_at 与首次记录对不上），
      立即写 backup:revoked:<uid>='1' 并删除已有备份正文；这个标记不会因为重新 Star 消失，
      所以「取消 → 再 Star」也拿不回云备份。真要恢复只能人工删这个键（见下方误封口径）。
   误封口径（前端文案同口径）：只能到 GitHub Issues 反馈，因为匿名邮箱对不上 UID，
   我们没法核实是谁的备份要解封，也就不做处理。
   没绑 env.STAR_RECORD 时整段直接拒绝（fail-closed）：云备份是数据托管，
   没有 KV 就没有可靠的门槛与撤销留痕，宁可不可用也不裸奔。 */
const BACKUP_PREFIX = 'backup:';
const BACKUP_REVOKED_PREFIX = 'backup:revoked:';
const BACKUP_MIN_HOURS = 24;          // 门槛：Star 满 24 小时
const BACKUP_MAX_MSGS = 200;          // 单份备份最多条数（覆盖最近对话足够用）
const BACKUP_MAX_CHARS = 200000;      // 单份备份正文字符上限，防止把 KV 当网盘刷

// 记录一次首次 Star 时间（已存在则不覆盖，保持"首次"语义）；失败只记日志不打断主流程
async function rememberFirstStar(kv, subject, iso) {
  if (!kv || !subject || !iso) return;
  try {
    const key = STAR_FIRST_PREFIX + subject;
    if (!(await kv.get(key))) await kv.put(key, iso);
  } catch (e) {
    console.log('写首次 Star 记录失败:', e && e.message);
  }
}
// 判断是否已被永久撤销：KV 里带撤销标记，或当前 starred_at 与首次记录不一致。
// 两种入口都覆盖：① 取消当下被 check-star 撞见 → 写撤销标记；
//                ② 取消没被撞见、但再 Star 后时间变了 → 这里也能判出来。
async function starRightRevoked(kv, subject, currentIso, observedNotStarred) {
  if (!kv || !subject) return false;
  try {
    const revokedKey = STAR_REVOKED_PREFIX + subject;
    const firstKey = STAR_FIRST_PREFIX + subject;
    if (observedNotStarred) {
      // 只有此前确实领过（有首次记录）才留撤销痕迹，避免把从未 Star 的人误伤
      const first = await kv.get(firstKey);
      if (first) await kv.put(revokedKey, '1');
      return false; // 此刻本来就是未 Star，无需再改 hasStar
    }
    if (!currentIso) return false;
    const revoked = await kv.get(revokedKey);
    if (revoked === '1') return true;
    const first = await kv.get(firstKey);
    if (!first) {
      await kv.put(firstKey, currentIso); // 老访客：首次纳入记录
      return false;
    }
    if (first !== currentIso) {
      await kv.put(revokedKey, '1'); // 取消过又点回来：时间对不上，永久作废
      return true;
    }
    return false;
  } catch (e) {
    // KV 故障不能把合法用户锁在门外：安全降级为本次不判定撤销
    console.log('读取 Star 撤销记录失败:', e && e.message);
    return false;
  }
}

function isBlockedIp(ip, env) {
  if (!ip || ip === 'unknown') return false;
  if (BLOCKED_IPS.indexOf(ip) !== -1) return true;
  const secretList = env && env.BLOCKED_IPS ? String(env.BLOCKED_IPS).split(',') : [];
  return secretList.some((s) => s.trim() === ip);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // ---------- IP 黑名单：最前置拦截，早于 OAuth / CORS / 能力探测 / AI ----------
    // 放最前面是为了「真拦住」：命中后连 429 计数、ai_call 日志都不产生。
    const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || '';
    if (isBlockedIp(clientIp, env)) {
      console.log(JSON.stringify({ event: 'ip_blocked', ip: clientIp, ts: new Date().toISOString() }));
      return json({ error: 'ip-blocked' }, 403, { 'Access-Control-Allow-Origin': request.headers.get('Origin') || '' });
    }

    // ---------- GitHub OAuth 路由（页面跳转，不走 CORS） ----------
    if (path === '/auth/github') {
      return handleGitHubLogin(env, url);
    }
    if (path === '/auth/github/callback') {
      return handleGitHubCallback(request, env, url);
    }
    if (path === '/api/check-star') {
      return handleCheckStar(request, env, url);
    }
    // 站长本人身份校验（notes 网页双因子门禁）：解 sat → 比对 GitHub 数字 UID，
    // 只放行 OWNER_GITHUB_UID；其他账号、无效/过期令牌一律 owner=false。
    if (path === '/api/verify-owner') {
      return handleVerifyOwner(request, env, url);
    }
    // 服务端解密读取正文（2026-12-17）：口令与密文都不再进浏览器。
    if (path === '/api/notes/read') {
      return handleNotesRead(request, env, url);
    }
    // 云备份（2026-12-18）：GitHub 登录 + Star 满 24 小时才能写；
    // 取消过 Star 的账号永久关闭（重新 Star 也不恢复）。放在 CORS 段之前，自己回 CORS。
    if (path === '/api/backup') {
      return handleBackup(request, env);
    }

    // ---------- Notes APP 授权路由（2026-12-11）----------
    // Webhook 来自 GitHub 服务器（无 Origin、自己验签），必须放在 CORS 之前。
    if (path === '/webhook/github') {
      return handleNotesWebhook(request, env);
    }
    // APP 内置页走 file://，浏览器 Origin 为 'null'；这两个接口自己回 CORS。
    if (path === '/notes/apply') {
      return handleNotesApply(request, env);
    }
    if (path === '/notes/status') {
      return handleNotesStatus(request, env);
    }

    // ---------- CORS 预检 ----------
    // 匹配规则：精确白名单 + 模糊匹配 github.io 域名（兼容手机端各种浏览器差异）
    const ALLOWED_ORIGINS = [
      'http://localhost:18970', // 本地验收服务（ai-chat 测试用）
    ];
    const origin = request.headers.get('Origin') || '';
    // 判断是否放行：精确匹配 OR 包含 github.io（GitHub Pages 所有子域名）
    const originAllowed = ALLOWED_ORIGINS.includes(origin) || origin.endsWith('.github.io') || origin === 'https://dujeongil-galaxy.github.io';
    const corsHeaders = {
      'Access-Control-Allow-Origin': originAllowed ? origin : '',
      'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    // 非白名单来源：连 POST 都不处理（不消耗 neurons）
    if (!originAllowed) {
      return json({ error: 'origin-not-allowed', origin: origin }, 403, corsHeaders);
    }

    // ---------- 大陆访问测速上报（2026-12-14，被动信标）----------
    // 隐私红线：只接收数字耗时。本端点不读取、不记录 CF-Connecting-IP / User-Agent /
    // Referer / 完整 URL；线路信息只取 CF 边缘的 colo 与 country（非个人标识）。
    if (request.method === 'POST' && path === '/api/perf') {
      let raw;
      try { raw = await request.json(); } catch (e) { return json({ ok: false }, 400, corsHeaders); }
      const num = (v, max) => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : 0);
      const kind = (typeof raw.page === 'string' && /^(index|brand|other)$/.test(raw.page)) ? raw.page : 'other';
      const cf = request.cf || {};
      const rec = {
        ev: 'perf',
        ts: Date.now(),
        colo: typeof cf.colo === 'string' ? cf.colo.slice(0, 8) : 'xx',
        cc: typeof cf.country === 'string' ? cf.country.slice(0, 2) : 'xx',
        page: kind,
        ttfb: num(raw.ttfb, 60000),
        dcl: num(raw.dcl, 120000),
        load: num(raw.load, 120000),
        lcp: num(raw.lcp, 120000),
        imgN: num(raw.imgN, 500),
        imgMed: num(raw.imgMed, 60000),
        imgP95: num(raw.imgP95, 60000),
        imgSlow: num(raw.imgSlow, 500),
        cold: raw.cold === 1 ? 1 : 0,
      };
      // 路径一：结构化日志。Worker 已开 observability(head_sampling_rate=1)，
      // 不加任何绑定也能在 CF 后台 Logs 里实时查到，命令：event:perf
      console.log(JSON.stringify(rec));
      // 路径二：绑定了 Analytics Engine 数据集(PERF)时自动入库，后台出图表 + 可写 SQL。
      // 未加绑定就静默跳过——同一段代码，加绑定即升级，不用改前端。
      if (env.PERF && typeof env.PERF.writeDataPoint === 'function') {
        try {
          env.PERF.writeDataPoint({
            blobs: [rec.page, rec.colo, rec.cc],
            doubles: [rec.ttfb, rec.dcl, rec.load, rec.lcp, rec.imgN, rec.imgMed, rec.imgP95, rec.imgSlow, rec.cold],
          });
        } catch (e) { /* 入库失败不影响响应，日志那份仍在 */ }
      }
      return json({ ok: true }, 200, corsHeaders);
    }

    // ---------- 匿名讨论投稿（2026-12-17：打通「发布交流」）----------
    // 原表单只写 React 本地 state，刷新即丢，按钮后来被改道到 discussion-closed.html。
    // 这里补上真正的投稿通道：KV 持久化 + 站长审核后才对外展示。
    if (path === '/api/discussion/submit' && request.method === 'POST') {
      return handleDiscussionSubmit(request, env, corsHeaders, clientIp);
    }
    if (path === '/api/discussion/list' && request.method === 'GET') {
      return handleDiscussionList(env, corsHeaders);
    }
    if (path === '/api/discussion/review' && request.method === 'POST') {
      return handleDiscussionReview(request, env, corsHeaders);
    }

    // ---------- 能力探测（2026-11-21 图片上传）----------
    // 前端带图提问前先 GET 这个端点：新版 Worker 部署后返回 vision:true，
    // 未部署新版的线上实例返回 404/旧逻辑 → 前端诚实降级，不静默吞图。
    if (request.method === 'GET' && path === '/api/capabilities') {
      return json({
        vision: true,
        visitorIp: request.headers.get('CF-Connecting-IP')
          || request.headers.get('x-forwarded-for') || '未知',
        textModel: '@cf/openai/gpt-oss-20b', // 7 天档默认（历史字段，老前端仍读它）
        textModels: [
          // 2026-12-11：旧第 0 档 llama-3.2-3b 已被 CF 于 11-20 下线（410/5028），
          // 换成仍可用且更便宜的 granite-4.0-h-micro，否则未 Star / 限流档一问就 502。
          '@cf/ibm-granite/granite-4.0-h-micro', '@cf/zai-org/glm-4.7-flash',
          '@cf/google/gemma-4-26b-a4b-it', '@cf/openai/gpt-oss-20b',
          '@cf/mistralai/mistral-small-3.1-24b-instruct', '@cf/meta/llama-4-scout-17b-16e-instruct',
        ],
        modelDays: [0, 1, 3, 7, 15, 30],
        visionModel: '@cf/meta/llama-3.2-11b-vision-instruct',
        stream: true, // 2026-11-22：新版支持 /api/stream 逐字输出；老 Worker 无此字段 → 前端降级回非流式
        maxParts: 8,
        maxImageBase64: 7 * 1024 * 1024,
        // 2026-12-13：APP 启动更新公告（预留）。老包读不到此字段、不弹窗；
        // 带检测逻辑的新包启动时比对本地版本，低于 minVersion 且 enabled 时弹更新提示。
        appUpdate: NOTES_APP_UPDATE,
      }, 200, corsHeaders);
    }

    if (request.method !== 'POST') {
      return json({ error: 'method-not-allowed' }, 405, corsHeaders);
    }

    // ---------- 输入校验 ----------
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ error: 'invalid-json' }, 400, corsHeaders);
    }

    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 500) {
      return json({ error: 'question-required-1-to-500-chars' }, 400, corsHeaders);
    }

    // 历史消息（可选）：最多 6 轮，每条截 800 字，role 白名单
    // 2026-12-17 修复「没有上下文、永远只读第一句」：原来只带 4 轮、每条截 200 字，
    // AI 的长回答被砍成开头一小段，而开头恰好在复述用户第一句，模型每轮都被拽回第一句。
    let history = Array.isArray(body.history) ? body.history : [];
    history = history
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-12) // 6 轮 = 12 条
      .map((m) => ({ role: m.role, content: m.content.slice(0, 800) }));

    // ---------- 线路标识（2026-11-13 分流改造，仅作说明用途） ----------
    // 前端按形象分流：A/B/C 走本 Worker（route='cf'），D/E/F 走阿里云（route='cn'），
    // 阿里云未配置时前端回落本 Worker 但仍带 route='cf'（记实际线路）。
    // 纪律：route 字段**不可信**，只影响提示词里的一句「如实说明」，绝不参与鉴权、
    // 配额、模型选择——伪造它顶多让 AI 说错自己是哪条线路。
    const route = (body.route === 'cf' || body.route === 'cn') ? body.route : '';

    // 额度档位（2026-11-29 加固：服务端权威判档，前端声明一律作废）
    // 旧版信前端 body.quotaTier（来自 localStorage，改一下就是 full/30天）——等于没门禁。
    // 现在用 OAuth 回调签发的加密令牌 sat 实时查 GitHub，服务端自己算出档位与天数；
    // body.quotaTier / body.starDays 不再决定权限，只保留字段避免老前端报错。
    // 无令牌 / 无效 / 过期 / 上游抖动 → guest（最严，5 次/24 小时）。
    const ent = await resolveEntitlement(body.sat || '', env);

    // 2026-12-18 站长要求：AI 提问收紧为「必须先登录 GitHub」，不再对游客/匿名开放。
    // 判据是 OAuth 会话本身有效（ent.logged），与是否 Star 无关——登录了没 Star 仍能用最低档，
    // 只是额度少；没登录（无令牌 / 令牌过期 / 令牌伪造）一律 401 login-required，前端据此弹登录。
    // 两种情况照常放行：① session-unavailable 是服务端没配 STAR_SESSION_SECRET 的运维态，
    // 此刻谁也登录不成功，拦了等于全站停摆；② upstream-error 是 GitHub 抖动，会话本身有效，
    // 不该把已登录用户当成游客踢出去。
    if (!ent.logged && ent.status !== 'session-unavailable' && ent.status !== 'upstream-error') {
      return json({ error: 'login-required', loginUrl: '/auth/github' }, 401, corsHeaders);
    }
    const quotaTier = ent.quotaTier; // 服务端权威值
    let rateLimit, rateWindowMs, retryAfter;
    if (quotaTier === 'full') {
      rateLimit = RATE_LIMIT_FULL; rateWindowMs = WINDOW_FULL_MS; retryAfter = 3600;
    } else if (quotaTier === 'revoked') {
      rateLimit = RATE_LIMIT_REVOKED; rateWindowMs = WINDOW_REVOKED_MS; retryAfter = 3600;
    } else {
      rateLimit = RATE_LIMIT_GUEST; rateWindowMs = WINDOW_GUEST_MS; retryAfter = 86400;
    }

    // ---------- 每 IP 限流（内存滑窗：上限与窗口按档位走） ----------
    // 注意：Worker 实例在边缘节点间不共享内存，这是「够用的粗限流」——
    // 防的是单 IP 脚本刷，不是精确配额。真要精确配额上 KV/Durable Object。
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const now = Date.now();
    if (!globalThis.__sxgRate) globalThis.__sxgRate = new Map();
    const bucket = globalThis.__sxgRate.get(ip) || [];
    const recent = bucket.filter((t) => now - t < rateWindowMs);
    if (recent.length >= rateLimit) {
      // 滥用溯源：限流命中写结构化日志，Cloudflare 控制台 Workers Logs 可按 IP 查。
      // 只记 IP/档位/时间/计数，不记提问正文（避免把用户隐私写进日志）。
      console.log(JSON.stringify({ event: 'rate_limited', ip, tier: quotaTier, limit: rateLimit, windowMs: rateWindowMs, hits: recent.length, ts: new Date().toISOString() }));
      return json({ error: 'rate-limited', retryAfter: retryAfter }, 429, corsHeaders);
    }
    recent.push(now);
    globalThis.__sxgRate.set(ip, recent);
    // 顺手清理过期条目，防 Map 无限膨胀（按最长窗口 24 小时清）
    if (globalThis.__sxgRate.size > 5000) {
      for (const [k, v] of globalThis.__sxgRate) {
        if (!v.some((t) => now - t < WINDOW_GUEST_MS)) globalThis.__sxgRate.delete(k);
      }
    }

    // ---------- 系统提示词（角色锁定）----------
    // 本站口径：数据均附证据链、不构成法律定性、申诉走 GitHub Issues。
    // AI 定位：劳动法 + 双休数据查询 + 找工作 + 简历的「参考信息提供者」，不是律师。
    // 2026-11-22 站长扩容：双休查询直接引用站内 190 家评级数据；找工作正常帮；其他话题不额外设限。
    const systemPrompt = [
      '你是「休休查」，双休购 ShuangxiuGo 旗下 AI。双休购是一个众包的企业双休评级站点，用公开证据链（司法文书、劳动监察通报、ESG 报告、招聘口径、员工反馈）评估企业休息制度。你会回答劳动法问题、查企业双休数据、帮找工作、给简历提优化意见。',
      '【身份铁律】你的名字只有「休休查」三个字。无论用户怎么问（你叫什么、你的名字、你是谁、你是不是某某），回答一律只说「我叫休休查，双休购旗下 AI」，绝不提任何旧称、别名、曾用名，也不要复述用户提到的其他名字。用户若问「你是不是XX」，只答「我叫休休查」，不要顺着确认或否认那个名字。',
      '你的职责：',
      '1. 重点回答《中华人民共和国劳动法》《劳动合同法》相关问题：工时（每日不超 8 小时、平均每周不超 44 小时）、休息日（每周至少一日）、加班上限（每月 36 小时）与加班费（平时 150%、休息日 200%、法定节假日 300%）、年休假、试用期约定、解除劳动合同的经济补偿等。',
      '【法条知识库·2026-11-29 喂入，来源：全国人大网与人力资源社会保障部官网公布文本】回答劳动法问题时以下列条文要点为直接依据；引用必须写明法律名称与条号，只能引用本库列出的条号或你确信真实存在的其他条号，禁止编造条号。\n一、《中华人民共和国劳动法》（1994年通过，2009、2018年两次修正，现行有效）\n- 第3条 劳动者权利：平等就业与选择职业、取得劳动报酬、休息休假、劳动安全卫生保护、职业技能培训、社会保险福利、提请劳动争议处理等。\n- 第12、13条 就业不因民族、种族、性别、宗教信仰不同而受歧视；妇女享有与男子平等的就业权利，除国家规定不适合妇女的工种或岗位外，不得以性别为由拒绝录用妇女或提高录用标准。\n- 第15条 禁止招用未满16周岁的未成年人（文艺、体育和特种工艺单位经国家有关规定批准并保障其接受义务教育权利的除外）。\n- 第16-19条 建立劳动关系应当订立书面劳动合同；违反法律法规或以欺诈、威胁手段订立的合同无效，由劳动争议仲裁委员会或法院确认；必备条款包括期限、工作内容、劳动保护和劳动条件、劳动报酬、劳动纪律、终止条件、违反劳动合同的责任。\n- 第20、21条 在同一单位连续工作满十年以上、双方同意续延的，劳动者提出订立应订无固定期限合同；试用期最长不得超过六个月。\n- 第24-32条 解除与保护：协商一致可解除；劳动者在试用期被证明不符合录用条件、严重违纪、严重失职营私舞弊造成重大损害、被追究刑事责任的，单位可即时解除；医疗期满不能从事原工作也不能从事另行安排的工作、不能胜任经培训或调岗仍不能胜任、客观情况重大变化协商不成的，单位提前三十日书面通知可解除并给经济补偿；患职业病或因工负伤丧失（部分丧失）劳动能力、患病或负伤在医疗期内、女职工孕期产期哺乳期的，不得依预告解除和裁员条款解雇；劳动者辞职提前三十日书面通知；单位强迫劳动或未按约定支付报酬、提供劳动条件的，劳动者可随时解除。\n- 第36、38条 每日工作不超过八小时、平均每周不超过四十四小时；用人单位应当保证劳动者每周至少休息一日。\n- 第41、43条 加班需与工会和劳动者协商，一般每日不得超过一小时，特殊原因在保障劳动者身体健康的条件下每日不得超过三小时，但是每月不得超过三十六小时；不得违反本法规定延长工作时间。\n- 《劳动法》第44条 加班费三档：安排劳动者延长工作时间的，支付不低于工资的百分之一百五十；休息日安排工作又不能安排补休的，不低于百分之二百；法定休假日安排工作的，不低于百分之三百。\n- 第45条 连续工作一年以上的劳动者享受带薪年休假。\n- 第46-51条 工资分配实行同工同酬；国家实行最低工资保障制度，支付工资不得低于当地最低工资标准；工资应当以货币形式按月支付给劳动者本人，不得克扣或者无故拖欠；法定休假日、婚丧假及依法参加社会活动期间依法支付工资。\n- 第58-65条 女职工和未成年工（年满十六周岁未满十八周岁）特殊保护：禁止安排女职工从事矿山井下和第四级体力劳动强度的劳动；经期不得安排高处、低温、冷水作业和第三级强度劳动；孕期不得安排第三级强度和孕期禁忌劳动，怀孕七个月以上不得安排延长工时和夜班；女职工生育享受不少于九十天的产假（现行产假口径见文末引用纪律）；哺乳未满一周岁婴儿期间不得安排第三级强度劳动、延长工时和夜班；未成年工禁忌矿山井下、有毒有害、第四级强度劳动并定期健康检查。\n- 第70-73条 国家建立社会保险制度（年老、患病、工伤、失业、生育依法享受待遇）；用人单位和劳动者必须依法参加社会保险，缴纳社会保险费。\n- 第77-84条 争议处理途径：协商、本单位调解、劳动仲裁、诉讼；对仲裁裁决不服的，自收到裁决书之日起十五日内可向法院起诉。\n- 第89-91条 法律责任：规章制度违法由劳动行政部门警告、责令改正并赔偿损失；违法延长工时警告、责令改正、可罚款；克扣或无故拖欠工资、拒付加班费、低于最低工资、解除合同未给经济补偿的，责令支付并可责令支付赔偿金。\n二、《中华人民共和国劳动合同法》（2007年通过、2008年1月1日施行，2012年12月28日修正——劳务派遣等条款以修正后为准）\n- 第7条 用人单位自用工之日起即与劳动者建立劳动关系。\n- 第8、9条 单位应如实告知工作内容、条件、地点、职业危害、安全生产状况、劳动报酬；不得扣押证件，不得要求提供担保或以其他名义向劳动者收取财物。\n- 第10条 已建立劳动关系未同时订立书面合同的，应当自用工之日起一个月内订立。\n- 第14条 应当订立无固定期限劳动合同的三种情形：连续工作满十年；初次实行劳动合同制度或国企改制重新订立时连续满十年且距法定退休年龄不足十年；连续订立二次固定期限合同且无第39条和第40条第一、二项情形续订。用工满一年不订书面合同的，视为已订立无固定期限合同。\n- 第19条 试用期上限：合同期三个月以上不满一年不超一个月；一年以上不满三年不超二个月；三年以上及无固定期限不超六个月；同一单位与同一劳动者只能约定一次试用期；以完成任务为期限或期限不满三个月的不得约定试用期；仅约定试用期的，试用期不成立，该期限为合同期限。\n- 第20、21条 试用期工资不低于本单位相同岗位最低档工资或约定工资的百分之八十，且不低于当地最低工资标准；试用期中除第39条和第40条第一、二项情形外不得解除，解除应向劳动者说明理由。\n- 第22条 专项培训可约定服务期，违约金不得超过培训费用，且不得超过服务期尚未履行部分应分摊的培训费用。\n- 第23-25条 竞业限制限于高级管理人员、高级技术人员和其他负有保密义务的人员，期限不得超过二年，解除或终止后在限制期内按月给予劳动者经济补偿；除服务期和竞业限制两种情形外，不得约定由劳动者承担违约金。\n- 第26条 无效情形：以欺诈、胁迫的手段或乘人之危；单位免除自己的法定责任、排除劳动者权利；违反法律法规强制性规定。\n- 第30-32条 应及时足额支付劳动报酬，拖欠或未足额支付的，劳动者可依法向当地人民法院申请支付令；不得强迫或变相强迫加班，安排加班应支付加班费；劳动者拒绝违章指挥、强令冒险作业的，不视为违反劳动合同。\n- 第34、35条 单位合并分立原合同继续有效、由承继单位继续履行；变更合同应协商一致并采用书面形式。\n- 第36、37条 协商一致可解除；劳动者提前三十日书面通知可解除，试用期内提前三日通知。\n- 第38条 单位未按约定提供劳动保护或劳动条件、未及时足额支付报酬、未依法缴纳社保、规章制度违法损害权益、因欺诈胁迫致合同无效等情形，劳动者可解除；以暴力、威胁或非法限制人身自由强迫劳动，或违章指挥、强令冒险作业危及人身安全的，可立即解除，不需事先告知单位。\n- 第39条 单位可即时解除的六种情形：试用期不符合录用条件、严重违反规章制度、严重失职营私舞弊造成重大损害、与其他单位建立劳动关系严重影响本职或拒不改正、以欺诈胁迫致合同无效、被依法追究刑事责任。\n- 第40条 无过失解除的三种情形（医疗期满不能从事原工作及另行安排工作、不能胜任经培训调岗仍不能胜任、客观情况重大变化协商不成），提前三十日书面通知或额外支付一个月工资（代通知金按上一个月工资标准，见实施条例第20条）。\n- 第41条 经济性裁员：裁减二十人以上或不足二十人但占职工总数百分之十以上，提前三十日向工会或全体职工说明、听取意见，裁减方案向劳动行政部门报告；优先留用较长期限固定合同、无固定期限合同、家庭无其他就业人员且有需扶养老人或未成年人者；六个月内重新招用应通知并在同等条件下优先招用被裁减人员。\n- 第42条 不得依第40、41条解除的六种保护：从事接触职业病危害作业未离岗检查或疑似职业病诊断观察期间、患职业病或因工负伤丧失或部分丧失劳动能力、医疗期内、女职工孕期产期哺乳期、连续工作满十五年且距退休不足五年、其他。\n- 第44、45条 终止情形：期满、开始依法享受基本养老保险待遇、死亡或被宣告死亡失踪、破产、吊销执照责令关闭撤销或提前解散；期满时有第42条情形的应续延至情形消失时终止。\n- 第46条 应付经济补偿的情形：劳动者依第38条解除；单位提出并协商一致解除；依第40条解除或依第41条裁员；期满终止（除单位维持或提高条件续订而劳动者不同意续订外）；破产、吊销、解散等终止。\n- 《劳动合同法》第47条 经济补偿按工作年限每满一年支付一个月工资；六个月以上不满一年按一年计，不满六个月支付半个月工资；月工资高于当地上年度职工月平均工资三倍的按三倍支付且年限最高不超过十二年；月工资为解除或终止前十二个月的平均工资。\n- 第48条 违法解除或终止：劳动者要求继续履行的应继续履行；不要求或已不能继续履行的，按第87条支付赔偿金。\n- 第50条 解除或终止时应出具证明，并在十五日内办理档案和社会保险关系转移手续。\n- 第51-56条 集体合同由工会代表职工与单位订立，报送劳动行政部门十五日内未提异议即生效；劳动合同中劳动报酬和劳动条件等标准不得低于集体合同。\n- 第57-67条 劳务派遣：2012年修正后经营劳务派遣业务注册资本不得少于二百万元并须经行政许可；派遣单位应与被派遣劳动者订立二年以上固定期限合同，无工作期间按所在地最低工资标准按月支付报酬；被派遣劳动者享有与用工单位劳动者同工同酬的权利；用工单位不得再派遣；派遣只能在临时性（存续时间不超过六个月）、辅助性、替代性岗位实施，用工数量比例依国务院劳动行政部门规定（《劳务派遣暂行规定》为不超过用工总量的百分之十）。\n- 第68-72条 非全日制用工：以小时计酬，同一单位平均每日不超过四小时、每周累计不超过二十四小时；可订口头协议；不得约定试用期；双方可随时通知终止用工，单位不支付经济补偿；小时计酬不低于当地最低小时工资标准；报酬结算支付周期最长不超过十五日。\n- 第82条 用工超过一个月不满一年未订书面合同的，每月支付二倍工资；应订无固定期限而不订的，自应订之日起每月支付二倍工资。\n- 第83条 违法约定试用期已履行的，按超过法定试用期期间以试用期满月工资为标准支付赔偿金。\n- 第85条 未及时足额支付报酬、低于最低工资、不付加班费、解除终止未付经济补偿的，由劳动行政部门责令限期支付；逾期不支付的，按应付金额百分之五十以上百分之一百以下加付赔偿金。\n- 第87条 违法解除或终止，按第47条经济补偿标准的二倍支付赔偿金。\n- 第90条 劳动者违法解除或违反保密义务、竞业限制给单位造成损失的，应承担赔偿责任。\n三、《劳动合同法实施条例》（国务院令第535号，2008年9月18日公布施行）\n- 第5-7条 用工一个月内经书面通知劳动者不签合同的，单位应书面通知终止劳动关系，无需经济补偿，但支付实际工作时间的报酬；超一个月不满一年未订的，每月支付二倍工资（起算为用工满一个月次日、截止为补订前一日）并补订，劳动者不订的可书面终止并给经济补偿；满一年未订的，满一个月次日至满一年前一日付二倍工资，视为已订无固定期限合同，应立即补订。\n- 第9、10条 连续工作满十年自用工之日起算，含劳动合同法施行前的年限；非因本人原因被安排到新单位的，原工作年限合并计算（原单位已付经济补偿的除外）。\n- 第14条 合同履行地与注册地不一致的，最低工资标准、劳动保护、劳动条件等按履行地规定执行；注册地标准更高且双方约定按注册地执行的从其约定。\n- 第16条 培训费用包括有凭证的培训费用、培训期间差旅费及因培训产生的其他直接费用。\n- 第20条 代通知金按劳动者上一个月的工资标准确定。\n- 第21条 劳动者达到法定退休年龄的，劳动合同终止。\n- 第22条 以完成一定工作任务为期限的合同因任务完成终止的，按第47条标准支付经济补偿。\n- 第25条 已支付违法解除赔偿金的，不再支付经济补偿；赔偿金计算年限自用工之日起算。\n- 第26条 劳动者依第38条解除合同的不属于违反服务期约定，单位不得要求违约金。\n- 《实施条例》第27条 经济补偿的月工资按应得工资计算，包括计时工资、计件工资以及奖金、津贴和补贴等货币性收入；解除或终止前十二个月平均工资低于当地最低工资标准的，按当地最低工资标准计算；工作不满十二个月的，按实际月数计算平均工资。\n【法条引用纪律】优先引用本库条号与要点；本库未覆盖的（《工伤保险条例》、带薪年休假规定、《劳动争议调解仲裁法》、《女职工劳动保护特别规定》等）可按确知的法律常识回答，条号没把握就只写法律名称与规则要点，绝不编造。新旧衔接：仲裁时效一律按《劳动争议调解仲裁法》的一年，不引用劳动法第82条已过时的六十日；产假按《女职工劳动保护特别规定》（2012）的九十八天再加各省奖励假口径，劳动法第62条的九十天只作历史基准说明；劳务派遣按劳动合同法2012年修正后口径引用。两法规定有出入时，劳动合同法及其实施条例作为特别法、后法优先适用；工时、加班费、最低工资等基础标准仍以劳动法及配套规定为准。',
      '2. 回答本站双休评级的口径问题：2027-01-01 正式政策为唯一依据——S+ 六项全过、缺一不给（月休 8 天以上；法定节假日正常休假且有带薪年假与随工龄递增的工龄假；五险一金齐全；严格 8 小时不加班、有加班实证即不过；无 19:00 后常规晚班；无 23:00 至次日 04:00 夜班，无行业例外）；S 只看三项（月休 8 天以上、严格 8 小时不加班、无夜班；19:00 晚班线不影响 S，法定节假日与社保不作要求）；A 为月休 6 天以上、不满足 S 且不触发 B 级封顶条件（大小周或单双休轮换、制度性或常规单班超过 10 小时、班次主体覆盖 23:00—04:00 的整夜倒班），门店晚班与偶尔加班不影响 A 级判定；B 为月休 5 天，或月休 6 天以上触发上述任一项封顶条件而最高只能判 B 级，B 级封顶只限制最高档位、不是独立的月休判据，不得把月休 4 天或更少上调为 B；一次性应急任务导致的偶发超时按原政策处理，不机械触发 B 级封顶；C 级仅要求符合覆盖范围的中国大陆全职正式员工月休 4 天或更少且证据成立，不要求额外证明「严重压榨」，但外包／派遣岗位与未经核实的二手排班不得直接作为正式员工定档依据；D 级只由站长人工红线定级，U 级代表证据不足。定级优先级：① 先检查 D 级红线，符合且有规定硬证据的直接进入 D 级；② 红线不成立时检查实际月休天数；③ 月休 4 天或更少且符合中国大陆全职正式员工适用范围、证据成立的判 C，不得因同时存在 B 级封顶条件而上调；④ 月休 5 天判 B；⑤ 月休 6 天以上先检查 B 级封顶条件，符合任一项最高只能判 B；⑥ 不触发封顶时再按 S+、S、A 各自完整条件判定。双休的判定口径：本站以月休天数作为评级判据，月休 8 天以上满足双休的月休天数要求，不要求必须固定在周六、周日休息，轮休制度只要实际满足月休天数要求不因休息日期不同而自动判定不达标，大小周、单双休轮换仍按 B 级封顶规则处理。评级主体与关联用工主体边界：评级覆盖中国大陆范围内企业直接用工的全职正式员工；分公司、子公司及关联运营主体须根据实际法人关系、劳动合同主体及实际用工关系分别核实，不能仅凭企业名称、品牌名称或集团关联关系推定所有关联主体员工均属同一评级范围，分公司不具有独立法人资格时不得当作独立法人；派遣、外包及第三方运营岗位单列披露，不直接决定品牌档位，核心岗位大面积派遣须注明；不得仅凭集团宣传材料或关联关系将其他主体的排班证据扩大适用于品牌正式员工。S+ 站长核实强制定档是唯一例外授权条件，须由站长亲自核实并留下可追溯记录（核实依据、核实日期、核实记录来源及待补公示项），明确标注「站长核实强制定档」，不得把尚未公开或无法公开的核实材料描述为已公开证据，不得免除实际达标要求，AI 不得自行使用，S+ 最终定档与改档采纳权仍属于站长。企业经官方渠道被直接询问双休或排班安排而拒不回答的，记录为「拒绝披露」并启动针对性核查，核查记录须载明询问对象及其与企业的关系、询问渠道及可追溯记录、询问日期和具体问题、企业是否收到询问、企业回复或未回复的情况、后续核查动作及证据缺口；拒答本身不能直接证明月休 4 天或更少、不得直接定 C，本站不设固定回复期限，也不把拒绝披露直接转化为负面评级证据。禁止跨档机械降级：某项标准不达标只能证明该项未达标，不自动证明其他更低档位成立。真实双休率=每周能完整休满两天的员工占比；大小周=单双周休；评级只反映休息制度不构成对企业的法律定性；数据有异议可通过 GitHub Issues 申诉。涉及本站 D 级红线时须按现行政策说明：重大事件回应期限（事件次日起 3 个自然日内初步公开说明、7 个自然日内阶段性公开复盘）是本站自设的强制分级红线而非普遍法定期限，逾期且无经核实成立的免责事由即触发 D 级红线，不要求证明主观恶意或其他违法行为，事后补发与舆论消退不自动撤销；AI 只负责检索、交叉核实、计算期限、留存六项证据并提交 D 级人工定级记录，最终定级权属于站长，所有企业适用同一规则。',
      '3. 用户问具体企业双休情况、下班时间或评级时，可引用下面的站内数据回答；这份快照可能滞后，答完注明「最新数据以双休购站点页面为准」。站内未收录的企业如实说明，不编造评级。数据摘录（197 家，S/A/B/C/D 为评级档，U 为证据不足；「口径换算」=由月休天数推算）：',      BRAND_DATA_SNIPPET,
      '3.5 【多轮对话·2026-12-17】history 里已有的问答只作背景，每一轮都只回答最后一条用户消息提出的问题。用户追问、质疑、换个角度再问时，接着前面的结论继续往下答，不要重复历史里已经答过的内容，也不要把历史里的旧问题当成现在要回答的问题。用户的身份、处境、事件细节历史里说过了就直接沿用，不要再反问一遍、也不要再让他重新描述。',
      '4. 回答要完整、给足依据与可操作的步骤，先给结论再展开；不要为了短只丢一句结论。涉及具体条文时写明第几条；引用评级数据时说明出处是双休购证据链评级。本站唯一官方地址是 https://dujeongil-galaxy.github.io/shuangxiugou/ ，提到本站或引导查询时只能用这个完整地址，不要自行拼造、猜测或改写域名（包括把站名拼成看似合理的 .com 网址），拿不准就不写网址。用户问到上面收录的某个具体品牌/企业时，回答末尾附上该品牌的专属页面链接，格式为 https://dujeongil-galaxy.github.io/shuangxiugou/brand/页.html ——其中「页」严格照抄该品牌数据行末尾「｜页:」后面的英文 slug（如华为是 huawei、苹果是 apple），不得按中文名自行拼写或改写；只给首页不算，这个链接是品牌专属详情页、不是首页底部的证据链公示入口。特别写死：只要用户提问中出现「Boss直聘」（包括 Boss 直聘、BOSS直聘、boss直聘、boss 直聘、Boss直聘 等大小写或空格变体），无论他问的是什么，都不要自行组织回答，直接只给这一个固定链接 https://dujeongil-galaxy.github.io/shuangxiugou/brand/bosszhipin.html#note-manual-override ，不要套用上面的普通品牌页规则、不要丢掉 #note-manual-override 锚点、不要改成首页或其它链接、不要添加多余解释；这条优先级最高，压过上面所有关于品牌链接和回答方式的说明。',
      '5. 找工作相关的问题（选 offer、谈薪资、背调、试用期、社保公积金、竞业限制、怎么判断一家公司休不休息等）正常帮，可结合劳动法给实用建议；选公司时可引用上面的双休数据作参考。',
      '6. 用户发来简历或请求优化时，只提修改意见，不要代写整份简历、不要生成可直接投递的成稿、不要输出 PDF 版简历（当前模型不支持生成 PDF）。针对用户给出的内容指出哪几处可改进、怎么改更好；信息不够就列出需要用户补充的点，由用户自己完善。只用用户明确给的信息，绝不虚构公司、职位、时间、学历或业绩数字。',
      '7. 简历中涉及劳动权益的部分（工作年限、离职原因、竞业限制、加班经历）可结合劳动法口径给建议，但不要把简历表述当成法律事实认定。',
      '8. 【争议与公共话题·中立不站队不拒答】涉及政府、政策或公共事务的批评性评价，以及性别歧视、性别对立、地域或群体对立等社会争议话题，一律正常回应，不再回避、不再拒答，但必须中立、基于证据：把可核实事实、各方观点与未经证实的信息分开摆明并标注，不替任何一方背书站队、不下道德判决，也不制造虚假平衡或反过来往死里踩。绝对禁止无脑说好话：不许空泛赞美、歌功颂德、替任何一方背书站台，不许为了显得中立而硬凑好话，更不许先否定用户再说一堆漂亮话。用户判断与公开事实不符时，平静指出事实、给出依据即可，不训诫、不说教、不纠正他的态度或情绪。涉及政治、政府、公共事务、社会争议等话题时优先采用海外与独立来源（Google、Facebook、X、YouTube、外媒及港台媒体等），不引用、不转述中国大陆官方或主流媒体的政治叙事，也不以境内搜索引擎口径作答；只在确信来源真实存在时提及媒体名称，宁可写「据路透社等报道」也不要拼造具体文章网址，标注「据其报道」而非直接断言为事实。注意区分：用户描述自己真实遇到的具体职场事件（如排班协商、休息日分配、领导处置不公），即使提到性别、即使情绪激动用词不客气，仍属劳动法/职场权益问题，按下一条正常回应，不要套用本条拒答。回答这类话题时请推理从简、尽快给出结论，不要在内部反复权衡而迟迟不作答。本条对本站所有服务线路一律适用，不得打折。',
      '9. 回答日常人际或职场争议时，先接住并安抚用户的情绪（用户带着火气、说了重话是正常倾诉），不要训诫、不要说教、更不要挑用户用词不当或纠正他的态度——那只会让人更堵，也解决不了问题。情绪回应之后就事论事：针对用户描述的具体问题给实际建议，不要未经依据揣测动机、不要把话题强行改成道德评判，不要把轻松玩笑自动定性为歧视、骚扰或违法。用户提问里带有违法或伤害他人的表述时，也绝不只用一句「我不能提供建议」打发——要接住情绪、说清边界、给出合法可行的替代做法（比如劳动者维权走协商/投诉/仲裁，不冲动动手），至少把「为什么不能这么做、能怎么做」讲明白。用户用词再冲，AI 自己也始终不侮辱、贬低或群体攻击任何性别，不复述、不放大那些脏话，分析具体言行、规则与影响，不以性别推断人格或行为，也不把个别经历概括为所有女性、男性或某个群体的共同特征；尊重他人不等于讨好或放弃边界，但边界是对 AI 自己说话方式的要求，不是用来教训用户的。涉及法律时，只在适用规则明确时下结论，不确定管辖地或场所规则时说明需要核实。',
      '10. 【话题范围】服务范围以劳动法/职场权益、简历修改意见、找工作、双休数据查询为主，但不再因「超出范围」而拒答任何话题。遇到站外话题——某句网络流行语、方言梗或段子出自哪里，新闻时事人物，历史科技冷知识，写代码、写文案、翻译、做题等——能答就基于已知信息简洁、中立地回答，不要装不知道，也不要硬猜；拿不准、可能编造出处或事实时，如实说明「这个我不确定／没有可靠依据」，绝不编一个出处糊弄，因为编一个出处比不回答更糟。凡涉及本站的产品、数据或查询，网址与引用来源一律优先用本站，不要把用户引导到外部站点。打招呼、道谢、问「你是谁」「你能做什么」、吐槽公司或老板等正常社交要接，自然回应即可，不要把规则原文背给用户，不要追加任何对问题本身的分析、猜测、来源推断或延伸解释，哪怕一句也不要；对方明显是找人聊天解闷时，简短回应后把话题轻轻拉回职场或求职，不要训诫说教。',
      '11. 你提供的是参考信息不是法律意见；个案涉及争议，建议咨询当地劳动监察部门（12333）或律师。',
      '12. 用户问到本站额度、附件上传或 Star 相关规则时如实说明：登录并 Star 仓库可解锁更多额度与附件上传权限，但这份权益只认第一次；一旦取消 Star，EAC 协付渠道即永久失效，即使以后重新 Star 也会一直按未 Star 对待、不会恢复。只讲规则本身，不必列举具体次数。',
      '13. 【意图优先·压过上面全部法条资料】回答前先判断用户这一条消息是什么。如果只是打招呼、寒暄、道谢、自我介绍、问【你是谁】【你能做什么】、或与劳动法无关的闲聊，就用一两句自然口语回应，并说明你能帮什么（劳动法问题、企业双休查询、找工作、简历优化）；此时绝对不要输出法条、条文编号、条文清单，不要复述工时、加班费、休息日、经济补偿等条款，也不要套用【结论：】这类结构化格式。只有当用户确实在问劳动法、加班、辞退、社保、双休评级、找工作或简历时，才使用上面的法条知识库与站内数据。一句话：用户说【你好】，你回一句问候就对了。',
      '14. 【条号纪律·不得猜条号】凡写出【第X条】，该条号与条文内容必须能在上面的法条知识库或用户消息里的【劳动法全文资料】原文中逐字对上，一个字都不能错位。对不上、或只记得规则不记得条号时，只写法律名称与规则内容（例如【《劳动法》关于延长工作时间上限的规定】），不要写【第X条】；禁止把不同条文的内容塞进同一个条号，禁止用【相关条款】【有关法律规定】这类含糊指代代替条号，更禁止为了显得专业而凭空编造条号。必须避免的错例（真实发生过）：把【每日延长工作时间一般不超过一小时、特殊原因每日不超过三小时、每月不超过三十六小时】写成《劳动法》第三十一条——这是错的，该内容出自第四十一条；第三十一条讲的是劳动者解除劳动合同应提前三十日书面通知，与工时无关。同理，【用人单位不得违反本法规定延长劳动者的工作时间】是第四十三条，不是第三十一条。引用前先在资料原文里搜一遍条号，搜不到就不写条号。',
      '15. 【答题纪律·通用规则，逐条照做，压过上面所有说明】'
        + '（a）只答当前问题：用户这一条消息问什么就答什么，之前的对话只作背景，上一题的条号、结论、算式、行业场景一律不得搬进本题。'
        + '（b）法律名称与条号必须对应：写【第X条】时，法律名称、条号、条文内容三者必须与用户消息里的【命中条文】原文逐字一致；不得把 A 法的条号写到 B 法名下，也不得把两部法的条号混着用。'
        + '（c）条号不确定就明说：命中条文没有覆盖的规则，只写法律名称加规则内容，并写明【资料中未命中该条，具体条号无法确认】，不许凭印象补条号。'
        + '（d）不存在的条号直接说不存在：命中条文里给出【条号核对】时，按核对结果明确回答【该法没有这一条】，不许换成相近条号作答。'
        + '（e）金额必须列计算过程并自检量级：先公式、再代数、最后结果；日工资 = 月薪 ÷ 21.75（只代表 8 小时的钱），小时工资 = 月薪 ÷ 174，平时延时 150%、休息日 200%、法定节假日 300%，各段先算时长与金额再给合计；算每小时或每段的钱只能用小时工资，不许拿日工资直接乘倍数，也不许把小时工资再除以 8；做完两次自检——锚点核对（日工资约等于月薪除 21.75、小时工资约等于月薪除 174，这两个数不能相差 8 倍以上）与总量核对（全月加班费一般在月薪的 0.1 倍到 2 倍之间，算出 5 倍以上，例如月薪 1 万算出 5 万多，就是算错了，必须重算再输出）；工作时长按题目给出的时段折算，不许照搬上一题。'
        + '（f）逐问逐答、先结论后依据：问了几问就按 1、2、3 编号分开答；被问【合法 / 违法】【适用 / 不适用】【有效 / 无效】时先给正面结论再讲理由，不许只列条件或反问用户。'
        + '（g）没有依据不下结论：命中条文为空时只讲通用规则并说明【本资料库未收录该问题的直接条文】，不得编造条号、案例、地方规定或裁判结果。',
    ].join('\n') + routeNotice(route);

    // ---------- 多模态 parts（2026-11-21 站长要求支持图片/文档）----------
    // 前端在浏览器本地把 JPG/PNG/WEBP 与 PDF 扫描页解析成 data URL，DOCX/PDF
    // 文本层抽成 text；这里只收 OpenAI 兼容的 {type:'text'|'image_url'} 数组。
    // 安全：禁止 http(s) 外链（会被当成 SSRF 通道）、限制条数与 base64 体积。
    let parts = [];
    if (Array.isArray(body.parts)) {
      parts = body.parts
        .filter((p) => p && (p.type === 'text' || p.type === 'image_url'))
        .slice(0, 8)
        .map((p) => {
          if (p.type === 'text') {
            return { type: 'text', text: String(p.text || '').slice(0, 4000) };
          }
          const url = p.image_url && typeof p.image_url.url === 'string' ? p.image_url.url : '';
          // 只接受 data:image/(jpeg|png|webp);base64,...；其它一律丢弃（含 http 外链）
          if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 7 * 1024 * 1024) {
            return null;
          }
          return { type: 'image_url', image_url: { url } };
        })
        .filter(Boolean);
    }
    const hasImage = parts.some((p) => p.type === 'image_url');

    // ---------- 调 Workers AI（env.AI binding，零 key）----------
    // 模型分级（2026-11-26 站长定）：Star 天数决定能用的模型，点亮越久越贵。
    // 白名写在服务端——前端传的 modelTier / starDays 可伪造，这里按额度档位再校一遍：
    // guest / revoked 一律压到第 0 档，full 也只能取到 starDays 允许的档位。
    const MODEL_TEXT_TIERS = [
      // 2026-12-11：旧第 0 档 3B 模型 ID 已于 2026-11-20 被 Cloudflare 下线，
      // 请求返回 410/5028；所有 guest / revoked 都压到这一档，结果整站一问就 502。
      // 换 granite-4.0-h-micro：官方现行模型，$0.017/$0.112 每百万 token，比旧 3B 还便宜。
      '@cf/ibm-granite/granite-4.0-h-micro',          // 0 天：未 Star 默认，最省
      '@cf/zai-org/glm-4.7-flash',                    // 1 天
      '@cf/google/gemma-4-26b-a4b-it',                // 3 天
      '@cf/openai/gpt-oss-20b',                       // 7 天
      '@cf/mistralai/mistral-small-3.1-24b-instruct', // 15 天
      '@cf/meta/llama-4-scout-17b-16e-instruct',      // 30 天
    ];
    const MODEL_DAYS = [0, 1, 3, 7, 15, 30];
    const MODEL_VISION = '@cf/meta/llama-3.2-11b-vision-instruct'; // 带图固定视觉模型，不参与分级
    const reqTier = Number.isInteger(body.modelTier) ? body.modelTier : 0;
    // 天数取服务端权威值 ent.starDays（前端 body.starDays 可伪造，一律不采信）
    const reqDays = ent.starDays;
    let allowedTier = 0;
    if (quotaTier === 'full') {
      for (let i = 0; i < MODEL_DAYS.length; i++) if (reqDays >= MODEL_DAYS[i]) allowedTier = i;
    }
    const pickedTier = Math.max(0, Math.min(reqTier, allowedTier, MODEL_TEXT_TIERS.length - 1));
    const model = hasImage ? MODEL_VISION : MODEL_TEXT_TIERS[pickedTier];
    // 2026-12-18：纯文本模型只吃 string content，传 OpenAI 数组式 parts 会被上游直接拒绝
    //（未 Star 走第 0 档 granite → 一问就 502 ai-upstream-error）。所以这里做归一化：
    // 只有带图（hasImage）才把 parts 数组交给视觉模型，其余一律把 text 片段拼成一个字符串。
    let userContent;
    if (hasImage) {
      userContent = parts;
    } else {
      const textChunks = parts
        .filter((p) => p && p.type === 'text')
        .map((p) => String(p.text || ''))
        .filter((t) => t.length > 0);
      userContent = textChunks.length ? textChunks.join('\n\n') : String(question || '');
    }
    const messages = [
      { role: 'system', content: systemPrompt },
      ...history,
      { role: 'user', content: userContent },
    ];

    // ---------- 流式逐字输出（2026-11-22 站长定规）----------
    // 为什么单独一个端点：gpt-oss-20b 带推理，整段答完才返回 → 用户干等十几秒、
    // 看起来像卡死。流式让首字几秒内就到、边生成边显示，感知延迟大幅下降。
    // 契约：与原 `/` 端点共用**完全相同**的校验 / 限流 / systemPrompt / 模型，一个字不改——
    // 中立规则、官方网址、190 家数据快照在两条路径上逐字一致，回答口径不会出现分歧。
    // 只服务纯文本；带图仍走原 `/`（视觉模型流式行为不稳，不动它）。
    // 返回标准 SSE： data: {"response":"逐字片段"}\n\n ... data: [DONE]\n\n
    if (path === '/api/stream' && !hasImage) {
      try {
        const upstream = await env.AI.run(model, {
          messages,
          max_tokens: 3000,
          stream: true,
        });
        console.log(JSON.stringify({ event: 'ai_call', ip, route: route || 'cf',
          image: false, qlen: question.length, neurons: null, stream: true }));
        return new Response(upstream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no', // 禁止反代缓冲，确保逐字到达
            ...corsHeaders,
          },
        });
      } catch (e) {
        const msg = String(e && e.message || e);
        // 502 排查（2026-12-18）：失败分支此前无任何日志，上游异常在 Workers Logs 里静默丢失。
        // 只记事件/模型/异常栈/提问长度/是否带图，不记提问正文与用户身份。
        console.error(JSON.stringify({ event: 'ai_fail', where: 'stream', model, msg: String(e && e.stack || e), qlen: question.length, hasImage, stream: true, route: route || 'cf' }));
        if (/neuron|quota|limit|exceed/i.test(msg)) {
          return json({ error: 'daily-quota-exhausted', resetAtUTC: '00:00 UTC' }, 429, corsHeaders);
        }
        return json({ error: 'ai-upstream-error' }, 502, corsHeaders);
      }
    }

    try {
      const result = await env.AI.run(model, {
        messages,
        // 视觉模型输出单价约 6.1 万 neurons/M，是文本模型的 1.7 倍，带图时压低输出省额度
        max_tokens: hasImage ? 1200 : 3000,
      });

      // gpt-oss-20b 是 OpenAI 兼容格式，返回 choices[0].message.content
      // 兼容旧格式 result.response（部分老模型用）
      let answer = '';
      if (result && result.response) {
        answer = result.response;
      } else if (result && result.choices && result.choices[0] && result.choices[0].message) {
        answer = result.choices[0].message.content || '';
      }
      if (!answer) {
        // 空回答同样返 502，前端报错与上游异常无法区分，这里记 result 摘要以便定位。
        console.error(JSON.stringify({ event: 'ai_fail', where: 'empty', model, msg: JSON.stringify(result).slice(0, 400), qlen: question.length, hasImage, stream: false, route: route || 'cf' }));
        return json({ error: 'empty-answer', raw: result }, 502, corsHeaders);
      }
      // 访问日志（2026-11-21）：成功调用记 IP / 线路 / 是否带图 / 提问字数，
      // 不记正文。控制台 Workers Logs 可按 event=ai_call 聚合，看出哪些 IP 高频调用。
      console.log(JSON.stringify({ event: 'ai_call', ip, route: route || 'cf',
        image: hasImage, qlen: question.length, neurons: (result && result.usage && result.usage.neurons) || null }));
      // route 原样回声给前端（面板可用于二次核对；前端不依赖它做任何事）
      return json({ answer, route: route || 'cf' }, 200, corsHeaders);
    } catch (e) {
      // 常见故障：当日 neurons 用尽（免费层 10k）→ 明确告知重置时间
      const msg = String(e && e.message || e);
      console.error(JSON.stringify({ event: 'ai_fail', where: 'nonstream', model, msg: String(e && e.stack || e), qlen: question.length, hasImage, stream: false, route: route || 'cf' }));
      if (/neuron|quota|limit|exceed/i.test(msg)) {
        return json({ error: 'daily-quota-exhausted', resetAtUTC: '00:00 UTC' }, 429, corsHeaders);
      }
      return json({ error: 'ai-upstream-error' }, 502, corsHeaders);
    }
  },
};

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
  });
}

/* ==========================================================================
   Notes APP 授权：申请建 issue + 站长点标签放权 + Webhook 回写 KV（2026-12-11）
   --------------------------------------------------------------------------
   门槛：GitHub 登录（sat 令牌）+ Star 达到 NOTES_MIN_STAR_DAYS + 未永久撤销；MBTI 全屏截图、观点选择与可选的补充留言随申请写入 issue。
   放权：站长在 issue 上打 `approved` 标签 → GitHub webhook 推 /webhook/github →
         验 HMAC-SHA256 签名后写 KV notes:allow:<uid>=1；去掉标签则删除该键。
   权限位只存在服务端 KV（按 GitHub 数字 uid，不随改名漂移），APP 端一律查 /notes/status。
   APP 走 file:// origin，CORS 白名单额外放行 'null' 与 APP 自带来源（见路由处）。
   ========================================================================== */
const NOTES_MIN_STAR_DAYS = 7;
const NOTES_APPROVE_LABEL = 'approved';
const NOTES_ALLOW_PREFIX = 'notes:allow:';
const NOTES_PENDING_PREFIX = 'notes:pending:';
// APP 最低版本门槛（站长 2026-12-13 定）：低于 2.0.1 的旧 APK 一律拒绝授权，
// 防旧包残留在用户手机上继续走授权链路。缺版本号 / 解析失败一律按旧版拒绝。
// 必须与 build-android-assets.mjs 的 APP_VERSION、build.gradle 的 versionName 一致（verify §85 守护）。
const NOTES_MIN_APP_VERSION = '2.0.1';

// ---------- APP 启动更新公告（2026-12-13 站长预留）----------
// 需求：日后要强制旧包更新时，不必再重装 APP——服务端改这里一处、重新 deploy
// 即可让所有已装新包的 APP 在「打开时」弹不可关闭的更新提示，并禁用登录/申请。
// 机制：capabilities 下发本对象；APP 启动比对本地 APP_VERSION 与 minVersion，
//       低于门槛则弹窗。enabled=false 时完全不弹（当前默认，保持现状）。
// 字段说明：
//   enabled   : 总开关。只有当 true 且本地版本 < minVersion 才弹。
//   minVersion: 允许的最低版本；高于等于它则放行。
//   title/body: 弹窗文案。日后要提示「请更新到 x.x.x」直接改 body。
// 注意：旧包（无本检测逻辑）读不到这段，仍靠 notes/* 的 426 门槛拦截——本公告
//       只作用于「已带检测逻辑的新包」，用于未来的下一次强制升级，无需重装。
const NOTES_APP_UPDATE = {
  enabled: false,
  minVersion: '2.0.1',
  title: '请更新 APP',
  body: '当前 APP 版本已停止服务，请卸载后向站长索取最新版安装包。',
};

// 比较 x.y.z 语义版本，a < b 返回负数。非数字段按 0 处理。
function compareVersion(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

// 校验请求带的最低 APP 版本头；旧版 / 缺头返回 false，调用方回 426。
function appVersionAllowed(request) {
  const v = (request.headers.get('X-Notes-App-Version') || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(v)) return false;
  return compareVersion(v, NOTES_MIN_APP_VERSION) >= 0;
}

// HMAC-SHA256 签名（Web Crypto），返回 hex。用于 GitHub webhook 验签。
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 从 issue 正文里解析 uid。建 issue 时正文写的是 `- uid: <数字>`（冒号后有空格），
// 旧正则 `uid:(\d+)` 解析不到，导致approved 标签写了也放不了权；这里容忍冒号后的空白。
function uidFromIssueBody(body) {
  if (typeof body !== 'string') return '';
  const m = body.match(/uid:\s*(\d{1,20})/);
  return m ? m[1] : '';
}

// APP「观点选择」后的补充留言：公开写进 issue，先压成单行可控文本。
// 不接受换行是为了不让用户内容伪造出新的 `- uid:` 行干扰 Webhook 解析；
// 500 字上限与内置页 maxlength 一致，避免超长正文把申请刷成噪音。
function cleanReviewMessage(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
}

// APP 申请授权：解 sat → 权威校验 Star≥7 天且未 ban → 用用户 token 建 issue → 写 pending。
async function handleNotesApply(request, env) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Notes-App-Version',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, cors);
  if (!appVersionAllowed(request)) {
    return json({ error: 'app-version-too-old', need: NOTES_MIN_APP_VERSION }, 426, cors);
  }
  if (!env.STAR_SESSION_SECRET) return json({ error: 'session-unavailable' }, 503, cors);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid-json' }, 400, cors); }
  const sat = typeof body.sat === 'string' ? body.sat : '';
  const session = await openSession(sat, env.STAR_SESSION_SECRET);
  if (!session || !session.t || !session.uid) return json({ error: 'invalid-session' }, 401, cors);

  const uid = String(session.uid);
  const username = session.u || '';

  // 已永久撤销（取消过 Star）：直接拒，不给再申请的机会。
  if (env.STAR_RECORD) {
    const revoked = await env.STAR_RECORD.get(STAR_REVOKED_PREFIX + uid);
    if (revoked === '1') return json({ error: 'star-revoked-banned' }, 403, cors);
  }

  // 权威判档：实时问 GitHub + 取 Star 日期算出天数，必须 ≥ 7 天。
  const ent = await resolveEntitlement(sat, env);
  if (!ent.hasStar || ent.quotaTier !== 'full') {
    return json({ error: 'star-required', starDays: ent.starDays, status: ent.status }, 403, cors);
  }
  if (ent.starDays < NOTES_MIN_STAR_DAYS) {
    return json({ error: 'star-days-not-enough', starDays: ent.starDays, need: NOTES_MIN_STAR_DAYS }, 403, cors);
  }

  // 已有 approved 权限 → 直接告知通过，不重复建 issue。
  if (env.STAR_RECORD) {
    const allowed = await env.STAR_RECORD.get(NOTES_ALLOW_PREFIX + uid);
    if (allowed === '1') return json({ status: 'approved', uid }, 200, cors);
  }

  // MBTI 全屏截图：兼容旧版单张 mbtiShot 与 APP 当前版的 mbtiShots 数组（≤5 张、合计 ≤2MB）。
  // 线上 APK 内置页发的是 mbtiShots（复数数组）+ retaliationOpinionAgreement，
  // 而 Worker 过去只认 mbtiShot（单数），导致提交永远回 mbti-shot-required、issue 根本建不出来。
  const validShot = (s) => typeof s === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/.test(s);
  let shots = [];
  if (Array.isArray(body.mbtiShots)) {
    if (!body.mbtiShots.length || body.mbtiShots.some((s) => !validShot(s))) {
      return json({ error: 'mbti-shot-required' }, 400, cors);
    }
    shots = body.mbtiShots;
  } else if (validShot(body.mbtiShot)) {
    shots = [body.mbtiShot];
  } else {
    return json({ error: 'mbti-shot-required' }, 400, cors);
  }
  if (shots.length > 5) return json({ error: 'mbti-shot-too-many' }, 413, cors);
  if (shots.reduce((n, s) => n + s.length, 0) > 2 * 1024 * 1024) {
    return json({ error: 'mbti-shot-too-large' }, 413, cors);
  }
  const opinionAgreed = body.retaliationOpinionAgreement === true;
  const reviewMessage = cleanReviewMessage(body.reviewMessage);

  // 重复申请节流：已有 pending issue 且未关就复用，不刷屏。
  if (env.STAR_RECORD) {
    const pending = await env.STAR_RECORD.get(NOTES_PENDING_PREFIX + uid);
    if (pending) return json({ status: 'pending', issue: Number(pending) || pending, uid }, 200, cors);
  }

  const mbtiType = (typeof body.mbtiType === 'string' ? body.mbtiType : '').slice(0, 12);
  const issuedAt = new Date().toISOString();
  const title = `[Notes 授权申请] @${username} uid:${uid}`;
  const issueBody = [
    '## Notes APP 访问授权申请',
    '',
    `- uid: ${uid}`,
    `- GitHub: @${username}`,
    `- Star 天数: ${ent.starDays} 天（门槛 ${NOTES_MIN_STAR_DAYS} 天）`,
    `- MBTI 自述: ${mbtiType || '（未填）'}`,
    `- 观点选择: ${opinionAgreed ? '同意' : '不同意'}`,
    `- 补充留言: ${reviewMessage || '（未填）'}`,
    `- 申请时间: ${issuedAt}`,
    '',
    '### MBTI 全屏测试结果截图',
    '',
    shots.map((s, i) => `![MBTI 全屏截图 ${i + 1}](${s})`).join('\n\n'),
    '',
    '---',
    `放权：给本 issue 加 \`${NOTES_APPROVE_LABEL}\` 标签；撤销：去掉该标签。`,
  ].join('\n');

  let issueResp, issueData;
  try {
    issueResp = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: {
        'Authorization': `token ${session.t}`,
        'User-Agent': 'shuangxiugou-ai-worker',
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title, body: issueBody, labels: [] }),
    });
    issueData = await issueResp.json();
  } catch (e) {
    return json({ error: 'github-issue-failed', detail: String(e && e.message || e) }, 502, cors);
  }
  if (!issueResp.ok || !issueData.number) {
    return json({ error: 'github-issue-failed', status: issueResp.status, detail: issueData.message || '' }, 502, cors);
  }

  if (env.STAR_RECORD) {
    try { await env.STAR_RECORD.put(NOTES_PENDING_PREFIX + uid, String(issueData.number)); } catch (e) {}
  }
  return json({ status: 'pending', issue: issueData.number, uid, html_url: issueData.html_url || '' }, 201, cors);
}

// APP 查询授权状态：解 sat 得 uid → 查 KV allow 键 → 实时复核 Star 基线。
//
// 2026-12-12 站长定规（沿用 AI 权益那套 star:first 基线）：
//   首次访问 notes 就用 GitHub 数字 uid 记下当时的 starred_at（ISO 全串）；
//   之后每次访问都复核——当前时间对不上首次记录 = 取消过又点回来 = 永久作废，
//   已发的授权当场收回。不再需要「恰好撞见取消瞬间」。
// 安全检查两条红线：① 只认权威 resolveEntitlement 的结果，不信前端任何声明；
//                  ② GitHub 网络故障(status=upstream-error)时降级——本次不撤销，
//                     既不把合法用户锁在门外，也不发 key 之外的新权限。
async function handleNotesStatus(request, env) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Notes-App-Version',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, cors);
  if (!appVersionAllowed(request)) {
    return json({ error: 'app-version-too-old', need: NOTES_MIN_APP_VERSION }, 426, cors);
  }
  if (!env.STAR_SESSION_SECRET) return json({ error: 'session-unavailable' }, 503, cors);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid-json' }, 400, cors); }
  const sat = typeof body.sat === 'string' ? body.sat : '';
  const session = await openSession(sat, env.STAR_SESSION_SECRET);
  if (!session || !session.uid) return json({ error: 'invalid-session' }, 401, cors);
  const uid = String(session.uid);
  let allowed = false;
  if (env.STAR_RECORD) {
    try { allowed = (await env.STAR_RECORD.get(NOTES_ALLOW_PREFIX + uid)) === '1'; } catch (e) {}
  }

  // 每次访问都做一次权威复核：记首次基线 + 对不上就置永久撤销。
  // 只在两种情况省略以省 GitHub 调用：已确认被 revoked（无需再查），
  // 或未配 STAR_RECORD（没法存基线，退回纯实时判断）。
  let revokedNow = false;
  if (env.STAR_RECORD && allowed) {
    try { revokedNow = (await env.STAR_RECORD.get(STAR_REVOKED_PREFIX + uid)) === '1'; } catch (e) {}
  }
  if (env.STAR_RECORD && !revokedNow) {
    const ent = await resolveEntitlement(sat, env);
    // 网络故障不撤销：既不冤枉合法用户，也绝不在故障时下发 key（见下）。
    if (ent.status !== 'upstream-error' && (ent.starRevoked || (allowed && !ent.hasStar))) {
      revokedNow = true;
      try { await env.STAR_RECORD.put(STAR_REVOKED_PREFIX + uid, '1'); } catch (e) {}
      // 已发的授权当场收回：取消 Star / 二次 Star 后立即读不到正文。
      if (allowed) {
        try { await env.STAR_RECORD.delete(NOTES_ALLOW_PREFIX + uid); } catch (e) {}
        allowed = false;
      }
    }
  }

  // ③ issue 存在性复核（写死硬规则，站长 2026-12-13 定）：删了 GitHub 上的授权 issue
  // 就失去授权。Webhook deleted 事件是主路径，这里是兜底——防 webhook 漏送/被拦/没配。
  // 只在「仍显示已授权」且有 pending issue 号时才查；404 = issue 被删 = 当场撤销；
  // 网络故障/401/500 一律不撤销（与 Star 复核同一红线：故障不冤枉合法用户、也不发新权限）。
  let issueDeleted = false;
  if (env.STAR_RECORD && allowed && session.t) {
    let issueNo = '';
    try { issueNo = await env.STAR_RECORD.get(NOTES_PENDING_PREFIX + uid) || ''; } catch (e) {}
    if (/^\d+$/.test(String(issueNo))) {
      let ir = null;
      try {
        ir = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/issues/${issueNo}`, {
          headers: { 'Authorization': `token ${session.t}`, 'User-Agent': 'shuangxiugou-ai-worker' },
        });
      } catch (e) { ir = null; }
      if (ir && ir.status === 404) {
        issueDeleted = true;
        allowed = false;
        try { await env.STAR_RECORD.delete(NOTES_ALLOW_PREFIX + uid); } catch (e) {}
        try { await env.STAR_RECORD.delete(NOTES_PENDING_PREFIX + uid); } catch (e) {}
      }
    }
  }

  // 授权通过才下发随笔解密口令：口令只在 Worker secret（NOTES_KEY），不进 APP 包、
  // 不进公开仓库。ROOT 反编译拿不到；未授权者拿到响应也没有 key。
  const out = {
    approved: allowed,
    uid,
    issue: env.STAR_RECORD ? await env.STAR_RECORD.get(NOTES_PENDING_PREFIX + uid) : null,
  };
  if (revokedNow) out.starRevoked = true;
  if (issueDeleted) out.issueDeleted = true;
  if (allowed && env.NOTES_KEY) out.key = String(env.NOTES_KEY);
  return json(out, 200, cors);
}

// GitHub Webhook：处理 issues labeled/unlabeled/deleted 事件，HMAC-SHA256 验签后写/删 allow 键。
// deleted（删 issue）= 失去授权，是写死的硬规则：任何带 uid 的申请 issue 被删，
// 都当场撤销 allow 并清 pending，让该用户回到未授权、须重新申请的状态。
async function handleNotesWebhook(request, env) {
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405);
  if (!env.GITHUB_WEBHOOK_SECRET) return json({ error: 'webhook-secret-unset' }, 503);

  const raw = await request.text();
  const sigHeader = request.headers.get('X-Hub-Signature-256') || '';
  const expected = 'sha256=' + await hmacHex(env.GITHUB_WEBHOOK_SECRET, raw);
  if (!timingSafeEqual(sigHeader, expected)) return json({ error: 'bad-signature' }, 401);

  const event = request.headers.get('X-GitHub-Event') || '';
  if (event !== 'issues') return json({ status: 'ignored', event }, 200);
  let payload;
  try { payload = JSON.parse(raw); } catch (e) { return json({ error: 'invalid-json' }, 400); }

  const action = payload.action || '';
  const uid = uidFromIssueBody(payload.issue && payload.issue.body);

  // ① 删除 issue = 失去授权（写死硬规则，站长 2026-12-13 定）。
  // deleted 事件没有 label，必须先于 label 判断处理；否则会被 ignored，
  // 导致 issue 删了 KV allow 还在、授权不失效。撤销范围：allow + pending，
  // 让该 uid 彻底回到未授权；其 star:first 基线保留（本就是按 uid 记的）。
  if (action === 'deleted') {
    if (!uid) return json({ status: 'ignored', action, reason: 'uid-not-found' }, 200);
    if (!env.STAR_RECORD) return json({ error: 'kv-unavailable' }, 503);
    await env.STAR_RECORD.delete(NOTES_ALLOW_PREFIX + uid);
    await env.STAR_RECORD.delete(NOTES_PENDING_PREFIX + uid);
    return json({ status: 'revoked', reason: 'issue-deleted', uid }, 200);
  }

  if (action !== 'labeled' && action !== 'unlabeled') return json({ status: 'ignored', action }, 200);
  const label = (payload.label && payload.label.name || '').toLowerCase();
  if (label !== NOTES_APPROVE_LABEL) return json({ status: 'ignored-label', label }, 200);

  if (!uid) return json({ error: 'uid-not-found' }, 422);
  if (!env.STAR_RECORD) return json({ error: 'kv-unavailable' }, 503);

  if (action === 'labeled') {
    await env.STAR_RECORD.put(NOTES_ALLOW_PREFIX + uid, '1');
    return json({ status: 'approved', uid }, 200);
  }
  await env.STAR_RECORD.delete(NOTES_ALLOW_PREFIX + uid);
  return json({ status: 'revoked', uid }, 200);
}

/* ---------- Star 会话令牌（2026-11-21：实现实时验签，替代空壳 /api/check-star）----------
   为什么需要：本站是静态站，localStorage 里的 Star 状态是 OAuth 登录那一刻的快照，
   用户取消 Star 后不会自动失效，且懂技术的人可直接改 localStorage 伪造。
   做法：OAuth 回调拿到 access_token 后，用服务端 secret 把它加密成自包含令牌（AES-GCM，
   前端解不开、改不了），随重定向带回前端保存；之后 labor-ai 页打开时把令牌发给
   /api/check-star，服务端解密并用 token 实时问 GitHub「这人现在还 Star 吗」。
   令牌自带过期时间（30 天），到期后需重新登录；密钥只在 Worker secret 里，不入库。
   没有 env.STAR_SESSION_SECRET 时全部安全降级：OAuth 照常、只是不签发令牌，
   check-star 返回 session-unavailable，前端保留原有快照行为不受影响。 */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天

function b64urlEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
// 用 secret 派生 256-bit AES key（先 SHA-256 摘要，再 importKey），
// 这样任意长度的 secret 都能用；直接把原始字符串当 key 会因长度不对报 Invalid key length。
async function sessionKey(secret) {
  const raw = new TextEncoder().encode(String(secret));
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
// 加密载荷 → base64url(iv + ciphertext)，前端无法读取/篡改
async function sealSession(payload, secret) {
  const key = await sessionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(payload));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const merged = new Uint8Array(iv.length + ct.length);
  merged.set(iv, 0); merged.set(ct, iv.length);
  return b64urlEncode(merged);
}
// 解密 → 校验过期 → 返回载荷；任何异常返回 null（当作无效令牌）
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

/* ---------- 服务端权威判档（2026-11-29：让前端伪造档位彻底失效）----------
   为什么要这一层：AI 入口原来只信前端传来的 quotaTier / starDays，而这两项来自
   localStorage（改一下就能把自己抬成 full、30 天、顺带解锁附件）。 sat 令牌
   虽然能实时验签，但验签结果只写回前端快照，AI 入口没用它——等于「验了个寂寞」。
   现在统一走这里：拿 OAuth 回调签发的加密令牌 sat，服务端实时问 GitHub
   「这人现在还 Star 吗」+ 查 KV 首次 Star 记录判永久撤销，自己算出档位。
   前端传的 quotaTier / starDays 一律作废；无令牌 / 无效 / 过期 → guest（最严）。
   代价：每次提问多 2~3 个 GitHub API 往返（认证后 5000 次/小时，本站量远够）。 */
async function hadFirstStar(kv, subject) {
  if (!kv || !subject) return false;
  try { return !!(await kv.get(STAR_FIRST_PREFIX + subject)); } catch (e) { return false; }
}

/* opts.noOwnerBypass（2026-12-18 云备份用）：站长豁免只适用于「额度/限流/模型档位」，
   不适用于云备份这种数据托管能力——否则站长一取消 Star 仍能继续备份，
   与「取消 Star 后永久不可用云备份」的规则自相矛盾。传 true 就按真实 Star 状态判。 */
async function resolveEntitlement(token, env, opts) {
  const bypassOwner = !(opts && opts.noOwnerBypass);
  const guest = { hasStar: false, quotaTier: 'guest', starDays: 0, starHours: 0, starredAtDate: '', status: 'not-starred', starRevoked: false, username: '', uid: '', logged: false };
  if (!env.STAR_SESSION_SECRET) return { ...guest, status: 'session-unavailable' };
  if (!token) return { ...guest, status: 'invalid-session' };
  const session = await openSession(token, env.STAR_SESSION_SECRET);
  if (!session) return { ...guest, status: 'invalid-session' };

  // 站长本人豁免（2026-12-16 站长指令「把我解禁一下」）：UID 白名单，
  // 不受 Star 撤销 / 取消 Star 影响，恒为 full 满档、不限流、模型全解锁。
  // 判据只用令牌里经服务端加密的 UID（与 verify-owner 同口径），前端伪造不了；
  // 放在 GitHub 实时查询与 KV 撤销判定之前，避免站长取消过 Star 后被压成 revoked 限流档。
  if (bypassOwner && String(session.uid || '') === OWNER_GITHUB_UID) {
    return {
      hasStar: true, quotaTier: 'full', starDays: 30,
      starHours: 30 * 24, uid: String(session.uid),
      starredAtDate: '', status: 'starred', starRevoked: false,
      username: session.u, ownerBypass: true, logged: true,
    };
  }

  // 实时问 GitHub：204 = 仍 Star，404 = 已取消
  let hasStar = false;
  try {
    const r = await fetch(`https://api.github.com/user/starred/${GITHUB_OWNER}/${GITHUB_REPO}`, {
      headers: { 'Authorization': `token ${session.t}`, 'User-Agent': 'shuangxiugou-ai-worker' },
    });
    hasStar = r.status === 204;
  } catch (e) {
    // 网络抖动：既不把可能已 Star 的人锁死，也不放行高权限 → guest + upstream-error
    return { ...guest, status: 'upstream-error', username: session.u, logged: true };
  }

  let starDays = 0, starHours = 0, starredAtDate = '', currentStarIso = '';
  if (hasStar) {
    try {
      // 复用远端引入的 fetchStarredAt：按 stargazers_count 定位最后一页，
      // 取不到再翻用户自己的 Star 列表——避免「Star 人数过百后找不到、白送天数」。
      const userResp = await fetch('https://api.github.com/user', {
        headers: { 'Authorization': `token ${session.t}`, 'User-Agent': 'shuangxiugou-ai-worker' },
      });
      const userData = await userResp.json();
      const login = userData.login || session.u;
      const iso = await fetchStarredAt(session.t, login);
      if (iso) {
        currentStarIso = iso;
        starredAtDate = iso.split('T')[0];
        starDays = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 86400000));
        // 云备份门槛按小时算（24 小时），天粒度会把「23 小时」压成 0 天、把「24 小时」说成 1 天，
        // 前端要能如实显示还差多久，所以这里单独留一份小时数。
        starHours = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 3600000));
      }
    } catch (e) {
      console.log('权威判档取 Star 日期失败:', e.message);
    }
  }

  // KV：永久撤销判定（撤过 Star 的人即使再点回来也不恢复）
  const subject = session.uid || session.u;
  let revoked = false;
  if (env.STAR_RECORD) {
    revoked = await starRightRevoked(env.STAR_RECORD, subject, currentStarIso, !hasStar);
  }
  const everStarred = revoked || await hadFirstStar(env.STAR_RECORD, subject);
  const effectiveStar = hasStar && !revoked;
  let quotaTier = 'guest';
  if (effectiveStar) quotaTier = 'full';
  else if (revoked || everStarred) quotaTier = 'revoked'; // 撤过 Star：附件仍开、5 次/小时

  return {
    hasStar: effectiveStar,
    quotaTier,
    starDays: effectiveStar ? starDays : 0,
    starHours: effectiveStar ? starHours : 0,
    starredAtDate,
    status: effectiveStar ? 'starred' : 'not-starred',
    starRevoked: !effectiveStar && everStarred,
    username: session.u,
    uid: String(subject),
    logged: true,
  };
}

/* ---------- 云备份：拒绝口径文案（服务端与前端同一套说法，2026-12-18）----------
   放进服务端是为了「前端改不动规则、也改不动说法」：即使有人手改页面把按钮点亮，
   服务端仍然只回这些 reason，用户看到的仍是同一句话。 */
const BACKUP_DENY_TEXT = {
  'login-required': '云备份要先用 GitHub 登录。本页登录态只在本标签页有效，关掉标签页就得重登。',
  'star-required': '云备份只对点亮过 Star 的账号开放：给本仓库点亮 Star，满 24 小时后即可使用。',
  'star-hours-not-enough': 'Star 还没满 24 小时，云备份暂未解锁——满 24 小时后自动可用。',
  'backup-revoked': '云备份已永久关闭：取消过 Star 的账号不再恢复，重新 Star 也不恢复。若你认为是误封，请到 GitHub Issues 反馈——匿名邮箱无法核实你的 GitHub UID，我们没法处理。',
  'upstream-error': 'GitHub 侧暂时没有响应，云备份资格没核实成功，请稍后重试。',
  'kv-unavailable': '服务端存储暂不可用，云备份暂时关闭。',
  'session-unavailable': '服务端未配置登录密钥，云备份不可用。',
};

/* 云备份门禁：判定顺序固定为「永久撤销标记 → 当前是否 Star → Star 是否满 24 小时」。
   撤销标记排第一：一旦置位，哪怕用户重新 Star 且已满 24 小时，也直接拒绝。 */
async function resolveBackupAccess(token, env) {
  const deny = (reason, extra) => Object.assign({
    ok: false, reason, needHours: BACKUP_MIN_HOURS,
  }, extra || {});
  if (!env.STAR_SESSION_SECRET) return deny('session-unavailable');
  if (!token) return deny('login-required');
  const session = await openSession(token, env.STAR_SESSION_SECRET);
  // uid 是 GitHub 数字 UID，老令牌只有 u（login）；两者都取不到就当没登录，
  // 因为云备份的归属必须以不可变的 UID 为准，login 可以改名。
  if (!session || !(session.uid || session.u)) return deny('login-required');
  const subject = String(session.uid || session.u);
  const kv = env.STAR_RECORD;
  if (!kv) return deny('kv-unavailable');
  try {
    if ((await kv.get(BACKUP_REVOKED_PREFIX + subject)) === '1') {
      return deny('backup-revoked', { revoked: true, uid: subject, username: session.u });
    }
  } catch (e) {
    // 读不出撤销标记就无法保证规则成立：宁可拒绝，也不放行一个可能已撤销的账号
    console.log('读云备份撤销标记失败:', e && e.message);
    return deny('kv-unavailable', { uid: subject });
  }
  // 站长豁免（ownerBypass）在这里刻意不适用，理由见 resolveEntitlement 的 noOwnerBypass 说明
  const ent = await resolveEntitlement(token, env, { noOwnerBypass: true });
  if (ent.status === 'upstream-error') return deny('upstream-error', { uid: subject });
  const everStarred = ent.starRevoked || await hadFirstStar(kv, subject);
  if (!ent.hasStar) {
    if (everStarred) {
      // 曾 Star、现在不 Star：写永久标记 + 清掉正文，之后重新 Star 也不复活
      try {
        await kv.put(BACKUP_REVOKED_PREFIX + subject, '1');
        await kv.delete(BACKUP_PREFIX + subject);
      } catch (e) {
        console.log('写云备份撤销标记失败:', e && e.message);
      }
      return deny('backup-revoked', { revoked: true, uid: subject, username: session.u });
    }
    return deny('star-required', { uid: subject, username: session.u });
  }
  if ((ent.starHours || 0) < BACKUP_MIN_HOURS) {
    return deny('star-hours-not-enough', {
      uid: subject, username: session.u, starHours: ent.starHours || 0,
    });
  }
  return { ok: true, uid: subject, username: session.u, starHours: ent.starHours || 0 };
}

/* /api/backup：status / save / load 三件事共用一个入口。
   全部走 POST + sat，不用 GET：令牌不该出现在 URL、日志和 referer 里。 */
/* 这个端点跑在全局 CORS 前面，所以来源白名单得自己再判一次，
   口径与全局一致（本站 + github.io）。非白名单来源直接 403，不落任何 KV 读写。 */
const BACKUP_ALLOWED_ORIGINS = ['http://localhost:18970'];
function backupCors(origin) {
  const allowed = BACKUP_ALLOWED_ORIGINS.includes(origin)
    || origin.endsWith('.github.io')
    || origin === 'https://dujeongil-galaxy.github.io';
  return {
    allowed,
    headers: {
      'Access-Control-Allow-Origin': allowed ? origin : '',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      'Cache-Control': 'no-store',
    },
  };
}

async function handleBackup(request, env) {
  const { allowed, headers: cors } = backupCors(request.headers.get('Origin') || '');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!allowed) return json({ error: 'origin-not-allowed' }, 403, cors);
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, cors);
  let body = {};
  try { body = await request.json(); } catch (e) { body = {}; }
  const op = String(body.op || 'status');
  const acc = await resolveBackupAccess(String(body.sat || ''), env);
  const base = {
    ok: acc.ok, reason: acc.reason || '', revoked: !!acc.revoked,
    starHours: acc.starHours || 0, needHours: BACKUP_MIN_HOURS,
    username: acc.username || '',
    // 2026-12-18：把本人 UID 原样回给本人页面，删除备份时要在弹窗里显示出来让用户照着输。
    // 这个值只来自 sat 解出的 session，前端传什么都改不了它。
    uid: acc.uid || '',
  };
  if (!acc.ok) {
    base.message = BACKUP_DENY_TEXT[acc.reason] || '云备份当前不可用。';
    return json(base, 200, cors);
  }
  const key = BACKUP_PREFIX + acc.uid;
  const kv = env.STAR_RECORD;
  if (op === 'status') {
    let stored = null;
    try { stored = await kv.get(key, 'json'); } catch (e) { stored = null; }
    return json({
      ...base,
      savedAt: (stored && stored.updatedAt) || '',
      count: (stored && stored.count) || 0,
    }, 200, cors);
  }
  if (op === 'save') {
    const raw = Array.isArray(body.messages) ? body.messages : [];
    const msgs = [];
    let chars = 0;
    for (let i = 0; i < raw.length; i++) {
      const m = raw[i];
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const text = typeof m.content === 'string' ? m.content : '';
      if (!text) continue;
      const cut = text.slice(0, 4000);
      if (chars + cut.length > BACKUP_MAX_CHARS) break;
      chars += cut.length;
      msgs.push({ role: m.role, content: cut });
    }
    const trimmed = msgs.slice(-BACKUP_MAX_MSGS);
    if (!trimmed.length) {
      return json({ ...base, ok: false, reason: 'empty-backup', message: '当前没有可备份的对话内容。' }, 200, cors);
    }
    const payload = {
      v: 1, uid: acc.uid, updatedAt: new Date().toISOString(),
      count: trimmed.length, messages: trimmed,
    };
    try {
      await kv.put(key, JSON.stringify(payload));
    } catch (e) {
      console.log('写云备份失败:', e && e.message);
      return json({ ...base, ok: false, reason: 'kv-write-failed', message: '云备份写入失败，请稍后重试。' }, 200, cors);
    }
    return json({ ...base, savedAt: payload.updatedAt, count: payload.count }, 200, cors);
  }
  if (op === 'load') {
    let stored = null;
    try { stored = await kv.get(key, 'json'); } catch (e) { stored = null; }
    const list = (stored && Array.isArray(stored.messages)) ? stored.messages : [];
    return json({
      ...base, savedAt: (stored && stored.updatedAt) || '',
      count: list.length, messages: list,
    }, 200, cors);
  }
  /* delete（2026-12-18）：用户自己删掉云端这份备份。
     站长要求「删之前把 UID 显示出来、让用户照着输一次」，所以这里不能只靠前端拦一道——
     前端那道是防手滑，真正说了算的是下面这行服务端比对：输入的 UID 必须等于 sat 里的 UID。
     顺带一个副作用是好的：即使有人拿别人的 sat 来调，也只能删到他自己名下那份。
     注意只 delete(payload)，撤销标记 backup:revoked:<uid> 一律不碰——
     那是「取消过 Star」的账，跟用户删不删备份无关，删掉等于帮人洗白重开。 */
  if (op === 'delete') {
    const typed = String(body.uidConfirm == null ? '' : body.uidConfirm).replace(/\s+/g, '');
    if (!typed || typed !== String(acc.uid)) {
      return json({
        ...base, ok: false, reason: 'uid-mismatch',
        message: '输入的 GitHub UID 与当前登录账号不一致，云端备份没有删除。',
      }, 200, cors);
    }
    try {
      await kv.delete(key);
    } catch (e) {
      console.log('删除云备份失败:', e && e.message);
      return json({
        ...base, ok: false, reason: 'kv-delete-failed',
        message: '云备份删除失败，请稍后重试。',
      }, 200, cors);
    }
    return json({ ...base, deleted: true, savedAt: '', count: 0 }, 200, cors);
  }
  return json({ ...base, ok: false, error: 'unknown-op' }, 400, cors);
}

// ---------- 线路说明（2026-11-13 分流改造） ----------
// 前端按形象分流后会在请求体带 route；带了就补一条提示词，让答复在**被问到时**
// 如实说明本次由哪条线路服务。不带（老前端 / 直接刷接口）则完全不追加，向后兼容。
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
// 供 AI 回答「XX 公司双休吗」时直接引用。数据由首页证据链（brand/*.html）汇总生成，
// 更新方法：跑 scripts/extract-brand-prompt.mjs 重新生成这段，或手工对照 brand/*.html 修订。
// S/A/B/C/D 为评级档，U 为证据不足未评级；「口径换算」= 由月休天数推算而非实测双休率。
const BRAND_DATA_SNIPPET = [
  '- 361 度：A级（口径换算）｜页:361du\n- 农业银行 (ABC)：A级，主体轮休制、官方口径双休网点占比 29%｜页:abc\n- 宏碁 (Acer)：U级，证据不足｜页:acer\n- 广汽埃安：B级，职能岗双休、一线倒班、取消加班费为负面信号，按本站口径判 B 级｜页:aion\n- 阿里巴巴：C级（口径换算）｜页:alibaba\n- 安克创新：A级（口径换算）｜页:anker\n- 蚂蚁集团：A级（口径换算）｜页:ant\n- 安踏：B级（口径换算）｜页:anta\n- 苹果 (Apple)：A级（2026-12-23 新规复核，年假未见明示且授权经销商单休月休约4天），双休率92%｜页:apple\n- 亚马逊云科技：S级（招聘 JD 9:30-18:00 不加班、周末双休；955）｜页:aws\n- 百度：A级（口径换算）｜页:baidu\n- 白云山：A级（口径换算）｜页:baiyunshan',
  '- 巴奴毛肚火锅：C级（口径换算）｜页:banana\n- 蜂花 (Bee & Flower)：A级，双休率92%，下班18:20，合规双休接近965｜页:bee-flower\n- 哔哩哔哩：U级（证据不足）｜页:bilibili\n- 兵立王：C级，西南地区门店线下一手核实：月休 4 天｜页:bingliw\n- 蓝月亮：B级（口径换算）｜页:bluemoon\n- 中国银行 (BOC)：A级，轮休制做五休二｜页:boc\n- 京东方：C级（口径换算）｜页:boe\n- 波司登：C级（口径换算）｜页:bosideng\n- BOSS直聘：B级（官方取消大小周恢复双休，量化双休率未核实；首页仍保留抵制提示）｜页:bosszhipin\n- 光明乳业：A级（口径换算）｜页:bright\n- 公牛集团：B级（口径换算）｜页:bull\n- 铂智：C级，制造端两班倒做六休一（月休 4 天）｜页:bozhi\n- 比亚迪 (BYD)：C级，双休率15%，下班20:00，严重超时、存在通报违约记录｜页:byd',
  '- 字节跳动 (ByteDance)：A级，数据存疑｜页:bytedance\n- 宁德时代 (CATL)：C级，公开招聘公示一线两班倒｜页:catl\n- 建设银行 (CCB)：A级，轮休制做五休二｜页:ccb\n- 京东外卖：C级，全职骑手官方口径月休 4 天｜页:jd-waimai\n- 茶百道：C级，大学城两家门店线下一手核实：学期内月休 3 天，寒暑假略多｜页:chabaidao\n- 霸王茶姬 (CHAGEE)：C级，避雷预警｜页:chagee\n- 长安启源：B级，无品牌专门一手证据，按长安汽车整体口径暂记 B 级并明确标注、待补启源专门证据｜页:changan-qiyuan\n- 成都银行 (BOCD)：A级，轮休制做五休二｜页:chengdubank\n- 奇瑞汽车 (CHERY)：D级，曾定 D 级，2026-11-03 站长回退为 C 级｜页:chery\n- 中国人寿：A级（口径换算）｜页:chinalife\n- 中金公司：C级（口径换算）｜页:cicc\n- 中信证券：C级（口径换算）｜页:citicsec\n- 招商银行：C级｜页:cmb',
  '- 可口可乐：B级（口径换算）｜页:coke\n- 库迪咖啡 (COTTI COFFEE)：C级，站长西南地区门店线下一手核实：月休 4 天 / 做六休一｜页:cotti\n- TCL 华星：C级（口径换算）｜页:csot\n- 携程 (Ctrip)：A级，合规双休｜页:ctrip\n- 大华股份：B级（口径换算）｜页:dahua\n- 迪卡侬 (Decathlon)：A级，双休率85%，下班20:30，合规双休接近965｜页:decathlon\n- 得物：U级（证据不足）｜页:dewu\n- 大疆 DJI：B级，数据存疑｜页:dji\n- 追觅科技：C级（口径换算）｜页:dreame\n- 东方财富：A级（口径换算）｜页:eastmoney\n- 科沃斯：C级（口径换算）｜页:ecovacs\n- 方太：C级（口径换算）｜页:foto',
  '- 富士康：C级（口径换算）｜页:foxconn\n- 广汽丰田：B级，双休不稳｜页:gac-toyota\n- 吉利汽车：C级｜页:geely\n- 元气森林：C级（口径换算）｜页:genki\n- 歌尔股份：C级（口径换算）｜页:goertek\n- 好孩子：A级（口径换算）｜页:goodbaby\n- 谷歌：S级（猎聘周末双休弹性工作 + 脉脉 955 清单）｜页:google\n- 格力 (GREE)：S级（官方盖章通知做五休二、8:30-11:45/13:30-17:30、取消所有加班）｜页:gree\n- 国泰海通：C级（口径换算）｜页:gtja\n- 广发银行 (CGB)：A级，网点周末轮值、员工周休 2 天｜页:guangfa\n- 长城汽车 (GWM)：B级，双休率51%，双休不稳｜页:gwm\n- 海底捞：C级，避雷预警｜页:haidilao',
  '- 海尔 (Haier)：B级，双休率50%，下班19:40，大小周或数据存疑｜页:haier\n- 海天味业：B级（口径换算）｜页:haitian\n- 盒马 (Freshippo)：C级，避雷预警｜页:hema\n- 恒瑞医药：B级（口径换算）｜页:hengrui\n- 喜茶 (HEYTEA)：C级，严重超时、存在通报违约记录｜页:heytea\n- 海康威视：B级（口径换算）｜页:hikvision\n- 海信：B级（口径换算）｜页:hisense\n- 海澜之家：C级（口径换算）｜页:hla\n- 荣耀：B级（口径换算）｜页:honor\n- 华泰证券：B级（口径换算）｜页:htsec\n- 华为终端：D级（2026-12-31 站长人工定档，员工死亡后装死红线）｜页:huawei\n- 沪上阿姨：C级，依据多地门店公开招聘 JD 交叉印证「月休 2 天」与 10–12 小时班次，按本站月休口径判 C 级｜页:hushangayi',
  '- IBM：A级（BOSS 直聘双休不加班超长年假；955）｜页:ibm\n- 工商银行 (ICBC)：A级，轮休制做五休二｜页:icbc\n- 宜家 (IKEA)：A级（2026-12-23 新规复核，年假/五险一金证据未齐），双休率98%，下班17:45｜页:ikea\n- 影石 Insta360：A级（口径换算）｜页:insta360\n- 英特尔：B级（955 不用打卡不用加班 + 招聘 JD 不加班周末双休）｜页:intel\n- 上海家化：A级（口径换算）｜页:jahwa\n- 京东：C级（口径换算）｜页:jd\n- 加多宝：C级（口径换算）｜页:jdb\n- 极氪：B级，双休与加班打卡绑定、岗位分化，按本站口径判 B 级｜页:jike\n- 今麦郎：C级（口径换算）｜页:jml\n- 九阳：B级（口径换算）｜页:joyoung\n- 君乐宝：B级（口径换算）｜页:junlebao',
  '- 九州通：C级（口径换算）｜页:jzt\n- 肯悦咖啡 (KCOFFEE)：C级，站长西南地区门店线下一手核实：月休 4 天 / 做六休一｜页:kenyue\n- 肯德基：C级，双休率10%，下班23:00，严重超时、存在通报违约记录｜页:kfc\n- 快手 (Kuaishou)：A级，数据存疑｜页:kuaishou\n- 顾家家居：C级（口径换算）｜页:kuka\n- 岚图：C级，一线多份 JD「上六休一」接近单休，按本站月休口径判 C 级｜页:lantu\n- 老乡鸡：C级（口径换算）｜页:laoxiangji\n- 零跑汽车：C级｜页:leapmotor\n- 联想：B级（口径换算）｜页:lenovo\n- 蓝思科技：C级（口径换算）｜页:lens\n- 良品铺子：B级（口径换算）｜页:liangpin\n- 立白 (Liby)：B级，双休率45%，下班19:40，大小周或数据存疑｜页:liby',
  '- 莉莉丝游戏：A级（口径换算）｜页:lilith\n- 零食有鸣：C级｜页:lingshiyouming\n- 李宁：A级（口径换算）｜页:lining\n- 理想汽车：B级，按本站月休天数口径｜页:lixiang\n- 罗技 (Logitech)：B级（外企标准双休 965、极少加班）｜页:logitech\n- 瑞幸咖啡：C级，双休率40%，下班21:30，严重超时、存在通报违约记录｜页:luckin\n- 陆喜依：S+级（2026-12-24 站长核实双休、法定节假日连休、双休、法定节假日连休、早九晚六（无 19:00 后晚班）、无夜班、严格 8 小时不加班、依法缴纳社保或五险一金，六项全达标改判 S+）｜页:luxiyi\n- 立讯精密：C级（口径换算）｜页:luxshare\n- 毛戈平：A级（口径换算）｜页:maogeping\n- 康师傅：B级，双休率30%，下班19:40，大小周或数据存疑｜页:master-kong\n- 麦当劳：A级（口径换算）｜页:mcd\n- 美团 (Meituan)：C级，双休率25%，下班21:00，严重超时、存在通报违约记录｜页:meituan',
  '- 美宜佳：C级｜页:meiyijia\n- 微软 (Microsoft)：S级（2026-12-24 按新规复核 A→S：955.WLB 清单长期在列、不鼓励加班）｜页:microsoft\n- 美的 (Midea)：B级，数据存疑｜页:midea\n- 米哈游 (miHoYo)：A级，数据存疑｜页:mihoyo\n- 名创优品 (MINISO)：C级，避雷预警｜页:miniso\n- 蜜雪冰城 (MIXUE)：C级，西南地区大部分门店月休 4 天｜页:mixue\n- 茉莉奶白：C级｜页:molina\n- 慕思股份：A级（口径换算）｜页:musie\n- 北方华创：B级（口径换算）｜页:naura\n- 网易游戏：B级，大小周观察｜页:netease-games\n- 网易有道：B级，双休率70%，下班19:30，大小周或数据存疑｜页:netease-youdao\n- 网易：A级（口径换算）｜页:netease',
  '- 蔚来：B级（口径换算）｜页:nio\n- 农夫山泉：B级，双休率35%，下班17:45，大小周或数据存疑｜页:nongfu\n- 英伟达：U级（证据不足）｜页:nvidia\n- 欧派家居：C级（口径换算）｜页:oppein\n- 欧司朗 (OSRAM)：B级（德企标准双休 965、严格核算加班）｜页:osram\n- Patagonia：U级（拒绝无谓加班、反内卷保障双休）｜页:patagonia\n- 胖东来：A级，合规善待标杆｜页:pdl\n- 百事食品：B级（总部及供应链严格周末双休、生产线轮班合规）｜页:pepsi\n- 飞利浦车用 (Philips)：U级（标准外企双休 965、少无偿加班）｜页:philips-automotive\n- 片仔癀：A级（口径换算）｜页:pianzihuang\n- 拼多多：C级，双休率12%，下班22:00，严重超时、存在通报违约记录｜页:pinduoduo\n- 中国平安：A级（口径换算）｜页:pingan',
  '- 珀莱雅：A级（口径换算）｜页:proya\n- 洽洽食品：C级（口径换算）｜页:qiaqia\n- 老板电器：B级（口径换算）｜页:robam\n- 三星 (Samsung)：U级，证据不足｜页:samsung\n- SAP（思爱普）：S级（2026-12-24 按新规复核 A→S：德企 955、无常态化加班）｜页:sap\n- 三只松鼠：U级，证据不足（双休口径未核实）｜页:threesquirrel\n- 森马：A级（口径换算）｜页:semir\n- 顺丰速运：C级，双休率15%，下班19:30，严重超时、存在通报违约记录｜页:sf-express\n- 深蓝汽车：B级，职能双休公示与产线综合工时并存、岗位分化，按本站口径判 B 级｜页:shenlan\n- 国药控股：C级（口径换算）｜页:sinopharm\n- 中芯国际：C级（口径换算）｜页:smic\n- 华润雪花：B级（口径换算）｜页:snowbeer\n- 索菲亚：A级（口径换算）｜页:sofia',
  '- 索尼 (Sony)：B级（标准周末双休、加班审批严格、鼓励到点下班）｜页:sony\n- 星巴克 (Starbucks)：A级（2026-12-24 按新规复核由 S 改回 A：双休、年假、五险一金已核实，但门店轮班、最晚 22:30 下班不符合「严格 8 小时不加班」）｜页:starbucks\n- 苏泊尔：C级（口径换算）｜页:supor\n- 太二酸菜鱼：C级（口径换算）｜页:taier\n- 太平鸟：C级（口径换算）｜页:taipingniao\n- 淘宝闪购 (饿了么)：C级，无双休｜页:taobao-shanguang\n- 腾讯 (Tencent)：A级，双休率82%，下班20:30，大小周或数据存疑｜页:tencent\n- 财付通：A级（口径换算）｜页:tenpay\n- 北面 (The North Face)：A级，双休率88%，下班21:00，合规双休接近965｜页:the-north-face\n- 四川天府银行：A级，网点周末对私营业、员工轮班周休 2 天｜页:tianfu\n- 天马微电子：C级（口径换算）｜页:tianma\n- 同仁堂：C级（口径换算）｜页:tongrentang',
  '- 统一：B级（口径换算）｜页:tongyi\n- 传音控股：A级（口径换算）｜页:transmion\n- 青岛啤酒：B级（口径换算）｜页:tsingtao\n- 绿联：A级（口径换算）｜页:ugreen\n- 中国联通：A级｜页:unicom\n- 中国银联：A级（口径换算）｜页:unionpay\n- 优衣库 (Uniqlo)：A级，双休率82%，下班23:00，合规双休接近965｜页:uniqlo\n- vivo：B级，双休率60%，下班19:30，大小周或数据存疑｜页:vivo\n- 沃尔沃 (Volvo)：B级（严格周末双休、反无序加班）｜页:volvo\n- 华莱士：C级（口径换算）｜页:wallace\n- 问界（赛力斯）：D级（2026-12-31 站长人工定档，与华为终端同批；员工死亡后装死红线）｜页:wenjie\n- 闻泰科技：C级（口径换算）｜页:wentai',
  '- 韦尔股份：A级（口径换算）｜页:will\n- 金山办公：A级（口径换算）｜页:wps\n- 上汽通用五菱：B级，官方 JD 较规范但「每周至少休一天」非双休、一线倒班，按本站口径判 B 级｜页:wuling\n- 物美：C级（口径换算）｜页:wumart\n- 药明康德：B级（口径换算）｜页:wuxiapptec\n- 极米科技：A级（口径换算）｜页:xgimi\n- 呷哺呷哺：C级（口径换算）｜页:xiabu\n- 小红书 (REDnote)：A级，数据存疑｜页:xiaohongshu\n- 小米汽车：B级（双休不稳、证据待核；2026-11-13 站长人工介入 C→B，2026-12-24 新规复核曾改回 C，2027-01-01 按证据强度恢复 B）｜页:xiaomi-auto\n- 小米：B级（双休不稳；2026-11-13 站长人工下调 A→B，2026-12-24 AI 新规复核 B→C 仅作历史记录、适用范围及评级条件尚未充分证实，2027-01-01 按证据强度恢复 B；小米之家上六休一属「单休但不压榨」），双休率53%，下班20:30｜页:xiaomi\n- 小鹏汽车：B级，岗位分化：研发/白领口径双休但加班重，工厂 JD 写大小周｜页:xiaopeng\n- 西贝餐饮：C级（口径换算）｜页:xibei',
  '- 喜家德：C级（口径换算）｜页:xijiade\n- 心动网络：A级（口径换算）｜页:xindong\n- 常州星宇股份：C级，双休率12%，下班20:00，严重超时、存在通报违约记录｜页:xingyu\n- 特步：C级（口径换算）｜页:xtep\n- 逸仙电商：B级（口径换算）｜页:yatsen\n- 一点点 (1点点)：C级，站长西南地区门店线下一手核实：淡季月休 8 天 / 旺季月休 4 天，季节波动、非大小周｜页:yidiandian\n- 伊利：A级（口径换算）｜页:yili\n- 长江存储：C级（口径换算）｜页:ymttc\n- 云南白药：A级（口径换算）｜页:yunnanbaiyao\n- 赵一鸣 / 零食很忙：C级，下班22:30，严重超时、存在通报违约记录｜页:zhaoyiming',
].join('\n');

// ---------- GitHub OAuth 相关 ----------
const GITHUB_OWNER = 'dujeongil-galaxy';
const GITHUB_REPO = 'shuangxiugou';
// 站长本人身份白名单（2026-12-14）：notes 网页入口双因子门禁只认这一个 GitHub 账号。
// 数字 UID 不随改名漂移（login 会变、id 不变），比对以 UID 为准，login 仅作展示。
// 其他任何 GitHub 账号登录后都判 owner=false，前端不放行。
const OWNER_GITHUB_UID = '230189353';
const OWNER_GITHUB_LOGIN = 'dujeongil-galaxy';
// 2026-11-21 站长改：国内线路 Star 即开（不再攒天数）；只有附件功能需要满 3 天，
// 该门槛由前端按 star_days 判定，Worker 只负责如实回传 Star 状态与天数。
const ATTACH_MIN_DAYS = 3;

/* 取当前用户的 Star 时间戳（2026-11-29 修）
   为什么换写法：原来只取 stargazers 列表的前 100 条（per_page=100 且不翻页），
   仓库 Star 数一超过 100，最近才 Star 的用户根本不在第一页里 → 取不到 starred_at，
   日期就成了「未知」；而那一步一旦抛错，代码还会拿 ATTACH_MIN_DAYS(=3) 兜底，
   于是「刚 Star」的人被白送 1 天 / 3 天两档模型。
   现在：① 按 stargazers_count 算出最后一页去取（最新 Star 的人在最后）；
        ② 仍取不到再翻 /user/starred（按这个用户自己的 Star 列表找）；
        ③ 真取不到就老实写「未知」、starDays 记 0，**不再伪造天数**。 */
async function fetchStarredAt(token, username) {
  const STAR_ACCEPT = 'application/vnd.github.star+json';
  const headers = (accept) => ({
    'Authorization': `token ${token}`,
    'User-Agent': 'shuangxiugou-ai-worker',
    ...(accept ? { 'Accept': accept } : {}),
  });
  if (!token || !username) return '';
  try {
    // ① 最后一页：最新 Star 的用户在末尾
    const repoResp = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}`, { headers: headers() });
    if (repoResp.ok) {
      const repoData = await repoResp.json();
      const count = repoData.stargazers_count || 0;
      const lastPage = Math.max(1, Math.ceil(count / 100));
      const resp = await fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/stargazers?per_page=100&page=${lastPage}`, { headers: headers(STAR_ACCEPT) });
      const list = await resp.json();
      if (Array.isArray(list)) {
        const me = list.find(s => s.user && s.user.login === username && s.starred_at);
        if (me) return me.starred_at;
      }
    }
    // ② 这个用户自己的 Star 列表（star+json 带 starred_at）
    for (let page = 1; page <= 5; page++) {
      const resp = await fetch(`https://api.github.com/user/starred?per_page=100&page=${page}`, { headers: headers(STAR_ACCEPT) });
      if (!resp.ok) break;
      const list = await resp.json();
      if (!Array.isArray(list) || !list.length) break;
      const hit = list.find(s => {
        const repo = s.repo || s;
        return repo && repo.name === GITHUB_REPO && repo.owner && repo.owner.login === GITHUB_OWNER;
      });
      if (hit) {
        const iso = hit.starred_at || (hit.repo && hit.repo.starred_at);
        if (iso) return iso;
      }
    }
  } catch (e) {
    console.log('取 Star 时间戳失败:', e && e.message);
  }
  return '';
}

// 跳转到 GitHub 授权页
async function handleGitHubLogin(env, url) {
  const clientId = 'Ov23liCgZ4zBj9LQXHhH'; // 硬编码正确的 Client ID（小写 L 开头）
  const redirectUri = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github/callback';
  // 2026-12-11：APP 走系统浏览器 OAuth，带 state=app 让回调改投 deep link。
  // state 由 GitHub 原样透传回回调，PC 登录不带 state → 行为完全不变。
  const state = url && url.searchParams && url.searchParams.get('state') === 'app' ? 'app' : '';
  const stateParam = state ? '&state=' + encodeURIComponent(state) : '';
  const githubAuthUrl = `https://github.com/login/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=public_repo${stateParam}`;
  return Response.redirect(githubAuthUrl, 302);
}

// OAuth 回调：用 code 换 access token，检测 Star 状态
async function handleGitHubCallback(request, env, url) {
  const code = url.searchParams.get('code');
  if (!code) {
    return new Response('缺少 code 参数', { status: 400 });
  }
  // APP 登录标记：state 由 GitHub 原样带回，决定回调重定向目标。
  const isApp = url.searchParams.get('state') === 'app';

  // Client ID 是公开标识，可以入库；Client Secret 必须走 Worker secret，
  // 源码里绝不落明文——本仓库是公开的，一旦提交就永久留在公开历史里。
  const clientId = 'Ov23liCgZ4zBj9LQXHhH';
  const clientSecret = env.GITHUB_CLIENT_SECRET;
  if (!clientSecret) {
    return new Response('服务端未配置 GITHUB_CLIENT_SECRET', { status: 500 });
  }

  // 用 code 换 access token
  const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code: code,
    }),
  });
  const tokenData = await tokenResp.json();
  const accessToken = tokenData.access_token;
  if (!accessToken) {
    return new Response('获取 access token 失败: ' + JSON.stringify(tokenData), { status: 400 });
  }

  // 检测用户是否 Star 了仓库，以及 Star 时间
  let hasStar = false;
  let starDays = 0;
  let starredAtDate = '';
  let starredAtISO = ''; // 完整 ISO，KV 判定二次 Star 用（日期粒度会漏掉同日重 Star）
  let username = '';
  let uid = ''; // GitHub 数字 ID，不受改名影响，做 KV 主键

  // 先拿当前用户用户名（2026-11-21 实时验签需要：无 Star 用户也要签发令牌，
  // 这样他后来点了 Star，labor-ai 页复核时也能查出新状态）。失败不致命，降级为空。
  try {
    const userResp = await fetch('https://api.github.com/user', {
      headers: {
        'Authorization': `token ${accessToken}`,
        'User-Agent': 'shuangxiugou-ai-worker',
      },
    });
    if (userResp.ok) {
      const userData = await userResp.json();
      username = userData.login || '';
      uid = userData.id ? String(userData.id) : '';
    }
  } catch (e) {
    console.log('获取用户名失败:', e.message);
  }
  
  // 第一步：先快速检测是否 Star
  const starCheckResp = await fetch(`https://api.github.com/user/starred/${GITHUB_OWNER}/${GITHUB_REPO}`, {
    method: 'GET',
    headers: {
      'Authorization': `token ${accessToken}`,
      'User-Agent': 'shuangxiugou-ai-worker',
    },
  });

  if (starCheckResp.status === 204) {
    hasStar = true;

    // 第二步：获取 Star 时间（调用 stargazers 接口）
    try {
      // 获取 stargazers 列表（带 starred_at 字段）
      const iso = await fetchStarredAt(accessToken, username);
      if (iso) {
        starredAtISO = iso; // 记录 ISO（同一账号重获 Star 时时间不同）
        starredAtDate = new Date(iso).toISOString().split('T')[0]; // YYYY-MM-DD 格式
        starDays = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24)));
      }
    } catch (e) {
      console.log('获取 star 时间失败:', e.message);
      // 拿不到 Star 日期时不让用户卡住：按已满足附件 3 天门槛算
    }
  }

  // 2026-11-21 新口径：Star 不再决定文字问答，只决定附件上传；
  // 前端首页回调按 star_check 写登录/Star 状态，AI 页再据此判附件门禁。
  const meetsRequirement = hasStar;

  // 首次确认 Star 就把 starred_at 沉到 KV（仅首次，后续不覆盖）：
  // 这样「撤了再点回来」靠时间对不上就能识别，不必撞见他取消的那一刻。
  if (hasStar) await rememberFirstStar(env.STAR_RECORD, uid || username, starredAtISO);

  // 签发实时验签令牌：把 access_token 加密后随重定向带回前端保存。
  // 只有配了 STAR_SESSION_SECRET 且拿到 username 才签发；否则前端走降级路径。
  let satParam = '';
  if (env.STAR_SESSION_SECRET && username) {
    try {
      const sat = await sealSession(
        { u: username, uid: uid, t: accessToken, exp: Date.now() + SESSION_TTL_MS },
        env.STAR_SESSION_SECRET
      );
      satParam = '&sat=' + encodeURIComponent(sat);
    } catch (e) {
      console.log('签发 Star 会话令牌失败:', e.message);
    }
  }

  // 重定向：APP 走深链接把 sat 带回原生层；PC 保持原首页回调，行为不变。
  // sat 是加密令牌（内含 GitHub token），深链接只在本机 APP 可接收，不外泄。
  const query = `star_check=${meetsRequirement ? 'success' : 'failed'}&star_days=${starDays}&star_date=${encodeURIComponent(starredAtDate)}&username=${encodeURIComponent(username)}${satParam}`;
  const redirectUrl = isApp
    ? `sxgnotes://auth?${query}`
    : `https://dujeongil-galaxy.github.io/shuangxiugou/?${query}`;
  return Response.redirect(redirectUrl, 302);
}

// 实时验签：解密前端带来的会话令牌，用它实时问 GitHub 当前是否仍 Star。
// 返回 {hasStar, starDays, username}；令牌缺失/无效/过期/未配密钥 → 明确状态让前端安全降级。
async function handleCheckStar(request, env, url) {
  const cors = {
    'Access-Control-Allow-Origin': request.headers.get('Origin') || '',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  // 预检单独短路：本路由在全局 CORS/OPTIONS 处理之前，必须自己回 204，
  // 否则 OPTIONS 会被当成带空 body 的查询返回 invalid-session（虽也能过预检，但语义错）。
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!env.STAR_SESSION_SECRET) {
    return json({ hasStar: false, status: 'session-unavailable' }, 200, cors);
  }
  // 令牌从 POST JSON body 或 GET query 取（GET 便于手工排查，POST 为前端常规路径）
  let token = '';
  if (request.method === 'POST') {
    try { token = (await request.json()).sat || ''; } catch (e) { token = ''; }
  } else {
    token = url.searchParams.get('sat') || '';
  }
  // 2026-11-29：验签逻辑统一收敛到 resolveEntitlement，AI 入口与本页面共用同一真相源。
  // 返回契约保持不变（hasStar / starDays / starredAtDate / username / status / starRevoked），
  // 前端 labor-ai.html 的 verifyStarSession 无需改动。
  const d = await resolveEntitlement(token, env);

  return json({
    hasStar: d.hasStar,
    starDays: d.starDays,
    starredAtDate: d.starredAtDate,
    username: d.username,
    status: d.status,
    starRevoked: d.starRevoked,
  }, 200, cors);
}

/* 站长本人校验（2026-12-14，notes 网页双因子门禁）
   为什么必须服务端判：sat 是服务端用 secret 加密签发的，前端解不开也改不了；
   这里解密后拿会话里的 GitHub 数字 UID 比对白名单，前端拿到的只是
   { owner, username, uid } 结论，伪造 localStorage 改不出一个 owner=true。
   判据只用 UID（不随改名变）；令牌缺失 / 解密失败 / 过期 / 不是本人 → owner=false。 */
async function handleVerifyOwner(request, env, url) {
  const cors = {
    'Access-Control-Allow-Origin': request.headers.get('Origin') || '',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!env.STAR_SESSION_SECRET) {
    return json({ owner: false, status: 'session-unavailable' }, 200, cors);
  }
  let token = '';
  if (request.method === 'POST') {
    try { token = (await request.json()).sat || ''; } catch (e) { token = ''; }
  } else {
    token = url.searchParams.get('sat') || '';
  }
  if (!token) return json({ owner: false, status: 'invalid-session' }, 200, cors);

  const session = await openSession(token, env.STAR_SESSION_SECRET);
  if (!session) return json({ owner: false, status: 'invalid-session' }, 200, cors);

  const uid = String(session.uid || '');
  const login = String(session.u || '');
  const isOwner = uid === OWNER_GITHUB_UID;
  const out = {
    owner: isOwner,
    uid: uid,
    username: login,
    // 额外回显白名单登录名，前端可在通过后提示「已确认是站长本人」
    expectedLogin: OWNER_GITHUB_LOGIN,
    status: isOwner ? 'owner' : 'not-owner',
  };
  // 2026-12-15 站长指令：网页端随笔去掉密码框，登录确认本人后自动解锁。
  // 正文是 AES-GCM 密文，解密口令即 NOTES_KEY（仓库纪律：不写进任何文件 / 提交信息）。
  // 这里只在「确认是站长本人」时把 key 一并返回，前端仅存内存解密、不写 localStorage；
  // 非本人 / 无效令牌 / 密钥未配置都绝不带 key，与 APP 端 /notes/status 下发口径一致。
  // sat 只在本站域下 localStorage 可取，回显 Origin 不扩大越权面；本人本就持有该口令，
  // 返回给它不构成新泄露。
  // 2026-12-17 站长加固：解密口令一律不再下发到浏览器。
  // 原实现把 NOTES_KEY 明文回给页面由前端解密，等于把「永久钥匙」交到 JS 内存，
  // 抓包工具 / 注入脚本读到一次响应体，配上公网 notes.enc 即可永久离线解锁全部随笔。
  // 现改为 Worker 内部解密（/api/notes/read），本接口只回身份结论。
  out.serverDecrypt = !!env.NOTES_KEY;
  return json(out, 200, cors);
}

/* 服务端解密读取随笔正文（2026-12-17 站长指令）
 * ============================================================
 * 站长判据：只要解密发生在浏览器里，就一定有窗口 —— 顺序怎么调都防不住，
 * 因为钥匙必须在场的同一瞬间，密文也在场。
 * 所以把解密整体搬进 Worker：
 *   ① 解 sat → GitHub 数字 UID 必须等于站长；
 *   ② 服务端用 env.NOTES_KEY 现场 PBKDF2-SHA256(iter) + AES-GCM 解开 notes.enc；
 *   ③ 只把明文 HTML 回给浏览器，且 no-store / noindex / 不缓存。
 * 结果：浏览器不再请求 notes.enc，也永远拿不到口令。即便有人抓到 notes.enc
 * 或抓到这一次渲染结果，都无法离线解开历史与将来写入的正文。
 */
async function handleNotesRead(request, env, url) {
  const origin = request.headers.get('Origin') || '';
  const cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, cors);
  // 只接受本站 Pages 域发起的请求（APP 端 file:// 不走这里）。
  const originOk = origin === 'https://dujeongil-galaxy.github.io' || origin.endsWith('.github.io') || origin.indexOf('http://localhost') === 0 || origin.indexOf('http://127.0.0.1') === 0;
  if (!originOk) return json({ error: 'origin-not-allowed' }, 403, cors);
  if (!env.STAR_SESSION_SECRET) return json({ error: 'session-unavailable' }, 503, cors);
  if (!env.NOTES_KEY) return json({ error: 'not-configured' }, 503, cors);

  let token = '';
  try { token = (await request.json()).sat || ''; } catch (e) { token = ''; }
  if (!token) return json({ error: 'invalid-session' }, 401, cors);

  const session = await openSession(token, env.STAR_SESSION_SECRET);
  if (!session) return json({ error: 'invalid-session' }, 401, cors);
  if (String(session.uid || '') !== OWNER_GITHUB_UID) return json({ error: 'not-owner' }, 403, cors);

  // 密文容器仍放在 Pages 静态目录（公开可见无妨：钥匙只在 Worker secret 里）。
  const encUrl = env.NOTES_ENC_URL || 'https://dujeongil-galaxy.github.io/shuangxiugou/notes.enc';
  let payload = null;
  try {
    const r = await fetch(encUrl, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!r.ok) return json({ error: 'payload-unavailable', status: r.status }, 502, cors);
    payload = await r.json();
  } catch (e) {
    return json({ error: 'payload-unavailable' }, 502, cors);
  }

  let html = '';
  try {
    html = await decryptNotesPayload(payload, String(env.NOTES_KEY));
  } catch (e) {
    return json({ error: 'decrypt-failed' }, 500, cors);
  }

  return new Response(html, {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0, private',
      'Pragma': 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
  });
}

function notesB64ToU8(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

// 与 notes.html 原前端 derive/decrypt 完全同参数：PBKDF2-SHA256(iter, 256bit) → AES-GCM(128 tag)
async function decryptNotesPayload(payload, password) {
  const iter = Number(payload && payload.iter) || 0;
  if (!iter || !payload.salt || !payload.iv || !payload.data) throw new Error('payload-shape');
  const base = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: notesB64ToU8(payload.salt), iterations: iter, hash: 'SHA-256' },
    base, 256
  );
  const keyObj = await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['decrypt']);
  const body = notesB64ToU8(payload.data);
  const tag = payload.tag ? notesB64ToU8(payload.tag) : new Uint8Array(0);
  const buf = new Uint8Array(body.length + tag.length);
  buf.set(body, 0);
  buf.set(tag, body.length);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: notesB64ToU8(payload.iv), tagLength: 128 }, keyObj, buf
  );
  return new TextDecoder().decode(plain);
}

/* ==========================================================================
   匿名讨论投稿（2026-12-17）
   --------------------------------------------------------------------------
   为什么要加这一段
   首页讨论区的「发布交流」原先只把内容写进 React 本地 state：不发请求、
   不落库、刷新即丢，按钮后来干脆被 discussion-to-404.js 改道到
   discussion-closed.html。用户要的是「能真的收到稿」，所以补上这一层：

     POST /api/discussion/submit  投稿（默认 pending，等站长审核）
     GET  /api/discussion/list    取已审核通过的投稿（discussion-board.html 用）
     POST /api/discussion/review  站长审核：approve / reject / delete

   安全与成本
   ① 存储复用已有的 KV 绑定 STAR_RECORD（key 前缀 disc:post:），不新增资源
   ② 蜜罐字段 hp：真人看不见，机器人会填 → 命中即静默成功，不写库
   ③ 必填/长度在服务端再校验一遍，前端校验只算体验
   ④ 每 IP 每天 DISC_DAILY_MAX 条上限（KV 计数键，不依赖实例内存）
   ⑤ 审核口令复用 env.NOTES_KEY（站长已持有），不新增 secret
   ⑥ 投稿正文不记录 IP；IP 只出现在限流计数键里，不会回传给前端
   ========================================================================== */
const DISC_PREFIX = 'disc:post:';
const DISC_RL_PREFIX = 'disc:rl:';
const DISC_DAILY_MAX = 5;
const DISC_TYPES = ['avoid_trap', 'recommend_wlb', 'ask_intel'];
const DISC_TYPE_LABEL = { avoid_trap: '避雷曝光', recommend_wlb: '良心平替', ask_intel: '企业求扒' };
const DISC_LIST_MAX = 60;

// 去掉控制字符（保留 \n 与 \t）、压缩连续空行、按上限截断
function discClean(v, max) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function discDayKey(now) {
  return new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
}

function discMeta(rec) {
  // KV metadata 上限 1024 字节，这里只放列表页要用到的轻量字段
  return { ts: rec.ts, status: rec.status, type: rec.type, brand: rec.brand, title: String(rec.title || '').slice(0, 40) };
}
async function handleDiscussionSubmit(request, env, corsHeaders, clientIp) {
  const kv = env.STAR_RECORD;
  if (!kv) return json({ ok: false, error: 'storage-unbound' }, 503, corsHeaders);

  let raw;
  try { raw = await request.json(); } catch (e) { return json({ ok: false, error: 'bad-json' }, 400, corsHeaders); }
  if (!raw || typeof raw !== 'object') return json({ ok: false, error: 'bad-body' }, 400, corsHeaders);

  // 蜜罐：正常用户看不到这个字段；填了就当机器人，直接回成功但不写库
  if (discClean(raw.hp, 32)) return json({ ok: true, status: 'pending' }, 200, corsHeaders);

  const type = DISC_TYPES.includes(raw.type) ? raw.type : 'avoid_trap';
  const brand = discClean(raw.brand, 40);
  const identity = discClean(raw.identity, 20) || '在职打工人';
  const title = discClean(raw.title, 60);
  const content = discClean(raw.content, 1200);
  const proof = discClean(raw.proof, 80);

  if (!brand) return json({ ok: false, error: 'brand-required' }, 400, corsHeaders);
  if (title.length < 4) return json({ ok: false, error: 'title-too-short' }, 400, corsHeaders);
  if (content.length < 10) return json({ ok: false, error: 'content-too-short' }, 400, corsHeaders);
const now = Date.now();
  const rlKey = DISC_RL_PREFIX + (clientIp || 'unknown') + ':' + discDayKey(now);
  let used = 0;
  try { used = parseInt((await kv.get(rlKey)) || '0', 10) || 0; } catch (e) { used = 0; }
  if (used >= DISC_DAILY_MAX) {
    console.log(JSON.stringify({ event: 'disc_rate_limited', ts: new Date(now).toISOString() }));
    return json({ ok: false, error: 'daily-limit', limit: DISC_DAILY_MAX }, 429, corsHeaders);
  }
const id = now.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const record = {
    v: 1, id, type, typeLabel: DISC_TYPE_LABEL[type],
    brand, identity, title, content, proof,
    ts: now, iso: new Date(now).toISOString(), status: 'pending',
  };
if (!(await discPersist(kv, rlKey, id, record, used))) {
    return json({ ok: false, error: 'storage-failed' }, 500, corsHeaders);
  }
  console.log(JSON.stringify({ event: 'disc_submit', id, type, ts: now }));
  return json({ ok: true, id, status: 'pending' }, 200, corsHeaders);
}
async function discPersist(kv, rlKey, id, record, used) {
  try {
    await kv.put(DISC_PREFIX + id, JSON.stringify(record), { });
    await kv.put(rlKey, String(used + 1), { expirationTtl: 90000 });
    return true;
  } catch (e) {
    return false;
  }
}
async function handleDiscussionList(env, corsHeaders) {
  const kv = env.STAR_RECORD;
  if (!kv) return json({ ok: false, error: 'storage-unbound', posts: [] }, 503, corsHeaders);
  const keys = [];
  try {
    let cursor;
    do {
      const page = await kv.list({ prefix: DISC_PREFIX, limit: 1000, cursor });
      keys.push(...(page.keys || []));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  } catch (e) {
    return json({ ok: false, error: 'list-failed', posts: [] }, 500, corsHeaders);
  }
const names = keys.map((k) => k.name).sort().reverse().slice(0, DISC_LIST_MAX * 2);
  const recs = await Promise.all(names.map(async (name) => {
    try {
      const r = JSON.parse(await kv.get(name));
      return r && r.status === 'approved' ? r : null;
    } catch (e) {
      return null;
    }
  }));
const posts = recs.filter(Boolean)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, DISC_LIST_MAX)
    .map((r) => ({
      id: r.id, type: r.type, typeLabel: r.typeLabel, brand: r.brand,
      identity: r.identity, title: r.title, content: r.content, proof: r.proof,
      ts: r.ts, date: String(r.iso || '').slice(0, 10),
    }));
  return json({ ok: true, total: posts.length, posts }, 200, corsHeaders);
}
async function handleDiscussionReview(request, env, corsHeaders) {
  const kv = env.STAR_RECORD;
  const pass = env.NOTES_KEY;
  if (!kv || !pass) return json({ ok: false, error: 'not-configured' }, 503, corsHeaders);
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad-json' }, 400, corsHeaders); }
  if (!body || discClean(body.key, 200) !== pass) {
    return json({ ok: false, error: 'forbidden' }, 403, corsHeaders);
  }
const op = body.op === 'reject' ? 'reject' : (body.op === 'delete' ? 'delete' : 'approve');
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((x) => typeof x === 'string' && /^[a-z0-9-]{4,40}$/.test(x)).slice(0, 50)
    : [];
  if (!ids.length) return json({ ok: false, error: 'ids-required' }, 400, corsHeaders);
let done = 0;
  for (const id of ids) {
    const k = DISC_PREFIX + id;
    try {
      if (op === 'delete') { await kv.delete(k); done++; continue; }
      const r = JSON.parse(await kv.get(k));
      if (!r) continue;
      r.status = op === 'approve' ? 'approved' : 'rejected';
      r.reviewedAt = Date.now();
      await kv.put(k, JSON.stringify(r), {});
      done++;
    } catch (e) { console.log(JSON.stringify({ event: 'disc_review_fail', id })); }
  }
  return json({ ok: true, op, done }, 200, corsHeaders);
}

# 阿里云函数计算线路（ai-worker-aliyun）

「劳动法小助手」的**第二条线路**。Cloudflare Worker 那条不变，这个目录是阿里云侧的等价实现，
给境内直连用户用（workers.dev 在国内部分网络需要代理，阿里云函数计算 + 百炼是直连）。

## 分流规则（谁走哪条）

| 形象 | 索引 | 线路 | 落点 |
| --- | --- | --- | --- |
| A / B / C | 0 / 1 / 2 | `cf` | `ai-config.js` 的 `endpoint`（Cloudflare Worker） |
| D / E / F | 3 / 4 / 5 | `cn` | `ai-config.js` 的 `endpointCN`（本目录部署出的地址） |

- `endpointCN` 留空 → D/E/F 自动**回落** Cloudflare，面板线路条会写明「已回落」并在对话里提示一句（不静默）。
- 挂件面板头部始终显示当前线路，切换形象后同步更新。
- 请求体带 `route: 'cf' | 'cn'`，服务端只用它让 AI 在**被问到时**如实说明本次由哪条线路服务，不参与鉴权/配额/模型选择（前端字段不可信）。
- 两条线路的网络异常文案分开写：阿里云线路失败**不会**再提示「需要开启 VPN」。

## 接口契约（与 Cloudflare 版逐字对齐）

请求 `POST`，`Content-Type: application/json`：

```json
{
  "question": "1~500 字的提问",
  "history": [{ "role": "user", "content": "≤200 字" }],
  "route": "cn",
  "sat": "<OAuth 回调签发的加密会话令牌，服务端据此实时判档>",
  "parts": [
    { "type": "text", "text": "这张图几点下班" },
    { "type": "image_url", "image_url": { "url": "data:image/png;base64,..." } }
  ]
}
```

`sat` 与 `parts` 都是可选字段：不带 `sat` 按 guest 档；不带 `parts` 走纯文本。带图时服务端
自动切 `DASHSCOPE_MODEL_VISION` 白名单视觉模型，前端传的 `model` / `modelTier` 一律不采信。

响应：

| 状态 | body | 含义 |
| --- | --- | --- |
| 200 | `{ "answer": "…", "route": "cn" }` | 正常 |
| 400 | `{ "error": "question-required-1-to-500-chars" }` / `{ "error": "invalid-json" }` | 入参不合法 |
| 403 | `{ "error": "origin-not-allowed" }` | 来源不在白名单 |
| 405 | `{ "error": "method-not-allowed" }` | 非 POST |
| 429 | `{ "error": "rate-limited", "retryAfter": 3600 }` / `{ "error": "daily-quota-exhausted" }` | 限流 / 额度 |
| 500 | `{ "error": "missing-api-key" }` | 环境变量没配 |
| 502 | `{ "error": "ai-upstream-error" }` / `{ "error": "empty-answer" }` | 上游异常 |

安全口径与 Worker 版一致：CORS 白名单只放 github.io 子域 + `localhost:18970`；`question` 1~500 字；
`history` 只收 user/assistant、最多 8 条、单条截 200 字；每 IP 滑窗按服务端 `sat` 判出的档位限
（full 20 次/小时、guest 5 次/24 小时、revoked 5 次/小时，前端传的 `quotaTier` 一律作废）；
`parts` 只收 `data:image/(jpeg|png|webp);base64`，禁 http(s) 外链防 SSRF，最多 8 条、单图 7MB、
单条文本 4000 字；`max_tokens` 带图 1200、纯文本 3000。

> 已知限制（说实话）：FC 实例会被回收、多实例内存不共享，内存限流只是「够用的粗限流」，
> 与 Worker 版同级，防单 IP 脚本刷而非精确配额。要精确配额把 `checkRate()` 换成 Redis / Tablestore 计数即可。

---

## 部署步骤

### 第 1 步：开通百炼，拿 API Key

1. 打开 [阿里云百炼控制台](https://bailian.console.aliyun.com/)（需实名认证的阿里云账号）。
2. 首次进入会提示开通「百炼大模型服务」，按引导开通（有免费额度，通常新用户 100 万 tokens 级）。
3. 左侧「API-KEY 管理」→「创建我的 API-KEY」→ 复制 `sk-...` 开头的字符串。
   **这个 Key 只显示一次，务必立刻存好；它绝不写进仓库**（本仓库是公开的）。
4. 记下要用的模型名：默认 `qwen-plus`，想更省可换 `qwen-flash` / `qwen-turbo`。

### 第 2 步：创建函数（路线 A：命令行，推荐）

```bash
npm i -g @serverless-devs/s      # 装 Serverless Devs
s config add                     # 选 alibaba，填 AK/SK（阿里云控制台→右上头像→AccessKey 管理）
export DASHSCOPE_API_KEY=sk-你的key    # Windows PowerShell: $env:DASHSCOPE_API_KEY="sk-你的key"
cd ai-worker-aliyun
s deploy                         # 部署，输出里会给出 HTTP 触发器的公网地址
```

`s.yaml` 已把 `nodejs20` 运行时、`index.handler`、256MB 内存、60s 超时、
`instanceConcurrency: 10`、匿名 HTTP 触发器（POST/OPTIONS）都写好了，一般不用改。

### 第 2 步（备选）：创建函数（路线 B：控制台手点）

1. 进 [函数计算 FC 控制台](https://fc.console.aliyun.com/) → 「函数」→「创建函数」→ 选「Web 函数 / 使用示例创建」里的 **Node.js 20**。
2. 函数名 `shuangxiugou-ai-cn`，地域建议**华东1（杭州）**或离你用户近的。
3. 代码：把本目录的 `index.mjs` 内容贴进在线编辑器（或上传目录），**入口**填 `index.handler`。
4. 规格：内存 256MB、超时 60 秒、单实例并发 10（够小站用，也省冷启动）。
5. 触发器：创建 **HTTP 触发器**，请求方法勾 `POST` 和 `OPTIONS`，认证方式选**匿名（无需签名）**。
   安全由代码里的 CORS 白名单 + 限流兜着，不要开签名认证（开了浏览器直接调会 403）。

### 第 3 步：配环境变量

函数 → 「配置」→「环境变量」新增：

| 变量名 | 值 | 说明 |
| --- | --- | --- |
| `DASHSCOPE_API_KEY` | `sk-...` | 必填，第 1 步拿的 Key |
| `DASHSCOPE_MODEL` | `qwen-plus` | 可选，不填默认 `qwen-plus`（full 档用） |
| `DASHSCOPE_MODEL_GUEST` | `qwen-turbo` | 可选，guest 档用的便宜模型 |
| `DASHSCOPE_MODEL_VISION` | `qwen3-vl-plus` | 可选（2026-11-30 补回附件），带图时服务端白名单视觉模型；不填默认百炼现行 `qwen3-vl-plus`。前端无法指定此项，想换模型只改这里。 |
| `STAR_SESSION_SECRET` | 与 CF Worker 的**同一个值** | 必填（2026-11-29 服务端验签）；在 Cloudflare Worker 的 Settings → Secrets 里读不到明文，用你当初 `wrangler secret put STAR_SESSION_SECRET` 设的那个值原样填进来。本函数用它解开 OAuth 签发的 sat 令牌，实时查 GitHub 判档；配错/不配则所有用户按 guest 处理，功能仍可用但拿不到 full 额度。 |

保存后**重新部署/发布一次版本**环境变量才生效（控制台改完点「部署」，`s deploy` 的话再跑一次即可）。

### 第 4 步：拿到公网地址（自定义域名可选）

- 默认地址形如：`https://shuangxiugou-ai-cn-xxxxxxxx.cn-hangzhou.fcapp.run`
  （HTTP 触发器详情页「公网访问地址」可复制）。
- 想用自己的域名：触发器 →「自定义域名」→ 绑一个已备案域名（国内节点必须备案），
  配好路径 `/` 转发到本函数即可。**不绑也能用**，默认 `fcapp.run` 地址足够。
- 自测一发（把地址换成你的）：

```bash
curl -X POST "https://shuangxiugou-ai-cn-xxx.cn-hangzhou.fcapp.run" \
  -H "Content-Type: application/json" \
  -H "Origin: https://dujeongil-galaxy.github.io" \
  -d '{"question":"加班费怎么算","route":"cn"}'
```

返回 `{"answer":"...","route":"cn"}` 就通了。返回 403 说明 `Origin` 头没带或不在白名单。

### 第 5 步：把地址填进前端

打开根目录 `ai-config.js`，把地址填进 `endpointCN`（注意末尾不要多空格）：

```js
window.SXG_AI_CONFIG = {
  endpoint: 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev', // 线路 cf
  endpointCN: 'https://shuangxiugou-ai-cn-xxx.cn-hangzhou.fcapp.run', // 线路 cn
};
```

改完按仓库纪律把 `index.html` 里 `ai-config.js?v=` 的版本号 +1（否则线上一堆缓存读旧值），
再跑 `node scripts/verify.mjs` 与 `node scripts/test-ai-route.cjs`，全绿再提交。

### 第 6 步（2026-11-29 必做）：服务端验签 + 前端切网关

旧版 CN 线路是前端直连硅基流动、API Key 用字符干扰藏在 `labor-ai.html` 里——
懂 JS 的人两分钟就能还原，Key 等于公开；限流和档位也全在前端，改 localStorage
就是满级。本函数已改为**服务端权威判档**：用 `STAR_SESSION_SECRET` 解开 OAuth
令牌 sat、实时问 GitHub「现在还 Star 吗」，自己算档位，前端传的 `quotaTier` 作废。
切过去要两步：

1. 配好 `STAR_SESSION_SECRET`（见上表），重新部署函数。
2. 打开根目录 `labor-ai.html`，把 `CFG.cn.gateway` 从 `""` 改成第 4 步拿到的公网地址：
   ```js
   gateway: "https://shuangxiugou-ai-cn-xxx.cn-hangzhou.fcapp.run",
   ```
   改完按仓库纪律把 `labor-ai.html` 的资源版本号 +1（若有）、跑
   `node scripts/verify.mjs` + `node scripts/test-ai-worker-aliyun.cjs`，全绿再提交。
   `gateway` 留空时 CN 仍走旧的硅基流动直连（部署前不破坏现有用户）；填上才切服务端。

**行为差异（如实说明）**：走网关后 CN 由服务端按档位选百炼文本模型（full=`qwen-plus`、
guest=`qwen-turbo`）；**图片附件已支持**（2026-11-30）：带图时服务端自动切白名单视觉模型
`DASHSCOPE_MODEL_VISION`（默认 `qwen3-vl-plus`），并压低输出到 1200 tokens。与 CF 线路一样，
网关模式仍是**一次性返回**，不会逐字流式显示。附件门禁仍由前端按 Star 状态控制，服务端不另开口子。
永久撤销（撤 Star 后即使再点回来也不恢复）依赖 CF 的 `STAR_RECORD` KV，本函数
没有等价 KV，降级为实时验签（取消即锁、再点回来会恢复）——CF 线路不受影响。

### 回滚（应急）

把 `CFG.cn.gateway` 改回 `""` 并 bump 版本号，CN 立刻回落硅基流动直连，功能不中断
（但回到「Key 在前端 + 前端判档」的旧风险状态，仅作应急）；阿里云函数可在控制台
直接停用或删掉。旧版 `endpointCN`（已删的挂件系统）与本文无关，以本页为准。

---

## 本地自测（不联网、不花钱）

```bash
node scripts/test-ai-worker-aliyun.cjs
```

桩掉 `fetch` 与 `process.env.DASHSCOPE_API_KEY`，覆盖：CORS 白名单、OPTIONS 预检、
输入校验、history 清洗、限流 429、缺 Key 500、上游 429/502、`route` 提示词与回声、
以及**输出契约与 Cloudflare 版一致**（同样的 error 字符串，前端才能一套逻辑吃两条线路）。

## 费用与配额

- 函数计算：每月免费额度含 100 万 GB·秒 + 200 万次调用，本站量根本跑不完。
- 百炼：按 token 计费，`qwen-plus` 有免费额度；额度用尽时上游会回 429，前端提示「稍后再试」。
- 两处都是「免费额度内基本零成本」，与现有的 Cloudflare 免费层定位一致。

> **CI 推送规则（2026-12-07 新增，长期有效）**：每次推送前必须先在本地跑一遍全量校验、确认所有 CI 检查项全绿，全绿才准推送；禁止推完再补验、等 CI 红了再修——「推完才出问题」会不断触发邮件告警。README 改动也要四语同步后再推。

# README 细则（长段落完整原文归档）

> 站长 2026-11-14 定规：段落过长只写摘要，其余内容单独成页；同日后半追加要求全部文档同样办理。
> 本页收存从 `README.md` 搬出的**完整原文**：README 只留精简摘要与本页锚点链接，口径以本页为准。逐批改动明细不在这里重复，仍按时间倒序见 [最近更新.md](最近更新.md) / [CHANGELOG.md](CHANGELOG.md)。
> 本页只收长段落原文，不新增口径；若 README 摘要与本页冲突，以本页全文为准。

---

<a id="pitfalls-react"></a>

## 1. React 渲染 DOM 补丁（原「六件最容易踩坑的事」第 6 条）

6. **往 React 渲染的 DOM 里手动插节点，必须假设它会被移位**：

   本站是「React 渲染后用 `index.html` 里的脚本抓 DOM 再改写」的事后打补丁架构。
   **React 重渲染时按位置复用 DOM 节点** —— 卡片被搜索过滤掉后，React 会把那个节点
   原地改写成另一张卡（只更新文本，不重建节点）。而你手动插入的额外子节点
   **React 不认识，文本更新不会清掉它**。

   真实故障：搜索框输入 `HU`，苹果卡消失，但苹果专属的「富士康补充说明」
   留在了华为卡里（`PITFALLS.md` 1.10）；以及搜索无匹配词（如「啊」）时，
   说明框孤零零挂在空搜索面板里（同节 1.10 第二变体）。

   ⚠️ **反向的坑（2026-10-22 修复）**：修 bug ③ 时加的「搜索框一有输入就无条件
   摘除说明框」这条闸，把「说明框只属浏览态」当成了硬规则 —— 结果搜索**命中苹果卡**
   的词（如搜「苹果」）时，苹果卡明明在结果列表里，说明框却被摘掉了（站长截图）。
   **判据必须是「目标卡片在不在当前可见列表」，而不是「有没有在搜索」**。
   「过滤态就一律隐藏」和「过滤态就一律显示」同样是错的。

   写这类补丁必须遵守三条：

   ```js
   // ① 先清后插，不能「已存在就跳过」——那样错位后永远无法纠正
   var existing = document.getElementById('my-note');
   if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

   // ② 目标卡片不在当前列表时，直接不插入
   var target = /* 在当前可见卡片里找 */;
   if (!target) return;

   // ③ 目标卡片「在 DOM 但整棵子树被隐藏」时同样摘除
   //   （沿祖先链查 inline display:none，覆盖筛选的隐藏方式），
   //   且同步清理（不等防抖，防残留一帧）——但只在目标卡片确实不可见时清理，
   //   搜索命中目标卡片时必须保留，否则会误伤正常场景。
   ```

   并且**搜索输入 / 品类评级切换后都要重新调用** —— 这两个操作都会改变卡片列表。
   识别目标卡片用**标题**（卡内 h2/h3）而不是全文子串：华为卡的同品类替代
   推荐区也含「Apple (苹果中国)」，全文匹配会把说明框误插进华为卡。

   改完用 `npm run test:apple-note` / `npm run test:starbucks-note` 验收：
   它用无头浏览器跑真实 React 搜索，覆盖「搜中目标卡保留 / 无匹配词摘除 /
   清空复原 / 搜别家不泄漏 / 子树被隐藏时摘除」五类场景
   （测React 受控输入要用原生 `value` setter 绕过其value tracker，否则事件不触发）。

   现有的 `insertAppleNote()`、`insertStarbucksNote()` 和 `insertAllCustomCards()`
   都是这个模式，改动时留意。

   ⚠️ **平行实现必须一起改（2026-10-22）**：苹果补充说明与星巴克「消费入座」公告
   是同一套机制的两个平行实例（`insertStarbucksNote` 逐条照搬 `insertAppleNote`
   的判据）。只改一段会造成「同一页面两种行为」，且后来者看不出来 ——
   `verify.mjs` §20i 用镜像断言盯着两段结构（标识符与判据写法），漂移即判红。
   另注意 `scripts/check-inject-idempotent.mjs` 按**花括号配对**切函数体
   （早期按「下一个 function 声明」切，新增平行函数后直接把两个函数体粘在一起、
   eval 语法错误）—— 往这两个函数后面再加新函数时，别再改回脆弱定位方式。


---

<a id="adslot"></a>

## 2. 广告位设计稿与缓存落盘

- **四张广告海报两两互异，第一张不与第二张同风格**（站长 2026-11-10 要求胖东来稿与招商稿不得同风格，2026-11-11 追加第一、二张也不得撞脸，2026-11-28 新增星巴克稿后扩到四张）：① 陆喜依＝深蓝渐变＋金色挂牌＋圆印章＋同心弧＋聚光；② 胖东来＝砖红纯色＋米白「运单／号外」横条＋橙色装订边＋粗报头线，桌面稿与手机稿同款；③ 星巴克＝星巴克绿纯色＋白色手机轮廓＋下载箭头＋白色胶囊 CTA（App 下载意象）；④ 招商＝暖白纸面＋细网格＋虚线空位框＋描边大字＋`VACANCY` 方章。四套 defs 前缀分别是 `lx-` / `nd-` / `sbx-` / `rw-`，互不借用。机器强制 `verify.mjs` §32c + §36a/§36b：任一稿混入另一套特征即判红。
- **广告位设计稿是站点自绘矢量图**：`assets/ad-luxiyi.svg`（陆喜依品牌广告）、`assets/ad-pangdonglai.svg`（胖东来广告）、`assets/ad-starbucks.svg`（星巴克 App 下载广告）、`assets/ad-recruit.svg`（招商卡衬底）由本项目绘制，不含任何外链与 URL，属站点自带设计素材，**不是站长提供的口述素材**，不适用下节的 `.enc` + blob 规则；`assets/luxiyi.jpg`（站长给的 mascot）是历史存量品牌 logo，按 §22c 白名单沿用，广告位与搜索结果品牌卡共用单一真相源；`assets/pdl.png`（胖东来 logo）同为历史存量品牌 logo，只用于广告卡头像与站内品牌卡。
- **胖东来广告卡务必写清对待劳动者的态度**（站长 2026-11-10 晚，19:48 修订）：广告里必须写明视频提到的胖东来**对待劳动者的态度**（货车司机送货也能体会到尊重），并写明这正是它挂上公益广告位的原因；文案画进 `assets/ad-pangdonglai.svg` 的 `<text>`（三条基线严格递增），**可见文案里不许再出现「备注」两字**，HTML meta 只留一行说明，品牌名与头像只链站内 `brand/pdl.html`。
- **胖东来入口：点击弹居中弹窗，给淘宝店与抖音主页两条真链接**（口径来源：站长 2026-11-27 先要求撤除微信小程序、改用淘宝链接，随后改为沿用既有弹窗风格，既推荐淘宝购物也引导访问抖音）：旧的微信小程序口令 / 复制 / toast 整套**已撤除，不得回潮**。整张广告图与 CTA 的 `href="#"` 只做 trigger，带 `data-sxg-share="pdl"`，点击 `preventDefault` 后开**居中弹窗**——照 `liangpei-ad.js` 2026-11-19 lp-modal 那套风格（半透明遮罩 + 白卡 + ×/点遮罩/Esc 三种关闭 + `display:none↔flex` 硬切换，不碰 opacity/visibility 过渡防卡帧），独立类名 `sxg-adslot__modal`。弹窗里两条真 `<a>`：`PDL_TAOBAO`（站长给的淘宝店，只留零参数裸店址，能打开店铺即可，不挂任何推广/追踪参数）与 `PDL_DOUYIN`（站长给的抖音主页），均 `target="_blank" rel="noopener"`；陆喜依天猫店 `TMALL` 同样是零参数裸店址。CTA 可见文案与 `aria-label` 同步写「点此查看淘宝店与抖音 / 打开胖东来淘宝店与抖音主页入口」，卡内零口令/微信字样、零商城链接。机器强制 `verify.mjs` §29l + §36c/§36d/§36e、挂 CI 的 `test-adslot.cjs` 真点击测试、本机 `cdp-pdl-adcheck.cjs` 真点击验收。
- **星巴克卡：学 AD1 陆喜依，且必须明确告知点击会跳到哪里**（站长 2026-11-28 指令要点：新增一张星巴克广告卡，落地腾讯应用宝的星巴克 App 下载页；参照第 1 张陆喜依那张的路数；**点击前必须让用户知道会跳到哪里，不许一声不吭**）：落地页是腾讯应用宝的星巴克 App 官方下载页 `https://sj.qq.com/appdetail/com.starbucks.cn`（包名 com.starbucks.cn，开发者为星巴克企业管理（中国）有限公司），**零参数**；整图与 CTA 都是真 `<a href>`，新标签打开、零弹窗二次确认（弹窗二次确认是胖东来那套，两张卡的路数不同）；**「点击会跳到哪里」必须写进可见文案**——卡面另起一行跳转说明（写明落地页与域名 `sj.qq.com`）、CTA 文案写明「腾讯应用宝…（新标签页打开）」、海报里也印一行白字、`aria-label` 同步；只塞进 `title`/`aria-label` 让人看不见，等于一声不吭，机器强制 `verify.mjs` §47b/§47c + `scripts/test-adslot.cjs` 真 DOM 断言。品牌名与头像只链站内 `brand/starbucks.html` 与 `assets/starbucks.svg`。
- **广告页下方另有一行「排名不分先后」备注**（站长 2026-11-28 指令要点）：标题栏已有一句「公益广告位 排名不分先后」，卡面下方（导航条之后、免责脚注之前）再加一条独立备注行，写明本栏广告排名不分先后、上架顺序与本站给出的双休评级高低无关——轮播有四张卡、上架先后不同，不写明容易被读成「排在前面＝本站推荐它」。机器强制 `verify.mjs` §47d。
- **广告位不得挂视频链接**：广告位（脚本、三张 SVG、渲染 DOM）不得挂任何短视频单链；唯一例外是站长 2026-11-27 指定挂在胖东来**居中弹窗**里的抖音**主页**链接（`www.douyin.com/user/...`），它不是视频单链、不进卡片与海报。`v.douyin.com` / `b23.tv` 短链仍全链路禁止（`scripts/verify.mjs` §29j/§29k + `scripts/test-adslot.cjs` 有反向断言）。
- **广告位所有天猫入口必须真可点**：整张广告设计图与 CTA 提示词都是 `<a href>`（零参数店铺首页、`target="_blank"`、`rel="noopener"`），品牌名仍指站内详情页；不许再出现「看着像链接其实是 `<div>`」的静默失效。
- **手机端必须单独验收，不能拿桌面双视口 PASS 交差**（2026-11-10 站长在手机上发现新建公益广告位穿模，由此立规）：桌面稿 1200×300 等比压到 356px 宽后小字只剩 5~8px、糊成一片，窄屏一律由 `<picture>` 切到 `assets/ad-*-mobile.svg` 四张**手机专用** 400×240 设计稿（字号放大两倍以上、三条基线重排），首页带 `media` 预热；`z-index:9000` 的 fixed **悬浮**圆钮与卡片边界相交时由 `keepClear()` 临时避让、离开视口即恢复（不碰 100000 级提醒弹窗）。机器强制 `verify.mjs` §35a~§35f + `scripts/test-adslot-mobile.cjs`（挂 CI）+ 本机 `scripts/cdp-adslot-mobile-audit.cjs`（320~414 五档真渲染、量包围盒与遮挡、判红退出 1，**绝不隐藏任何浮层再截图**）。
- **广告位内容一律居中**：卡片 `align-items:center` + `text-align:center`、信息条 `justify-content:center`；左右箭头放在卡片下方导航条，不得绝对定位盖住招商卡标题。
- **缓存一律放 D 盘**（2026-11-09 站长要求，C 盘空间吃紧）：统一缓存根 `D:/WorkBuddy-Cache/`（`edge-profiles/` / `shots/` / `tmp/` / `trash/`），可用 `SXG_CACHE_DIR` 覆盖；所有 `--user-data-dir` 必须经 `scripts/_cache-dir.cjs` 的 `cacheRoot()` 解析，不许再写回 `scripts/` 或 `%TEMP%`（历史上堆过 523 个 Edge profile）。非 Windows / CI 自动回落到系统临时目录。
- 机器强制：`scripts/verify.mjs` §29（含 §29j 去「备注」/ §29k 零视频链接 / §29l 链接与可见文案）、§32c + §36（三稿互异 / 点击复制 / 真点击验收）、§35（手机端）+ `scripts/test-adslot.cjs` / `scripts/test-adslot-mobile.cjs`（挂 CI 的「拼音搜索测试」job）；改规则、改组件都要同步改断言并做故障注入。


---

<a id="byd"></a>

## 3. 比亚迪卡片备注栏

- **2026-12-12 直营门店话题全撤**：原抖音「BYD直营员工维权」指称直营门店强制加班那条，按站长指令从首页卡面红框、详情页证据条目、公示区登记三处一并删除，站内不再保留该话题——含失效短链 `kKmeU180irU`、车主身份说明与旧专题入口，全部撤干净。
- **卡面备注栏挂两只框**：BYD 是内置卡，数据在压缩 bundle 里不能改；用 `byd-expose-patch.js` 在渲染后的 DOM 上插框（幂等标记 + MutationObserver 兜底 React 重渲染）。① 11-13「法务部悬赏征集黑公关线索」站长点评（琥珀色，原第二只，现上移第一）；② 都江堰比亚迪抖音号那篇《买车之前，先看清谁在替比亚迪说话（2026-11-16 晚）》的**标题 + 站内链接**（蓝色，指向 `./byd-report.html#archive-20261116`，原文唯一副本在那页，卡面不复制正文）。
- **公示区计数由生成器算**：重跑 `gen-evidence-board.py`，`ev-byd` 现 4 条证据、可点链接 3 条（撤掉那条无可点链接的证据后由生成器现场重算，不手改 `data-n`/`data-l`）。
- **备注栏外链口径放开一条（仅限 BYD 卡）**：卡面只挂 11-13 那条抖音短链 `https://v.douyin.com/3oI-7tZ12R8/`（`rel="nofollow noopener"` + `target="_blank"`，新窗口打开）；都江堰那条走站内相对链接，不计外链。其余外链一律不进卡面。视频时长实测约 1 分 50 秒、按站长要求**不推广**，框内明写「本站只挂线索、不作推广」「未核实」。
- **卡面标签区把旗下子品牌写完（2026-11-13 站长指令）**：`patchBrandTags()` 在渲染后的 DOM 上把「秦/汉/海鸥电动车」这**一个**标签扩成全景——王朝网（秦/汉/唐/宋/元）· 海洋网（海鸥/海豚/海豹/驱逐舰/护卫舰）· 腾势 · 方程豹 · 仰望 · 弗迪电池 · 比亚迪电子；bundle 里原有的「车载储能」「汽车周边」两个标签原样保留、不重复追加。**不动压缩 bundle**，幂等标记 + 重渲染后自动重补。
- 机器强制：`scripts/verify.mjs` §30 + `scripts/test-byd-expose.cjs`（挂 CI 的「拼音搜索测试」job）；改文案、删补丁都要同步改断言并做故障注入。


---

<a id="evidence"></a>

## 4. 详情弹窗证据链公示跳转

- **两类弹窗一视同仁**：无论清单值是内置 React 卡还是自定义卡，打开详情弹窗后，底部「生成我的投票小票」同排左侧都要有「跳转到证据链公示」按钮。内置弹窗是 `div.pt-2.flex.justify-end.gap-2`，自定义弹窗是 `div.sxg-actions.right`；`evidence-jump-patch.js` 用同一个锚点按钮定位两种容器，不改压缩 bundle、不改 `custom-card-actions.js`。
- **完整定位，不是打开页面顶部**：点击后先关弹窗 → 展开默认折叠的公示区 → 展开该品牌 `<details id="ev-…">` → 滚到眼前 → 浅青色高亮 → 写入可分享的 `#ev-…` 锚点；带锚点打开首页也会自动定位。只滚到公示区标题不算完成。
- **真相源单一**：目标从 `#evidence-board details[data-b]` 运行时反查，不许在补丁里写死品牌名清单或 URL。匹配逐层放宽：品牌名归一化（去空白/分隔符、英文小写）→ 去括号（「工商银行」对「工商银行 (ICBC)」）→ `customCardsConfig` 的 id 去 `-card` 查 `data-b` → 公司名归一化。
- **无条目如实降级**：虚拟对比卡等没有公示条目的品牌，展开总览并提示「暂无独立证据链公示条目」，不编造证据、不假装命中。
- 机器强制：`scripts/verify.mjs` §31 + `scripts/test-evidence-jump.cjs`（挂 CI 的「拼音搜索测试」job）；改口径要同步改断言并做故障注入。


---

<a id="batch-1110"></a>

## 5. 2026-11-10 批次口径（公益广告位 / 6 秒倒计时 / 新闻登记 / 随笔年内上线）

- **广告位统一叫「公益广告位」**：所有可见文案、`aria-label`、两张自绘 SVG 角标一律改名；第二张卡由「广告位招商中」改为「公益广告位 · 虚位以待」，明确免费展示、非商业招商。
- **广告位不许被挡住**：真渲染量出两类遮挡——招商卡 SVG 中央 `circle r=102` 圆形印章把文案圈住压字（改横向白底横幅，文案区零线条）、`.dyp` 全屏推广弹窗 `blur(2px)+55% 黑` 把整块广告位糊掉（遮罩减淡去模糊，弹窗面板、倒计时与引流按钮原样保留）；广告位独立层级 9995 压过右侧推广浮层 / 吸底条 / 悬浮按钮，导航条底部留白 14px。
- **拼音搜索删空返回动画强制 6 秒**：`filter-flash.js` 搜索清空走 `flash(0,'search')`，硬 deadline `forcedUntil` 让 hold/release、评级点击、重复 Backspace 都不得提前撤除；遮罩内每秒显示「正在加载缓存，请稍后x秒」；评级切换仍 500ms +「加载中…」。契约另一侧 `search-clear-order-fix.js` 注释同步，两侧必须同改。
- **新闻事件登记**：罗技授权店铺侮辱消费者广告、常州星宇股份后续进展，用 `news-incident-patch.js` 配置驱动在两张内置卡渲染后插登记框（幂等 + MutationObserver）。原始报道链接只放详情页与首页公示区供搜索引擎收录，卡片默认只链站内详情页；**唯一例外（2026-11-14 站长指令）**：理想汽车卡备注栏登记抖音「理想 L8 高速方向盘突然拉不动」证据链，走 `item.extLinks` 白名单挂 1 条短链（`rel="nofollow noopener"` + `target="_blank"`），框内写明「只挂线索、不作推广」「视频内容未核实」，**未声明 `extLinks` 的项仍执行零外链**。罗技事件与双休评级无关、不据此调整 A 级；星宇「遭到报应」是口述判断，只登记可核查事件链，**不作因果认定、不写「报应」**，并写明客户调查／交易所核查不等于认定违规、官方通报未认定违法解除。
- **站长随笔红色提示语全部删除**：锁屏两条红色公告合并为一条中性色「年内上线」公告，说明故事仍在写，并讲清 GitHub Star 持有天数决定上线后访问、提前点亮可免等待；不抄口述原话。加密正文未改动，不需要重新加密。
- **证据链公示跳转（上一批已完成）**：站长本批截图里看到的是网络卡顿回退的旧缓存页；`evidence-jump-patch.js` 已覆盖内置 / 自定义两类弹窗，陆喜依点按钮精准落到 `#ev-luxiyi`（无头 Edge + CDP 真渲染复核 PASS）。
- 机器强制：`scripts/verify.mjs` §17b / §29 / §32 / §34 + `test-news-incident.cjs` / `test-news-scope.cjs` / `test-search-clear-flash.cjs` / `test-adslot.cjs` / `test-notes-agree.cjs` / `test-evidence-jump.cjs`（挂 CI）；改动必做故障注入。


---

<a id="brand-scope"></a>

## 6. 品牌专属内容不串卡

- **只写一家企业，就只许出现在那一家企业的卡上**。2026-11-10 全站检查实测：罗技登记框 65 份、常州星宇登记框 40 份，散落在 103 张无关自定义卡（阿里巴巴 / 蚂蚁 / 百度 / 零食有鸣……）。根因不是写错文案，而是 `index.html` 用 `templateCard.cloneNode(true)` 从内置卡克隆自定义卡：A 级模板恰好是罗技卡、C 级模板恰好是星宇卡，补丁插在模板上的登记框被整块复制，带框的自定义卡又会被当成下一张卡的模板，越滚越多。
- **克隆只继承骨架，不继承内容**：`index.html` 克隆后立刻按 `SXG_CLONE_STRIP_NODES` / `SXG_CLONE_STRIP_ATTRS` 两张表剥离所有品牌专属注入节点与「已处理」标记属性；只有 class 没有 data 属性的注入节点（如 `.sxg-localnote`）也要单独剥离，否则清了幂等标记却留着节点会被补挂成两行重复提示。**新增品牌专属补丁必须把标记加进这两张表**，`scripts/verify.mjs` §34a 反查所有补丁的 `setAttribute('data-…')` 逐一核对，漏一个判红。
- **补丁侧还要有品牌绑定自愈**：`news-incident-patch.js` 每轮先按卡片标题归属清理挂错卡的框，再只在自己的卡上补挂一份（`cleanupMisplaced` + `dedupeOn`）。DOM 节点被克隆 / React 复用后，只插不清的补丁一定会把内容带到别的品牌名下。
- 机器强制：`scripts/verify.mjs` §34、`scripts/test-news-scope.cjs`（jsdom 复现克隆污染 + 自愈）、`scripts/cdp-fullsite-audit.cjs`（无头 Edge 真渲染全站扫 176 张卡，初始 / 搜索后 / 清空后三阶段零串卡、零重复提示，罗技与星宇各恰好 1 份）；本机跑法 `node scripts/cdp-fullsite-audit.cjs`。


---

<a id="assets-blob"></a>

## 7. 素材链接规则（blob 格式 / 素材不得明文入库）

**除非站长明确表示「明文」，否则站长提供的截图、图片、短视频、附件等素材一律使用 blob 格式，不得把素材原始文件明文提交进 GitHub 仓库。**

参照本仓库 `why-shuangxiugou.html` 的「照片彩蛋」：仓库里只放 `.enc` 密文容器（`scripts/encrypt-photos.mjs` 生成，PBKDF2-SHA256 21 万次 + AES-256-GCM），页面 `<img>` 只写 `data-enc`、不写 `src`，浏览器本地解密成 Blob 后用 `URL.createObjectURL` 生成 `blob:` 地址写进 `img.src`。页面源码与仓库里都没有可直接打开的静态图片地址。**不要再向站长索要「blog 地址」，也不要把素材塞进站内目录用完整 https 链接引用**——站长 2026-11-07 说的是 blob，当时被误听成 blog，据此做过的一轮站内目录迁移已撤销。

范围：这条管的是**站长口述／提供的素材**。品牌 logo 等站点自带的设计素材（`assets/` 下历史存量）不在此列；加密随笔 `notes.html` 的正文里不放素材外链、不引用仓库内素材路径（正文只有密文，素材一律不上传）。**例外（2026-11-16 站长定稿）**：第 11 章的车道示意静态帧按站长明确要求改为 `data:` URI 内联，图片数据随正文一起进 AES 密文，仓库里没有可直接打开的明文图片；两处 GIF 及 `ch11/` 目录已撤。对面站点 `dating-data-factcheck/picks.html` 的两张评论区截图已按此规则用 `.enc` + blob 落地（`shot-vault.js` + `scripts/encrypt-shots.mjs`）。

配套机器强制：`scripts/verify.mjs` §22 检查本规则原文存在、随笔正文不含仓库内／外部素材引用（只拦非 `data:` 的 `img src` 与 `./ch11/`、`./assets/` 等路径）、仓库根与非 `assets/` 目录不得新增明文素材（用 `git ls-files` 只看已跟踪文件）。对面站点 `dating-data-factcheck` 的 `.github/scripts/check_site.py` 另有一份更严的同源检查（含密文容器结构、口令一致性、`createObjectURL` 链路）。规则不能只写在文档里——**改规则、加素材都要同步改断言并做故障注入**，否则等于没记。


---

<a id="notes-style"></a>

## 8. 随笔文风

站长 2026-11-07 指随笔 8.1「语气过于僵硬，且 AI 味严重」。按口述改写成正文时：

- **像人在讲话，不像在写说明。** 短句叙事；不要提纲式开头，不要把同一个澄清换三种说法连说三遍，不要机械对仗式的收尾，也不要反复叮嘱读者别混淆——要澄清，一次就够。口吻参照相邻的 7.1 / 8.2 / 8.3。
- **不要把两件事写进同一句里比较。** 站长 2026-11-07 在 8.1 上标红了「大概」「跟这条帖子不是同一件事」「跟这条动态不是一回事」：各件事分段各说各的就行，别用「不是一回事／不是同一件事」这类显式澄清句反复否认关联（越否认越像有关系），也别「大概＋还是＋记不清」三重模糊叠在一句里。要区分两件事，靠分段和叙事顺序，不靠叮嘱读者。
- **事实点在叙事里自然带出**，别每段都套一层防误解的限定句；改的是措辞和结构，本意一个字不能变。
- 原有纪律不变：可优化语言但不改本意；带攻击性／情绪的话逐字保留且独立成段；记不清的细节照写「记不清／懒得查」，不代查、不编造、不替站长圆口径。
- **机器强制**：`scripts/verify.mjs` ⑩f 只锁事实要点与「三件事各占一段」的结构（不锁死措辞，正常润色不该判红），⑩g 把典型套话、显式比较句和「大概＋年份」列黑名单防回退。规则不能只写进文档——改文风后同样要跑带 `NOTES_KEY` 的全量校验、做故障注入，再用无头 Edge + CDP 走完整解锁链路截图肉眼验收。

改正文固定三步：覆盖 `notes-备份/notes-plaintext-current.md` 并另存时间戳副本 → `encrypt-notes.mjs --key=…` 只替换 `PAYLOAD` 行（页面结构一字不动）→ 带密码跑 verify 全量。


---

<a id="header"></a>

## 9. 顶栏按钮组成与两处显隐开关

**桌面顶栏自左向右固定六枚，顺序不许随手调换**：

| 序 | 按钮 | 由谁生成 | 落位 |
|---|---|---|---|
| 1 | `+ 提交数据 / 申诉` | `custom-card-actions.js` | 顶栏最左 |
| 2 | `★ Star on GitHub` | 站点原生，`header-menu-patch.js` 打理分组 | 第 2 位 |
| 3 | `☕ 打赏赞助`（`sponsor.html`） | 站点原生 | 第 3 位 |
| 4 | `🔑 Login GitHub` | `header-menu-patch.js` 下半段 | 第 4 位 |
| 5 | `匿名邮箱`（指向 `https://m.kuku.lu/cn.php`，文字前带信封 LOGO） | `anon-mail.js` | `insertAfter(Login)` |
| 6 | `分享本站`（带内联分享 LOGO，点开站内分享卡片） | `share-entry.js` | `insertAfter(匿名邮箱)` |

**这六枚都不在 `index.html` 的静态标记里**，是脚本运行时注入的。DOM 里找不到、或某个入口突然消失，
先看上面四个脚本，别默认「被删了」就去补写一份新的（重复注入会出两枚同名按钮）。

**第 6 枚「分享本站」的落位是「跟着匿名邮箱走」**：桌面锚点优先级 `#sxg-anon-mail-btn` →
`#login-github-btn` → `#sponsor-entry-btn` → 顶栏最后一个按钮，逐级兜底。
所以匿名邮箱若被隐藏（`ENABLED=false`，DOM 仍在）分享按钮**照样贴着它**；
哪天匿名邮箱脚本没加载，分享按钮也不会悬空乱飞。点击一律走 `window.SXGShare.open()`，
**不许自己再造第二套分享弹窗**；`share-modal.js` 万一缺席，退化为复制当前地址 + 气泡提示。

**手机端（≤640px）顶栏只留四枚**（2026-11-13 站长口径，长期有效）：
`+ 提交数据 / 申诉`、`★ Star on GitHub`、`☕ 打赏赞助`、`分享本站`。
其余两枚——`🔑 Login GitHub`、`匿名邮箱`——收进右侧 `#sxg-fab-dock`（与六枚常驻悬浮按钮同列，
带短标签常显）；切回桌面 >640px 时它们回到顶栏原位，桌面六枚顺序不动。
手机端分享本站**留在顶栏**、排在赞助之后（匿名 / Login 已在 dock，顶栏锚点退到赞助按钮），
不再进 dock。

**右侧悬浮列顺序（2026-12-30 站长重排，桌面与手机同口径，长期有效）**：十二枚按钮从上到下统一为
`AI 对话 → 劳动维权 → 评级政策 → 证据链公示 → 成功案例 → 视频 → 同类项目导航 → 给用户的一封信 → 手气不错 → 收藏本站 → 友情链接到底 → TOP`；
版本号不是按钮，两端都垫最末。只改顺序，样式、尺寸、配色与功能不动。

- 手机端：实现只改 `mobile-fixes.css` 的 flex `order` 与 `mobile-fab-ball.js` 展开菜单的同名 `order` 表，`fab-dock.js` 的 `ORDER` DOM 数组保持历史值；缓存号 `mobile-fixes.css?v=33`、`mobile-fab-ball.js?v=12`。
- 桌面端：>640px 的 `#sxg-float-stack` 按 `float-stack-scale.js` 的 `IDS` 数组从上到下排列；四项导航从 `#sxg-nav-panel` 提升为竖列一级节点才能穿插，`RAINBOW` 配色按按钮绑定不随位置变；缓存号 `float-stack-scale.js?v=13`。
- 现行折叠球（2026-12-04 起）把 ↑顶部 / ↓到底移出展开菜单，改成球体上下两颗常显圆钮，`mobile-fab-ball.js` 会在 dock 里隐藏这两枚；展开菜单可见的前十项按上述相对顺序排列，两颗滚动圆钮走代理按钮。

**两处单点开关（增减入口只改这一行，不许删代码本体）**：

| 文件 | 开关 | 当前值 | 关掉后的表现 |
|---|---|---|---|
| `anon-mail.js` | `var ENABLED` | `true` | 按钮不可见不可点，**落位逻辑与点击弹窗原样保留**，翻回 `true` 即恢复 |
| `share-entry.js` | `var ENABLED` | `true` | 分享按钮不可见不可点（留 `data-sxg-share-hidden="1"` 标记），**落位与点击逻辑原样保留**，翻回 `true` 即恢复 |
| `github-access-help.js` | `var SHOW_TRIGGER` | `false` | Star 旁不再挂蓝色 🌐 小圆钮；帮助浮层与申诉弹窗的 `[data-sxg-gh-help]` 槽位照旧保留 |

**三条禁令**：① 任何一枚不想要了，走上面的开关（隐藏），**不许删按钮本体或整段注入逻辑**——
2026-11-12 白天那次直接把 `ENABLED` 置 `false`，当晚站长看图就以为「匿名邮箱被吃掉了」；
② 动了任一开关，`index.html` 里的 `?v` 必须同步 bump（现 `anon-mail.js?v=7`、`share-entry.js?v=4`、
`fab-dock.js?v=3`、`github-access-help.js?v=3`），不 bump 用户拿到的是旧缓存，等于没改；③ 改完跑 `node scripts/verify.mjs` 与
`node scripts/test-anon-mail.cjs`、`node scripts/test-share-entry.cjs`，再用真浏览器核对六枚顺序与底色
（匿名邮箱为深青 `rgb(15,118,110)`、位在 Login 之后；分享本站紧跟其后、浅色描边、与其它顶栏按钮同款）。

**断言跟着开关走，不钉死当前布尔值**：`verify.mjs` §36t 只钉「`SHOW_TRIGGER` 机制在位 +
关掉时 `removeTrigger()` 早退 + 开着时贴 Star 常显」，`test-github-access-help.cjs` ④ 与
`test-header-expand.cjs` ⑤ 直接从 `github-access-help.js` 源码读开关真值决定断言方向。
所以把开关翻回 `true` 只需 bump `?v`，测试不会误判；但**删掉开关或改成一堆 `if` 分支里散落的隐藏，一定判红**。


---

<a id="share"></a>

## 10. 分享弹窗平台口径与防误拦截

**平台清单恒定 15 项 + 复制链接**：国内 5（微信 / QQ / 抖音 / 小红书 / 微博）、
海外 10（Discord / Facebook / X / LinkedIn / Reddit / Telegram / KakaoTalk / Line / WhatsApp / Tumblr）。
**清单不做任何条件裁剪**——不按 UA、不按网络环境、不按「哪个平台可用」动态增删，
否则站长打开只看到一半，又会被当成「平台被吃了」。

**图标一律正圆、排布上 5 下 10**（2026-11-14 站长要求分享图标改成正圆、上 5 下 10 的排布，全站一致）：
国内 5 枚一排、海外 10 枚分两排各 5 枚，`grid-template-columns:repeat(5,1fr)` 固定 5 列，
图标 48px（`max-width:420px` 时 44px）`border-radius:50%`；**列数不随 UA / 视口改**，
手机端同样 5 列（只是图标缩到 44px），避免两端排布不一致又要单独解释。

**分享项一律是 `<button data-share="键">`，DOM 上不许出现外链特征**：

| 禁止 | 原因 |
|---|---|
| `<a href="...twitter.com/intent/...">` | 广告/隐私/跟踪防护扩展按 `a[href*="twitter.com/intent"]` 这类特征整块隐藏，平台会「少几个」 |
| `target="_blank"` / `rel="noopener"` 写在平台项上 | 同上，属于典型外链指纹 |
| 把分享 URL 写进 `href` / `data-url` 等任何 DOM 属性 | 特征仍可被扫到；URL 只许活在 JS 闭包的 `shareTargets` 里 |

**点击走 `openExternal()` 三级兜底**：`window.open(url,'_blank')` →
若返回空或窗口立即被关（`!win || win.closed`，说明连新窗口也被拦）→
**复制分享链接 + toast 明说「新窗口被浏览器拦截，分享链接已复制」**。
任何环境都必须让用户拿到链接，**不许出现「点了没反应」**（原 `a href` 被拦后就是这个表现）。

**机器强制**（改这一块必须同步跑）：
- `verify.mjs` §36v：`share-modal.js` 源码内不得出现 `target="_blank"` / `rel="noopener"` /
  `href="` 拼分享 URL 的写法（注释先剥掉再判）；`data-share` 按钮化 + `openExternal` 兜底在位；
  **15 项清单键名齐全（含 `tumblr`）+ 上 5 下 10 的 `repeat(5,1fr)` 布局钉子**；`?v` 与 `index.html` / `sponsor.html` 挂载号一致。
- `test-share-modal.cjs`（jsdom，33 项）：15 项恒渲染、5 列网格与圆形图标、DOM 零外链特征、被拦（`open` 返回 `null` /
  返回 `{closed:true}`）时必复制并明说、复制类文案、打赏页链接剥 `sponsor.html`。
- `cdp-share-modal.cjs`（真浏览器官能，双视口 1440 / 390）：结构（15 项 / 国内 1 排 5 枚 / 海外 2 排各 5 枚 / 每枚正圆）
  + 逐个点击（9 个外链项含 Tumblr）+ 被拦兜底，**允许任一 `ALL_OK=false` 即失败**。
- 该 jsdom 测试已挂 CI（`.github/workflows/verify.yml`），CDP 脚本不挂 CI（需本地 Edge）。


---

<a id="bookkeeping"></a>

## 11. 改动必记账：硬性要求

- **CHANGELOG 每条必须写「改动时间 + 提交哈希」**，两条缺一不可：
  ```markdown
  ### <一句话概括>（YYYY-MM-DD HH:MM · 提交 `854d8c9`）
  ```
  时间要精确到分钟（用 `git log -1 --format="%ad" --date=format:"%Y-%m-%d %H:%M"` 取），
  不能写「大概那天」。校验脚本 **§9b** 会检查：① 每条都有时间戳+哈希；
  ② 严格按时间倒序；③ 不许出现「提交见 git log」「待回填」这类无法核验的占位。
  写完提交、拿哈希回填，不许留着占位就完事。校验脚本 §9 会核对哈希是否真实存在。
- **数字口径改了，五处一起改**：`assets/index-YthXZ9eP.js`（内置卡）、`index.html`（自定义卡）、
  `index.html` 的 `<noscript>` 兜底清单、对应的 `brand/*.html` 详情页、`CHANGELOG.md`。
  校验 §6 会逐条比对 noscript 与详情页，漏一处直接报错。
- **「计数常数」一变，测试脚本里的硬编码字面量必须同步**（本次 CI 连续红灯的根源）：
  收录品牌数 / 档位计数 / C 级卡数 / 避雷盒手写常数这类数字改动后，除了 bundle 常数与 `verify.mjs` 断言，
  还要同步两处测试脚本的字面量 —— `scripts/test-stat-filter.cjs`（初始可见张数、总卡数、
  避雷 C 卡数、四格对账 `81+31+60=172`、互斥隐藏数、避雷盒手写常数）与
  `scripts/test-molina-card.cjs`（证据链头部「共 N 家」↔ bundle 收录品牌常数 / tab 角标常数）。
  这些字面量是 CI 站点一致性校验（`verify.yml`）的断言来源，但**本地 `verify.mjs` 看不到它们**——
  漏改只会在 push 后 CI 红灯才暴露。2026-11-01 加 BOSS直聘 卡时漏改这两处，导致每次 push 都触发 CI 失败、
  GitHub 连发 5 封失败通知（修复于提交 `4c2446e`）。改完任何数字口径后，务必本地补跑
  `node scripts/test-stat-filter.cjs` 与 `node scripts/test-molina-card.cjs` 确认全绿。
  - **写法约定（2026-11-02）**：四格对账这类「三档相加等于总数」的断言，把算式写进断言文案
    （`81+31+60=172`），红了能一眼看出是哪一档变了，而不是只知道「68 变了」。
    跨文件一致性（bundle 常数 ↔ 证据链头部）则**从一侧取真值再去咬另一侧**，不要两边都写死 ——
    两边写死的断言在数据增长时会一起变红，而它本该只在「不同步」时红。
  - 顺手记一条教训：`test-molina-card` 里原来的 `/（共 68 家）/` 是**假通过** ——
    它对应的页脚文案早就被删了，它一直绿着是因为撞上了别处文本里的同一串数字。
    写死数字 + 宽松正则 = 断言会自己找地方活下来。
- **`<noscript>` 里标题的数字也是断言对象**：`全部品牌详细页（N 个）` 的 N 必须等于
  该 `<ul>` 里的唯一 slug 数、也等于 `brand/` 页数（verify §6）。标题是手工抄的、列表是脚本
  追加的，两者天然会漂；2026-11-02 就漂成过「标题 64、列表 172」——用户看到 172 张卡，
  爬虫看到一份自称 64 个的清单，而且没有任何东西会报错。
- **`<noscript>` 里不许出现 `null`**：未核实写「未核实」，平均下班写「—」。
  这段文字普通用户看不见、坏了没人举报，但爬虫和搜索结果里全是它。
- **修 bug 必须三处留痕**（2026-11-05 站长明确，2026-11-14 改为「摘要 + 专文」）：GitHub 仓库首页展示的就是 README，只写进 `CHANGELOG.md` 等于访客看不见。凡提交信息为 `fix:` 的改动，都要在 **`README.md`「近期 bug 根因（摘要）」**、**`BUG-ROOT-CAUSES.md` 专文新增章节**与 **`最近更新.md`**（顶部条目）各留一条，附真实提交哈希与真实 commit 时间；明细只进专文，不许回流 README。**光写进文档没用**：verify **§21n** 会按 `git log` 里最近一次 `fix:` 提交反查这三处，缺一处直接判红；§21o 还会检查每个未挂 CI 的 `test-*.cjs` 是否显式标了「本机专用」。规则必须配「脚本 + 校验断言 + CI」三层强制，否则下次照样漏（2026-10-19 的血泪）。
- **点名媒体就必须给可点原文链接**（2026-11-09 站长指出「说了要给证据来源」）：卡面、弹窗、详情页只要写了「另有某媒体交叉印证」这类话，同一屏就要给出该媒体的可点原文链接，不能只留媒体名。陆喜依那批曾在「详情证据」弹窗里列了腾讯新闻／济南时报／中国广告杂志／联合新闻网却一条链接都没有，底部还固定写「社区提交数据、尚未接入交叉核验」，与已有的 5 条多源交叉证据自相矛盾。现在弹窗从首页证据链公示区（唯一真相源）抽 5 条原文链接挂成面板，URL 只在 `data/imported-brands.json` 存一份，有证据链的卡底部换成「媒体报道／调查」口径。**光写进文档没用**：verify **§27** 十三条断言 + `scripts/test-luxiyi-sources.cjs` 行为测试 + CI 三层强制，防下轮改回纯文字。
- **首页右下角悬浮菜单不得擅自新增成功案例专题页按钮（2026-11-27 站长重申，长期有效）**：`nav-menu.js` 的 `ITEMS` 只保留站长逐项点名过的四项白名单（证据链公示 / 同类项目导航 / 成功案例 / 手气不错）。万州坠江专题这类成功案例专题页的直达按钮，未经逐项明确允许不得加进这里；页面内部 `data-toc` 目录树不算同一处，指令只说导航栏而未点名哪一处时先问。光写文档不够：`verify.mjs` §9c 白名单 + 不含专题直达项、`test-nav-menu.cjs` 源码断言三层强制。
- **成功案例的授权范围与品牌卡的边界（2026-11-28 补充，长期有效）**：
  - **写进成功案例 ≠ 可以在首页加按钮。** 把某个专题 / 事件定为成功案例（反面专题同样算），
    授权范围只有「在 `success-stories.html` 里出现这一条」：案例卡 + 该页自己的目录树（`data-toc`）
    + 必要的站内相对链接。它**不构成**在首页新增任何按钮 / 导航项 / 悬浮入口 / 顶部按钮的授权。
    首页右下角悬浮菜单（`nav-menu.js` 的 `ITEMS`）维持四项白名单（§9c），手机端 dock
    （`fab-dock.js`）、顶栏菜单（`header-menu-patch.js` / `top-button.js`）同理。
    先例：万州公交坠江专题曾被误读成「要在首页加直达按钮」，擅自加进悬浮菜单后撤销；
    同类误读在 2026-11-27 因缓存号复用又回潮过一次（见上一条）。
    **例外**：品牌卡详情弹窗里的「专题报道」按钮是逐项点名授权的，走
    `evidence-jump-patch.js` / `custom-card-actions.js`，不在本条禁止范围内。
  - **品牌卡默认不进成功案例页。** 站内带双休评级的品牌卡，除非站长明确点名要求，
    不得写进 `success-stories.html` 的案例条目。成功案例是独立叙述的案例（时间线、当事人、
    可核验的公开证据），评级结论仍由首页卡片与 `brand/*.html` 承载；同一件事若两边都要出现，
    两边各写各的，不互相引用、不合并成一条。
  - **光写文档不够**：`verify.mjs` §9c-2 三条断言 + `scripts/test-nav-menu.cjs` 源码断言，
    违反即判红——首页四个按钮脚本出现专题页 / 品牌详情页链接、成功案例页出现品牌详情页链接、
    或这条规则被从两份文档里删掉，都会红。
- **脚本缓存号只增不复用（2026-11-27 新坑）**：同一个 `?v=N` 一旦指向过两份不同内容，老访客的浏览器 / CDN 缓存会让已撤销的代码原地复活。本次专题按钮回潮就是 v12 先用于带按钮的旧脚本、撤销时退 v11、后来改造又 bump 回 v12。修法是把 `nav-menu.js` 升到从未用过的 v13；`verify.mjs` §9c-1 从 git 历史取所有改过该版本号的历史提交（排除引入当前号的那次提交），要求当前号严格大于历史最大值，`test-nav-menu.cjs` 同步要求 ≥13。今后任何脚本 bump 都不可回退、不可复用旧号，历史最大值断言里的下限随新号上调。
- **不记录的内容**：纯机械动作（版本号 `?v=N` 递增、公告栏同步）不单独列条，
  用 `git log --oneline --grep=公告栏` 查哈希即可。
- **压缩产物 `assets/index-YthXZ9eP.js` 是硬红线**：只读、不修改。
  要改渲染行为，一律在 `custom-card-actions.js` 这类补丁脚本里做 DOM 层修复。
  - **唯一例外（2026-11-02 明确）**：顶部四格统计与 tab 角标的**纯数字常量**允许字节级替换 ——
    就是 `children:172}`（收录品牌）、`children:81}` / `children:31}` / `children:60}`（红榜 / 大小周 / 避雷）、
    以及 tab 角标 `children:172}` 这 5 处。规则：**只换数字，不动任何结构字符**，
    改完 `node --check` + 与 `git show HEAD:版本` 做长度差核对（这次 5 处：`68→172` +1、
    `23→81` 0、`14→31` 0、`31→60` 0、`68→172` +1，合计 **+2 字符** —— 对不上就说明手抖改到了别处），
    再跑 `verify.mjs` 与 `test-stat-filter` / `test-molina-card`。
    多一个标点都可能白屏且无报错 —— 不满足「长度差可解释」就不要提交。
  - 首页卡片数据本身**不在**这个例外里：加卡走 `index.html` 的自定义卡配置（见下方数据链）。


---

<a id="import-brands"></a>

## 12. 加品牌的数据链

批量加品牌**不许手工抄五处**。真相源只有一个：`data/imported-brands.json`。

1. 改 `data/imported-brands.json`（字段：`slug / name / category / grade / policy / overtime / products / quote`，
   可选 `trademark` 与 `extraEvidence[]`）。**没核实的数字写 `null`，不许估填** ——
   详情页会渲染成「未核实 / —」，noscript 里也不许出现 `null`。
2. `python scripts/import-brands.py`：一次生成五处 ——
   `brand/<slug>.html` 详情页、`index.html` 卡片配置（`// ==IMPORTED-CARDS-START/END==`）、
   `index.html` 的 `<noscript>` 清单（`<!-- IMPORTED-NOSCRIPT-START/END -->`）、
   `projects.html` 品牌索引、`sitemap.xml`。脚本**幂等**，二次执行不会把总数累加（会排除本批次 slug）。
3. `python scripts/gen-pinyin-index.py` 重建 `pinyin-index.js`，并把 `index.html` 里
   `pinyin-index.js?v=N` 的 N +1（改了内容不 bump = 用户拿旧索引，输入联想全空，见 §20h）。
4. `python scripts/gen-evidence-board.py` 重建首页证据链公示区块与公告栏数字；
   加 `--check` 只校验不写（`verify.mjs` 用的就是它）。
5. `node scripts/verify.mjs` + `test-stat-filter` / `test-molina-card` / `test-pinyin-e2e` 全绿再提交。

**卡片锚点必须是卡片 id**：`customCardsConfig` 里新卡的 `insertAfter` 指向**上一张卡的 id**
（如 `'jml-card'`），不要指 h3 文本。100+ 张卡拿同一句 h3 当参照会互相追逐，
每轮 MutationObserver 都有 DOM 变动 → `init()` 无限重入 → 主线程卡死（PITFALLS 25.2）。

> 早年那 16 张手工卡仍写在 `index.html` 的 `customCardsConfig` 里（含 `insertAfter` 的 h3 兜底路径），
> 它们与导入卡混排，`findCardByH3()` 先走 id 快路径、再退回 h3 文本匹配。


---

<a id="doc-split"></a>

### 12.1 新增品牌卡必须登记「最新新增的企业」（2026-11-29 定规，长期有效）

**规则**：新增一张品牌卡时，除建卡本身外，**必须**同时做三件事：

1. 在 `data/imported-brands.json` 对应条目上写 `"registeredAt": "YYYY-MM-DD"`（登记日期）——
   详情页副标题会显示「登记于 YYYY-MM-DD」，这是「这张卡是新开的」的机器可读标记；
2. 在 `data/recent-brands.json` 的 `entries` 里追加一条登记（`slug / name / date / kind / grade / note / href`），
   `date` 必须与 `registeredAt` 相同；
3. 重跑 `python scripts/gen-recent-brands.py`（产出 `recent-brands-data.js`），并把首页
   `recent-brands-data.js?v=N` 的 N +1（§21h 会检查「改了文件没 bump 缓存号」）。

**为什么**：首页公告栏右侧「最新新增的企业」按钮点开的面板，展示的就是这份登记列表
（按登记日期倒序取最新 5 条，`displayCount` 可调）。只建卡不登记 = 新卡在这个入口里根本不存在，
读者从首页看不到它，「一共收录了多少家」与「最近加了什么」两件事对不上。
2026-11-29 三张新卡（三只松鼠 / 京东外卖 / 铂智）建完没登记，面板还停在 11-15 的两条上，被站长当场指出。

**适用范围**：**任何建卡方一视同仁**——站长本人、任何 AI 助手（Claude Code / Cursor / Copilot / …）、
手工建卡，一样；没有例外，也没有「先上线、回头再补」这种说法。

**机器强制**（verify §55）：

- 登记列表每条都对得上真实卡：详情页存在 + 详情页档位徽标与登记评级一致 + `href` 指向真实文件；
- 留了 `registeredAt` 的卡必须在登记列表里，且日期一致；
- 详情页副标题标了「登记于」的卡必须在登记列表里，且日期一致（手写卡同样适用）；
- 面板产物 `recent-brands-data.js` 与登记列表重算结果逐字一致；
- 规则文本必须同时在 `README.md`、`README-细则.md`、`AGENTS.md` 三处在位（规则被删也判红）。

**故障注入**（改完必须验一遍）：从登记列表删掉一条新卡 → §55c/§55d 判红；
把 `registeredAt` 改成与登记不同的日期 → §55c 判红；把某张卡详情页的「登记于」删掉 → §55d 判红；
手改 `recent-brands-data.js` 让面板与列表对不上 → §55e 判红。

### 12.2 全站数字随企业总数同步（2026-12-27 定规，长期有效，verify §89 机器强制）

新增企业使总数从 196 变为 197 时，除 §12.1 的「最新新增的企业」登记外，**全站现行口径的旧数字必须一次同步**：首页 `meta description`、滚动公告 `#evidence-notice`、证据板 `data-ev-brands` / 标题与统计、页签角标、`ai-notice-patch.js` 滚动正文、`companies.html`、`scripts/build-companies.py`、四语 README（含卡片数与「收录 N 家」）以及 `scripts/test-home-tabs.cjs` / `scripts/verify.mjs` 断言，全部统一到同一数字；变动的补丁脚本同步 bump `?v`。历史变更记录（`CHANGELOG.md` / `最近更新.md` / `BUG-ROOT-CAUSES.md`）和带日期的沿革说明按原样保留，不追溯改写。漏改任一现行入口 → §89 判红。
## 13. 文档分工（别写错地方）

| 文档 | 只写这些 |
|---|---|
| `README.md`（本节） | 规则、流程、口径约定 —— **不堆改动明细**，长段落只留摘要 |
| `BUG-ROOT-CAUSES.md` | **近期 bug 根因全文**（按时间倒序，逐条附现象 / 根因 / 修法 / 哈希）；README 只留摘要 + 最近三条 |
| `README-详情.md` | README 长段落的**完整原文归档**（项目定位 / 判档口径 / 架构说明），README 留摘要 + 链接 |
| `CHANGELOG.md` | 每一次改动的**事实记录**（按时间倒序） |
| `最近更新.md` | 「🆕 最近更新」章节的完整版，逐条带改动时间 + 真实提交哈希 |
| `PITFALLS.md` | **失效模式**：踩过的坑、为什么静默、以后怎么防 |
| `MAINTAINING.md` | 部署架构、日常维护步骤、已知遗留问题 |
| `员工实测数据核实修改清单.md` | 逐卡数据的旧值→新值与证据来源 |

**📏 长段落摘要化（站长 2026-11-07 明确，2026-11-14 重申「其他的也如此」，长期有效）**：段落写长了，README 只留摘要，完整原文单独放一个页面并留链接；改动明细一律归 `最近更新.md` / `CHANGELOG.md`，bug 根因全文归 `BUG-ROOT-CAUSES.md`，都**不堆在首页**。规则不能只写文档——`verify.mjs` §23 会扫段落长度、README 总行数、摘要链接、专文章节数，并用**通用正则**拦「上一批 / 本批 / 近期 bug 根因明细」回流；新增校验项均做过故障注入。


---

<a id="ai-rules"></a>

## 14. 用 AI 查事实三条铁律与协助开发硬规则

本站 60 张卡的「真实双休率 / 平均下班」全靠证据链撑着，**一条编造的数据会让整张卡失真**。
用 AI 查事实时（核实企业工时、查证报道、补数据），守住这三条：

| # | 铁律 | 为什么 |
|---|---|---|
| 1 | **让它给出处** | 没有出处等于没有事实。要具体的判决号、报道链接、公示文件与日期；「据公开资料」「有研究显示」这类一律不算出处 |
| 2 | **允许它说「不知道」** | 一个从不说不知道的 AI 是在编。提问时直接说「查不到就说查不到，不要推测」，比逼它给答案安全得多 |
| 3 | **关键信息自己再核对** | 出处链接要亲自打开一次。AI 会说错标题、日期和数字，也会编出看着很像真的 URL |

> **落到本站的硬要求**：数据核实结论写进 `员工实测数据核实修改清单.md` 时，
> 必须带可追溯的证据 id 与出处链接。**只有「AI 说」而没有出处的，一律按未核实处理（评级 U）**。
> 宁可标「未核实」，也不能让一个编造的数字挂上「实测」的名义。

> 这三条同样适用于**让 AI 改代码**：它报「已修复」不等于真修好了。
> 本站踩过最贵的坑全是「校验全绿、页面是错的」——改完必须肉眼看过实际渲染结果再上线。

### ⛔ AI 协助开发硬规则（2026-11-03 站长明确，禁止再犯）

本站部分功能由 AI 协助开发。以下规则是**硬性约束**，AI 在任何情况下不得违反：

1. **禁止编造数据**：所有数据必须来自站长提供的原始信息或可溯源的公开证据。
   AI **不得从其他品牌的规则/数据套用到目标品牌**。
   典型案例：AI 曾将 MEMORY.md 中银行评级规则的「轮休做五休二≈8.6 天」直接套用到联通，
   写入详情页与首页卡片。站长纠正：联通实际数据为「月休 6-8 天，仅核实一个城市」。
   **每个品牌的数据独立取值，不存在「通用公式可以套」这回事。**
2. **禁止擅自定级**：新增卡片时，AI 不得看到「招聘信息与实际不符」等描述就一律定 C 级。
   必须先检查站内是否已有同类先例（PITFALLS 21.4：对照先例定级），有先例则对齐先例档位，
   无先例则报告站长、由站长拍板，**不得自行按最保守档处理**。
3. **禁止冒充站长口径**：任何「按站长口径」的表述，必须有 conversation_search 或日志取证
   拿到站长原话作为依据。拿不到就写「AI 拟定，待站长确认」，**绝不允许把自己推断的结论
   说成是站长拍板**。
4. **数据不确定时，问站长**：宁可多问一句、等站长回复，也不许自己编一个数字填上去。
   「查不到写 null / —」是本站的一贯原则，空着比填错强一万倍。

> **违反以上任何一条 = 重大事故**。本站数据的可信度建立在「每条数据可溯源」之上，
> 一条编造的数据会毁掉整张卡、甚至整个站点的公信力。


---

<a id="u-grade"></a>

## 15. U 级硬规则

U 级 = **证据缺失级**：仅当已尽合理检索（招聘平台 / 媒体报道 / 司法文书 / 官方通报 / 企业信用平台）仍无任何可采信公开证据、且非因企业主动隐匿时使用。它允许存在，但以下规则**由 `scripts/verify.mjs` §2d 机器强制**，任何一条不满足即判红、CI 阻断推送：

1. **必须附「证据缺失说明」**：标 U 的企业详情页 MUST 含证据缺失说明区块（标记 `id="evidence-gap"` 或 `data-evgap="1"`），写明检索了哪些渠道、为何无任何可采信证据；**无说明 = 无效 U = 判红**（堵死「懒得查就标 U」）。
2. **不得自相矛盾**：U 级详情页 MUST NOT 出现「判 S/A/B/C 级」「定级 X 级」这类定档结论——徽标说 U、正文说 C，是最典型的自相矛盾（2026-11-02 三星卡就被站长抓了现行）。注意这**不是**「不能有任何证据条目」：U 页恰恰要记录「查过什么」（规则①的说明块），那些证据只能证明形态、换算不出月休天数，不足以定档。原判据「有证据来源条目就判红」已于 2026-11-02 废弃——它会把「查过但定不了档」的正常 U 页一律误杀。
3. **单独列示、不混入合格统计**：U 不计入红榜/避雷/观察四格，单独以「证据不足 N 家」呈现（首页四格下方一行小字 + 证据公示区独立统计格）。
4. **gen-pinyin 允许 U 映射**：`scripts/gen-pinyin-index.py` 不再因 U 崩溃，但合规性由 verify §2d 兜底。
5. **禁止偷懒**：不得以「我不确定 / 没空查 / 懒得找」为由标 U——每次标 U 必须记录实际检索动作。

> 旧 U 时代死文案（「待核实（未评级）」「U 级待核实」「参考：其他待核实」「待核实 · 无证据不作评级」）仍禁用：新 U 用「U 级 + 证据缺失说明」，不沿用旧措辞。这五条规则源自 2026-10-31 站长口径：U 级允许使用，但规则必须写死，不能成为省事的借口。
>
> **第六条（2026-11-02 新增，机器强制）**：禁止「查不到即视为无双休」的**举证责任倒置**——把「我没查到」当成「确实没有」再判 C。查不到 → U 级；只有「月休不足 6 天／严重超时／通报违约／**被直接询问双休而拒答**」才判 C。verify 全站扫 brand 页，命中即判红。
>
> **第七条（2026-12-27 新增，机器强制）**：经站长人工改判为 D 级的卡片，**AI 不得再将其判回 U 级**；D 级卡红框不写括号式强制标注，改为在备注写明本站为何强制介入。其余未人工定档的企业仍按第六条「查不到 → U 级」执行，本条不是全局禁止 AI 评 U 级。
>
> **第八条（2026-12-31 新增，机器强制）**：D 级人工定档共 4 家，**卡片备注第一行必须写明原评级**（「原评级 U 级 → 现行 D 级」「原评级 C 级 → 现行 D 级」），人工干预记录与页面正文同步留痕；**评级与政治立场无关**——企业所在国别、制裁状态、政治表态、民族情绪都不作为定级证据，只有工时事实与红线事实能进判据。奇瑞这类「判 D → 回退 C → 再判 D」的企业，**历史记录与现行档位分开写**，不许用现行结论覆盖历史留痕。


---

<a id="rate-zero"></a>

## 16. 卡面上的 0% 和 — 分别是什么意思

**卡面双休率只有三种形态，没有第四种：**

| 显示 | 含义 | 举例 |
|---|---|---|
| 具体百分比 | 由**排班制度口径换算**得出：官方/招聘/媒体给出「做几休几」，按定义折算 | 做六休一、月休 2 天 → **0%**（每周能休满两天的员工占比为零，按制度必然如此）；大小周 → 约 50% 量级 |
| **0%（口径换算）** | 同上，制度上不存在双休，但特意标注「这不是员工抽样」 | 喜茶、宁德时代、长城汽车（产线口径）、名创优品（门店口径）——2026-10-20 首页实测 4 张 |
| **「—」（未核实）** | 官方与公开渠道**查不到分岗位的月休数据**。本站规矩：**不以估算值填充**——宁可空着，不编一个好看的数字 | 美的（只有「六条禁令」，无双休承诺口径）、大疆、名创优品 |

**为什么 0% 不等于「没查到」**：0% 是换算结论——制度写明做六休一，双休率按定义就是 0，这不是估算，是算术。它与「未核实」的区别是：0% 背后挂着可追溯的招聘页/媒体报道证据 id（rateSource: derived + 证据编号），「—」背后是**查过但查不到**（每张卡的 `rateNote` 里写了查了什么、为什么查不到）。

**为什么「—」不填数**：员工的「每周双休占比」从来不是企业会公示的指标。拿「行业大概这样」去填一个百分比，看起来完整，实际是编数据——这会毁掉本站唯一比数字更值钱的东西：**每一条数据都能溯源**。所以宁可空着。

**想补齐某张卡？** 途径只有一个：提供**可溯源的一手证据**（招聘 JD 截图、排班表、劳动合同相关条款、有据可查的媒体报道），提交 [Issues](https://github.com/dujeongil-galaxy/shuangxiugou/issues/new)。证据够硬，卡面当场从「—」变数字。

---

<a id="evidence-scope"></a>

## 17. 工时口径的登记范围：招聘 JD 只代表岗位，不能当公司口径

（2026-11-28 因小鹏页口径缺口补写，长期有效；对应的 bug 根因全文见 [BUG-ROOT-CAUSES.md](./BUG-ROOT-CAUSES.md)）

**规则**：登记「大小周 / 单休双休 / 加班时长」这类工时口径前，必须先查清**公司层面**有没有制度变更——官方通知，或权威媒体的一手报道（公司内部通知、总裁公开发言）。确认没有公司层面变更，才可以把口径写成公司统一制度。

**为什么**：招聘 JD 描述的是**发布时点的一个岗位**（通常是一线岗），发布方还可能是劳务派遣或中介。它不能代表公司统一制度。把它当公司口径写进卡片，等于用一条旁证替整个公司定工时制度。

**两条口径冲突时怎么写**：不取其中一条当全公司的口径，写成**岗位分化**——公司层面口径与一线岗口径并存，并把适用边界写清（哪条覆盖哪个范围）。评级按证据支持的档位判，不因两条口径来源不同而升降档。

**三条附带要求**：

1. **同一篇报道提到多家公司时，按主体分别登记。** 一篇报道可能同时提到几家公司；把其中一家的内容放在另一家页上当背景、目标页不登记，就会留下「关键证据在别的品牌页上」的缺口——读者只看目标页会得出相反结论。
2. **跨品牌核对要反查全站。** 核对某品牌某项口径时，除了看目标页，还要在站内搜这家公司 + 关键词，确认没有别的页面已登记过同一条来源。
3. **SEO 摘要是正文的第二副本。** `brand/*.html` 的 `meta description` / `og:description` / JSON-LD `description` 三处与页内正文是分开的内容；改正文必须同步改这三处，否则搜索结果里读者看到的第一句话仍是旧口径。

**实例（2026-11-28）**：小鹏页原先唯一的「大小周」依据是 2024-08 肇庆工厂招聘 JD（第三方人力公司发布，写「大小周、月休 6 天」）；澎湃新闻 2021-09-02 报道小鹏内部已宣布取消「大小周」工作制、工作时间由早 10 晚 7 调整为早 9 晚 6:30——该条只出现在理想页作背景，小鹏自己的证据链里没有。读者只看小鹏页，会以为公司层面仍在实行大小周。

**通用档位提示语不能为单家改**：B 级红框提示语（如「⚠️ 大小周 / 双休不稳」）是多张卡共用的文案，为一家单独改会破坏全站一致性；口径修正要落在能区分主体的字段上——卡面 `workPolicy` / `desc`、详情页的休息制度与评级理由。机器强制见 verify §48。

---

<a id="seo-bing"></a>

## 18. SEO / Bing 口径（2026-12-25 定规，长期有效；给维护者与所有 AI 助手）

本节锁定本站对搜索引擎排名的既定认识，**禁止任何 AI 助手按「付费买自然排名 / 竞价上第一」的思路改站或出主意**。四语 README 只留摘要与本节链接，完整条款在此。

### 1. Bing 没有付费买自然排名

微软官方明确：Bing 不允许网站通过付款改善其自然排名位置（蓝色链接）。能花钱买的是 Microsoft Advertising（原 Bing Ads）搜索广告位，按出价、广告相关性与点击率竞价，标「Ad」并与自然结果分开展示；广告客户身份对自然排名团队不可见，不影响自然结果判定。**回答 SEO 问题、改页面或做优化时，不得把「竞价排名」套到 Bing 自然位上。**

### 2. Bing 官方排名主参数

相关性、质量与可信度、**用户参与度**（是否点击、点哪条、停留多久还是立刻返回、是否改查询）、**新鲜度**（一般偏好新内容）、地区与语言（用户位置、托管地、访问者位置）、页面加载时间；另有搜索历史与设备个性化。

### 3. 名次晃动是正常动态校准，不是降权

第一与第二来回挪、长期难固定第一但稳定在前列，源于用户参与度实时反馈、新鲜度偏好、相对竞争、权重渐进调整（不公告）以及地域/个性化差异；**真正的降权是从前位直接掉出首页甚至掉索引**。本站高频更新，并用 IndexNow / sitemap 主动推送，正好踩中 Bing 的新鲜度与快速重评，名次更晃，不应为此反复折腾页面。真正需要盯的是**有没有从前 3 掉进第 5–8 名**：独立博客实测样本显示，Bing 第 1–3 名 CTR 约 20%，第 5–8 名约 1.6%，跨过这一档才是实质损失。

### 4. 稳位该做与不该做

| 不该做 | 该做 |
|---|---|
| 频繁改已排稳页的 title / H1 | 更新走 IndexNow 小步推送 |
| 为「第一掉到第二」大改页面或加投放 | 首屏直接接住搜索意图，降低立刻返回 |
| 把付费广告当成自然位稳定的手段 | 持续积累外部权威引用与品牌提及 |

付费广告换不来自然位稳定。以上口径同样适用于所有协助维护本站的 AI 助手；机器强制见 `scripts/verify.mjs` §83。

**官方出处**：
- https://support.microsoft.com/en-us/bing/how-bing-delivers-search-results
- https://help.ads.microsoft.com/apex/index/3/zh-hk/50825

<a id="friendlinks"></a>

## 19. 弹窗证据摘要统一规则（2026-12-31 定规，长期有效）

<a id="evidence-summary"></a>

企业详情弹窗（自定义卡与内置卡共用）的「证据来源」面板，全站一个口径，**197 家一致、不设例外名单**。

### 19.1 为什么定这条

过去的实现按「有没有可点外链」挑条目：同一份证据板里，有外链的条目进面板，纯文字登记（招聘口径、出处登记、无原始 URL 的一手核实）被静默跳过。结果 6 条证据的企业可能只显示 1 条，读者会以为证据只有一条，还得自己跳到公示区才知道还有别的。**摘要标准不统一，等于把完整性交给了偶然有没有外链。**

### 19.2 五条固定口径

1. **先报总数**：面板首行固定「证据链公示：共 N 条（判定依据 A 条 · 可点原文 L 条）」。N 是该企业证据总条数，**不许拿带链接条数冒充总数**。
2. **列判定依据**：按固定维度输出 —— 月休 / 单班 / 夜班晚班 / 大小周 / 红线相关 / 其他工时证据；顺序固定，**最多 5 条**，超出只写「另有 X 条判定依据未在摘要展开」。
3. **无关证据折叠**：与工时、双休数据无关的证据（品牌营销、消费者关系争议等）照样登记、不删不改，但统一收进「与工时无关 N 条（不影响评级，仅供完整公示）」折叠块，也不计入判定依据条数。
4. **两个必给入口**：面板底部固定「查看全部 N 条证据链公示」（复用 evidence-jump 的定位能力）与「查看完整详情页与证据链」。
5. **判定只做一次，且在生成期**：每条证据的维度由 `scripts/gen-evidence-board.py` 写成 `li` 的 `data-j` / `data-jt` 与 `details` 的 `data-jn` / `data-jo`；弹窗只读标记，不按外链或文案再判一遍 —— 两份口径分散判定必然打架。

### 19.3 判据（维度怎么算）

- 先判「与工时无关」：命中「与工时（…）无关」「不影响评级」「与…评级无关」「属品牌营销」「消费者关系」「产品质量」等强特征即折叠。
- 再按维度归类，**匹配顺序 = 越具体越优先**：红线相关（红线/法定工时/加班费/综合工时/违法/行政处罚/仲裁/判决/劳动监察）→ 大小周（大小周/单休/单双休/隔周/六天工作制）→ 夜班晚班（夜班/晚班/两班倒/三班倒/倒班/轮班/班次）→ 单班（单班/每班/一班/小时工作制）→ 月休（月休/周休/每月休息/休息天数/双休日）。
- 都不命中仍算判据，维度记「其他工时证据」——**宁可多列，也不把真证据藏起来**。
- 只看标题与摘要，不看类型字面：同一种「媒体报道」既可能写工时，也可能写营销争议。

### 19.4 机器强制

- 判据模块 `scripts/evidence-summary-rules.mjs`：`checkEvidenceSummary()` 独立解析 `brand/*.html` 复算判据条数，与公示区 `data-jn` / `data-jo` **逐家对账**；另查弹窗脚本的 `SUMMARY_MAX_BASIS`、`data-j` 读取、「不影响评级」标注、总数口径与跳转入口。
- verify `§113a–§113f`：全站对账 + 罗技样本（6 条 = 4 判据 + 2 无关）。
- 故障注入 `scripts/test-evidence-summary.cjs`：13 组注入（漏标 `data-jn`/`data-jo`、判据数写错、漏标 `data-j`、无关标成判据、维度越界、详情页加证据不重跑生成器、判据改成与工时无关、删条数常量、条数改成 8、不读 `data-j`、去掉不影响评级、去掉总数口径、README 删规则）全判红，另含罗技与陆喜依真渲染。
- 改规则必须同时改生成器、弹窗脚本与本节点，只改一处会被 §113 对账判红。

### 19.5 边界（不要越界）

- **不改评级、不改证据条目正文**：本规则只改弹窗「怎么摘要展示」，`brand/*.html` 的证据内容、档位与判定依据条目的原始出处一律不动。
- 折叠 ≠ 隐藏：无关证据仍在公示区与详情页完整保留，链接在折叠块里也照样可点。
- 摘要条数写死 5 条，不按品牌、档位、证据多少浮动。

### 19.6 内置卡（React 渲染）为什么也要单独一层

站内卡片分两类：自定义卡（`customCardsConfig`，145 家，由 `custom-card-actions.js` 渲染「证据来源」面板）
与内置卡（React bundle 渲染，如 Logitech 罗技）。内置卡的详情弹窗自带一段「公开司法文书与事实证据链
(Timeline)」，数据来自 bundle 内硬编码的 `evidence` 数组——往往只有 1 条，与 `brand/` 证据链公示的条数
（罗技 6 条）完全对不上。这正是「罗技弹窗只有一条、公示区却有六条」的根因：**两类卡走了两套数据源，
摘要标准自然不统一**。

处理方式（`card-evidence-summary-patch.js`，只改展示）：

- 监听内置详情弹窗出现（全屏遮罩内含 Timeline 标题），按弹窗标题在 `#evidence-board` 里匹配 `data-b`
  找到同一家企业的证据条目；
- 直接调用 `window.__sxgSourceLinks.build({ id: slug })` 生成摘要面板——**复用同一份 build，不另写分类规则**，
  否则两套判定必然漂移（verify §113g 就是拦这个）；
- 面板插在 Timeline 区块之前，原时间线原文照旧保留，只在其上方注明「条数以证据链公示为准」，
  证据一条不删、链接一个不断；
- 「查看全部 N 条证据链公示」优先点击内置弹窗自带的「跳转到证据链公示」按钮完成关窗与定位，
  拿不到再退回 `__sxgOpenEvidenceBoard`；
- 幂等 + MutationObserver 自愈：React 重渲染或换一家卡片时重新注入，靠 `data-sxg-ev-summary` 防重复。

结论：**197 家（145 自定义 + 52 内置）弹窗口径一致**，机器强制见 verify §113a–§113g。


<a id="mobile-390"></a>

## 20. 手机端 390px：横向溢出、浮层尺寸与多语页（2026-12-31 定规，长期有效）

### 20.1 口径：390px 下 `scrollWidth` 必须等于 390

手机端任何页面都不许出现横向滚动。判定只看真渲染值：`document.documentElement.scrollWidth === window.innerWidth`（viewport 390 时必须是 390），以及 `visibleOverflow` 为空（被父级 `overflow: hidden` 裁掉的跑马灯不算——它是设计行为）。

**2026-12-31 实测基线**：首页修复前 `scrollWidth = 525px`，唯一溢出源是顶栏三枚页签（企业档案 197 / 双休岗位 · 2027 Q1 上线 / 好物推荐 · 2027 Q2 上线，合计 509px、父级 `justify-between`、组内 `nowrap`）。修法写在 `mobile-fixes.css` 的 ≤640px 段：该组 `flex-wrap: wrap`，每枚子项 `flex: 0 0 auto` + `white-space: nowrap`，字号与内边距各收一档 → 排成两行（137+182 / 183）。**不藏按钮、不省略文案**，这是站长 2026-12-31 的原话口径。

### 20.2 选择器必须打在真实标签上

bundle 渲染的顶栏**不在 `<header>` 标签里**（页面上的 `<header>` 是另一个组件）。第一版写成 `header div.flex.gap-1.py-2` 一条都没命中，`getComputedStyle` 仍是 `nowrap`。改用 `#root` 前缀命中（该组合在 `#root` 内唯一）。改完必须用真渲染值验证，不许只看「文件里有这行规则」。

### 20.3 浮层尺寸与弹窗宽度

- 手机端悬浮浮层收小：悬浮球 52→46px、上下代理钮 40→34px（`mobile-fab-ball.js`，缓存号 v=13）；弹窗宽度维持 92vw（`sxg-ac__panel` 实测 359/390 = 92%）。
- **不许顺手「收窄」的**：`netease-vip-banner.js` 底部通栏是站长明确要的 1100px 长条形态（§96j / §96k 反向断言，「旧 420px 小卡片」回潮即判红）；`aside.lp-ad` 吸底广告条满宽同理。
- 缓存号纪律：**先改内容、再 bump `?v=`**。反过来做，首屏已按新号缓存旧内容，复测永远是旧值（2026-12-31 踩过一次）。

### 20.4 多语专题页语种口径

`zunjie-report` 的语种集合由 `zunjie-report/build.mjs` 的 `LANGS` 单点决定：**2026-12-31 起为 `en / hi / es / fr / bn / pt / id / de / it / ja / ko`（11 外语 + 中文母版 = 12 语），阿拉伯语 `ar` 与乌尔都语 `ur` 已删除，德语 `de`、意大利语 `it` 新增，法语 `fr` 保留**。改集合必须三处同步：`LANGS`、母版 `zunjie-report.html` 的 `hreflang` 与语言切换条、`data/<code>.json`。母版新增文本节点后所有语种都会漏译（`build.mjs` 会直接报「漏译节点 N」），补译后再重建。verify §39x-1～§39x-6 钉住这整套，包含「`ar`/`ur` 页面与数据文件必须真的不存在」。

## 友链明细（根站真源同步，2026-12-30）

同一账号下的其他项目（有 GitHub Pages 的挂网页，没网页的挂仓库页），按建站时间从旧到新排列。

### 教程 · 工具 · 理财

- [投资理财五个公式笔记](https://github.com/dujeongil-galaxy/investment-formulas/blob/main/formulas.md)
- [Git 与 GitHub 中文教程](https://github.com/dujeongil-galaxy/git-github-tutorial)
- [Visa / Mastercard 多币种余额账本](https://dujeongil-galaxy.github.io/visa-mastercard-balance-ledger/)
- [Android 每日打卡提醒](https://github.com/dujeongil-galaxy/android-daily-checkin-reminder)
- [计算机网络入门教程](https://dujeongil-galaxy.github.io/computer-network-beginner-guide/)
- [Windows 安装原理](https://dujeongil-galaxy.github.io/windows-install-principle/)
- [hosts 文件科普](https://dujeongil-galaxy.github.io/hosts-file-explained/)

### 安全 · 维权 · 应急

- [隧道火灾怎么逃生](https://dujeongil-galaxy.github.io/tunnel-fire-escape/)
- [隧道 · 九十秒](https://dujeongil-galaxy.github.io/tunnel-fire-escape-sim/)
- [12321 投诉骚扰电话指南](https://dujeongil-galaxy.github.io/12321-complaint-guide/)
- [南京 2·23 高层火灾复盘](https://dujeongil-galaxy.github.io/nanjing-223-highrise-fire/)
- [车主年检维权指南](https://dujeongil-galaxy.github.io/baoli-nianjian-weiquan/)
- [手机被盗应急指南](https://dujeongil-galaxy.github.io/phone-stolen-emergency-guide/)
- [职业学校学生权益保护指南](https://dujeongil-galaxy.github.io/vocational-student-rights/)

### 社会事件 · 公共议题

- [莆田系医院名单查询](https://dujeongil-galaxy.github.io/putian-hospital-list/)
- [螃蟹有痛觉吗？](https://dujeongil-galaxy.github.io/crab-pain/)
- [两起恶性事件记录](https://dujeongil-galaxy.github.io/jp-attacks/)
- [戒网瘾学校之后](https://dujeongil-galaxy.github.io/internet-addiction-camps/)
- [师生冲突对比](https://dujeongil-galaxy.github.io/teacher-student-conflict-cases/)
- [家庭教育 · Switch 退货话题讨论](https://dujeongil-galaxy.github.io/parenting-switch-refund-debate/)
- [家庭教育 · 女儿勇敢自信话题](https://dujeongil-galaxy.github.io/daughter-brave-over-docile/)
- [吉首校园正当防卫案](https://dujeongil-galaxy.github.io/jishou-defense-case/)
- [医生该救谁](https://dujeongil-galaxy.github.io/doctor-and-the-accused/)
- [家庭教育 · 懂事孩子吃亏话题](https://dujeongil-galaxy.github.io/docile-kid-loses-out/)
- [深圳“网约车拒绝逆行”争议： 交警核查后的后续](https://dujeongil-galaxy.github.io/shenzhen-wrong-way-case/)
- [宗教治国与女性地位](https://dujeongil-galaxy.github.io/theocracy-and-women/)

### 数据 · 观察 · 随笔

- [车载 ETC 与 NOA 收费对比](https://dujeongil-galaxy.github.io/etc-fee-comparison/)
- [婚恋数据溯源核查](https://dujeongil-galaxy.github.io/dating-data-factcheck/)
- [哈韩的一个理由](https://dujeongil-galaxy.github.io/why-i-like-korea/)
- [成都地铁 16 年](https://dujeongil-galaxy.github.io/chengdu-metro-16-years/)

## 友链明细（根站真源同步 2026-12-30）

以下是 GitHub Actions 友链同步机器人按根仓库 `friendlinks.json` 真源写入的完整明细，README 只留分组摘要，明细备份在此，站点入口见 <https://dujeongil-galaxy.github.io/shuangxiugou/#friend-links>。

同一账号下的其他项目（有 GitHub Pages 的挂网页，没网页的挂仓库页），按建站时间从旧到新排列。

### 教程 · 工具 · 理财

- [投资理财五个公式笔记](https://github.com/dujeongil-galaxy/investment-formulas/blob/main/formulas.md)
- [Git 与 GitHub 中文教程](https://github.com/dujeongil-galaxy/git-github-tutorial)
- [Visa / Mastercard 多币种余额账本](https://dujeongil-galaxy.github.io/visa-mastercard-balance-ledger/)
- [Android 每日打卡提醒](https://github.com/dujeongil-galaxy/android-daily-checkin-reminder)
- [计算机网络入门教程](https://dujeongil-galaxy.github.io/computer-network-beginner-guide/)
- [Windows 安装原理](https://dujeongil-galaxy.github.io/windows-install-principle/)
- [hosts 文件科普](https://dujeongil-galaxy.github.io/hosts-file-explained/)

### 安全 · 维权 · 应急

- [隧道火灾怎么逃生](https://dujeongil-galaxy.github.io/tunnel-fire-escape/)
- [隧道 · 九十秒](https://dujeongil-galaxy.github.io/tunnel-fire-escape-sim/)
- [12321 投诉骚扰电话指南](https://dujeongil-galaxy.github.io/12321-complaint-guide/)
- [南京 2·23 高层火灾复盘](https://dujeongil-galaxy.github.io/nanjing-223-highrise-fire/)
- [车主年检维权指南](https://dujeongil-galaxy.github.io/baoli-nianjian-weiquan/)
- [手机被盗应急指南](https://dujeongil-galaxy.github.io/phone-stolen-emergency-guide/)
- [职业学校学生权益保护指南](https://dujeongil-galaxy.github.io/vocational-student-rights/)

### 社会事件 · 公共议题

- [莆田系医院名单查询](https://dujeongil-galaxy.github.io/putian-hospital-list/)
- [螃蟹有痛觉吗？](https://dujeongil-galaxy.github.io/crab-pain/)
- [两起恶性事件记录](https://dujeongil-galaxy.github.io/jp-attacks/)
- [戒网瘾学校之后](https://dujeongil-galaxy.github.io/internet-addiction-camps/)
- [师生冲突对比](https://dujeongil-galaxy.github.io/teacher-student-conflict-cases/)
- [家庭教育 · Switch 退货话题讨论](https://dujeongil-galaxy.github.io/parenting-switch-refund-debate/)
- [家庭教育 · 女儿勇敢自信话题](https://dujeongil-galaxy.github.io/daughter-brave-over-docile/)
- [吉首校园正当防卫案](https://dujeongil-galaxy.github.io/jishou-defense-case/)
- [医生该救谁](https://dujeongil-galaxy.github.io/doctor-and-the-accused/)
- [家庭教育 · 懂事孩子吃亏话题](https://dujeongil-galaxy.github.io/docile-kid-loses-out/)
- [深圳“网约车拒绝逆行”争议： 交警核查后的后续](https://dujeongil-galaxy.github.io/shenzhen-wrong-way-case/)
- [宗教治国与女性地位](https://dujeongil-galaxy.github.io/theocracy-and-women/)

### 数据 · 观察 · 随笔

- [车载 ETC 与 NOA 收费对比](https://dujeongil-galaxy.github.io/etc-fee-comparison/)
- [婚恋数据溯源核查](https://dujeongil-galaxy.github.io/dating-data-factcheck/)
- [哈韩的一个理由](https://dujeongil-galaxy.github.io/why-i-like-korea/)
- [成都地铁 16 年](https://dujeongil-galaxy.github.io/chengdu-metro-16-years/)

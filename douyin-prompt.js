/* ==========================================================================
   首页「公益提醒」弹窗（2026-11-14 由「劳工友好提醒」更名）
   --------------------------------------------------------------------------
   2026-11-14 站长指令：弹窗内容整体替换为一篇公众号式长文
   《车开回来才 81 天，动力就没了：先保命，再取证》（比亚迪海豹 08EV 行驶中断电
   事件视角的消费者提醒）。要点：
     · 顶栏标签「劳工友好提醒」→「公益提醒」（站长原话「劳工友好提醒也不要了，
       直接替换为 公益提醒」）。
     · 弹窗旧版的所有其他内容（标题 / 摘要 / 要点 / 抖音短片按钮 / 站长随笔 /
       事实核查 / 切换旧版）全部撤掉——这些由 dyp-version-toggle.js 与
       factcheck-button.js 注入，本站用 .dyp--article 标记让它们自动不注入
       （保留脚本本体以便将来回退弹窗内容）。
     · 弹窗底部做成两枚按钮：①「去看看站长的新网站」（外链婚恋数据核查台）
       ②「我要分享此文章」（打开分享弹窗，文案带文章标题）。
   2026-11-14 站长追加指令：「已经有了按钮，就不要留那句话（绿色）」——
   原先挂在按钮上方那行绿色推荐小字（指向新站）撤下，引流交给按钮、不再重复；
   改为在文章末尾加一句整句加粗的备注，界定本文讨论的重点：
     「本文讨论的重点，不是反对悬赏打击黑公关这件事本身，而是在品控争议、
       车主质疑集中爆发的这个时间点高调发布悬赏，时机不妥，很容易引火烧身，
       造成舆论误解。」
   2026-11-14 站长再追加：「之前的版本也保留吧，关闭那个位置旁边（左），去做一个
   版本切换（切换新版、切换旧版）」——右上角 × 左侧加一枚药丸按钮，两态切换：
     · 新版：上面这篇公益提醒长文（含文末加粗备注）。
     · 旧版：13:49 整体替换前的「劳工友好提醒」弹窗内容，从 GitHub 仓库存档
       取回、按文章版式重排；底部附存档说明（口径由站长给、措辞已优化不照抄）。
       旧版只作留档查阅，不恢复抖音短片 / 事实核查 / 站长随笔等旧功能入口。
   2026-11-14 站长再追加（覆盖 15:39 的「不留那句话」）：底部第一枚按钮改挂
    事件相关抖音视频（2026-11-28 换篇后指向海豹 08EV 失速事件），第二枚仍是
   「我要分享此文章」；新站引流恢复「旧版本那样」——那行绿色推荐语重新挂回来，
   且**固定在滚动正文之外**（文章下方、两枚按钮上方），无论正文滚到哪里都可见。
   面板改 flex 列：正文可收缩并内部滚动，绿色行 / 按钮 / 倒计时常驻不被推走。

   弹出需求（2026-12-01 覆盖 11-13「刷新必弹」旧口径）：同一标签页会话内只弹一次。
   首次进入弹出；此后只要还是同一个标签页，刷新不再弹；只有关闭标签页后重新打开
   （sessionStorage 随标签页清空）才会再弹。用 sessionStorage 而非 localStorage，
   正是利用「会话级、关页即清、刷新保留」的语义；绝不写 localStorage，否则会变成
   永久不弹。11-13 的「15 分钟冷却 / localStorage 时间戳」一并作废。

   关闭需求（2026-11-13 站长「先锁死」）：**只能点右上角 × 关闭**，遮罩点击与
   Esc 一律不绑 close；弹出后 8 秒内 × 不生效（倒计时）。

   2026-12-07 站长指令（最新，覆盖上列全部弹出口径）：两篇文章**全部挪到比亚迪
   卡片备注栏**，首页公益提醒弹窗**永久取消**。本文件保留全部源码以便回退：
   · init() 顶部 POPUP_DISABLED 硬开关直接 return —— 不再自动弹出；
   · ARTICLE_HTML / LEGACY_HTML 作为正文单一真相源，经
     window.SXG_PUBLIC_NOTICE_ARTICLES 交给 byd-article-notes.js 渲染进卡片。
   ========================================================================== */
(function () {
  'use strict';

  // 站长新站外链（2026-11-01 站长要求「这里挂一下 url，推我的新网站」）。
  // 2026-11-14 17:00 站长最新口径「至于新网站，保持旧版本那样」：第一枚按钮让位给
  // 视频后，新站引流重新交回下面这行绿色推荐语（与 15:39 之前的旧版本同款文案）。
  // 它挂在 .dyp__article 滚动容器**外面**，随面板 flex 布局常驻，不随正文滚走。
  var SITE_LINK = 'https://dujeongil-galaxy.github.io/dating-data-factcheck/';
  var SITE_LINK_TEXT = '顺便推荐站长的新站「婚恋数据核查台」：给相亲数据做溯源核查 ↗';

  // 2026-11-29 站长：「我们移除了原文，点击这里查看原文」——原《别让“跟风买车”…》与
  // 《买车之前…》（2026-11-16 晚，写的是成都都江堰比亚迪那个抖音号）两篇先后从弹窗撤下。
  // 2026-11-29 站长最终定稿：
  //   · 第一篇（2026-11-14 那篇）——**整站删除**，站内不留任何副本；
  //   · 灰色确认块下面写 2 条，第 ① 条换成站长的《一辆王朝车，两年，三件小事》；
  //   · 两条都指向 byd-report.html——原文的唯一副本就住在那一页，弹窗里不复制第二份，
  //     所以不再有「就地展开 + 返回当前篇」那套机制，点哪条都是新标签页打开那一页；
  //   · byd-report.html 里只删掉第一篇那一段，其余一字不动。
  // 呈现方式照站内现成的「提醒」块（.dyp__se：一行提示 + 一行小字/链接）。
  var REMOVED_NOTE_TEXT = '我们移除了原文，点击这里查看原文';

  /* ── 搜索引擎确认块（2026-11-20 站长指令，同日二次修订）───────────────
     位置：正文滚动区之下、绿色推荐语之上的那一块空白（站长截图红框处），
     同样挂在 .dyp__article 外面，随面板固定、不随文章滚动。
     交互二选一（radiogroup），回执按选项给，不照抄口语稿：
       · 选「是的」→「好，那你在 Bing 里搜「双休购」就能找到我们，慢慢逛。」
       · 选「不是」→ 说明设置步骤，并补一句也可用 Google 搜「双休购GitHub」找到本站；
         关闭后的跳转判定不变，照旧带去页脚 Bing 教程。
       · 什么都没选就点 × → 提醒「先选一下上面的问题，选完就能关」，
         **永远不放行**（2026-11-21 站长实测反馈：第二次或多按几次 × 仍能直接
         关闭，锁死形同虚设——改为不选就只能一直点，选了才让关）。
     关闭后的落点：只有选「不是」才滚到页脚「如何用 Bing 搜到本站」
     （#sxg-bing-guide）；选「是的」说明已经是 Bing，关掉就停原地，
     不再把访客往下拽。 */
  var SE_ASK_TEXT = '你的浏览器默认搜索引擎是 Bing 必应吗';
  var SE_YES_HINT = '好，那你在 Bing 里搜「双休购」就能找到我们，慢慢逛。';
  var SE_NO_HINT = '没关系，关掉后我把设置步骤摆出来，照着点两下就行。';
  // Google 引导单独成句，回执里用 <strong> 红色加粗突出（站长 2026-11-21 截图反馈）。
  var SE_GOOGLE_HINT = '也可以在 Google 搜「双休购GitHub」找到本站。';
  var SE_NUDGE_HINT = '先选一下上面的问题，选完就能关。';
  var BING_GUIDE_ID = 'sxg-bing-guide';
  var seChoice = '';      // '' | 'yes' | 'no'（'' = 未选择，未选择不许关）

  // 底部第一枚按钮：轮毂事件相关视频（站长 2026-11-14 提供的抖音短链）。
  // 第二枚「我要分享此文章」保持不动；按钮文字由本站自定，只说功能不堆叠标题。
  var VIDEO_LINK = 'https://v.douyin.com/uCDNzE9Dti4/';
  var VIDEO_BTN_TEXT = '看海豹失速事件相关视频';

  // 底部「我要分享此文章」打开分享弹窗时，临时写进 og:description 的分享文案
  // （分享弹窗 info() 读 og:description 作为分享说明，开完即还原）。
  var SHARE_TEXT =
    '双休购·公益提醒《车开回来才 81 天，动力就没了》：海豹 08EV 行驶中断电，' +
    '三包门槛之外，消费者第一步该做什么。';

  // 文末号召语（2026-11-14 站长追加，20:28 改配色）：整句加粗。
  // 抽成单一真相源：新版文末与旧版存档里那句同文文案共用，避免两份口径漂移。
  // 颜色不在这里写：CSS 基础规则给新版绿色，.dyp--legacy 下覆盖回旧版红色。
  // 逐字照抄站长原话，不优化、不改标点。
  var CALL_TEXT =
    '希望无论劳动者还是企业，都可以走到良性发展的道路上，让我们一起推动这件事，' +
    '在此广纳贤言并期待听到你的声音；对，别回头，说的就是你！';
  var CALL_HTML =
    '<p class="dyp__note dyp__note--call"><strong>' + CALL_TEXT + '</strong></p>';

  // 弹窗正文：一篇公众号式长文（站长 2026-11-14 提供，忠实转写）。
  // 用模板字符串保留换行与中文标点；粗体 **x** 已转成 <strong>。
  var ARTICLE_HTML = [
    '<h1 class="dyp__h1">车开回来才 81 天，动力就没了：先保命，再取证</h1>',

    '<p>各位家人、各位朋友：</p>',

    '<p>上一篇讲的是「三包」规则与维修门槛该怎么读。这一篇讲的是另一件事：车买回来之后，' +
      '当它真的在你手上出了事，你第一步该做什么、该留下什么。' +
      '顺序反了，钱和道理都可能拿不回来。</p>',

    '<h2>一、先把事情说清楚</h2>',

    '<p>2026 年 11 月 9 日，江苏苏州的章先生开着他那台比亚迪海豹 08EV 行驶在北太湖大道上。' +
      '这台车是 2026 年 8 月在浙江买的 905km 旗舰版，出事那天提车才 81 天，首保都还没做。</p>',

    '<p>仪表盘毫无征兆地跳出电控故障提示，紧接着动力说没就没，方向盘变得沉重，车速自己往下掉。' +
      '他靠着剩下的那点惯性，一点一点把车挪到路边，才没出事。</p>',

    '<p>车拖进 4S 店，第二天给出的结论是电控问题，要换「动力域控制器」——车主提供的第一份维修工单' +
      '上写的就是这一项，送修时车辆总里程 9786 公里。原本通知他 11 月 16 日提车，结果交付前路试时' +
      '车子又出现顿挫感，再查，电机也出了问题，于是又换了一套「集成式智能后驱动电机减速器分装总成」。' +
      '两份工单，两次大修，都记在车主自己手里。</p>',

    '<p>门店这边的说法也一并摆出来：车确实在他们店维修，电控换了、电机也换了；此前给过 5 次保养、' +
      '3000 元现金赔偿和 2 次喷漆处理的方案，门店最初认为不符合退换车条件，已经把车主的诉求上报厂家评估。' +
      '11 月 19 日，章先生告知媒体，店内已同意全款退车，正在确认细节。</p>',

    '<p>（原始报道：' +
      '<a href="https://news.qq.com/rain/a/20261127A08S0Y00" target="_blank" rel="noopener">信网·信号新闻《提车 81 天的比亚迪海豹 08EV 行驶中突然断电“瘫痪” 电控维修后电机又出故障》</a>，' +
      '2026-11-25；另见' +
      '<a href="http://finance.sina.cn/2026-11-27/detail-inkaczqh7852450.d.html" target="_blank" rel="noopener">新浪财经转载的同题报道</a>）</p>',

    '<h2>二、这台车到底是什么来头</h2>',

    '<p>海豹 08（纯电版称海豹 08EV）是比亚迪海洋网的大型旗舰家轿，2026 年 7 月 2 日上市，' +
      '纯电版三个配置指导价分别是 19.69 万、21.69 万和 23.99 万元，最高 CLTC 续航 905 公里。' +
      '上市不到一个月，它成了比亚迪第 1700 万辆新能源车的下线车型。</p>',

    '<p>（车型与售价：' +
      '<a href="https://www.byd.com/cn/ocean-home/models/haibao/haibao-08-EV" target="_blank" rel="noopener">比亚迪官网海豹 08EV 车型页</a>；' +
      '上市信息：<a href="http://auto.ce.cn/auto/gundong/202607/t20260703_3067388.shtml" target="_blank" rel="noopener">中国经济网《补齐海洋网旗舰轿车拼图，比亚迪海豹 08 上市 19.69 万元起售》</a>；' +
      '下线：<a href="https://www.bydglobal.com/cn/news/the-17-millionth-new-energy-vehicle-rolls-off-the-production-line" target="_blank" rel="noopener">比亚迪官方《第 1700 万辆新能源汽车下线，海豹 08 重塑大型旗舰家轿价值标杆》</a>）</p>',

    '<p>说到「三电终身质保」，官网写得很清楚：非营运车辆三电系统终身保修（首任车主），' +
      '整车包修期 6 年或 15 万公里，以先到者为准。这项承诺本身是真的，值得肯定——' +
      '但它承诺的是「坏了免费修」，没承诺「你敢不敢继续开」，这正是这一篇想说的。</p>',

    '<h2>三、车主遇到故障的前 5 天，同一款车刚被召回过</h2>',

    '<p>2026 年 11 月 4 日，也就是事发前 5 天，国家市场监督管理总局发布召回公告：' +
      '广汽丰田召回 2025 年 2 月 27 日至 2026 年 3 月 26 日期间生产的部分铂智 3X 共 100,175 辆，' +
      '原因是固定前悬架平衡杆拉杆的螺母设计考虑不充分、可能松动脱出；' +
      '同一天还召回铂智 7 共 18,130 辆（舒适停车软件控制程序考虑不充分，低速特定条件下制动距离变长）' +
      '与 2,955 辆（前部识别摄像机 OTA 异常，激活集成式巡航辅助后方向盘可能非预期转动）。' +
      '三批处理方式都是免费更换部件或升级软件。</p>',

    '<p>这里必须把话说清楚：<strong>本站不认为这起行驶中失速与上述召回之间存在因果关系，' +
      '也不对任何一方作法律定性</strong>。只是把两条时间线摆在一起——车主遇到故障前 5 天，' +
      '同品牌车型刚因为安全隐患发起过三批召回；对当时正在犹豫要不要下单的人，' +
      '这本身就是一条值得记住的时间线。</p>',

    '<p>（召回公告：' +
      '<a href="https://finance.sina.com.cn/tech/digi/2026-11-04/doc-inixqnsq9341848.shtml" target="_blank" rel="noopener">国家市场监督管理总局召回公告（新浪财经转 IT 之家）</a>）</p>',

    '<h2>四、三包那条规定，和车门外的几分钟，谁更重</h2>',

    '<p>信号新闻律师专家库成员、北京市京师（青岛）律师事务所曹严龙律师的说法是：家用汽车「三包」明确，' +
      '新车在质保期内，如果出现动力系统、转向系统等影响行车安全的故障，经营者应当免费维修；' +
      '行驶中动力中断、助力失效，属于直接影响行车安全的故障，车企首要义务是彻底排查、修复故障，' +
      '消除安全隐患。</p>',

    '<p>他同时把门槛说清楚了：三包里维修、更换、退车各有硬性条件，在有效期内同一安全相关故障维修 2 次之后' +
      '依旧不能排除，车主才可以依法申请换车或退车；本次故障只发生一次，暂时达不到退换车标准。' +
      '但车主有权要求商家出具书面检测报告，写明故障原因与维修方案，并留存全部维修工单、沟通记录、' +
      '故障视频照片，作为后续维权凭证。（律师观点来源：' +
      '<a href="https://news.qq.com/rain/a/20261127A08S0Y00" target="_blank" rel="noopener">信网·信号新闻同题报道</a>）</p>',

    '<p>门槛是死的，人的后怕是真的。这不是谁对谁错的问题，是现行规则和真实恐惧之间那道缝。' +
      '要说这次有什么值得肯定：门店最后同意全款退车，是主动越过常规条件去回应车主的诉求，' +
      '而不是拿条文把人挡在门外。这比「按标准办」多走了一步。</p>',

    '<h2>五、给正在开新能源车、和正准备下单的朋友，4 个提醒</h2>',

    '<ol>',
    '<li><strong>先保命，再取证</strong>：遇到动力骤失，第一件事是靠边——开双闪、握稳方向、' +
      '用惯性把车挪到安全处。别在高速上边滑边拍视频。人没事，证据才有用。</li>',
    '<li><strong>把证据留全</strong>：故障提示截图、仪表照片、故障视频、维修工单、检测报告、' +
      '沟通记录，一样都别丢。修好了、也谈不拢的时候，这些就是你唯一站得住的东西。</li>',
    '<li><strong>把三包先读一遍再签字</strong>：重点看「同一故障两次」到底怎么认定、哪些部件算、' +
      '质保期和里程怎么算。签字之前问清楚，比出事之后再翻条款省事得多。</li>',
    '<li><strong>别把「终身质保」当免死金牌</strong>：质保覆盖的是零件能不能免费修，' +
      '覆盖不了你在车流密集的路上突然失去动力的那几分钟，也覆盖不了你接下来还敢不敢开。</li>',
    '</ol>',

    '<h2>六、最后</h2>',

    '<p>买车的功课做在前面，出事的功课只能做在当下。前一篇讲规则怎么读，' +
      '这一篇讲出事之后先做什么。其实是一件事：把自己的判断权留在自己手里——' +
      '签字之前问清楚，出事之后先保命再取证。</p>',

    '<p>如果你们身边也有准备买车、或者已经在开新能源车的家人朋友，欢迎把这篇文章转发给他们。' +
      '我们一起，做一个清醒的消费者。</p>',

    '<p class="dyp__sign">双休购 · 公益提醒<br>2026 年 11 月 29 日</p>',

    // 文末备注：界定本文重点，避免被误读成否定「三电终身质保」或替任何一方定性。
    '<p class="dyp__note"><strong>备注：本文讨论的重点，不是否定「三电终身质保」这项政策，' +
      '也不是否定门店后续的处理与退车决定，更不认为本次行驶中失速与 11 月 4 日的召回之间存在因果关系。' +
      '文中只陈述已核实的事实、当事人与门店各自的说法，以及律师就「三包」门槛给出的解读；' +
      '「是否合规」「该不该赔」这类判断留给合同、检测报告与主管部门，本站不作认定。' +
      '所有点名媒体均附可点原文链接，事实以原文为准。</strong></p>',

    // 加粗号召语压轴（全站共用同一句，颜色与版式由 CSS 写死）。
    CALL_HTML
  ].join('');


  var box = null;

  /* 2026-12-07 站长指令：两篇文章全部挪到比亚迪卡片备注栏，以后不再弹窗。
     · 弹窗本体（构建 / 倒计时 / 搜索引擎确认 / 版本切换）整段保留，随时可回退；
       但 init() 直接 return，不再 setTimeout(open)——刷新、换页、开新标签页都不弹。
     · 正文以本文件 ARTICLE_HTML / LEGACY_HTML 为单一真相源，通过全局暴露给
       byd-article-notes.js 注入卡片备注栏，避免同一篇文章出现两份副本。 */
  var POPUP_DISABLED = true;

  // ── 第二篇公益提醒长文（2026-11-28 换篇：当前篇改为海豹 08EV 失速事件，
  //    原第二篇（比亚迪轮毂／悬赏黑公关那篇）整篇撤下，内容仍在 git 历史里；
  //    当前篇改为海豹 08EV 失速事件新文，前一篇为它的前一版（同事件、两处口径已修正），
  //    内容仍在 git 历史里。换内容只需改 ARTICLE_HTML / LEGACY_HTML 两个常量，切换机制共用。────────────────
  //    · 不再是最早那份「压榨员工」存档，也没有「仓库留存 / 随时清理」字样；
  //      这里是正式的第二篇提醒文章，与新版并列，切换机制共用。
  //    · 站长澄清：不是「朋友分享」，是「我自己刷到的」——首句照此改正。
  //    · 底部签名沿用双休购，不写具体日期（口径同旧存档的「删掉日期」）。
  // 换内容只需改 LEGACY_HTML 这一个常量，切换机制与新版共用。
  var LEGACY_SHARE_TEXT =
    '双休购·公益提醒《别让“三电终身质保”，变成我们为“安全感”买单》：' +
    '海豹 08EV 行驶中断电事件里，三包规则与维修门槛该怎么读。';
  var LEGACY_HTML = [
    '<h1 class="dyp__h1">别让“三电终身质保”，变成我们为“安全感”买单</h1>',
    '<p>各位家人、各位朋友：</p>',
    '<p>最近有一件事，我必须拿出来和大家好好聊聊。因为它和前一篇文章讲的是' +
      '同一件事的两面：前一篇讲的是「三包」规则与维修门槛该怎么读，这一篇讲的是车买回来之后，' +
      '当它真的在你手上出了事，你能不能既不盲目乐观，也不至于绝望。</p>',
    '<h2>一、先把事情说清楚</h2>',
    '<p>11 月 9 日，江苏苏州的章先生开着他那台比亚迪海豹 08EV 行驶在北太湖大道上。' +
      '这台车是 2026 年 8 月在浙江买的 905km 旗舰版，出事那天提车才 81 天，首保都还没做。</p>',
    '<p>仪表盘毫无征兆地跳出电控故障提示，紧接着动力说没就没，方向盘变得沉重，车速自己往下掉。' +
      '他靠着剩下的那点惯性，一点一点把车挪到路边，才没出事。' +
      '（原始报道：<a href="https://news.qq.com/rain/a/20261127A08S0Y00" target="_blank" rel="noopener">信网·信号新闻《提车 81 天的比亚迪海豹 08EV 行驶中突然断电“瘫痪”》</a>，2026-11-25）</p>',
    '<p>车拖进 4S 店，第二天给出的结论是电控问题，要换「动力域控制器」——车主提供的第一份维修工单' +
      '上写的就是这一项，送修时车辆总里程 9786 公里。原本通知他 11 月 16 日提车，结果交付前路试时' +
      '车子又出现顿挫感，再查，电机也出了问题，于是又换了一套「集成式智能后驱动电机减速器分装总成」。' +
      '两份工单，两次大修，都记在车主自己手里。</p>',
    '<p>三电指的是电池、电机、电控。这台车提回来两个多月，核心件坏了两个，只剩电池还没查出问题。' +
      '车主的诉求很直接：不敢再开了，全款退车。</p>',
    '<p>门店这边的说法也一并摆出来：车确实在他们店维修，电控换了、电机也换了；此前给过 5 次保养、' +
      '3000 元现金赔偿和 2 次喷漆处理的方案，门店最初认为不符合退换车条件，已经把车主的诉求上报厂家评估。' +
      '11 月 19 日，章先生告知媒体，店内已同意全款退车，正在确认细节。' +
      '（原始报道：<a href="http://finance.sina.cn/2026-11-27/detail-inkaczqh7852450.d.html" target="_blank" rel="noopener">新浪财经转载信网·信号新闻同题报道</a>）</p>',
    '<h2>二、为什么这台车值得单独写一篇</h2>',
    '<p>因为它把「三电终身质保」这句话最容易被忽略的那一面，翻了出来。</p>',
    '<p>终身质保承诺的是：你的三电坏了，我给你免费修。可这件事里，车主真正过不去的那一关，' +
      '并不是「修没修好」，而是「我还敢不敢开」。动力是在行驶中断的，方向盘助力是在行驶中失灵的；' +
      '可他心里真正没解决的其实是另一件事——这套系统两个月里连出' +
      '两次毛病，下一次会不会赶在高速上。</p>',
    '<p>这是两笔完全不同的账：<strong>修零件有价目表，恐惧没有</strong>。</p>',
    '<p>也正因为它不只是「一个质量个案」，才值得写进提醒里：海豹 08EV 是比亚迪海洋网的大型纯电轿车，' +
      '2026 年 7 月 2 日上市，官网售价 19.69 万至 23.99 万区间；比亚迪 10 月乘用车总销 483,125 辆，' +
      '海洋网海豹系列 46,834 辆——但其中豹 8（海豹 08）当月只有 1,002 辆，它上市才四个月、还在放量初期。' +
      '所以这件事更该被当成一个个案去看，而不是「某款车大面积出问题」的证据。（销量数据来源：' +
      '<a href="http://chejiahao.autohome.com.cn/info/26787293" target="_blank" rel="noopener">比亚迪 10 月乘用车销量明细（@小迪快报，IT 之家／汽车之家转载）</a>、' +
      '<a href="https://www.byd.com/cn/ocean-home/models/haibao/haibao-08-EV" target="_blank" rel="noopener">比亚迪官网海豹 08EV 车型页</a>）</p>',
    '<h2>三、三包那条规定，和车门外的几分钟，谁更重</h2>',
    '<p>律师曹严龙（北京市京师（青岛）律师事务所）在接受信网采访时给的说法是：家用汽车「三包」明确，' +
      '新车在质保期内，如果出现动力系统、转向系统等影响行车安全的故障，经营者应当免费维修；' +
      '行驶中动力中断、助力失效，属于直接影响行车安全的故障，车企首要义务是彻底排查、修复故障，' +
      '消除安全隐患。</p>',
    '<p>他同时把门槛说清楚了：三包里维修、更换、退车各有硬性条件，在有效期内同一安全相关故障维修 2 次之后' +
      '依旧不能排除，车主才可以依法申请换车或退车；本次故障只发生一次，暂时达不到退换车标准。' +
      '但车主有权要求商家出具书面检测报告，写明故障原因与维修方案，并留存全部维修工单、沟通记录、' +
      '故障视频照片，作为后续维权凭证。（律师观点来源：' +
      '<a href="https://news.qq.com/rain/a/20261127A08S0Y00" target="_blank" rel="noopener">信网·信号新闻同题报道</a>）</p>',
    '<p>门槛是死的，人的后怕是真的。这不是谁对谁错的问题，是现行规则和真实恐惧之间那道缝。</p>',
    '<p>要说这次有什么值得肯定：门店最后同意全款退车，是主动越过常规条件去回应车主的诉求，' +
      '而不是拿条文把人挡在门外。这比「按标准办」多走了一步。也正因为如此，' +
      '更值得提醒的是：<strong>「符合标准」和「消费者敢不敢开」，本来就不是同一道题</strong>。</p>',
    '<h2>四、给正在开新能源车、和正准备下单的朋友，4 个提醒</h2>',
    '<ol>',
    '<li><strong>先保命，再取证</strong>：遇到动力骤失，第一件事是靠边——开双闪、握稳方向、' +
      '用惯性把车挪到安全处。别在高速上边滑边拍视频。人没事，证据才有用。</li>',
    '<li><strong>把证据留全</strong>：故障提示截图、仪表照片、故障视频、维修工单、检测报告、' +
      '沟通记录，一样都别丢。修好了、也谈不拢的时候，这些就是你唯一站得住的东西。</li>',
    '<li><strong>把三包先读一遍再签字</strong>：重点看「同一故障两次」到底怎么认定、哪些部件算、' +
      '质保期和里程怎么算。签字之前问清楚，比出事之后再翻条款省事得多。</li>',
    '<li><strong>别把「终身质保」当免死金牌</strong>：质保覆盖的是零件能不能免费修，' +
      '覆盖不了你在车流密集的路上突然失去动力的那几分钟，也覆盖不了你接下来还敢不敢开。</li>',
    '</ol>',
    '<h2>五、最后</h2>',
    '<p>前一篇讲三包门槛怎么读，这一篇讲出事之后先做什么。其实是一件事：' +
      '把自己的判断权留在自己手里——买车时别把选择权交出去，出事时也别把退换的权利交出去。</p>',
    '<p>作为双休购的站长，我一直想做的，就是让大家在消费的时候多一份清醒、少一份盲从。' +
      '也一直相信：<strong>一个真正值得尊重的企业，不是靠「终身质保」让你放心，' +
      '而是靠「出了问题该怎么办」让你放心</strong>。</p>',
    '<p>如果你们身边也有准备买车、或者已经在开新能源车的家人朋友，欢迎把这篇文章转发给他们。' +
      '我们一起，做一个清醒的消费者。</p>',
    '<p class="dyp__sign">双休购 · 公益提醒<br>2026 年 11 月 28 日</p>',
    // 文末备注：界定本文重点，避免被误读成否定「三电终身质保」或替任何一方定性。
    '<p class="dyp__note"><strong>备注：本文讨论的重点，不是否定「三电终身质保」这项政策，' +
      '也不是否定门店后续的处理与退车决定。文中只陈述已核实的事实、当事人与门店各自的说法，' +
      '以及律师就「三包」门槛给出的解读；「是否合规」「该不该赔」这类判断留给合同、检测报告与主管部门，' +
      '本站不作认定。所有点名媒体均附可点原文链接，事实以原文为准。</strong></p>',
    // 加粗号召语压轴（全站共用同一句，颜色与版式由 CSS 写死）。
    CALL_HTML
  ].join('');

  /* 2026-12-07：正文以本文件两篇 HTML 为单一真相源，暴露给卡片备注栏补丁
     （byd-article-notes.js）渲染；这里两篇都已定义完，顺序不能提前。 */
  window.SXG_PUBLIC_NOTICE_ARTICLES = {
    current: ARTICLE_HTML,
    legacy: LEGACY_HTML
  };

  // 灰色确认块下面的 2 条：点哪条就在弹窗内就地展开那篇原文（不跳页、不新开窗口）。
  var ARCHIVE_ITEMS = [
    {
      key: 'wangchao',
      title: '《一辆王朝车，两年，三件小事》原文 ↗',
      href: './byd-report.html'
    },
    {
      key: 'maiche',
      title: '《买车之前，先看清谁在替比亚迪说话（2026-11-16 晚）》原文 ↗',
      href: './byd-report.html#archive-20261116'
    }
  ];


  // ── 版本切换（按钮在 × 左侧；每次刷新都从新版开始，不做 localStorage 记忆）──
  var currentVersion = 'new';

  // 2026-11-16 定稿：右上角按钮控制在 4 字以内，旧存档已删，
  // 两态都是正式公益文章，不再叫「旧版」。按钮 4 字，随当前态翻转、指向目标。
  function versionLabel(v) { return v === 'new' ? '看另一篇' : '看回前篇'; }
  function versionTitle(v) {
    if (typeof v === 'string' && v.indexOf('arch:') === 0) {
      var it = archiveItem(v.slice(5));
      return '当前是撤下的原文：' + (it ? it.title.replace(' ↗', '') : '');
    }
    return v === 'new'
      ? '当前：《车开回来才 81 天，动力就没了…》。点击看前一篇《别让“三电终身质保”…》'
      : '当前：《别让“三电终身质保”…》。点击看回前篇';
  }
  function versionShareText(v) {
    if (typeof v === 'string' && v.indexOf('arch:') === 0) {
      var it = archiveItem(v.slice(5));
      return it ? it.share : SHARE_TEXT;
    }
    return v === 'new' ? SHARE_TEXT : LEGACY_SHARE_TEXT;
  }

  function setVersion(v) {
    currentVersion = (v === 'old') ? v : 'new';
    if (!box) return;
    var art = box.querySelector('.dyp__article');
    if (art) {
      art.innerHTML = currentVersion === 'new' ? ARTICLE_HTML : LEGACY_HTML;
      art.scrollTop = 0;
    }
    var btn = box.querySelector('.dyp__version-toggle');
    if (btn) {
      btn.textContent = versionLabel(currentVersion);
      btn.setAttribute('title', versionTitle(currentVersion));
      btn.setAttribute('aria-label', versionTitle(currentVersion));
    }
    box.classList.toggle('dyp--legacy', currentVersion === 'old');
  }

  function onToggleVersion(ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    setVersion(currentVersion === 'new' ? 'old' : 'new');
  }


  function build() {
    box = document.createElement('div');
    box.className = 'dyp';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'false');
    box.setAttribute('aria-labelledby', 'dyp-title');
    /* 必应摘要排除（2026-11-14）：弹窗是一整篇长文，2.5 秒后自动弹出且
       渲染进 DOM，Bing 渲染 JS 时同样可能把文章段落挑成站点搜索摘要
       （11-04 那次抓的是卡片备注、这次抓的是广告位，同一个坑）。
       data-nosnippet 由 Bing 2025-10-15 起官方支持：只挡摘要，不影响收录
       与排名；属性在新建节点 append 前写入，符合 Google 的合规要求。 */
    box.setAttribute('data-nosnippet', '');
    box.innerHTML =
      '<div class="dyp__mask"></div>' +
      '<div class="dyp__panel dyp--article">' +
        '<button class="dyp__version-toggle" type="button" ' +
          'title="当前：《车开回来才 81 天，动力就没了…》。点击看前一篇《别让“三电终身质保”…》">看另一篇</button>' +
        '<button class="dyp__x" type="button" aria-label="关闭">&times;</button>' +
        '<div class="dyp__tag">公益提醒</div>' +
        '<div class="dyp__article" id="dyp-title">' + ARTICLE_HTML + '</div>' +
        '<div class="dyp__se" role="radiogroup" aria-label="浏览器默认搜索引擎确认">' +
          '<p class="dyp__se__q">' + SE_ASK_TEXT + '</p>' +
          '<div class="dyp__se__opts">' +
            '<button type="button" class="dyp__se__opt" data-se="yes" role="radio" aria-checked="false">' +
              '<span class="dyp__se__box" aria-hidden="true"></span>是的</button>' +
            '<button type="button" class="dyp__se__opt" data-se="no" role="radio" aria-checked="false">' +
              '<span class="dyp__se__box" aria-hidden="true"></span>不是</button>' +
          '</div>' +
          '<p class="dyp__se__hint" aria-live="polite"></p>' +
        '</div>' +
        // 「我们移除了原文，点击这里查看原文」：与上面的提醒块同一套样式，
        // 下面写 2 条——都指向 byd-report.html（新标签页打开），弹窗内不复制原文。
        '<div class="dyp__se">' +
          '<p class="dyp__se__q">' + REMOVED_NOTE_TEXT + '</p>' +
          '<p class="dyp__se__hint">' +
            '<a href="' + ARCHIVE_ITEMS[0].href + '" target="_blank" rel="noopener noreferrer">' + ARCHIVE_ITEMS[0].title + '</a><br>' +
            '<a href="' + ARCHIVE_ITEMS[1].href + '" target="_blank" rel="noopener noreferrer">' + ARCHIVE_ITEMS[1].title + '</a>' +
          '</p>' +
        '</div>' +
        '<p class="dyp__tip" id="dyp-sitelink"></p>' +
        '<div class="dyp__acts">' +
          '<a class="dyp__video" target="_blank" rel="noopener noreferrer"></a>' +
          '<button type="button" class="dyp__share"></button>' +
        '</div>' +
        '<div class="dyp__count" aria-live="polite">' +
          '<span class="dyp__count__num">8</span>' +
          '<span class="dyp__count__label">秒后可关闭</span>' +
          '<span class="dyp__count__bar"><i></i></span>' +
        '</div>' +
      '</div>';

    // 底部第一枚按钮：轮毂事件相关视频（外链抖音短链，新窗口打开）
    var video = box.querySelector('.dyp__video');
    video.href = VIDEO_LINK;
    video.textContent = VIDEO_BTN_TEXT;

    // 底部第二枚「我要分享此文章」——打开分享弹窗，文案带文章标题
    var share = box.querySelector('.dyp__share');
    share.textContent = '我要分享此文章';
    share.addEventListener('click', onShareArticle);

    // 绿色推荐语：放在 .dyp__article 滚动容器之外，文章下方 / 两枚按钮上方，
    // 由面板 flex 列布局固定住——正文滚到文末或回到开头，这一行都在原位。
    var tipEl = box.querySelector('.dyp__tip');
    var sl = document.createElement('a');
    sl.className = 'dyp__sitelink';
    sl.href = SITE_LINK;
    sl.target = '_blank';
    sl.rel = 'noopener noreferrer';
    sl.textContent = SITE_LINK_TEXT;
    tipEl.appendChild(sl);

    // 版本切换（× 左侧）：切正文、切按钮文字、切分享文案，不动倒计时与关闭锁。
    box.querySelector('.dyp__version-toggle')
      .addEventListener('click', onToggleVersion);

    // 搜索引擎确认块（2026-11-20）：二选一，选中后下方给一句小字回执。
    // 只做「问一句 + 给回执」，不做任何自动跳转或浏览器设置改动。
    var seBtns = box.querySelectorAll('.dyp__se__opt');
    var seHint = box.querySelector('.dyp__se__hint');
    function onPickSE(ev) {
      var btn = ev.currentTarget;
      var which = btn.getAttribute('data-se');
      seChoice = which;
      for (var i = 0; i < seBtns.length; i++) {
        var b = seBtns[i];
        var on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
      if (seHint) {
        if (which === 'yes') {
          seHint.textContent = SE_YES_HINT;
        } else {
          // 只把 Google 引导这句做红色加粗，其余回执保持普通小字；
          // 两个常量都是本站写死的字符串（不含用户输入），innerHTML 无 XSS 风险。
          seHint.innerHTML = SE_NO_HINT + '<strong class="dyp__se__google">' + SE_GOOGLE_HINT + '</strong>';
        }
        seHint.className = 'dyp__se__hint' + (which === 'yes' ? ' is-yes' : ' is-no');
      }
      var seBox = box.querySelector('.dyp__se');
      if (seBox) seBox.classList.remove('dyp__se--nudge');
    }
    for (var j = 0; j < seBtns.length; j++) {
      seBtns[j].addEventListener('click', onPickSE);
    }

    // 关闭方式（2026-11-13 站长指令「先锁死」）：**只能点右上角 × 关闭**。
    // 原先遮罩点击、×、Esc 三条路都能关；现在遮罩与 Esc 一律不绑定 close，
    // 避免误点空白就把弹窗关掉。键盘用户仍可 Tab 到 ×（原生 <button>）按
    // Enter 关闭，可访问性不丢。
    box.querySelector('.dyp__x').onclick = close;

    document.body.appendChild(box);
  }

  // 底部「我要分享此文章」：打开分享弹窗，分享文案按当前版本取（开完即还原）。
  // 分享弹窗 info() 读 og:description 作为分享说明，故开之前临时改写该 meta，
  // open() 同步 build 时会捕获到新文案，随后立即还原，无闪烁。
  function onShareArticle() {
    if (!window.SXGShare || !window.SXGShare.open) return;
    var od = document.querySelector('meta[property="og:description"]');
    var prev = od ? od.getAttribute('content') : '';
    if (od) od.setAttribute('content', versionShareText(currentVersion));
    try { window.SXGShare.open(); } finally {
      if (od) od.setAttribute('content', prev);
    }
  }

  function open() {
    // 上次停在撤下原文的展开态 → 重新弹出时回到当前篇
    if (currentVersion.indexOf('arch:') === 0) setVersion('new');
    if (!box) build();
    resetSE();            // 每次弹出都从「未选择」开始（弹窗节点复用，不清会带上次的选择）
    box.classList.add('is-open');
    markSessionShown();   // 2026-12-01：真弹出后才记会话标记，同一标签页刷新不再弹
    keepCloseVisible();   // 2026-11-21 窄屏兜底：把 × 拉回可视区，防溢出无法关闭
    startCountdown();     // 8 秒倒计时：未到则 × 不生效
  }

  /* 2026-11-21 窄屏关闭按钮越界的运行时兜底说明：
     真机上 layout viewport 可能被横向内容撑宽（documentElement.clientWidth > innerWidth），
     position:absolute 的 × 顶在 panel 右侧会落到可视区外。这里在弹出后 /
     resize / 横竖屏切换时用 getBoundingClientRect 实测，若 × 超出可视区，
     改为 position:fixed 钉在视口右上角内侧（仍保留 8 秒锁与必选逻辑）。
     只在真的溢出时才改，正常机型完全不干预。 */
  function keepCloseVisible() {
    if (!box || !box.classList.contains('is-open')) return;
    var x = box.querySelector('.dyp__x');
    if (!x) return;
    // 先撤掉上一次的内联兜底，再按当前布局实测
    x.style.position = ''; x.style.top = ''; x.style.right = ''; x.style.left = '';
    var r = x.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    // 顶/右越界（含触摸目标一半）才兜底；left 越界说明面板整体错位，交给 CSS max-width
    if (r.right > vw - 4 || r.top < 4 || r.bottom > vh - 4) {
      x.style.position = 'fixed';
      x.style.top = 'max(10px, env(safe-area-inset-top, 0px))';
      x.style.right = 'max(10px, env(safe-area-inset-right, 0px))';
      x.style.zIndex = '100001';
    }
  }
  // 旋转 / 窗口缩放后重新测量，防止转屏后 × 被顶出去
  window.addEventListener('resize', keepCloseVisible);
  if (window.screen && window.screen.orientation) {
    if (window.screen.orientation.addEventListener) window.screen.orientation.addEventListener('change', keepCloseVisible);
  }

  // 确认块复位：清选择、清回执、清提醒态
  function resetSE() {
    seChoice = '';
    if (!box) return;
    var btns = box.querySelectorAll('.dyp__se__opt');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.remove('is-on');
      btns[i].setAttribute('aria-checked', 'false');
    }
    var hint = box.querySelector('.dyp__se__hint');
    if (hint) { hint.textContent = ''; hint.className = 'dyp__se__hint'; }
    var seBox = box.querySelector('.dyp__se');
    if (seBox) seBox.classList.remove('dyp__se--nudge');
  }

  // 关闭锁定：弹出后 8 秒内，点 × 不生效（遮罩与 Esc 本来就不关闭）
  var unlockAt = 0;
  var countTimer = null;
  function close() {
    if (Date.now() < unlockAt) {
      // 未到 8 秒：点击关闭不生效，给一个轻提示（抖动）
      if (box) {
        var c = box.querySelector('.dyp__count');
        if (c) {
          c.classList.remove('dyp__count--shake');
          void c.offsetWidth; // 触发重排以重启动画
          c.classList.add('dyp__count--shake');
        }
      }
      return;
    }
    // 2026-11-20 站长反馈「没勾选也能关弹窗」→ 2026-11-21 二次反馈「第二次或者
    // 多按继续关闭按钮，就可以直接关闭」：第一次的「提醒一次后放行」等于没锁死。
    // 现在改为真正锁死：没选就点 ×，每次都只抖提醒，**永远不放行**；
    // 选了「是的 / 不是」任一个才允许关。
    if (!seChoice) {
      if (box) {
        var seBox = box.querySelector('.dyp__se');
        var hint = box.querySelector('.dyp__se__hint');
        if (hint) {
          hint.textContent = SE_NUDGE_HINT;
          hint.className = 'dyp__se__hint is-nudge';
        }
        if (seBox) {
          seBox.classList.remove('dyp__se--nudge');
          void seBox.offsetWidth;
          seBox.classList.add('dyp__se--nudge');
        }
      }
      return;
    }
    if (box) box.classList.remove('is-open');
    // 落点按选择走（2026-11-20 站长第二次反馈，2026-11-21 收紧后无「没选放行」分支）：
    //   · 选「是的」= 已经是 Bing，关掉就停原地，不再把访客往下拽；
    //   · 选「不是」→ 带到页脚「如何用 Bing 搜到本站」。
    // #sxg-bing-guide 由 friend-links-footer.js 注入，可能比弹窗晚挂载，
    // 拿不到时 150ms 轮询重试、最多 3 秒。
    if (seChoice !== 'yes') jumpToBingGuide();
  }

  function jumpToBingGuide() {
    var tries = 0;
    function seek() {
      var target = document.getElementById(BING_GUIDE_ID);
      if (target && target.scrollIntoView) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (tries++ < 20) setTimeout(seek, 150);
    }
    setTimeout(seek, 60); // 先让关闭动画/布局落一帧，再算目标位置
  }

  // ── 8 秒锁定窗口的资源预热（2026-11-05 站长指令）────────────────────
  // 站长原话大意：8 秒的时间内，也能预加载很多了吧？
  // 实现：弹窗弹出即开始低优先级并发预热首页品牌卡 LOGO 图片
  // （含后续 logo 加密 blob .enc 容器），并发 4 路、每 2s 重扫一遍
  // 捡漏（自定义卡是分批渐进注入的，弹窗时点可能还没注完），
  // 倒计时结束停止。用户关掉弹窗往下滚时 LOGO 已在 HTTP 缓存里。
  var warmSeen = {};
  var warmTimer = null;
  var warmUrls = [];
  var warmIdx = 0;
  /* 加密 LOGO 容器地址（与 logo-vault.js 的 ENC_URL 同一个文件；改容器缓存号
     时两边的 ?v 要一起 bump）。预热它 = 一次请求覆盖全部 59 张 LOGO。 */
  var ENC_LOGO_URL = './assets/logos.enc?v=1';
  function warmScan() {
    var imgs = document.querySelectorAll('div.bg-white.rounded-2xl.border img[src]');
    for (var i = 0; i < imgs.length; i++) {
      var u = imgs[i].getAttribute('src');
      if (u && !/^data:/.test(u) && !warmSeen[u]) {
        warmSeen[u] = 1;
        warmUrls.push(u);
      }
    }
    // 加密 LOGO 容器（logo-vault 流程）：data-sxg-enc 存的是裸 slug（如 'kfc'）
    // 而不是 URL——真正要预热的是容器文件 ./assets/logos.enc（一个请求覆盖全部
    // LOGO）。2026-11-05 事故：曾把裸 slug 当 URL 预加载，每轮 59 个 404。
    if (!warmSeen[ENC_LOGO_URL]) {
      warmSeen[ENC_LOGO_URL] = 1;
      warmUrls.push(ENC_LOGO_URL);
    }
  }
  function warmNext() {
    if (warmIdx >= warmUrls.length) return;
    var u = warmUrls[warmIdx];
    warmIdx += 1;
    if (/\.enc$/.test(u)) {
      fetch(u, { priority: 'low' }).catch(function () {});
      warmNext(); // fetch 无 onload，链式取下一个
    } else {
      var img = new Image();
      img.onload = img.onerror = warmNext;
      img.src = u;
    }
  }
  function warmStart() {
    warmScan();
    warmNext(); // 并发 4 路：4 个 Image 同时跑，各自 onload 链式取下一个
    warmNext();
    warmNext();
    warmNext();
    // 每 2s 重扫一遍捡漏（分批注入的后到卡片），倒计时到点清掉
    clearInterval(warmTimer);
    warmTimer = setInterval(warmScan, 2000);
  }
  function warmStop() {
    clearInterval(warmTimer);
    warmTimer = null;
  }

  // 8 秒滚动倒计时：数字递减 + 进度条收缩；到点后放行关闭
  function startCountdown() {
    unlockAt = Date.now() + 8000;
    var numEl = box.querySelector('.dyp__count__num');
    var barEl = box.querySelector('.dyp__count__bar > i');
    var labelEl = box.querySelector('.dyp__count__label');
    if (countTimer) clearInterval(countTimer);
    warmStart(); // 锁定窗口开场即预热
    function tick() {
      var left = unlockAt - Date.now();
      if (left <= 0) {
        clearInterval(countTimer);
        countTimer = null;
        warmScan(); // 收尾再扫一遍，把分批注入的后到卡片也预热掉
        warmNext(); warmNext(); warmNext(); warmNext();
        setTimeout(warmStop, 3000); // 留 3s 给最后一批拉完，然后停摆
        if (numEl) numEl.textContent = '0';
        if (labelEl) labelEl.textContent = '点右上角 × 关闭';
        if (barEl) barEl.style.width = '0%';
        if (box) {
          var rd = box.querySelector('.dyp__count');
          if (rd) rd.classList.add('dyp__count--ready');
        }
        return;
      }
      if (numEl) numEl.textContent = String(Math.ceil(left / 1000));
      if (barEl) barEl.style.width = (left / 8000 * 100) + '%';
    }
    tick();
    countTimer = setInterval(tick, 100);
  }

  // 2026-12-01 会话级显隐：sessionStorage 随标签页生灭——刷新保留、关标签页清空。
  // 只用 sessionStorage，绝不写 localStorage（否则关页重开也不弹，变成永久静音）。
  var SESSION_SHOWN_KEY = 'sxg_dyp_shown_this_tab';
  function sessionAlreadyShown() {
    try {
      return sessionStorage.getItem(SESSION_SHOWN_KEY) === '1';
    } catch (e) { return false; }
  }
  function markSessionShown() {
    try { sessionStorage.setItem(SESSION_SHOWN_KEY, '1'); } catch (e) {}
  }

  function init() {
    // 2026-12-07 站长指令：两篇文章全部挪到比亚迪卡片备注栏，以后不再弹窗。
    // 这是硬开关：真关掉弹窗，不只是「刷新不弹」；换页、开新标签页、清缓存都不弹。
    // 下面原有的 sessionStorage 会话逻辑整段保留，待将来需要恢复弹窗时删掉本行即可。
    if (POPUP_DISABLED) return;
    // 同一标签页已弹过 → 刷新不再弹；关掉标签页重开（会话存储被清）→ 再弹。
    if (sessionAlreadyShown()) return;
    // 首次进入该标签页：延迟 2.5 秒自动弹出
    setTimeout(function () {
      open();
    }, 2500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

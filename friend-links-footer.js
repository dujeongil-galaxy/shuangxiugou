#!/usr/bin/env node
/**
 * 页脚友链注入
 *
 * 为什么用独立脚本而不是塞进 index.html 的补丁块：
 * 友链会变（换站点、调整锚文本），放独立文件里更好维护，
 * 改错了也能一眼看出问题在哪。
 *
 * 目标：在页面底部生成「友情链接」区块，含指向 shuangxiugou.top 的外链。
 *
 * 为什么需要注入到 DOM：
 * 本页正文由 React 客户端渲染，静态 HTML 里写footer 会被 React 覆盖。
 * 只能等渲染完成后追加。
 *
 * 幂等：用 data 标记避免 MutationObserver 反复触发时重复插入。
 */
(function () {
  /* 友链清单（2026-11-29 站长指令重排，顺序不许乱）：
     ① 各行业双休公司（shuangxiugou.top）置顶；
     ② 三个法规链接按 .top 站「相关法律法规链接」区的顺序，从第二位开始；
     ③ dating-data-factcheck、④ why-i-like-korea（原 a-reason-for-korea，2026-12-04 仓库改名）；
     ⑤ 其余仓库按建仓时间排（GitHub API created_at）：
        putian-hospital-list 2026-09-30 → etc-fee-comparison 2026-10-05 →
        chengdu-metro-16-years 2026-11-28 → crab-pain 2026-12-04 →
        jp-attacks 2026-12-04（16:39，晚于 crab-pain）→ tunnel-fire-escape 2026-12-05 → tunnel-fire-escape-sim 2026-12-06；
     ⑥ 投资理财最后（站长 2026-11-29 指令「放这个链接吧，暂时」，挂 formulas.md）；
     ⑧ 2026-12-19 补：git-github-tutorial（无 Pages，挂仓库链接）、daughter-brave-over-docile（有 Pages），置于开源榜之前；
     ⑦ 开源榜 kaiyuanbang.cn（2026-12-10 站长指令，该站收录了本站；英文版 reporank.net
       切中文后为同一站点，只挂中文域名一处）。
     不放：QPetGamesWeb（qpet）、根域名 dujeongil-galaxy.github.io、JEV 插件
     （2026-11-19 撤下，站长未要求恢复）。 */
  var LINKS = [
    // 本块由根站 friendlinks.json 自动生成，手改会被覆盖；改根站真源后再同步。
    // JEV 双休购 Chrome 插件仍维持撤下（2026-11-19 站长指令，未恢复）。
    // 数据留档：JEV = github.com/littlewindy123/jev-weekend-shopping-chrome，
    // 后续要挂回直接恢复。
    {
      href: 'https://shuangxiugou.top/',
      text: '各行业双休公司',
      desc: '按行业分类的双休企业名录，可与本站的品牌评级交叉比对',
    },
    {
      href: 'http://www.npc.gov.cn/npc/c2/c30834/201905/t20190521_296651.html',
      text: '中华人民共和国劳动法',
      desc: '全国人大网公布文本（2018 年修正）',
    },
    {
      href: 'http://www.npc.gov.cn/zgrdw/huiyi/lfzt/zybfzfxzaca/2011-06/24/content_1660113.htm',
      text: '中华人民共和国劳动合同法',
      desc: '全国人大网公布文本',
    },
    {
      href: 'https://www.mohrss.gov.cn/xxgk2020/fdzdgknr/zcfg/fg/202011/t20201103_394939.html',
      text: '中华人民共和国劳动合同法实施条例',
      desc: '人力资源社会保障部官网公布文本（国务院令第535号）',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/dating-data-factcheck/',
      text: '婚恋数据溯源核查',
      desc: '—— 婚恋数据核查与防骗指南',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/why-i-like-korea/',
      text: '哈韩的一个理由',
      desc: '—— 关于猫、善意与清醒的喜欢',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/putian-hospital-list/',
      text: '莆田系医院名单查询',
      desc: '—— 公开数据整理的莆田系医院名单',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/etc-fee-comparison/',
      text: '车载 ETC 与 NOA 收费对比',
      desc: '—— 各车企 ETC 与智驾订阅收费对比',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/chengdu-metro-16-years/',
      text: '成都地铁 16 年',
      desc: '—— 从 1 条线到 758 公里的线网生长可视化',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/crab-pain/',
      text: '螃蟹有痛觉吗？',
      desc: '—— 甲壳类疼痛观察笔记',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/jp-attacks/',
      text: '两起恶性事件记录',
      desc: '—— 东京推人、深圳刺童两起事件的公开记录',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/tunnel-fire-escape/',
      text: '隧道火灾怎么逃生',
      desc: '—— 隧道起火自救指南：三秒决策 + 一分钟清单',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/internet-addiction-camps/',
      text: '戒网瘾学校之后',
      desc: '—— 2016 肇东弑母案记录与时间线',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/teacher-student-conflict-cases/',
      text: '师生冲突对比',
      desc: '—— 两类师生冲突事件的事实对比、责任定性与站长观点',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/tunnel-fire-escape-sim/',
      text: '隧道 · 九十秒',
      desc: '—— 隧道大巴起火逃生决策模拟，90 秒硬死线，四语',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/computer-network-beginner-guide/',
      text: '计算机网络入门教程',
      desc: '—— 从 localhost:3000 讲透 IP、端口、DNS、TCP/HTTP 与 HTTPS',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/12321-complaint-guide/',
      text: '12321 投诉骚扰电话指南',
      desc: '—— 骚扰电话举报全流程与填表要点',
    },
    {
      href: 'https://github.com/dujeongil-galaxy/investment-formulas/blob/main/formulas.md',
      text: '投资理财五个公式笔记',
      desc: '—— 投资理财五个公式笔记：复利、资产配置、紧急储备金、财务自由与净资产，附算例与口径说明。',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/nanjing-223-highrise-fire/',
      text: '南京 2·23 高层火灾复盘',
      desc: '—— 34 层高楼电动车火灾、烟囱效应与责任链',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/baoli-nianjian-weiquan/',
      text: '车主年检维权指南',
      desc: '—— 暴力年检现场处置、证据固定与投诉渠道',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/phone-stolen-emergency-guide/',
      text: '手机被盗应急指南',
      desc: '—— 手机丢失后的挂失、冻结与止损全流程',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/visa-mastercard-balance-ledger/',
      text: 'Visa / Mastercard 多币种余额账本',
      desc: '—— 手动余额与记账，支持 CNY，不绑卡不联网',
    },
    {
      href: 'https://github.com/dujeongil-galaxy/android-daily-checkin-reminder',
      text: 'Android 每日打卡提醒',
      desc: '—— 应用打卡清单、今日待办、一键跳转与本地提醒',
    },
    {
      href: 'https://github.com/dujeongil-galaxy/git-github-tutorial',
      text: 'Git 与 GitHub 中文教程',
      desc: '—— 从底层讲透 Git 与 GitHub（四语）',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/daughter-brave-over-docile/',
      text: '家庭教育 · 女儿勇敢自信话题',
      desc: '—— 比起懂事更希望她敢说不、敢争取、敢试错',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/parenting-switch-refund-debate/',
      text: '家庭教育 · Switch 退货话题讨论',
      desc: '—— 攒钱买主机被退的亲子与游戏观讨论',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/windows-install-principle/',
      text: 'Windows 安装原理',
      desc: '—— 重装系统时你不知道的那些事：固件、PE、分区表与文件系统一次讲透',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/jishou-defense-case/',
      text: '吉首校园正当防卫案',
      desc: '—— 初二学生遭 15 人围堵霸凌后持刀反击，羁押 336 天、无罪宣判',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/docile-kid-loses-out/',
      text: '家庭教育 · 懂事孩子吃亏话题',
      desc: '—— 越懂事的孩子越容易吃亏，家长该重视的信号与底气练习',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/doctor-and-the-accused/',
      text: '医生该救谁',
      desc: '—— 失去女儿的母亲与命悬一线的嫌疑人，四角度伦理辨析',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/vocational-student-rights/',
      text: '职业学校学生权益保护指南',
      desc: '—— 职业学校学生权益保护指南：毕业证、实习、校园管理、投诉与依法维权。',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/hosts-file-explained/',
      text: 'hosts 文件科普',
      desc: '—— 位置、记录格式、解析顺序、常见玩法与安全边界',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/shenzhen-wrong-way-case/',
      text: '深圳“网约车拒绝逆行”争议： 交警核查后的后续',
      desc: '—— 深圳女乘客要求网约车逆行被拒、报警称被挟持，交警核查后封死护栏缺口并处罚多辆违法车辆…',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/theocracy-and-women/',
      text: '宗教治国与女性地位',
      desc: '—— 宗教治国与女性地位：阿富汗塔利班治下女性被禁止中学以上教育、多数工作与自由出行，伊朗…',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/hpv-vaccine-school-pressure/',
      text: 'HPV疫苗：家长签字拒绝后学校仍施压',
      desc: '—— 安徽池州：家长已签字拒绝接种，学校仍反复找初三女生谈话施压',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/privacy-and-consumption/',
      text: '05后女生的隐私与消费观',
      desc: '—— 写给05后女生的隐私与消费观：晒证件只遮证号等于没遮，奶茶不要只要联名周边。晒驾驶证…',
    },
    {
      href: 'https://dujeongil-galaxy.github.io/cross-border-etiquette-report/',
      text: '当 手写中文提醒 遇上 跨服IP争议',
      desc: '—— cross-border-etiquette-report',
    },
    {
      href: 'https://kaiyuanbang.cn/',
      text: '开源榜',
      desc: '中文开发者开源项目发现与选型参考，本站「双休购」已被收录；英文版 reporank.net 切换语言后为同一站点，故只挂一处',
    },
  ];

  /* 2026-12-16 站长：「这里也统一吧，不然很乱」——页脚友链改用根仓库那套
     四分类卡片布局（左侧 sticky 导航 + 右侧 fl-card 网格）。
     只改渲染，LINKS 条目和 2026-11-29 钉死的顺序都不动；分类映射放在
     LINKS 之后，且用 text 当键（URL 只在清单里出现一次，§36f 旧域名故障注入才有效）。 */
  var CATEGORIES = [
    { id: 'fl-cat-tools', title: '教程 · 工具 · 理财' },
    { id: 'fl-cat-safety', title: '安全 · 维权 · 应急' },
    { id: 'fl-cat-society', title: '社会事件 · 公共议题' },
    { id: 'fl-cat-data', title: '数据 · 观察 · 随笔' },
  ];
  var LINK_CAT = {
    '各行业双休公司': 'fl-cat-data',
    '中华人民共和国劳动法': 'fl-cat-safety',
    '中华人民共和国劳动合同法': 'fl-cat-safety',
    '中华人民共和国劳动合同法实施条例': 'fl-cat-safety',
    '婚恋数据溯源核查': 'fl-cat-data',
    '哈韩的一个理由': 'fl-cat-data',
    '莆田系医院名单查询': 'fl-cat-society',
    '车载 ETC 与 NOA 收费对比': 'fl-cat-data',
    '成都地铁 16 年': 'fl-cat-data',
    '螃蟹有痛觉吗？': 'fl-cat-society',
    '两起恶性事件记录': 'fl-cat-society',
    '隧道火灾怎么逃生': 'fl-cat-safety',
    '戒网瘾学校之后': 'fl-cat-society',
    '师生冲突对比': 'fl-cat-society',
    '隧道 · 九十秒': 'fl-cat-safety',
    '计算机网络入门教程': 'fl-cat-tools',
    '12321 投诉骚扰电话指南': 'fl-cat-safety',
    '投资理财五个公式笔记': 'fl-cat-tools',
    '南京 2·23 高层火灾复盘': 'fl-cat-safety',
    '车主年检维权指南': 'fl-cat-safety',
    '手机被盗应急指南': 'fl-cat-safety',
    'Visa / Mastercard 多币种余额账本': 'fl-cat-tools',
    'Android 每日打卡提醒': 'fl-cat-tools',
    'Git 与 GitHub 中文教程': 'fl-cat-tools',
    '家庭教育 · 女儿勇敢自信话题': 'fl-cat-society',
    '家庭教育 · Switch 退货话题讨论': 'fl-cat-society',
    'Windows 安装原理': 'fl-cat-tools',
    '吉首校园正当防卫案': 'fl-cat-society',
    '家庭教育 · 懂事孩子吃亏话题': 'fl-cat-society',
    '医生该救谁': 'fl-cat-society',
    '职业学校学生权益保护指南': 'fl-cat-safety',
    'hosts 文件科普': 'fl-cat-tools',
    '深圳“网约车拒绝逆行”争议： 交警核查后的后续': 'fl-cat-society',
    '宗教治国与女性地位': 'fl-cat-society',
    'HPV疫苗：家长签字拒绝后学校仍施压': 'fl-cat-society',
    '05后女生的隐私与消费观': 'fl-cat-society',
    '当 手写中文提醒 遇上 跨服IP争议': 'fl-cat-data',
    '开源榜': 'fl-cat-tools',
  };

  // 与根仓库 22 站分类模板同一套 CSS；末尾一条只让本页注入版贴紧外层白卡，
  // 分类导航 / 卡片 / 响应式规则保持一致。
  var FL_STYLE = [
    '#friend-links{max-width:1000px;margin:36px auto 16px;padding-top:22px;border-top:1px solid #e2e8f0}',
    '#friend-links .fl-head{font-size:12px;letter-spacing:.18em;color:#64748b;margin:0 0 14px;font-weight:600}',
    '#friend-links .src-btn{display:inline-block;margin:0 0 14px;padding:7px 15px;border:1px solid #059669;border-radius:999px;background:#ecfdf5;color:#047857;font-size:12px;font-weight:600;text-decoration:none;transition:.18s}',
    '#friend-links .src-btn:hover{background:#d1fae5;transform:translateY(-1px)}',
    '#friend-links .fl-layout{display:grid;grid-template-columns:186px 1fr;gap:22px;align-items:start}',
    '#friend-links .fl-nav{position:sticky;top:14px;display:flex;flex-direction:column;gap:6px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:12px}',
    '#friend-links .fl-nav b{font-size:11px;letter-spacing:.12em;color:#94a3b8;margin:2px 4px 6px;font-weight:600}',
    '#friend-links .fl-nav a{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:8px 10px;border-radius:8px;color:#475569;font-size:12px;font-weight:600;text-decoration:none;line-height:1.4;white-space:nowrap;transition:.15s}',
    '#friend-links .fl-nav a:hover{background:#f1f5f9;color:#0f766e}',
    '#friend-links .fl-nav a em{font-style:normal;font-size:11px;color:#94a3b8;background:#f8fafc;border-radius:999px;padding:1px 7px}',
    '#friend-links .fl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}',
    '#friend-links .fl-cat{grid-column:1/-1;margin:16px 0 2px;padding:8px 12px;background:#f8fafc;border-left:3px solid #0f766e;border-radius:0 8px 8px 0;font-size:13px;font-weight:700;color:#0f766e;scroll-margin-top:14px}',
    '#friend-links .fl-cat:first-of-type{margin-top:0}',
    '#friend-links .fl-cat em{font-style:normal;color:#94a3b8;font-size:11px;font-weight:600;margin-left:6px}',
    '#friend-links .fl-cat:target{background:#ecfdf5;border-left-color:#059669}',
    '#friend-links .fl-card{display:block;padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;text-decoration:none;transition:.18s}',
    '#friend-links .fl-card:hover{border-color:#94a3b8;background:#f8fafc;transform:translateY(-1px)}',
    '#friend-links .fl-card b{display:block;font-size:13px;font-weight:600;margin-bottom:5px;color:#059669}',
    '#friend-links .fl-card span{display:block;font-size:11.5px;color:#64748b;line-height:1.6}',
    '@media(max-width:760px){#friend-links .fl-layout{grid-template-columns:1fr}#friend-links .fl-nav{position:static;flex-direction:row;flex-wrap:wrap;gap:6px}#friend-links .fl-nav b{width:100%;margin:0 0 2px}#friend-links .fl-nav a{padding:6px 10px}}',
    '@media(max-width:640px){#friend-links .fl-grid{grid-template-columns:1fr}}',
    '#related-sites-footer #friend-links{max-width:none;margin:0;padding-top:0;border-top:0}',
  ].join('\n');

  function injectFriendLinkStyle() {
    if (document.getElementById('friend-links-cards')) return;
    var style = document.createElement('style');
    style.id = 'friend-links-cards';
    style.textContent = FL_STYLE;
    (document.head || document.documentElement).appendChild(style);
  }

  var FOOTER_ID = 'related-sites-footer';

  // 每块内容套一张卡片，边框+圆角+内边距。
  // 为什么加：几块内容原本是直接贴在灰底页脚上的纯文本行，
  // 标题一多就糊成一片，扫读时找不到边界（站长 2026-10-16 要求加框）。
  // 2026-10-21 支持自定义配色：站长反馈五张卡全是同款白框
  // 「不同框不同颜色，反而可能会更好」，各卡配柔和淡色系互相区分。
  function makeCard(bg, border) {
    var box = document.createElement('div');
    box.setAttribute('data-fcard', '1');
    box.setAttribute('style',
      'background:' + (bg || '#fff') + ';border:1px solid ' + (border || '#e2e8f0') +
      ';border-radius:12px;' +
      'padding:16px 18px;margin:0 0 16px');
    return box;
  }

  function insert() {
    if (document.getElementById(FOOTER_ID)) return;

    var root = document.getElementById('root') || document.body;
    if (!root) return;

    // 等React 渲染出内容再插。
    // 原因：#root 为空时插进去，页脚会孤零零挂在空白页上，
    // 而且之后 React 渲染会把前面的内容全替换掉，页脚也可能被覆盖。
    if (!root.firstElementChild) return; // React 还没渲染完，等 MutationObserver 再触发

    // 挂载位置：#root 自身的末尾。
    //
    // ⚠️ 早先写成 root.querySelector('div.mx-auto')—— 那个容器是
    // 导航栏/首屏，不是页面底部，append 进去后「友情链接」跑到了顶部。
    // 页脚必须挂在 #root 的**最后一个子节点之后**，
    // 这样无论 React 内部结构怎么变，都永远在页面末尾。
    var host = root;

    var footer = document.createElement('div');
    footer.id = FOOTER_ID;
    footer.setAttribute('role', 'contentinfo');
    // 灰底白字，明确区别于导航栏的绿底白字
    footer.setAttribute('style',
      'max-width:1100px;margin:40px auto 0;padding:24px 22px 32px;' +
      'border-top:1px solid #e2e8f0;background:#f8fafc;' +
      'font-size:13px;line-height:1.8;color:#64748b;border-radius:0 0 12px 12px');

    /* ----------------------------------------------------------------
       第一块：源代码
       ----------------------------------------------------------------
       为什么单独一块、不放在「友情链接」里：
       友情链接是**别人的**站点，本仓库是**本站自己的**代码。
       混在一起会让人以为这是互惠链接，也容易被访客当成广告。

       为什么必须有：
       搜「双休购 GitHub」时，Google 排在前面的
       ZhiqingHeyi/shuangxiugou、MoFeng/shuangxiugou 都是 GitHub 仓库页，
       而本站此前**正文里没有任何一处指向自己的仓库**——
       想找源码的人翻到最底部也找不到，只能去猜。
       （实测确认：index.html 里 github.com 链接只有
         「提交更正用的 Issues」和「别人的仓库」，没有自己的）

       放最底部是刻意的：它对只想查数据的访客是干扰，
       但翻到底部的人正是要源码的那批人 —— 与 favicon 之外的
       「同类项目把仓库放页脚」做法一致。
       ---------------------------------------------------------------- */
    var linksCard = makeCard();
    // 锚点（2026-11-29 站长指令：bottom-button「友情链接」按钮要求精准定位到友链区，
    // 页面 URL 加 #friend-links 也能直达本卡）。同 seoCard 的 sxg-bing-guide 套路：
    // 原生 hash 滚动在 React 注入完成前会落空，见下方 insert() 尾部的补滚逻辑。
    // scrollMarginTop 预留 70px 给固定提示条，防止标题被盖住。
    linksCard.id = 'friend-links';
    linksCard.style.scrollMarginTop = '70px';
    var heading = document.createElement('div');
    heading.className = 'fl-head';
    heading.textContent = '友情链接';
    linksCard.appendChild(heading);

    // 「本站不推本站」：Pages 自己不放进友链网格，源码入口单独作按钮。
    var srcBtn = document.createElement('a');
    srcBtn.className = 'src-btn';
    srcBtn.href = 'https://github.com/dujeongil-galaxy/shuangxiugou';
    srcBtn.target = '_blank';
    srcBtn.rel = 'noopener';
    srcBtn.setAttribute('data-src-btn', '1');
    srcBtn.textContent = '查看源码 ↗';
    linksCard.appendChild(srcBtn);

    injectFriendLinkStyle();

    var layout = document.createElement('div');
    layout.className = 'fl-layout';
    var nav = document.createElement('nav');
    nav.className = 'fl-nav';
    var navLabel = document.createElement('b');
    navLabel.textContent = '按主题分类';
    nav.appendChild(navLabel);
    var grid = document.createElement('div');
    grid.className = 'fl-grid';

    CATEGORIES.forEach(function (cat) {
      var catLinks = LINKS.filter(function (item) { return LINK_CAT[item.text] === cat.id; });
      if (!catLinks.length) return;

      var navLink = document.createElement('a');
      navLink.href = '#' + cat.id;
      navLink.textContent = cat.title;
      var count = document.createElement('em');
      count.textContent = String(catLinks.length);
      navLink.appendChild(count);
      nav.appendChild(navLink);

      var catHeading = document.createElement('h4');
      catHeading.className = 'fl-cat';
      catHeading.id = cat.id;
      catHeading.appendChild(document.createTextNode(cat.title + ' '));
      var note = document.createElement('em');
      note.textContent = catLinks.length + ' 个站点 · 按加入时间从旧到新';
      catHeading.appendChild(note);
      grid.appendChild(catHeading);

      catLinks.forEach(function (item) {
        var card = document.createElement('a');
        card.className = 'fl-card';
        card.href = item.href;
        card.target = '_blank';
        card.rel = 'noopener noreferrer nofollow';
        var name = document.createElement('b');
        name.textContent = item.text;
        card.appendChild(name);
        if (item.desc) {
          var desc = document.createElement('span');
          desc.textContent = '—— ' + item.desc;
          card.appendChild(desc);
        }
        grid.appendChild(card);
      });
    });

    layout.appendChild(nav);
    layout.appendChild(grid);
    linksCard.appendChild(layout);
    footer.appendChild(linksCard);

    /* ----------------------------------------------------------------
       「数据来源分级说明」已移到 projects.html 底部
       ----------------------------------------------------------------
       这四档说明是给「想核实数据的人」看的，属于导航页的补充材料，
       放首页页脚会挤在友情链接和投票中间，抢首页的注意力。
       现在整段迁到 projects.html（同类项目导航页）末尾，
       读者查证数据时去那里找，首屏和页脚都清爽了。
       ---------------------------------------------------------------- */

    /* ----------------------------------------------------------------
       第三块：微博投票
       ----------------------------------------------------------------
       外部平台的公开投票结果，作为读者态度的参考放在底部。
       票数与百分比一并标注，避免读者自己心算占比。
       ---------------------------------------------------------------- */
    var pollCard = makeCard('#eff6ff', '#93c5fd'); // 淡蓝底 + 蓝边框
    var pollHeading = document.createElement('div');
    pollHeading.setAttribute('style', 'font-weight:600;color:#1d4ed8;margin:0 0 4px;font-size:14px');
    pollHeading.textContent = '你愿意为双休企业的产品多花钱吗';
    pollCard.appendChild(pollHeading);

    var pollMeta = document.createElement('div');
    pollMeta.setAttribute('style', 'margin:0 0 12px;color:#94a3b8');
    pollMeta.textContent = '微博投票 · 305 人参与 · 投票已结束';
    pollCard.appendChild(pollMeta);

    var POLL = [
      ['愿意，贵一点也要支持双休', 212, '69.5%', '#0F766E', '#99f6e4'],
      ['看情况，贵太多就不考虑', 56, '18.4%', '#0F766E', '#5eead4'],
      ['不愿意，买东西更关注价格', 32, '10.5%', '#64748b', '#cbd5e1'],
      ['其他，评论区聊聊～', 5, '1.6%', '#64748b', '#fca5a5'],
    ];
    POLL.forEach(function (row) {
      var wrap = document.createElement('div');
      wrap.setAttribute('style', 'margin:0 0 10px');

      var label = document.createElement('div');
      label.setAttribute('style', 'display:flex;justify-content:space-between;margin-bottom:4px');
      var labelText = document.createElement('span');
      labelText.textContent = row[0];
      var labelNum = document.createElement('span');
      labelNum.textContent = row[1] + '（' + row[2] + '）';
      labelNum.setAttribute('style', 'color:' + row[3] + ';font-weight:700');
      label.appendChild(labelText);
      label.appendChild(labelNum);
      wrap.appendChild(label);

      var track = document.createElement('div');
      track.setAttribute('style', 'height:12px;background:#e2e8f0;border-radius:6px;overflow:hidden');
      var bar = document.createElement('div');
      bar.setAttribute('style', 'width:' + row[2] + ';height:100%;background:' + row[4]);
      track.appendChild(bar);
      wrap.appendChild(track);

      pollCard.appendChild(wrap);
    });

    var pollSource = document.createElement('div');
    pollSource.setAttribute('style', 'color:#94a3b8');
    pollSource.textContent = '数据来源：微博投票 @Vista看天下创建';
    pollCard.appendChild(pollSource);

    footer.appendChild(pollCard);

    /* ----------------------------------------------------------------
       站长随笔入口（2026-10-21 新增，同日按站长要求移到 Bing 教程之前）
       一篇关于「为什么支持双休购」的随笔，正文较长，
       单独做成 why-shuangxiugou.html 阅读页，这里只放入口卡片。
       卡片改浅青底+青边框：站长反馈页脚卡片全是同款白框「很眼睛难受」，
       用底色把它和其余白卡区分开。
       ---------------------------------------------------------------- */
    var essayCard = makeCard('#f0fdfa', '#5eead4'); // 浅青底 + 青边框
    var essayHeading = document.createElement('div');
    essayHeading.setAttribute('style', 'font-weight:600;color:#0F766E;margin:0 0 4px;font-size:14px');
    essayHeading.textContent = '我为什么支持双休购';
    essayCard.appendChild(essayHeading);

    var essayDesc = document.createElement('div');
    essayDesc.setAttribute('style', 'margin:0 0 8px;color:#64748b');
    essayDesc.textContent = '买东西前多问一句「你们公司双休吗」，用钱包替嘴说话。';
    essayCard.appendChild(essayDesc);

    var essayLink = document.createElement('a');
    essayLink.href = './why-shuangxiugou.html';
    essayLink.textContent = '读全文（AI 生成随笔）→';
    essayLink.setAttribute('style',
      'display:inline-block;color:#0F766E;font-weight:700;text-decoration:underline');
    essayCard.appendChild(essayLink);

    footer.appendChild(essayCard);

    /* ----------------------------------------------------------------
       第四块：Bing 设置教程（替代已删除的「搜索排名公示」）
       ----------------------------------------------------------------
       站长 2026-10-21 要求：搜索排名公示整块删掉（名次一天浮动好几次，
       实测快照维护不过来）；页脚卡片保留，改成「如何把浏览器设为 Bing」教程，
       引导访客用 Bing 搜本站。完整历史实测记录在仓库 SEO-RANKING.md。
       ---------------------------------------------------------------- */
    var seoCard = makeCard('#fffbeb', '#fcd34d'); // 淡琥珀底 + 琥珀边框
    // 锚点：浏览器提示条的「这里」链接指向 .../#sxg-bing-guide，要求直达本教程。
    // 卡片是动态注入的，原生 hash 滚动在元素出现前会落空，故下方 insert() 里
    // 注入完成后再主动滚一次。
    seoCard.id = 'sxg-bing-guide';
    // 顶部有固定提示条时，scrollIntoView 会把卡片顶到 y=0、标题被提示条盖住；
    // 预留 70px 让标题落在提示条下方（无提示条的白名单浏览器只是多留白，不影响阅读）。
    seoCard.style.scrollMarginTop = '70px';

    var seoHeading = document.createElement('div');
    seoHeading.setAttribute('style', 'font-weight:600;color:#b45309;margin:0 0 6px;font-size:14px');
    seoHeading.textContent = '如何用 Bing 搜到本站';
    seoCard.appendChild(seoHeading);

    var seoIntro = document.createElement('div');
    seoIntro.setAttribute('style', 'margin:0 0 8px;color:#64748b');
    seoIntro.textContent = '其他搜索引擎对本站收录不全。把浏览器设为 Bing、用 Bing 搜「双休购」（词要连写，不要空格）就能找到。';
    seoCard.appendChild(seoIntro);

    var seoOl = document.createElement('ol');
    seoOl.setAttribute('style', 'margin:0 0 8px;padding-left:18px;color:#334155;line-height:1.7');
    seoOl.innerHTML =
      '<li style="margin:0 0 6px">把默认搜索引擎设为 <b>Bing</b>：' +
      '<br>· Chrome：设置 → 搜索引擎 → 地址栏使用的搜索引擎 → 选 Bing' +
      '<br>· Edge：设置 → 隐私、搜索和服务 → 地址栏 → 搜索引擎 → 选 Bing' +
      '<br>· QQ浏览器：设置 → 搜索引擎 → 选 Bing</li>' +
      '<li style="margin:0 0 6px">把主页（启动时打开的页）设为 <b>https://cn.bing.com</b>：' +
      '<br>· Chrome / Edge：设置 → 启动时 → 打开特定网页或一组网页 → 添加 https://cn.bing.com</li>' +
      '<li style="margin:0 0 6px">不想改设置？直接打开 ' +
      '<a href="https://cn.bing.com" target="_blank" rel="nofollow noopener" ' +
      'style="color:#b45309;font-weight:700">cn.bing.com</a> 也行。</li>';
    seoCard.appendChild(seoOl);

    footer.appendChild(seoCard);

    /*第五块：Bing 积分商城邀请（放在搜索引导下面） */
    var bingCard = makeCard('#f5f3ff', '#c4b5fd'); // 淡紫底 + 紫边框
    var bingHeading = document.createElement('div');
    bingHeading.setAttribute('style', 'font-weight:600;color:#6d28d9;margin:0 0 4px;font-size:14px');
    bingHeading.textContent = '推荐朋友加入 Bing 积分商城';
    bingCard.appendChild(bingHeading);

    var bingDesc = document.createElement('div');
    bingDesc.setAttribute('style', 'margin:0 0 8px;color:#64748b');
    bingDesc.textContent = '每月最多可获得额外 7,500 积分，积分能换礼品卡和优惠券。';
    bingCard.appendChild(bingDesc);

    var bingLink = document.createElement('a');
    bingLink.href = 'https://rewards.bing.com/welcome?rh=pFnTzt_G80U&ref=rafsrchae';
    bingLink.target = '_blank';
    bingLink.rel = 'nofollow noopener';
    bingLink.textContent = '通过我的链接加入 →';
    bingLink.setAttribute('style',
      'display:inline-block;color:#6d28d9;font-weight:700;text-decoration:underline');
    bingCard.appendChild(bingLink);

    footer.appendChild(bingCard);

    // 追加到页面最底部
    host.appendChild(footer);

    // 带 #sxg-bing-guide 或 #friend-links 进来时，等卡片真正挂载后再滚动过去；
    // requestAnimationFrame 让布局稳定一帧，避免滚到旧高度。
    if (window.location.hash === '#sxg-bing-guide') {
      requestAnimationFrame(function () {
        var target = document.getElementById('sxg-bing-guide');
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    if (window.location.hash === '#friend-links') {
      requestAnimationFrame(function () {
        var target = document.getElementById('friend-links');
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  // React 渲染是异步的，第一次可能还没挂载，用 MutationObserver 兜底
  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      insert();
    });
  }

  // 自愈：React 重渲染时会整体替换 #root 的子节点，
  // 我们插入的页脚会被一起清掉。
  // 所以监听 #root 的 childList —— 一旦页脚消失（getElementById 找不到）
  // 就重新插入。这也顺带覆盖了「插错位置后需要挪回来」的情况。
  function watchRoot() {
    var root = document.getElementById('root');
    if (!root) {
      setTimeout(watchRoot, 300);
      return;
    }
    try {
      new MutationObserver(function () {
        if (!document.getElementById(FOOTER_ID)) schedule();
      }).observe(root, { childList: true });
    } catch (e) {
      console.error('[双休购] 页脚友链自愈监听失败：', e);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule);
  } else {
    schedule();
  }
  watchRoot();

  // 全局兜底：React 重渲染、路由变化等
  var obs = new MutationObserver(schedule);
  try {
    obs.observe(document.body, { childList: true, subtree: true });
  } catch (e) {
    console.error('[双休购] 页脚友链注入失败：', e);
  }
})();
/* ==========================================================================
   顶栏下方 · 站点政策声明条（policy-notice.js）
   --------------------------------------------------------------------------
   站长 2026-11-18 指令：在首页顶栏（logo + 那排按钮）正下方的空白横条加一条
   社区治理声明，措辞由站长给定；其中「这里」两字是**可点击链接**，指向
   https://dujeongil-galaxy.github.io/

   为什么不塞进 #site-notice 滚动公告栏：
     · 那条是单行横向无缝滚动（notice-marquee.js/.css），项目有硬约定
       「零超链接」—— 移动的文字上的链接点不准，2026-11-02 当年就因此否掉
       过带链接的公告。本条含可点的「这里」，必须做成**静态**条，另起一行。
     · #site-notice 在 #root 之外，本条插在 React 渲染的 <header> 之后。

   技术红线：只插静态 DOM、不动压缩 bundle（assets/index-YthXZ9eP.js）。
   文案用 textContent 分段 + <a> 元素拼装，不写 innerHTML，避免注入面。
   2026-11-18 再改：① 文案「零容忍」补全为「零容忍原则」（站长强调是原则）；
   ② 配色先由白底红字换深红底白字，同日改回浅黄底 + 深红字，
      浅底配深色文字，既有浅黄观感又不牺牲可读性。
   2026-12-25 再改：链接文字由「点这里」缩为「这里」两字，默认色改深蓝 #1e3a8a。

   幂等 / 自愈：按 id 判重；header 由 React 渲染，脚本执行时可能还没挂载，
   故用定时重试 + MutationObserver 等待；若后续 React 重渲染清掉了声明条，
   下一轮 sweep 会重新插回（有次数上限，避免与宿主互相触发自激）。
   ========================================================================== */
(function () {
  'use strict';

  var BAR_ID = 'sxg-policy-notice';
  var STYLE_ID = 'sxg-policy-notice-style';
  var LINK_HREF = 'https://dujeongil-galaxy.github.io/shuangxiugou/PERF-CDN.html';

  /* 站长给定原文，按「这里」切成三段；两段纯文本 + 中间一个真 <a>。 */
  var TEXT_BEFORE = '本站已完成大陆访问提速：页面本体直连源站，更新即时可见；图片、音频经 JSDMirror 与 jsDelivr 双 CDN 加速，任一失败自动回退，不影响打开。若仍看到过期内容，刷新一次即可。想了解这次做了什么，';
  var LINK_TEXT = '这里';
  /* 2026-12-25 站长定稿：撤掉「12 个仓库 / 真能打开站点的只有 5 个」——
     projects.html 最后核对为 2026-10-09，且 shuangxiugou.top 无 GitHub 仓库，
     香港实测可开的也不止 5 个，旧数字不能当成今天的结论。改为可核查的说法，
     核对日期明确指向 projects 页。 */
  var TEXT_AFTER = '查看说明。同类项目里，把企业评级、逐家证据链、公开口径规则和大陆访问优化同时做全、并持续更新的，只有本站。同类项目导航最后核对日期见 projects 页。';

  /* 2026-11-19 站长最终口径：乌克兰公告**无条件显示**（不做任何浏览器白名单
     过滤——上一版「仅白名单 4 浏览器显示」已撤销）。分层互斥展示由 ua-guard.js
     负责：国产浏览器人群会额外看到一条「推荐更换浏览器」的顶部固定提示，
     但乌克兰政策公告本身对一切浏览器（含韩国 Naver Whale / 三星 Internet 等
     国际浏览器）都挂。非首页不挂此条，sweep 在其他页白跑也无副作用。 */

  var CSS = [
    '#' + BAR_ID + '{',
    /* 浅黄底 #fef3c7 + 深红字 #7f1d1d，对比度约 8:1；
       2026-12-25 定稿：链接文字仅「这里」两字，默认深蓝 #1e3a8a + 下划线，
       浅底上清楚可点（旧亮黄在浅底会消失，故一并改掉）。 */
    '  max-width:1100px;margin:0 auto;background:#fef3c7;color:#7f1d1d;',
    '  text-align:center;font-size:13px;line-height:1.6;font-weight:700;',
    '  text-wrap:balance;',
    '  padding:8px 16px;border-bottom:1px solid #f59e0b;',
    '  position:relative;z-index:1;',
    '}',
    '#' + BAR_ID + ' a{color:#1e3a8a;text-decoration:underline;font-weight:700;}',
    '#' + BAR_ID + ' a:hover{color:#172554;}',
    '#' + BAR_ID + ' a:focus-visible{outline:2px solid #1e3a8a;outline-offset:2px;}',
    '@media (max-width:640px){',
    '  #' + BAR_ID + '{font-size:12px;padding:7px 12px;line-height:1.55;}',
    '}'
  ].join('');

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function buildBar() {
    var bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.setAttribute('role', 'note');
    bar.appendChild(document.createTextNode(TEXT_BEFORE));
    var a = document.createElement('a');
    a.href = LINK_HREF;
    a.textContent = LINK_TEXT;
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    bar.appendChild(a);
    bar.appendChild(document.createTextNode(TEXT_AFTER));
    return bar;
  }

  function sweep() {
    try {
      var header = document.querySelector('header');
      if (!header) return;                       // React 还没挂载，下一轮再来
      ensureStyle();
      var bar = document.getElementById(BAR_ID);
      if (bar && bar.parentNode === header.parentNode && bar.previousSibling === header) return; // 已在位
      if (!bar) bar = buildBar();
      // 插在 <header> 之后、#root 内其余内容之前 —— 真渲染里正是红框那条空白。
      header.parentNode.insertBefore(bar, header.nextSibling);
    } catch (e) { /* 下游补丁不因宿主状态异常抛错 */ }
  }

  window.addEventListener('resize', sweep);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sweep);
  } else {
    sweep();
  }
  /* React 渲染 header 要等；与同类补丁同批重试 */
  window.setTimeout(sweep, 300);
  window.setTimeout(sweep, 900);
  window.setTimeout(sweep, 2200);
  if (window.MutationObserver) {
    var tries = 0;
    var obs = new MutationObserver(function () {
      sweep();                                   // 幂等：已在位则空转，不自激
      if (++tries > 90) obs.disconnect();
    });
    try { obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }

  window.SXGPolicyNotice = {
    sweep: sweep, BAR_ID: BAR_ID, LINK_HREF: LINK_HREF,
    TEXT_BEFORE: TEXT_BEFORE, LINK_TEXT: LINK_TEXT, TEXT_AFTER: TEXT_AFTER
  };
})();

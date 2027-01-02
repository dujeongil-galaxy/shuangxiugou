/**
 * 首页品牌口号与副标题补丁（home-brand-slogan.js）
 *
 * 在主标题下方副标题区域追加两句品牌文案；不修改压缩 bundle、
 * 不改变既有 DOM 结构、导航、按钮、功能与交互，只增加必要的文案节点及样式。
 *
 * 落位：React 渲染的主标题 <h1> 所在居中容器的原副标题 <p> 之后，
 * 属于 #root 内由 React 管理的子树，因此按锚点定位 + 幂等 + MutationObserver
 * 自愈，重渲染替换子树后能补回；节点已在位时直接返回，同值不写，防止自激。
 * 配色沿用首页 emerald / slate 主题，口号字号大于副标题形成层级。
 */
(function () {
  'use strict';
  var MARK = 'data-home-brand-slogan';
  var STYLE_ID = 'sxg-brand-slogan-style';
  var SLOGAN = '双休不看宣传，看证据。';
  var SUBTITLE = '从企业评级到原始来源，让每一项判断都有据可查。';
  var ANCHOR_TITLE = '用消费支持守规矩的企业';
  var ANCHOR_SUB = '我们想做的事情其实很简单';
  // 首页 Tailwind 为预编译产物，补丁自带作用域样式，不依赖未输出的工具类。
  var CSS = [
    '[data-home-brand-slogan]{max-width:42rem;margin:0 auto;padding:2px 0;text-align:center}',
    '[data-home-brand-slogan] p{margin:0}',
    '[data-home-brand-slogan] .sxg-brand-slogan__slogan{font-size:22px;line-height:1.35;font-weight:700;color:#047857;letter-spacing:.01em}',
    '[data-home-brand-slogan] .sxg-brand-slogan__sub{font-size:15px;line-height:1.6;font-weight:400;color:#475569;margin-top:6px}',
    '@media(max-width:640px){[data-home-brand-slogan] .sxg-brand-slogan__slogan{font-size:18px}[data-home-brand-slogan] .sxg-brand-slogan__sub{font-size:13px;margin-top:4px}}'
  ].join('');

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function findAnchor() {
    if (!document || !document.querySelectorAll) return null;
    var hs = document.querySelectorAll('#root h1');
    for (var i = 0; i < hs.length; i++) {
      var h1 = hs[i];
      if ((h1.textContent || '').indexOf(ANCHOR_TITLE) === -1) continue;
      var box = h1.parentElement;
      var sub = h1.nextElementSibling;
      if (box && sub && sub.tagName === 'P' && (sub.textContent || '').indexOf(ANCHOR_SUB) !== -1) {
        return { box: box, sub: sub };
      }
    }
    return null;
  }

  function patch() {
    try {
      // 重构后的首屏已把「双休不看宣传，看证据。」放进右栏证据卡，这里不再重复注入
      if (document.querySelector('.sxgh-evidence-card')) return;
      var a = findAnchor();
      if (!a) return;
      ensureStyle();
      if (a.box.querySelector('[' + MARK + ']')) return;

      var wrap = document.createElement('div');
      wrap.setAttribute(MARK, '1');
      var lead = document.createElement('p');
      lead.className = 'sxg-brand-slogan__slogan';
      lead.textContent = SLOGAN;
      var sub = document.createElement('p');
      sub.className = 'sxg-brand-slogan__sub';
      sub.textContent = SUBTITLE;
      wrap.appendChild(lead);
      wrap.appendChild(sub);
      a.box.insertBefore(wrap, a.sub.nextSibling);
    } catch (e) { /* jsdom 关闭后 document 可能已销毁，不向外抛错 */ }
  }

  patch();
  try {
    var observer = new MutationObserver(function () { patch(); });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      document.addEventListener('DOMContentLoaded', function () {
        patch();
        observer.observe(document.body, { childList: true, subtree: true });
      });
    }
  } catch (e) { /* 同上 */ }
})();

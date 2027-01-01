/* ==========================================================================
   huawei-report.js —— 右侧悬浮列「华为做过的恶」入口（2027-01-01 站长指令）
   --------------------------------------------------------------------------
   站长指令：
     · 悬浮按钮列里加一枚「华为做过的恶」按钮，位置在「友情链接」之下、「TOP」
       之上，点击进入 zunjie-report.html 专题报道（“狗日的”华为做过的恶）。
     · 颜色由助手决定：选 red-500 #EF4444——专题内容是愤怒控责，红色最贴切，
       且现有色板（绿→蓝→紫→琥珀）没有红色，色差拉得开。
   位置：桌面竖列 + 手机 dock 双端同序（都在 友情链接 与 TOP 之间）。

   实现纪律（照抄 rating-policy.js / favorite-site.js 的同族红线）：
     1) 只新增本文件 + 在 index.html 挂一个 defer script；绝不改压缩 bundle。
     2) 按钮只建一枚、样式只注入一次（幂等，重复执行无副作用）。
     3) 按钮本身不写死 bottom / right —— 交给 float-stack-scale.js 收进右侧
        竖列（桌面）与 fab-dock.js 收进 dock（窄屏），避免逐点魔数。
     4) 用 <a href> 原生跳转，右键 / 中键新开标签页的行为与站内其他链接一致。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-huawei-btn';
  var STYLE_ID = 'sxg-huawei-style';
  var HREF = './zunjie-report.html';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '#' + BTN_ID + '{display:inline-flex;align-items:center;justify-content:center;',
      '  height:40px;padding:0 15px;border:1.5px solid #EF4444;border-radius:20px;',
      '  background:#fff;color:#b91c1c;font:600 13px/1 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif;white-space:nowrap;cursor:pointer;',
      '  text-decoration:none;-webkit-tap-highlight-color:transparent}',
      '#' + BTN_ID + ':focus-visible{outline:2px solid #EF4444;outline-offset:2px}'
    ].join('');
    document.head.appendChild(st);
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    ensureStyle();
    var a = document.createElement('a');
    a.id = BTN_ID;
    a.href = HREF;
    a.textContent = '华为做过的恶';
    a.setAttribute('aria-label', '华为做过的恶（专题报道：“狗日的”华为做过的恶）');
    a.title = '华为做过的恶';
    document.body.appendChild(a);
  }

  function boot() {
    ensureButton();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.SXGHuaweiReport = { BTN_ID: BTN_ID, HREF: HREF, boot: boot };
})();

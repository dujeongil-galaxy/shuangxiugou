/* ==========================================================================
   labor-rights.js —— 右侧悬浮列「劳动维权」入口 + 机构电话弹窗（2026-12-20）
   --------------------------------------------------------------------------
   站长指令（2026-12-20）：
     · 右侧悬浮竖列 + 手机 dock 新增一枚「劳动维权」按钮，点开弹窗展示
       劳动维权服务机构的投诉举报电话与办公地址。
     · 位置：不放进友情链接区、不挨 TOP、不压在 AI 按钮上方 —— 因此放在
       「提醒」与「视频」之间，属核心功能区；双端同序。
     · 弹窗落款只写「站长来自四川省，目前先汇集成都市的劳动维权窗口与
       联系电话」，不写具体籍贯城市，不放任何投诉帖 / 来源帖链接，避免暴露身份。
     · 数据取自公开的成都市劳动维权服务机构电话表（24 家，含各区县人社局）。

   实现纪律（照抄 favorite-site.js / remind-button.js 的同族红线）：
     1) 只新增本文件 + 在 index.html 挂一个 defer script；绝不改压缩 bundle。
     2) 按钮只建一枚、弹窗只建一个、样式只注入一次（幂等，重复执行无副作用）。
     3) 按钮本身不写死 bottom / right —— 交给 float-stack-scale.js 收进右侧
        竖列（桌面）与 fab-dock.js 收进 dock（窄屏），避免逐点魔数。
     4) 弹窗自身 z-index 高于悬浮竖列，点遮罩 / × / 关闭按钮 / Esc 均可关闭，
        打开时锁 body 滚动，避免背景穿透。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-labor-rights-btn';
  var MODAL_ID = 'sxg-labor-rights-modal';
  var STYLE_ID = 'sxg-labor-rights-style';

  // 24 家成都市劳动维权服务机构：[机构名称, 投诉举报电话, 办公地址]
  var ORGS = [
    ['成都市人社局', '86647504', '成都市金牛区二环路北一段4号就业社保大厦5楼539室'],
    ['东部新区社会事业局', '86360118', '东部新区西部金融创新中心2栋403室'],
    ['成都高新区社会保障局', '85193801', '成都高新区剑南大道北段756号社会治安综合治理中心'],
    ['四川天府新区社会事业局', '68772329', '天府新区兴隆街道集萃街天府市民中心B区6楼劳动监察'],
    ['锦江区人社局', '86624794', '成都市锦江区福字街86号'],
    ['青羊区人社局', '86258909', '成都市青羊区平安巷10号附32号'],
    ['金牛区人社局', '87546685', '成都市金牛区金沙路39号平安金牛治理中心'],
    ['武侯区人社局', '85064377', '成都市武侯区武科西五路360号2栋3单元311号'],
    ['成华区人社局', '84313034', '成都市成华区建华南巷2号附5号'],
    ['龙泉驿区人社局', '84857694', '成都市龙泉驿区长柏路248号'],
    ['青白江区人社局', '83690059', '成都市青白江区兴业大道1688号8栋122室'],
    ['新都区人社局', '89397853', '成都市新都区清源路90号人力资源市场4楼'],
    ['温江区人社局', '82728287', '成都市温江区五环广场人力资源市场4楼'],
    ['双流区人社局', '85836533', '成都市双流区东升街道正通路555号'],
    ['郫都区人社局', '87928626', '成都市郫都区何公路9号'],
    ['简阳市人社局', '27215119', '成都市简阳市射洪坝街道松林路333号'],
    ['都江堰市人社局', '61929057', '成都市都江堰市天府大道639号'],
    ['彭州市人社局', '83871915', '成都市彭州市回龙西路18号7楼702室'],
    ['邛崃市人社局', '88791173', '成都市邛崃市热电新路18号社会治安综合治理中心1楼'],
    ['崇州市人社局', '82214237', '成都市崇州市永康东路385号'],
    ['金堂县人社局', '84932055', '成都市金堂县十里大道二段89号'],
    ['新津区人社局', '82516405', '成都市新津区瑞通路146号大厅'],
    ['大邑县人社局', '88282182', '成都市大邑县晋原街道邑新大道192号'],
    ['蒲江县人社局', '88555683', '成都市蒲江县工业南路16号']
  ];

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      /* 按钮基础样式：竖列补丁 / dock 会盖掉尺寸与配色，这里只管可点击的形 */
      '#' + BTN_ID + '{display:inline-flex;align-items:center;justify-content:center;',
      '  height:40px;padding:0 15px;border:1.5px solid #34D399;border-radius:20px;',
      '  background:#fff;color:#047857;font:600 13px/1 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif;white-space:nowrap;cursor:pointer;',
      '  -webkit-tap-highlight-color:transparent}',
      '#' + BTN_ID + ':focus-visible{outline:2px solid #34D399;outline-offset:2px}',
      /* 弹窗 */
      '#' + MODAL_ID + '{position:fixed;inset:0;z-index:12000;display:none;',
      '  align-items:center;justify-content:center;padding:18px;',
      '  background:rgba(15,23,42,.55);font:15px/1.6 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif}',
      '#' + MODAL_ID + '.is-open{display:flex}',
      '#' + MODAL_ID + ' .sxlr-card{position:relative;width:min(680px,100%);',
      '  max-height:88vh;overflow:auto;background:#fff;color:#111827;',
      '  border-radius:18px;padding:24px 22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.28)}',
      '#' + MODAL_ID + ' .sxlr-close{position:absolute;top:10px;right:12px;',
      '  width:30px;height:30px;border:none;border-radius:50%;background:#f3f4f6;',
      '  color:#4b5563;font-size:18px;line-height:30px;cursor:pointer}',
      '#' + MODAL_ID + ' .sxlr-title{margin:0 36px 6px 0;font-size:19px;font-weight:800;color:#047857}',
      '#' + MODAL_ID + ' .sxlr-sub{margin:0 0 14px;color:#6b7280;font-size:13px}',
      '#' + MODAL_ID + ' .sxlr-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}',
      '#' + MODAL_ID + ' table.sxlr-tbl{border-collapse:collapse;width:100%;font-size:13px;min-width:520px}',
      '#' + MODAL_ID + ' .sxlr-tbl th,#' + MODAL_ID + ' .sxlr-tbl td{border:1px solid #e5e7eb;',
      '  padding:8px 10px;text-align:left;vertical-align:top}',
      '#' + MODAL_ID + ' .sxlr-tbl th{background:#ecfdf5;color:#065f46;font-weight:700;white-space:nowrap}',
      '#' + MODAL_ID + ' .sxlr-tbl td.sxlr-no{width:34px;text-align:center;color:#9ca3af}',
      '#' + MODAL_ID + ' .sxlr-tbl td.sxlr-tel{white-space:nowrap;font-weight:700;color:#0F766E}',
      '#' + MODAL_ID + ' .sxlr-ok{display:block;width:100%;margin-top:16px;padding:11px 0;',
      '  border:none;border-radius:10px;background:#047857;color:#fff;font-weight:700;cursor:pointer}',
      '#' + MODAL_ID + ' .sxlr-note{margin:14px 0 0;font-size:12px;color:#6b7280;line-height:1.7}',
      '@media (prefers-color-scheme:dark){',
      '  #' + MODAL_ID + ' .sxlr-card{background:#1f2937;color:#e5e7eb}',
      '  #' + MODAL_ID + ' .sxlr-title{color:#5eead4}',
      '  #' + MODAL_ID + ' .sxlr-tbl th{background:#064e3b;color:#a7f3d0;border-color:#374151}',
      '  #' + MODAL_ID + ' .sxlr-tbl td{border-color:#374151}',
      '  #' + MODAL_ID + ' .sxlr-tbl td.sxlr-tel{color:#5eead4}',
      '  #' + MODAL_ID + ' .sxlr-sub,#' + MODAL_ID + ' .sxlr-note{color:#9ca3af}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function buildRows() {
    return ORGS.map(function (o, i) {
      return '<tr><td class="sxlr-no">' + (i + 1) + '</td>'
        + '<td>' + o[0] + '</td>'
        + '<td class="sxlr-tel">' + o[1] + '</td>'
        + '<td>' + o[2] + '</td></tr>';
    }).join('');
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    ensureStyle();
    var b = document.createElement('button');
    b.id = BTN_ID;
    b.type = 'button';
    b.textContent = '劳动维权';
    b.setAttribute('aria-label', '劳动维权（成都市劳动维权服务机构电话）');
    b.setAttribute('data-sxg-labor-rights-btn', '1');
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      open();
    });
    document.body.appendChild(b);
  }

  function ensureModal() {
    var m = document.getElementById(MODAL_ID);
    if (m) return m;
    ensureStyle();
    m = document.createElement('div');
    m.id = MODAL_ID;
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-label', '劳动维权');
    m.innerHTML = ''
      + '<div class="sxlr-card">'
      + '<button type="button" class="sxlr-close" data-sxg-labor-close aria-label="关闭">×</button>'
      + '<h2 class="sxlr-title">劳动维权服务机构电话</h2>'
      + '<p class="sxlr-sub">遇到欠薪、超时加班等劳动权益问题，可联系以下窗口反映与投诉（电话为各机构投诉举报渠道）。</p>'
      + '<div class="sxlr-scroll"><table class="sxlr-tbl">'
      + '<thead><tr><th>编号</th><th>机构名称</th><th>投诉举报电话</th><th>办公地址</th></tr></thead>'
      + '<tbody>' + buildRows() + '</tbody></table></div>'
      + '<p class="sxlr-note">站长来自四川省，目前先汇集成都市的劳动维权窗口与联系电话，供有需要的人参考；信息以各机构最新公布为准，建议拨打前先核实。</p>'
      + '<p class="sxlr-note">以上劳动维权咨询与投诉渠道信息，依据<strong>成都市人力资源和社会保障局</strong>在「问政四川」平台的正式答复及其提供的公开信息整理。感谢成都市人力资源和社会保障局对劳动者休息休假权益问题的关注，以及对劳动维权渠道提供的明确指引。本站对此表示诚挚感谢。（站长来自四川省，目前先汇集成都市的劳动维权窗口与联系电话，供有需要的人参考；信息以各机构最新公布为准，建议拨打前先核实。）</p>'
      + '<button type="button" class="sxlr-ok" data-sxg-labor-close>我知道了</button>'
      + '</div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      var t = e.target;
      if (t === m || (t && t.getAttribute && t.getAttribute('data-sxg-labor-close') !== null)) {
        close();
      }
    });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && m.classList.contains('is-open')) close();
    });
    return m;
  }

  function open() {
    var m = ensureModal();
    m.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    // 每次打开都从顶部开始：先归零卡片滚动，再禁止聚焦把视口拽到底部按钮。
    var card = m.querySelector('.sxlr-card');
    if (card) card.scrollTop = 0;
    var ok = m.querySelector('.sxlr-ok');
    if (ok) ok.focus({ preventScroll: true });
  }

  function close() {
    var m = document.getElementById(MODAL_ID);
    if (!m) return;
    m.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  function boot() {
    ensureButton();
    ensureModal();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.SXGLaborRights = {
    BTN_ID: BTN_ID, MODAL_ID: MODAL_ID, ORGS: ORGS,
    open: open, close: close, boot: boot
  };
})();

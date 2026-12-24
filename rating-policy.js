/* ==========================================================================
   rating-policy.js —— 右侧悬浮列「评级政策」入口 + 站内分级政策弹窗（2026-12-24）
   --------------------------------------------------------------------------
   站长指令（2026-12-24）：
     · 有些人连 GitHub 都不知道怎么打开，所以不能只把分级政策写在 README 里；
       要在站内加一枚「评级政策」按钮，点开弹窗直接公示现行分级口径。
     · 位置：右侧悬浮竖列 + 手机 dock 核心功能区，放在「劳动维权」之后、
       「视频」之前，双端同序；不放进友情链接区、不挨 TOP、不压在 AI 上方。

   实现纪律（照抄 labor-rights.js / favorite-site.js 的同族红线）：
     1) 只新增本文件 + 在 index.html 挂一个 defer script；绝不改压缩 bundle。
     2) 按钮只建一枚、弹窗只建一个、样式只注入一次（幂等，重复执行无副作用）。
     3) 按钮本身不写死 bottom / right —— 交给 float-stack-scale.js 收进右侧
        竖列（桌面）与 fab-dock.js 收进 dock（窄屏），避免逐点魔数。
     4) 弹窗 z-index 高于悬浮竖列，点遮罩 / × / 关闭按钮 / Esc 均可关闭，
        打开时锁 body 滚动，避免背景穿透。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-rating-policy-btn';
  var MODAL_ID = 'sxg-rating-policy-modal';
  var STYLE_ID = 'sxg-rating-policy-style';

  /* 现行档位：[档位, 色值, 定义]，与 README.md 口径区逐字同源。 */
  var GRADES = [
    ['S+', '#6d28d9', '全方位达标才给：有双休（月休 8 天）、有法定节假日（包含年假、工龄假等等）、依法购买社保或五险一金、严格 8 小时不加班、无夜班。以上条件必须全部满足，缺任何一项都不给 S+。'],
    ['S', '#7c3aed', '只看两项——有双休（月休 8 天）、严格 8 小时不加班。法定节假日、社保、无夜班这三项不作要求；不满足 S+ 附加条件、但满足这两项的，定 S 级。'],
    ['A', '#0f766e', '月休 6-8 天。'],
    ['B', '#b45309', '月休 4-6 天。'],
    ['C', '#be123c', '月休 4 天或更少。'],
    ['D', '#450a0a', '强制降级（触碰红线，如规避法律风险安排加班、劝员工自愿放弃社保等）。'],
    ['U', '#64748b', '证据不足：单独列示、不混入四格统计，须附「证据缺失说明」；禁止「查不到即视为无双休」。']
  ];

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '#' + BTN_ID + '{display:inline-flex;align-items:center;justify-content:center;',
      '  height:40px;padding:0 15px;border:1.5px solid #0EA5E9;border-radius:20px;',
      '  background:#fff;color:#0369a1;font:600 13px/1 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif;white-space:nowrap;cursor:pointer;',
      '  -webkit-tap-highlight-color:transparent}',
      '#' + BTN_ID + ':focus-visible{outline:2px solid #0EA5E9;outline-offset:2px}',
      '#' + MODAL_ID + '{position:fixed;inset:0;z-index:12000;display:none;',
      '  align-items:center;justify-content:center;padding:18px;',
      '  background:rgba(15,23,42,.55);font:15px/1.65 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif}',
      '#' + MODAL_ID + '.is-open{display:flex}',
      '#' + MODAL_ID + ' .sxrp-card{position:relative;width:min(760px,100%);',
      '  max-height:88vh;overflow:auto;background:#fff;color:#111827;',
      '  border-radius:18px;padding:24px 22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.28)}',
      '#' + MODAL_ID + ' .sxrp-close{position:absolute;top:10px;right:12px;',
      '  width:30px;height:30px;border:none;border-radius:50%;background:#f3f4f6;',
      '  color:#4b5563;font-size:18px;line-height:30px;cursor:pointer}',
      '#' + MODAL_ID + ' .sxrp-title{margin:0 36px 6px 0;font-size:19px;font-weight:800;color:#0369a1}',
      '#' + MODAL_ID + ' .sxrp-sub{margin:0 0 14px;color:#6b7280;font-size:13px}',
      '#' + MODAL_ID + ' h3{margin:18px 0 8px;font-size:15px;font-weight:800;color:#0f172a}',
      '#' + MODAL_ID + ' .sxrp-tbl{border-collapse:collapse;width:100%;font-size:13px}',
      '#' + MODAL_ID + ' .sxrp-tbl th,#' + MODAL_ID + ' .sxrp-tbl td{border:1px solid #e5e7eb;',
      '  padding:8px 10px;text-align:left;vertical-align:top}',
      '#' + MODAL_ID + ' .sxrp-tbl th{background:#f0f9ff;color:#0c4a6e;font-weight:700;white-space:nowrap}',
      '#' + MODAL_ID + ' .sxrp-tag{display:inline-block;min-width:34px;text-align:center;',
      '  padding:2px 6px;border-radius:6px;color:#fff;font-weight:800;font-size:12px}',
      '#' + MODAL_ID + ' .sxrp-box{margin:8px 0;padding:12px 14px;border-radius:10px;',
      '  background:#f8fafc;border-left:3px solid #0EA5E9;font-size:13px}',
      '#' + MODAL_ID + ' .sxrp-box strong{color:#0f172a}',
      '#' + MODAL_ID + ' .sxrp-ok{display:block;width:100%;margin-top:16px;padding:11px 0;',
      '  border:none;border-radius:10px;background:#0369a1;color:#fff;font-weight:700;cursor:pointer}',
      '#' + MODAL_ID + ' .sxrp-note{margin:14px 0 0;font-size:12px;color:#6b7280;line-height:1.7}',
      '@media (prefers-color-scheme:dark){',
      '  #' + MODAL_ID + ' .sxrp-card{background:#1f2937;color:#e5e7eb}',
      '  #' + MODAL_ID + ' .sxrp-title{color:#7dd3fc}',
      '  #' + MODAL_ID + ' h3{color:#f3f4f6}',
      '  #' + MODAL_ID + ' .sxrp-tbl th{background:#0c4a6e;color:#e0f2fe;border-color:#374151}',
      '  #' + MODAL_ID + ' .sxrp-tbl td{border-color:#374151}',
      '  #' + MODAL_ID + ' .sxrp-box{background:#111827;border-left-color:#38bdf8}',
      '  #' + MODAL_ID + ' .sxrp-box strong{color:#f3f4f6}',
      '  #' + MODAL_ID + ' .sxrp-sub,#' + MODAL_ID + ' .sxrp-note{color:#9ca3af}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function buildRows() {
    return GRADES.map(function (g) {
      return '<tr><td><span class="sxrp-tag" style="background:' + g[1] + '">' + g[0] + '</span></td>'
        + '<td>' + g[2] + '</td></tr>';
    }).join('');
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    ensureStyle();
    var b = document.createElement('button');
    b.id = BTN_ID;
    b.type = 'button';
    b.textContent = '评级政策';
    b.setAttribute('aria-label', '评级政策（本站现行分级口径公示）');
    b.setAttribute('data-sxg-rating-policy-btn', '1');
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
    m.setAttribute('aria-label', '评级政策');
    m.innerHTML = ''
      + '<div class="sxrp-card">'
      + '<button type="button" class="sxrp-close" data-sxg-rating-close aria-label="关闭">×</button>'
      + '<h2 class="sxrp-title">本站评级政策（2026-12-24 现行口径）</h2>'
      + '<p class="sxrp-sub">不用翻 GitHub，现行分级标准、夜班定义与判例直接公示在这里。</p>'
      + '<h3>一、档位定义</h3>'
      + '<table class="sxrp-tbl"><thead><tr><th>档位</th><th>判定标准</th></tr></thead>'
      + '<tbody>' + buildRows() + '</tbody></table>'
      + '<h3>二、夜班定义与特殊行业说明</h3>'
      + '<div class="sxrp-box"><strong>夜班定义：</strong>常规班次只要覆盖 23:00 至次日 04:00 这一时段的任何一部分，一律记为夜班。两班倒、三班倒等包含夜班的轮班制度，同样记为有夜班。出现夜班即不给 S+，不考虑夜里工作量大小、不考虑无人时能否休息——本站认为夜班本质上是在透支生命，能不能眯一会儿改变不了作息被打乱的事实。</div>'
      + '<div class="sxrp-box"><strong>特殊行业说明：</strong>安全生产、医疗、酒店等必须有人夜间值守的岗位，夜班属于行业运行的现实需要，与为利益排班的夜班性质不同，本站不因此否定这类岗位本身。但评级标准不破例：有夜班仍然不上 S+。此类岗位标注“特殊行业夜间值守”后，交站长人工核实定档，AI 不得自行判 S+。</div>'
      + '<h3>三、2026-12-24 复核判例与当前口径</h3>'
      + '<div class="sxrp-box"><strong>陆喜依 S+：</strong>站长已核实双休、法定节假日连休、早九晚六、从来不加班、依法缴纳社保或五险一金，S+ 五项全部达标。</div>'
      + '<div class="sxrp-box"><strong>星巴克 A：</strong>双休、年假、五险一金已核实，但门店轮班、最晚 22:30 打烊，不符合「严格 8 小时不加班」，故 S 级改回 A 级；22:30 不覆盖 23:00 至次日 04:00 夜班时段。</div>'
      + '<div class="sxrp-box"><strong>2026-12-24 全覆盖口径复核处置：</strong>'
      + '站长采纳三批多入口取证，6 家产线实证不过由 S 降 B（英特尔、索尼、罗技、沃尔沃、百事食品、欧司朗）；IBM 因「偶尔加班」严格 8 小时不过由 S 降 A；Patagonia（中国大陆无直签雇员，授权运营，评级对象不存在）、飞利浦汽车生活（旧主体亮锐（上海）科技有限公司已注销，现主体直签情况待核实）由 S 转 U；AWS、谷歌、微软、SAP 保留 S 并标注「证据不足，现有 S 待核」（卡点为严格 8 小时缺班次起止与扣休工时证据）。陆喜依 S+（站长核实，强制）、格力 S、星巴克 A 不变。当前 196 家分布：S+ 1 · S 5 · A 72 · B 48 · C 63 · D 0 · U 7。</div>'
      + '<p class="sxrp-note">口径说明：S+ 五项必须全部满足、缺任何一项都不给；S 只看双休与严格 8 小时不加班，法定节假日、社保、无夜班三项不作要求；证据不足一律单列 U 级并附「证据缺失说明」，不把「查不到」当成「没有」。现有档位按不追溯原则保留，新增与复核按新规执行。品牌详情页可逐家查看证据来源与原始链接。</p>'
      + '<button type="button" class="sxrp-ok" data-sxg-rating-close>我知道了</button>'
      + '</div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      var t = e.target;
      if (t === m || (t && t.getAttribute && t.getAttribute('data-sxg-rating-close') !== null)) {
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
    var card = m.querySelector('.sxrp-card');
    if (card) card.scrollTop = 0;
    var ok = m.querySelector('.sxrp-ok');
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

  window.SXGRatingPolicy = {
    BTN_ID: BTN_ID, MODAL_ID: MODAL_ID, GRADES: GRADES,
    open: open, close: close, boot: boot
  };
})();

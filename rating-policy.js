/* ==========================================================================
   rating-policy.js —— 右侧悬浮列「评级政策」入口 + 站内分级政策弹窗
   --------------------------------------------------------------------------
   站长指令：
     · 有些人连 GitHub 都不知道怎么打开，所以不能只把分级政策写在 README 里；
       要在站内加一枚「评级政策」按钮，点开弹窗直接公示现行分级口径。
     · 弹窗只写新版评级政策，不写日期与历史判例。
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

  /* 现行档位：[档位, 色值, 定义]，与 README.md「评级政策」逐字同源。 */
  var GRADES = [
    ['S+', '#6d28d9', '六项全过，缺一不给：① 双休（月休 8 天以上）；② 法定节假日正常休假，且有带薪年假与工龄假制度，年假天数随工龄递增；③ 依法缴纳五险一金，险种齐全；④ 严格 8 小时：扣休后实际工作不超过 8 小时，无常态化加班，有加班实证即不过，偶尔加班也算不过；⑤ 无晚班：19:00 后仍常规工作记为晚班，有晚班不上 S+；⑥ 无夜班：常规班次覆盖 23:00 至次日 04:00 任一部分记为夜班，有夜班不上 S+，无行业例外。六项均须有证据；任一项证据不足，不给 S+。站长核实强制的档位除外，公开证据未全的项标注「待补公示」。'],
    ['S', '#7c3aed', '只看三项：双休（月休 8 天以上）+ 严格 8 小时不加班 + 无夜班（常规班次不覆盖 23:00 至次日 04:00 任一部分），三项均须有证据。有夜班不上 S；19:00 晚班线不影响 S 级。法定节假日、社保不作要求；任一项不过或证据不足，确认不了 S。'],
    ['A', '#0f766e', '月休 6 天以上，但不满足 S（月休未满 8 天、严格 8 小时不过，或有夜班）。门店晚班、偶尔加班不影响 A 级判定。'],
    ['B', '#b45309', '月休 5 天；或月休 6 天以上但存在大小周/单双休轮换、单班超过 10 小时、或整夜倒班（班次主体覆盖 23:00–04:00），封顶 B 级。已取消大小周且现行双休有证据的、月休 6–8 天轮休非大小周轮换的，不触发封顶。'],
    ['C', '#be123c', '月休 4 天或更少。'],
    ['D', '#450a0a', '红线，强制降级，不看月休：九条底线任一条有硬证据即定 D 级，不等排班天数——① 管理层明知违法仍设计规避（要求员工签「自愿加班」协议、以派遣或外包名义规避直签用工）；② 食品安全造假；③ 虐待动物；④ 员工死亡后装死；⑤ 欠薪跑路；⑥ 使用童工或强迫劳动；⑦ 克扣工资或不缴社保；⑧ 打击报复举报员工；⑨ 重大安全事故瞒报。D 级须有司法裁判、劳动监察通报、监管处罚或企业公开文件等硬证据，员工单方爆料不单独定 D。'],
    ['U', '#64748b', '证据不足，单独列示：尽合理检索仍拿不到可采信的月休天数，或中国大陆无直签全职正式员工、评级对象不存在。须附证据缺失说明，记录检索动作；查不到不等于没有，不作负面推断。']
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
      '#' + MODAL_ID + ' .sxrp-why p{margin:0 0 8px}',
      '#' + MODAL_ID + ' .sxrp-why p:last-child{margin-bottom:0}',
      '#' + MODAL_ID + ' .sxrp-credo{margin:16px 0 0;padding:12px 14px;border-radius:10px;',
      '  background:#fef2f2;border-left:4px solid #dc2626;color:#dc2626;',
      '  font-size:14px;font-weight:800;line-height:1.65}',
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
      '  #' + MODAL_ID + ' .sxrp-credo{background:#450a0a;border-left-color:#f87171;color:#fca5a5}',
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
      + '<h2 class="sxrp-title">本站评级政策</h2>'
      + '<p class="sxrp-sub">不用翻 GitHub，现行分级标准、判定范围与证据规则直接公示在这里。</p>'
      + '<h3>为什么更新评级政策</h3>'
      + '<div class="sxrp-box sxrp-why">'
      + '<p>旧规则只用23:00作为夜班界线。它保护了睡眠，却漏掉了家庭时间：一个人长期14:00至22:00上班，即使双休、每天只工作8小时，也可能每天错过晚饭，见不到放学回家的孩子。这样的安排不应被评为最高等级。</p>'
      + '<p>旧规则中的“特殊行业”也无法客观定义。公安、医院、酒店、工厂、电厂都可以声称自己特殊，最后只能靠主观判断。本次更新取消“特殊行业”分类，改为在详情页备注晚班、夜班的岗位和值守原因；备注只说明背景，不改变档位。</p>'
      + '<p>本站的观点是：工作不应占满一个人的全部生活。19:00《新闻联播》开播以后，应当是回家吃饭、陪伴家人的时间；23:00以后，应当是睡眠时间。因此，19:00后仍常规工作记为晚班，有晚班不上S+；覆盖23:00至次日04:00记为夜班，有夜班不上S和S+。</p>'
      + '<p>公安、医院等岗位夜间值守是社会运转的需要，本站不否定这种必要性。但必要不等于对值班的人没有代价，更不等于这种工作条件已经达到最高标准。必需的夜班应当通过轮休、补休和津贴补偿，而不是通过修改评级定义，把夜班说成不存在。</p>'
      + '<p>本站评的是员工实际承受的工作条件，不是岗位的社会价值。所有企业使用同一把尺子，不设行业例外。S+代表全部达标，S代表休息底线达标，A代表接近达标。</p>'
      + '<p>现有企业不会仅因公告文字更新就直接改档。S+和S级企业将按新的晚班、夜班界线复核；证据不足的保留原档并标注待核。A级及以下不受本次晚班界线影响。</p>'
      + '</div>'
      + '<h3>一、判定范围</h3>'
      + '<div class="sxrp-box">评级覆盖企业在中国大陆的全部全职正式员工，包括办公室、研发、生产线、门店。整家档位由范围内最差的那个范围决定，不按人数占比、不按主体范围。关联运营方、劳务派遣、外包单列披露，不决定档位；核心岗位大面积派遣须在品牌页注明。兼职、小时工、实习生另注，不否定全职判定。</div>'
      + '<h3>二、档位定义</h3>'
      + '<table class="sxrp-tbl"><thead><tr><th>档位</th><th>判定标准</th></tr></thead>'
      + '<tbody>' + buildRows() + '</tbody></table>'
      + '<div class="sxrp-box"><strong>定级优先级（三条路只走一条）：</strong>排班天数可核实的，按排班定级；出现上面九条底线问题、且有硬证据的，直接定 D 级，不看排班；排班与底线都没有证据的，定 U 级，不凭怀疑定 D。</div>'
      + '<div class="sxrp-box"><strong>员工死亡事件的时限：</strong>员工在工作场所死亡，或因工作条件死亡的，企业应在 3 天内公开说明，7 天内公开复盘。逾期不做，视为装死，启动 D 级降级审查。</div>'
      + '<h3>三、晚班与夜班定义</h3>'
      + '<div class="sxrp-box"><strong>晚班定义：</strong>19:00《新闻联播》开播以后仍常规工作，记为晚班；有晚班不上 S+，不影响 S 与 A 级判定。19:00 以后应当是回家吃饭、陪伴家人的时间。</div>'
      + '<div class="sxrp-box"><strong>夜班定义：</strong>常规班次只要覆盖 23:00 至次日 04:00 这一时段的任何一部分，一律记为夜班。两班倒、三班倒等包含夜班的轮班制度，同样记为有夜班；班次主体覆盖 23:00–04:00 的为整夜倒班。23:00 以后应当是睡眠时间；出现夜班即不上 S 和 S+，不考虑夜里工作量大小、不考虑无人时能否休息。</div>'
      + '<div class="sxrp-box"><strong>取消“特殊行业”分类：</strong>公安、医院、酒店、工厂、电厂等岗位夜间值守是社会运转的需要，本站不否定这种必要性；但必要不等于没有代价，也不等于这种工作条件已达到最高标准。所有企业使用同一把尺子，不设行业例外。详情页只备注晚班、夜班的岗位和值守原因，备注只说明背景，不改变档位。必需的夜班应当通过轮休、补休和津贴补偿，而不是通过修改评级定义把夜班说成不存在。</div>'
      + '<h3>四、证据与改档</h3>'
      + '<div class="sxrp-box">证据不足的现行档位标注「待核」，不据此改档；复核后仍无证据的，转 U 级。任一范围内有实证不过 S/S+ 的，整家按 A/B/C/D 规则定档，不保留 S/S+。现有企业不会仅因公告文字更新就直接改档：S+ 和 S 级企业按新的晚班、夜班界线复核，证据不足的保留原档并标注待核；A 级及以下不受本次晚班界线影响。新增企业按本规则定档。AI 只负责取证与逐项判定，S+ 定档与改档采纳由站长决定。</div>'
      + '<p class="sxrp-note">口径说明：S+ 六项全过、缺一不给；S 代表休息底线达标（双休、严格 8 小时不加班、无夜班）；A 代表接近达标；证据不足单列 U 级并附「证据缺失说明」，查不到不等于没有、不作负面推断。品牌详情页可逐家查看证据来源与原始链接。</p>'
      + '<p class="sxrp-credo">人要工作，也要有家庭和睡眠；必需的夜班值得尊重和补偿，但不能因此把最高评级送出去。</p>'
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

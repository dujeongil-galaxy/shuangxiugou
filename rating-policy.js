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
    ['S+', '#6d28d9', '六项全过，缺一不给：① 双休（月休 8 天以上）；② 法定节假日正常休假，且有带薪年假与工龄假制度，年假天数随工龄递增；③ 依法缴纳五险一金，险种齐全；④ 严格 8 小时：扣休后实际工作不超过 8 小时，无常态化加班，有加班实证即不过，偶尔加班也算不过；⑤ 无晚班：19:00 后仍常规工作记为晚班（按排班、轮值或岗位要求，界定见「常规性与偶发性的界定」），有晚班不上 S+；⑥ 无夜班：常规班次覆盖 23:00 至次日 04:00 任一部分记为夜班，有夜班不上 S+，无行业例外。六项均须有证据；任一项证据不足，不给 S+。站长核实强制定档的例外，是唯一例外授权条件，仅限站长亲自核实并留下可追溯记录的情形：须完整记录核实依据、核实日期、核实记录来源及待补公示项，明确标注「站长核实强制定档」；尚未公开或无法公开的核实材料不得描述为已公开证据，待补公示项须如实列明缺口，不得以例外为由把未核实项表述为已达标，不得免除实际达标要求，也不得由 AI 自行使用该例外；站长保留 S+ 定档与改档采纳的最终决定权。'],
    ['S', '#7c3aed', '只看三项：双休（月休 8 天以上）+ 严格 8 小时不加班 + 无夜班（常规班次不覆盖 23:00 至次日 04:00 任一部分），三项均须有证据。有夜班不上 S；19:00 晚班线不影响 S 级。法定节假日、社保不作为 S 级的正向评级条件；这不表示企业可以违法不缴社保或克扣工资——经硬证据证实存在不缴社保、克扣工资等红线事实的，按 D 级第⑦条强制降级，不受 S 级三项影响。任一项不过或证据不足，确认不了 S。'],
    ['A', '#0f766e', '月休 6 天以上，但不满足 S（月休未满 8 天、严格 8 小时不过，或有夜班），且不触发 B 级封顶条件（大小周／单双休轮换、制度性或常规单班超过 10 小时、班次主体覆盖 23:00–04:00 的整夜倒班）。门店晚班、偶尔加班不影响 A 级判定；一次性应急任务导致的偶发超时按原政策处理，不机械触发 B 级封顶。'],
    ['B', '#b45309', '月休 5 天；或月休 6 天以上但存在大小周/单双休轮换、单班超过 10 小时（指常规班次或制度性排班）、或整夜倒班（班次主体覆盖 23:00–04:00），封顶 B 级。已取消大小周且现行双休有证据的、月休 6–8 天轮休非大小周轮换的，不触发封顶。一次性应急任务导致的偶发超时，按 A 级「偶尔加班不影响 A」处理，不触发本项封顶；S 与 S+ 仍按各自加班条款执行。本条「封顶 B」只限制上限，不把月休 4 天或更少的企业上调为 B，也不是独立的月休判据；月休 4 天或更少始终按 C 级，不得被 B 级封顶上调；月休 6 天以上（含 8 天以上）符合任一项封顶条件的，最高只能判 B 级。'],
    ['C', '#be123c', '符合覆盖范围的中国大陆全职正式员工月休 4 天或更少，且证据成立即可满足 C 级月休判据，不要求额外证明「严重压榨」；外包／派遣岗位、未经核实的二手排班不得直接作为正式员工 C 级定档依据。'],
    ['D', '#450a0a', '红线，强制降级，不看月休：九条底线任一条有硬证据即定 D 级，不等排班天数——① 以可核查的书面指令、制度安排或经司法裁判、劳动监察通报、监管处罚认定的行为证明，管理层设计规避法定用工与工时义务（如要求员工签「自愿加班」协议、以假外包真派遣、超法定三性或比例限制使用派遣、或以派遣/外包名义规避直接用工与社保、加班等法定义务）；合法劳务派遣与合法外包本身不触发本条；② 食品安全造假；③ 虐待动物；④ 员工死亡后装死，或重大事件逾越本站回应期限（见下段「重大事件回应期限」）；⑤ 欠薪跑路；⑥ 使用童工或强迫劳动；⑦ 克扣工资或不缴社保；⑧ 打击报复举报员工；⑨ 重大安全事故瞒报。D 级须有司法裁判、劳动监察通报、监管处罚、企业公开文件，或可交叉核验的官方通报与权威媒体可溯源报道等硬证据；员工单方匿名爆料不单独定 D，但可作为核查线索并留痕。重大事件回应期限红线只核实逾期事实，不另设主观恶意、故意隐瞒或其他违法行为的附加门槛。'],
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
      + '<p class="sxrp-sub">不用翻 GitHub，2027-01-01 正式政策为现行判档唯一依据；分级标准、判定范围、证据强度、岗位适用范围、人工评级保护与禁止跨档机械降级规则直接公示在这里。</p>'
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
      + '<div class="sxrp-box">评级覆盖企业在中国大陆的全部全职正式员工，包括办公室、研发、生产线、门店。整家档位由范围内最差的那个范围决定，不按人数占比、不按主体范围。关联运营方、劳务派遣、外包单列披露，不决定档位；核心岗位大面积派遣须在品牌页注明。兼职、小时工、实习生另注，不否定全职判定。<strong>评级主体与关联用工主体边界：</strong>评级覆盖中国大陆范围内企业直接用工的全职正式员工。分公司、子公司及关联运营主体须根据实际法人关系、劳动合同主体及实际用工关系分别核实；不能仅因企业名称、品牌名称或集团关联关系，就推定所有关联主体员工均属于同一评级范围。分公司不具有独立法人资格时，应按实际法人主体关系核实，不得错误地将其当作独立法人。上述派遣、外包及第三方运营岗位单列披露、不直接决定品牌档位的规则同样适用，核心岗位大面积派遣须按原政策注明；不得仅凭集团宣传材料或关联关系，将其他主体的排班证据扩大适用于品牌正式员工。</div>'
      + '<h3>二、档位定义</h3>'
      + '<table class="sxrp-tbl"><thead><tr><th>档位</th><th>判定标准</th></tr></thead>'
      + '<tbody>' + buildRows() + '</tbody></table>'
      + '<div class="sxrp-box"><strong>定级优先级（三条路只走一条）：</strong>先看红线——出现九条底线问题且有硬证据的，直接定 D 级，优先于任何排班档位，不看月休天数；其中重大事件回应期限红线以逾期事实本身认定，不以主观恶意或其他违法行为为附加门槛。红线不成立时，严格按下列顺序判定，只有一条结论：① 先检查 D 级红线；② 红线不成立时，检查实际月休天数，并核实是否符合覆盖范围的中国大陆全职正式员工适用范围、证据是否成立；③ 月休 4 天或更少，且适用范围与证据成立的，判 C 级，不得因同时存在 B 级封顶条件而上调；④ 月休 5 天，判 B 级；⑤ 月休 6 天以上，先检查 B 级封顶条件——存在大小周或单双休轮换、存在制度性或常规单班超过 10 小时、存在班次主体覆盖 23:00—04:00 的整夜倒班，符合任一项，最高只能判 B 级；⑥ 不触发 B 级封顶条件时，再依据 S+、S、A 的各自完整条件判定。B 级封顶只限制最高档位，不是独立的月休判据；月休 4 天或更少仍按 C 级，不因同时存在封顶事由而上调；一次性应急任务导致的偶发超时，按原政策处理，不机械触发 B 级封顶，A 级的晚班、偶尔加班规则与 S+、S 的加班、夜班规则均保持不变。排班与红线均无证据的，定 U 级，不凭怀疑定 D。</div>'
      + '<div class="sxrp-box"><strong>双休的判定口径：</strong>本站以月休天数作为评级判据：月休 8 天以上，满足双休的月休天数要求；不要求必须固定在周六、周日休息；轮休制度只要实际满足月休天数要求，不因休息日期不同而自动判定不达标；大小周、单双休轮换仍按 B 级封顶规则处理。不得把「双休」解释成必须每周六、周日固定休息，也不得改变月休 8 天以上的门槛。</div>'
      + '<div class="sxrp-box"><strong>重大事件回应期限（本站 D 级强制红线，非倡议、非法定期限）：</strong>员工在工作场所死亡、或因工作条件死亡，以及涉及人员伤亡的重大安全事故等重大事件发生，且存在可核查公开记录指向该事件与企业相关的，企业应按本站规则通过官方渠道履行两阶段公开义务：自事件发生次日起 3 个自然日内（事件当日不计）发布初步公开说明，至少载明已知事实、已启动的救助与调查、下一次信息更新时间；7 个自然日内提交阶段性公开复盘，载明已核实事实、尚未查明事项与后续安排。法定调查、工伤认定或司法程序尚未终结的，不以最终结论作为说明或复盘的前提，企业可标注「调查中」并按调查节点持续更新，最终结论出具后补充最终复盘。</div>'
      + '<div class="sxrp-box"><strong>逾期即触发 D 级红线：</strong>未在规定期限内履行初步说明或阶段性复盘义务，且不存在经核实成立的免责事由的，逾期事实本身即触发本站 D 级红线，不降格为普通负面记录、待核事项或仅启动审查；不要求额外证明企业存在主观恶意、故意隐瞒或其他违法行为，不得把这些条件作为 D 级认定的附加门槛。企业事后补发说明、补交复盘、舆论热度下降或公众不再关注，均不能自动撤销已经触发的红线。免责事由须有可核查证据，不能由企业单方面声明成立，也不得仅以「仍在调查」无限期顶替公开说明。本条 3 天、7 天是本站自行设定的分级红线，不是普遍法定期限；本站评级定义与法律法定概念分开表述。</div>'
      + '<div class="sxrp-box"><strong>AI 核查留痕与定级权限：</strong>AI 须主动检索、交叉核实、计算期限并判断红线是否触发，完整留存六项证据：① 重大事件发生时间及适用规则；② 初步说明的规定截止时间；③ 阶段性复盘的规定截止时间；④ 企业实际履行时间及公开记录；⑤ 是否存在符合本站规则的免责事由（含可核查证据）；⑥ 相关网页、公告、监管材料及其他可追溯证据。符合触发条件的，提交 D 级人工定级记录；D 级最终定级权属于站长，AI 不得擅自撤销或降级已有人工 D 级。小米、华为及其他企业一律适用同一规则，不得因品牌、舆论热度、企业规模或后续公关表现区别处理。</div>'
      + '<h3>三、晚班与夜班定义</h3>'
      + '<div class="sxrp-box"><strong>晚班定义：</strong>19:00《新闻联播》开播以后仍常规工作，记为晚班；有晚班不上 S+，不影响 S 与 A 级判定。19:00 以后应当是回家吃饭、陪伴家人的时间。</div>'
      + '<div class="sxrp-box"><strong>夜班定义：</strong>常规班次只要覆盖 23:00 至次日 04:00 这一时段的任何一部分，一律记为夜班。两班倒、三班倒等包含夜班的轮班制度，同样记为有夜班；班次主体覆盖 23:00–04:00 的为整夜倒班。23:00 以后应当是睡眠时间；出现夜班即不上 S 和 S+，不考虑夜里工作量大小、不考虑无人时能否休息。</div>'
      + '<div class="sxrp-box"><strong>常规性与偶发性的界定：</strong>判断一段工作是否属于「常规晚班 / 常规夜班」，看其是否来自预先排班、周期轮值、岗位值守要求或绩效考核要求，而不是看频次高低或当晚工作量。① 每周固定几天或每月按排班表轮值工作至 19:00 以后的，属于常规晚班，挡 S+，不影响 S 与 A 级判定；偶尔参加一次 19:00 后的会议、一次性临时任务，若属加班，按 S+ 第④项「有加班实证即不过」处理，不计为常规晚班。② 排班表、轮值表预先安排的夜班，包括每月仅一次的轮值夜班、两班倒与三班倒中的夜班，只要覆盖 23:00 至次日 04:00 任一部分，一律记为夜班，挡 S 和 S+；不得因夜间工作量少、无人时可休息、或属于特殊行业而免除夜班认定。③ 排班要求夜间在岗待命（含值守、值班、留岗待命）的，无论当晚有无实际工作任务，一律按前项记为夜班。④ 临时应急抢修、突发处置等一次性、非预先排班、非轮值、非考核义务的工作，属偶发事件，不记为常规晚班或夜班，但应按实际工时计入加班与单班时长规则（S+ 第④项、B 级单班时长封顶）。仅保持通讯畅通、无需到岗的「居家电话备勤」是否计入夜班：待核，核实前不据以给 S/S+。</div>'
      + '<div class="sxrp-box"><strong>取消“特殊行业”分类：</strong>公安、医院、酒店、工厂、电厂等岗位夜间值守是社会运转的需要，本站不否定这种必要性；但必要不等于没有代价，也不等于这种工作条件已达到最高标准。所有企业使用同一把尺子，不设行业例外。详情页只备注晚班、夜班的岗位和值守原因，备注只说明背景，不改变档位。必需的夜班应当通过轮休、补休和津贴补偿，而不是通过修改评级定义把夜班说成不存在。</div>'
      + '<h3>四、证据与改档</h3>'
      + '<div class="sxrp-box">证据不足的现行档位标注「待核」，不据此改档，但「待核」不是达标认定；复核后仍无证据的，转 U 级，且不因「查不到」推定无双休而降 C。任一范围内有实证不过 S/S+ 的，整家按 A/B/C/D 规则定档，不保留 S/S+；不满足 S/S+ 不机械降为 C，C 级仍须满足月休 4 天或更少的证据条件。企业经官方渠道被直接询问双休或排班安排而拒不回答的，记录为「拒绝披露」并启动针对性核查，但拒答本身不能直接证明月休 4 天或更少，不得在没有相应排班证据的情况下直接将企业定为 C 级。「拒绝披露」核查记录须载明：询问对象及其与企业的关系；询问渠道及可追溯记录；询问日期和具体问题；企业是否收到询问；企业回复或未回复的情况；后续核查动作及证据缺口。本站不为企业设定固定回复期限，也不把拒绝披露直接转化为负面评级证据。现有企业不会仅因公告文字更新就直接改档：S+ 和 S 级企业按新的晚班、夜班界线复核，证据不足的保留原档并标注待核；A 级及以下不受本次晚班界线影响。新增企业按本规则定档。AI 只负责取证与逐项判定，S+ 定档与改档采纳由站长决定。</div>'
      + '<h3>五、事实与规则分离、证据强度与岗位适用范围</h3>'
      + '<div class="sxrp-box"><strong>事实与规则分离：</strong>AI 不得将评级规则的严格程度等同于事实证据的可靠程度。规则决定如何评级，证据决定是否满足评级条件；不得因为采用最差岗位原则，就把未经核实的岗位信息自动认定为企业全体员工的实际情况。</div>'
      + '<div class="sxrp-box"><strong>最差岗位原则不等于最弱证据原则：</strong>最差岗位原则只适用于证据充分、且确认属于评级范围的正式员工岗位，不按人数占比，也不按哪条信息看起来最严重倒推事实。将某一岗位排班用于整家企业评级前，必须逐项核实：① 是否属于中国大陆用工范围；② 是否属于规则覆盖的全职正式员工；③ 是否为企业直接用工，还是劳务派遣、劳务外包或第三方经营；④ 证据能否证明该岗位目前仍执行相应制度。无法核实的，标注「适用范围待核实」，不得自动纳入正式员工最差档位。</div>'
      + '<div class="sxrp-box"><strong>一手证据与二手证据：</strong>一手证据包括司法裁判、劳动监察材料、企业正式文件、企业官方招聘信息、可核实的原始招聘 JD、站长实际调查记录等，仍须核实适用范围，不能仅凭来源权威扩大解释。二手证据包括媒体转述、招聘聚合摘要、员工评价汇总、网络讨论、自媒体内容等，可作调查线索或与其他证据交叉印证，但必须标注来源性质；未经独立核实的二手信息不得冒充企业正式制度。没有可点原始来源、无法确认是否仍然有效、无法确认劳动关系或具体岗位与工作地点、只有单个匿名反馈、不同来源明显冲突的，一律标注「证据不足」，不得为填满证据链自行推测。</div>'
      + '<div class="sxrp-box"><strong>岗位与劳动关系八项登记：</strong>每条涉及工时、休息制度的证据应尽可能注明企业或品牌名称、实际用工主体、岗位名称、工作地点、全职／兼职／实习性质、正式员工／派遣／外包／第三方用工、具体休息制度、证据日期及有效性。劳务外包、劳务派遣招聘信息即使写明上六休一，也只能证明对应外包或派遣岗位的招聘口径，不能直接证明企业正式员工采用相同排班。</div>'
      + '<h3>六、逐项判定、禁止跨档机械降级与证据不足</h3>'
      + '<div class="sxrp-box"><strong>证据先行、逐项核验：</strong>每次评级依次完成——确认证据真实可追溯、确认仍然有效、确认岗位及工作地点、确认劳动关系属于评级范围、提取实际休息天数／班次／工作时间、对照现行档位定义、最后提出结论；不得先决定 C 级再寻找支持材料。必须区分单休、大小周、双休但经常加班、长时间工作、严重超时或压榨、官方处罚或通报，不得混为一谈；只有实际月休 4 天或更少、且证据符合适用范围及采信要求，才能依据排班判定 C 级。<strong>C 级口径（消除歧义）：</strong>只要符合覆盖范围的中国大陆全职正式员工月休 4 天或更少且证据成立，即满足 C 级月休判据，不要求额外证明「严重压榨」；「单休但不压榨」仅禁止把强度推定为压榨，不构成 C 级的附加要件，也不改变外包／派遣及未经核实排班不得纳入正式员工判定的规则。</div>'
      + '<div class="sxrp-box"><strong>禁止跨档机械降级：</strong>S+、S、A、B、C、D、U 各档位具有独立判定条件：不满足 S+ 不代表自动降为 C；不满足 S 不代表自动降为 C；有晚班不代表自动降为 C；有夜班不代表自动降为 C；双休但存在夜班或不符合严格 8 小时要求的，按实际月休天数及 B 级封顶条件重新判定；只有实际月休 4 天或更少且证据成立，才能依据排班判定 C 级；只有九条红线之一具备规定的硬证据，才能依据红线判定 D 级；无法核实月休天数的按 U 级规则处理，不得用最差假设代替实际证据。<strong>某项标准不达标，只能证明该项标准未达标，不能自动证明企业满足其他更低档位的全部判定条件。</strong></div>'
      + '<div class="sxrp-box"><strong>证据不足不得自动升级风险等级：</strong>只有第三方招聘摘要、未经核实的网络传闻、外包或派遣岗位信息、单个门店或单个部门排班、缺乏足以证明适用范围的劳动关系材料时，不得仅凭 AI 推断升级评级；应保留已能成立的评级并明确列出证据缺口。U 级代表证据不足，不代表企业一定双休，也不代表一定单休；「查不到」与「官方渠道被直接询问后拒不回答」必须区分，后者按专门规定处理。</div>'
      + '<h3>七、AI 权限、人工评级保护与全站审计</h3>'
      + '<div class="sxrp-box"><strong>AI 的权限边界：</strong>AI 只负责搜集公开证据、检查现有评级是否符合规则、发现证据冲突、提出上调或下调建议、生成历史评级对照、提醒站长可能存在的错误。AI 不得擅自改变企业现行评级、覆盖站长人工介入记录、把推测当作已核实事实、把外包或派遣岗位直接算入正式员工、自行判定或撤销 D 级，也不得因发现一条不利证据就未经适用范围核实直接全局改档。最终评级决定权属于站长。</div>'
      + '<div class="sxrp-box"><strong>站长人工评级保护：</strong>凡有明确站长人工介入记录的企业，现行评级受保护。任何拟议改档必须先列出原评级与拟议评级、新增证据及来源、新增证据如何满足目标档位的全部条件、是否改变原有证据的适用范围，并提交站长确认；未经站长明确批准不得修改。D 级只由站长人工介入确定，受最高级别保护。</div>'
      + '<div class="sxrp-box"><strong>历史记录与数据一致性：</strong>每次改档须完整保留 AI 初评、站长人工介入、新证据复核、站长批准与最终生效时间，不得删除或覆盖；首页卡片、企业详情页、评级说明、meta 描述、列表数据及统计数据必须保持一致。规则变化时不得把新规则机械套用到所有企业并自动改档：须先逐家核对现有证据、覆盖范围、劳动关系、历史人工介入、证据不足与新旧规则冲突，只生成审计报告交站长确认后再实施修改，审计期间禁止批量覆盖现行评级。</div>'
      + '<div class="sxrp-box"><strong>不得为了评级修改事实：</strong>不得删除与当前评级不一致的原始证据，也不得把「单休但不压榨」改写成「严重压榨」。证据不足就明确写证据不足，存在岗位差异就明确写岗位差异。本站追求真实、可核查、标准统一、证据充分、历史透明：宁可暂时标注证据不足，也不制造未经证实的事实；宁可保留有争议的历史评级，也不允许 AI 擅自篡改站长的决定。评级可以改变，但每一次改变都必须有证据、有理由、有记录，并且经得起公开核查。</div>'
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

/* 状态（2026-12-03）：喜茶 20 元红包活动已下线，index.html 原挂载以注释保留。
   状态（2026-12-04）：原良配推广位复用为「蚂蚁阿福」福利推广。
   --------------------------------------------------------------------------
   本轮站长指令：
     · 桌面端把原右侧广告整体挪到左侧（≥1440px 竖排卡片靠左）；
     · 手机端仍吸底，且继续发布 --sxg-bar-h，悬浮球 / 展开菜单自动上移避让；
     · 广告内容换成三项蚂蚁阿福活动：① 1 分钱领体脂秤；② 对 AI 发 10元红包；③ 连续21天打卡解锁 5 元红包；
     · 点击广告只打开「弹出菜单」，不再点击就跳转任何外链。
   文件名沿用 liangpei-ad.*，是为了复用已验证的秒级显示 / 底部占位 / 弹窗骨架，
   不重写一套广告系统。 */
(function () {
  'use strict';

  var CONFIG = {
    brand: '蚂蚁阿福',
    // 保留「限时推广」四字：既有布局断言钉死这行不带括号，也不许随便换成别的短名。
    limitLine: '限时推广',
    brandLine: '蚂蚁阿福 · 健康福利',
    title: '1 分钱领<br>体脂秤',
    cta: '查看福利',
    note: '活动以蚂蚁阿福 APP 页面为准',
    logoSrc: './assets/ad-afu.svg',
    storageKey: 'lp_ad_dismissed_at',
    reappearAfter: 7 * 24 * 60 * 60 * 1000,
    showAfter: 200,
    copyPhrase: '10元红包'
  };

  var LOGO_TEXT = '阿福';
  var LOGO_ALT = '蚂蚁阿福';

  /* 三项活动的完整口径。全部是给用户看的原文，不擅自承诺“必得”：
     体脂秤明确是邀约制、需先下单再返红包；10 元红包明确在蚂蚁阿福 APP 内对 AI 发送口令；
     21 天打卡写明每日三选一、最多请假缺勤 2 天，攻略按 APP 截图逐条落到详情。 */
  var ACTIVITIES = {
    scale: {
      title: '免费领取体脂秤｜1 分钱领智能体脂秤',
      tag: '免费领取',
      hint: '两种方式进活动页 · 收货后返 30 元支付宝红包',
      body: [
        '<p>您好！很高兴为您解答关于优惠购买体脂秤活动的参与方式。</p>',
        '<p>符合条件的用户可通过以下两种方式进入活动页面：</p>',
        '<p><b>方式一：</b><br>打开蚂蚁阿福 APP，点击底部【健康】频道，在页面中找到【1 分钱领体脂秤】活动信息，点击进入即可。</p>',
        '<p><b>方式二：</b><br>打开蚂蚁阿福 APP，点击左上角“三横”图标，点击【礼盒图标】进入任务中心，找到【1 分钱领智能体脂秤】任务，点击进入活动主页。</p>',
        '<p>📌 温馨提示：首次下单的用户前往淘宝 APP 蚂蚁阿福旗舰店 即可 30.01 元 下单体脂秤（需支付 9.9 元邮费）。待体脂秤收货后，返回活动页完成任务，可获 30 元 支付宝红包。</p>',
        '<p>如通过上方入口未找到任务，可能是因为您不在活动邀约范围内，感谢您对蚂蚁阿福活动的关注与支持~</p>',
        '<p>祝您参与愉快，健康常伴！如有其他疑问，欢迎随时联系我们。</p>'
      ].join('')
    },
    redpacket: {
      title: '10 元支付宝红包｜对 AI 发送 10元红包',
      tag: '红包福利',
      hint: '小米 / 华为 / 苹果手表手环绑定后体验 AI 健康分析',
      body: [
        '<p>打开蚂蚁阿福 APP，直接对 AI 发送 <b>10元红包</b>。</p>',
        '<p>出现「绑手表手环 领10元支付红包」活动卡后，点「去领取」。</p>',
        '<p>小米、华为或苹果手表手环绑定蚂蚁阿福 App，体验 AI 健康分析，即可领取 10 元支付宝红包。名额有限先到先得，领完福利别忘了每天来查看睡眠日报和步数 AI 分析。</p>',
        '<p>如页面未出现活动卡，可能是名额已领完或不在邀约范围内，请以蚂蚁阿福 APP 内实际显示为准。</p>'
      ].join('')
    },
    checkin: {
      title: '连续21天打卡解锁｜坚持打卡挑战，解锁5元红包奖励',
      tag: '打卡挑战',
      hint: '每日完成其中1项 · 连续21天期间最多允许请假、缺勤2天',
      body: [
        '<p><b>活动规则：</b></p>',
        '<p>每日打卡：每日完成其中1项，即可完成当时打卡</p>',
        '<p>1.饮食拍照 2.称体重 3.步行6000步</p>',
        '<p>（连续21天期间，最多允许请假、缺勤2天）</p>',
        '<p><b>挑战赛打卡攻略：</b></p>',
        '<p><b>1. 饮食拍照</b><br>用阿福相机或相册上传饮食图片，并完成AI分析；若你使用重复的图片打卡，将会打卡失败。</p>',
        '<p><b>2. 称体重</b><br>使用阿福联名/小米/华为体脂秤同步体重数据；若你使用小米/华为体脂秤，需打开相应运动健康APP查看体重数据再同步至阿福APP。</p>',
        '<p><b>3. 步行6000步</b><br>使用手机或者其他智能设备同步步数数据并超过6000步。</p>',
        '<p>活动参与人数较多时，打卡结果可能存在延迟，预计于2小时内更新。请勿重复操作，并于稍后重新进入活动页面查看。</p>'
      ].join('')
    }
  };

  function logoHtml() {
    return '<img class="lp-ad__logo__img" src="' + CONFIG.logoSrc + '" alt="' + LOGO_ALT + '" ' +
      'onerror="this.style.display=\'none\';this.parentNode.classList.add(\'is-fallback\');this.parentNode.textContent=\'' + LOGO_TEXT + '\'">';
  }

  // 2026-10-18 站长指示：点关闭只隐藏本次页面，刷新后广告重新出现（原 localStorage 逻辑停用）。
  function isDismissedRecently() { return false; }
  function markDismissed() { /* 空操作：不再写 localStorage */ }

  /* 复制文本。
     同步 execCommand 必须留在点击手势栈内；异步 clipboard API 只做补充。 */
  function copyText(text) {
    var syncOk = copySync(text);
    return tryClipboardApi(text)
      .then(function () { return true; })
      .catch(function () { return syncOk; });
  }

  function copySync(text) {
    try {
      var onCopy = function (e) {
        if (!e.clipboardData) return;
        e.clipboardData.setData('text/plain', text);
        e.preventDefault();
      };
      document.addEventListener('copy', onCopy);
      var ok = document.execCommand('copy');
      document.removeEventListener('copy', onCopy);
      return !!ok;
    } catch (err) {
      return false;
    }
  }

  function tryClipboardApi(text) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      return Promise.reject(new Error('clipboard api unavailable'));
    }
    return navigator.clipboard.writeText(text);
  }

  /* ---------- 弹出菜单（替代原「点击就跳转」） ----------
     点击广告本体 → 先弹二层菜单：选体脂秤 / 选 10 元红包；
     选中后在当前弹窗内展开详情，不导航、不打开新页。
     显隐继续用 display:none↔flex 硬切换，避开 visibility 卡帧老坑。 */
  var modalEl = null;

  function ensureModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.className = 'lp-modal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', CONFIG.brand + '福利菜单');
    modalEl.innerHTML =
      '<div class="lp-modal__mask"></div>' +
      '<div class="lp-modal__card">' +
        '<button class="lp-modal__close" type="button" aria-label="关闭弹窗">&times;</button>' +
        '<div class="lp-modal__title">' + CONFIG.brand + ' · 健康福利</div>' +
        '<div class="lp-modal__menu">' +
          '<button class="lp-modal__option" type="button" data-activity="scale">' +
            '<span class="lp-modal__option-tag">免费领取</span>' +
            '<strong>1 分钱领智能体脂秤</strong>' +
            '<small>两种方式进活动页 · 收货后返 30 元支付宝红包</small>' +
            '<span class="lp-modal__arrow" aria-hidden="true">›</span>' +
          '</button>' +
          '<button class="lp-modal__option" type="button" data-activity="redpacket">' +
            '<span class="lp-modal__option-tag">红包福利</span>' +
            '<strong>10 元支付宝红包</strong>' +
            '<small>打开蚂蚁阿福 APP，对 AI 发送 10元红包</small>' +
            '<span class="lp-modal__arrow" aria-hidden="true">›</span>' +
          '</button>' +
          '<button class="lp-modal__option" type="button" data-activity="checkin">' +
            '<span class="lp-modal__option-tag">打卡挑战</span>' +
            '<strong>连续21天打卡解锁</strong>' +
            '<small>坚持打卡挑战，解锁5元红包奖励</small>' +
            '<span class="lp-modal__arrow" aria-hidden="true">›</span>' +
          '</button>' +
        '</div>' +
        '<div class="lp-modal__detail" hidden>' +
          '<button class="lp-modal__back" type="button">‹ 返回福利菜单</button>' +
          '<div class="lp-modal__detail-title"></div>' +
          '<div class="lp-modal__steps lp-modal__detail-body"></div>' +
          '<div class="lp-modal__detail-actions"></div>' +
        '</div>' +
        '<div class="lp-modal__foot">活动信息以蚂蚁阿福 APP 页面为准 · 本站不收集账号资料</div>' +
      '</div>';
    document.body.appendChild(modalEl);

    function closeModal() {
      modalEl.classList.remove('is-show');
      // 下次打开永远先回到菜单，不让上一次的详情粘住。
      var menu = modalEl.querySelector('.lp-modal__menu');
      var detail = modalEl.querySelector('.lp-modal__detail');
      if (menu) menu.hidden = false;
      if (detail) detail.hidden = true;
    }
    modalEl.querySelector('.lp-modal__close').addEventListener('click', closeModal);
    modalEl.querySelector('.lp-modal__mask').addEventListener('click', closeModal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modalEl.classList.contains('is-show')) closeModal();
    });

    modalEl.querySelector('.lp-modal__back').addEventListener('click', function () {
      modalEl.querySelector('.lp-modal__detail').hidden = true;
      modalEl.querySelector('.lp-modal__menu').hidden = false;
    });

    var options = modalEl.querySelectorAll('.lp-modal__option');
    for (var i = 0; i < options.length; i++) {
      options[i].addEventListener('click', function () {
        var id = this.getAttribute('data-activity');
        var data = ACTIVITIES[id];
        if (!data) return;
        modalEl.querySelector('.lp-modal__menu').hidden = true;
        var detail = modalEl.querySelector('.lp-modal__detail');
        detail.hidden = false;
        detail.querySelector('.lp-modal__detail-title').textContent = data.title;
        detail.querySelector('.lp-modal__detail-body').innerHTML = data.body;
        var actions = detail.querySelector('.lp-modal__detail-actions');
        if (id === 'redpacket') {
          actions.innerHTML =
            '<code class="lp-modal__code">' + CONFIG.copyPhrase + '</code>' +
            '<button class="lp-modal__copy" type="button">复制「10元红包」</button>';
          var code = actions.querySelector('.lp-modal__code');
          code.addEventListener('click', function () { copyText(CONFIG.copyPhrase); });
          var copyBtn = actions.querySelector('.lp-modal__copy');
          copyBtn.addEventListener('click', function () {
            copyText(CONFIG.copyPhrase).then(function (ok) {
              copyBtn.textContent = ok
                ? '✓ 已复制，去蚂蚁阿福 APP 发给 AI'
                : '复制失败，请长按选中上方口令手动复制';
              copyBtn.classList.add('is-done');
              setTimeout(function () {
                copyBtn.textContent = '复制「10元红包」';
                copyBtn.classList.remove('is-done');
              }, 2200);
            });
          });
        } else if (id === 'checkin') {
          actions.innerHTML = '<div class="lp-modal__caution"><strong>📌 打卡提示</strong>' +
            '<p>每日打卡：每日完成其中1项，即可完成当时打卡；连续21天期间最多允许请假、缺勤2天。' +
            '打卡结果与奖励以蚂蚁阿福 APP 页面为准。</p></div>';
        } else {
          actions.innerHTML = '<div class="lp-modal__caution"><strong>📌 邀约提示</strong>' +
            '<p>未在【健康】频道或任务中心找到入口，说明当前账号不在活动邀约范围内；' +
            '下单前请按 APP 页面展示的价格与邮费确认，收货后再返回活动页领红包。</p></div>';
        }
      });
    }
    return modalEl;
  }

  function showModal() {
    var el = ensureModal();
    // 每次打开都强制回到菜单：即便上次是被外部脚本直接摘掉 is-show 关掉的，
    // 也不能把上一次的详情粘到下一次（2026-12-04 真浏览器复核抓到）。
    el.querySelector('.lp-modal__menu').hidden = false;
    el.querySelector('.lp-modal__detail').hidden = true;
    el.classList.add('is-show');
    var closeBtn = el.querySelector('.lp-modal__close');
    if (closeBtn && typeof closeBtn.focus === 'function') closeBtn.focus();
  }

  function build() {
    var aside = document.createElement('aside');
    aside.className = 'lp-ad is-hidden';
    aside.setAttribute('aria-label', '推广：' + CONFIG.brand);

    aside.innerHTML =
      '<button class="lp-ad__close" type="button" aria-label="关闭广告">&times;</button>' +
      '<div class="lp-ad__body">' +
        '<div class="lp-ad__limit">' + CONFIG.limitLine + '</div>' +
        '<div class="lp-ad__logo" aria-hidden="true">' + logoHtml() + '</div>' +
        '<div class="lp-ad__text">' +
          '<div class="lp-ad__brand">' + CONFIG.brandLine + '</div>' +
          '<div class="lp-ad__title">' + CONFIG.title + '</div>' +
        '</div>' +
      '</div>' +
      '<button class="lp-ad__cta" type="button">' + CONFIG.cta + '</button>' +
      '<div class="lp-ad__note">' + CONFIG.note + '</div>';

    // 点击广告只开弹窗菜单：没有任何 href / location / window.open。
    aside.querySelector('.lp-ad__cta').addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      showModal();
    });

    aside.querySelector('.lp-ad__close').addEventListener('click', function () {
      markDismissed();
      aside.classList.add('is-hidden');
      aside.style.visibility = '';
      updateBarVar();
    });

    document.body.appendChild(aside);

    /* --sxg-bar-h 只表示「底部吸底条占位」：
       ≥1440px 广告已在左侧竖排卡片、不在底部，必须写 0；
       窄屏写真实 offsetHeight，手机悬浮球 / 展开菜单 / 上下代理钮统一上移避让。 */
    /* 桌面竖排卡顶边对齐黄色政策条底边（2026-12-15 站长截图「对齐」）。
       政策条是 policy-notice.js 等 React header 挂载后才异步插入的，
       写死 top 会随文案换行/窗口宽度漂移；按真实 rect.bottom 对齐才稳。 */
    function setTop(px) {
      // 只在数值真的变了才写，避免 200ms 轮询反复写同一个 top 造成抖动
      var v = (px === null) ? '' : px + 'px';
      if (aside.style.top !== v) aside.style.top = v;
    }

    /* 2026-12-18 站长口径「钉死」：卡片顶边锁定在政策条底边那个对齐位，
       从任何页面、任何滚动位置进入都落在同一处（下面用文档坐标换算保证恒定）。 */
    var _lpLockedTop = null;

    function syncDesktopTop() {
      var wide = !!(window.matchMedia && window.matchMedia('(min-width: 1440px)').matches);
      if (!wide) { _lpLockedTop = null; setTop(null); return; }   // 窄屏交回吸底条的 bottom:0
      var bar = document.getElementById('sxg-policy-notice');
      var rect = (bar && bar.getBoundingClientRect) ? bar.getBoundingClientRect() : null;
      /* 量不到政策条（未挂载 / 收起成 display:none）：沿用上一次锁定的对齐位；
         没有锁定值就交回 CSS 默认的 --sxg-afu-top（161px）。
         任何情况都不许把 top 写成 0——那会把 fixed 卡片钉在视口最顶部盖住导航。 */
      if (!rect || !rect.height) {
        if (_lpLockedTop !== null) { setTop(_lpLockedTop); return; }
        setTop(null);
        return;
      }
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      /* 视口坐标 → 文档坐标：政策条滚出视口（rect.bottom 为负）也算得回原来的对齐位，
         所以从顶部进入、从半路返回、从别的页面进来，算出来的 top 完全一致。 */
      var docBottom = rect.bottom + y;
      _lpLockedTop = Math.max(0, Math.round(docBottom));
      setTop(_lpLockedTop);
    }

    function updateBarVar() {
      var wide = !!(window.matchMedia && window.matchMedia('(min-width: 1440px)').matches);
      var h = (wide || aside.classList.contains('is-hidden')) ? 0 : aside.offsetHeight;
      document.documentElement.style.setProperty('--sxg-bar-h', h + 'px');
      syncDesktopTop();
    }
    updateBarVar();
    // 政策条晚于本脚本插入：有限次数轮询到它出现就停；unref 防 jsdom 测试挂起。
    var _lpTopTries = 0;
    var _lpTopTimer = setInterval(function () {
      syncDesktopTop();
      if (++_lpTopTries >= 30 || aside.style.top) clearInterval(_lpTopTimer);
    }, 200);
    if (_lpTopTimer && typeof _lpTopTimer.unref === 'function') _lpTopTimer.unref();
    var _lpResizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(_lpResizeTimer);
      _lpResizeTimer = setTimeout(updateBarVar, 150);
    });
    /* 2026-12-17 修「从其他页面进入后卡片被钉在左上角」：
       站内跳转常带滚动位置恢复（history.scrollRestoration / bfcache），
       首帧时政策条可能已在视口上方或尚未布局，只算一次就定死会留下错位。
       2026-12-18 站长口径「钉死」后：top 用文档坐标锁定，任何滚动位置算出的值都一样，
       所以滚动时无条件重算只是校准（政策条高度/文案换行变了也能跟上），不会漂移。 */
    var _lpScrollTick = false;
    window.addEventListener('scroll', function () {
      if (_lpScrollTick) return;
      _lpScrollTick = true;
      setTimeout(function () {
        _lpScrollTick = false;
        syncDesktopTop();
      }, 120);
    }, { passive: true });
    window.addEventListener('pageshow', function () {
      updateBarVar();
      if (aside.classList.contains('is-hidden')) reveal();
    });

    var wideQuery = window.matchMedia('(min-width: 1440px)');

    function syncBreaks(mq) {
      var titleEl = aside.querySelector('.lp-ad__title');
      if (!titleEl) return;
      if (mq.matches) {
        if (!titleEl.querySelector('br')) titleEl.innerHTML = CONFIG.title;
      } else if (titleEl.querySelector('br')) {
        titleEl.innerHTML = titleEl.innerHTML.replace(/<br\s*\/?>/gi, ' ');
      }
      updateBarVar();
    }

    syncBreaks(wideQuery);
    if (typeof wideQuery.addEventListener === 'function') {
      wideQuery.addEventListener('change', syncBreaks);
    } else if (typeof wideQuery.addListener === 'function') {
      wideQuery.addListener(syncBreaks);
    }

    function reveal() {
      aside.classList.remove('is-hidden');
      void aside.offsetWidth;
      aside.style.setProperty('visibility', 'visible', 'important');
      updateBarVar();
    }
    setTimeout(reveal, CONFIG.showAfter);
    window.addEventListener('load', function () {
      if (aside.classList.contains('is-hidden')) reveal();
      else aside.style.visibility = 'visible';
    }, { once: true });
  }

  function init() {
    if (isDismissedRecently()) return;
    build();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.SXGAfuAd = {
    CONFIG: CONFIG,
    ACTIVITIES: ACTIVITIES,
    showModal: showModal,
    logoHtml: logoHtml
  };
})();

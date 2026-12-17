/* ==========================================================================
   手机端顶栏按钮全部常显（2026-11-12 §36t 站长「我再说一次」指令）
   --------------------------------------------------------------------------
   历史：
     2026-11-09 起本文件做的是「手机端右上角 4 个按钮折叠成『菜单▼』下拉」；
     §36s 又补了断点双向还原。但站长 2026-11-12 明确推翻折叠口径：
       「既然右边已经隔离了，为什么不干脆按钮全部撑开？」
       「我再说一次，手机端，全部展开，按钮不再做隐藏。」
     右侧 76px 隔离列里的 dock 已经全部撑开，顶栏再留一个「菜单▼」，
     等于把 Star on GitHub 这类按钮继续藏着。本版彻底撤掉折叠。

   现在的行为（宽屏 / 窄屏一致，不再有断点差异）：
     · 不创建 #sxg-header-menu / #sxg-header-menu-toggle；
     · 不再注入按钮类的 display:none 隐藏规则；
     · 顶栏按钮组保持原位，由 mobile-fixes.css 在 ≤640px 换行铺满、全部常显；
     · 旧缓存 / 旧 DOM 残留的菜单节点会被清理，里面的按钮搬回按钮组，
       避免「页面看着展开了，按钮其实还留在 display:none 的容器里」；
     · GitHub 帮助触发入口由 github-access-help.js 统一贴 Star 常显。

   ⚠️ 本文件下半段（GitHub 登录状态提示 / Login 提示弹窗 / 登录按钮拦截）
      是另一套既有逻辑，与顶栏折叠无关，一律不动。
   ========================================================================== */
(function () {
  'use strict';

  var STYLE_ID = 'sxg-header-expand-style';
  var ACTS_SEL = 'header div[data-hdr-acts]';
  var MARK = 'data-sxg-hdr-expanded';
  var LEGACY_MENU = 'sxg-header-menu';
  var LEGACY_TOGGLE = 'sxg-header-menu-toggle';
  var GH_TRIGGER = 'sxg-gh-help-trigger';

  function buildStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    /* 只做「不许隐藏」这一条兜底。真正的换行铺满布局写在 mobile-fixes.css。
       两边都不写 display:none —— 这是 §36t 的硬约束。 */
    s.textContent = [
      '@media (max-width:640px){',
      '  header div[' + MARK + '="1"] > a,',
      '  header div[' + MARK + '="1"] > button{display:inline-flex !important;}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(s);
  }

  /* 把旧折叠残留的菜单里的按钮搬回按钮组，然后摘掉菜单 / 菜单按钮。
     幂等：没有残留时什么都不做。帮助入口不搬，交给下游脚本重建圆形按钮。 */
  function reclaim() {
    var acts = document.querySelector(ACTS_SEL);
    if (!acts) return;
    var menu = document.getElementById(LEGACY_MENU);
    if (menu) {
      var kids = [].slice.call(menu.children);
      kids.forEach(function (el) {
        if (el.id === GH_TRIGGER) return;
        acts.appendChild(el);
      });
      if (menu.parentNode) menu.parentNode.removeChild(menu);
    }
    var toggle = document.getElementById(LEGACY_TOGGLE);
    if (toggle && toggle.parentNode) toggle.parentNode.removeChild(toggle);
  }

  function build() {
    buildStyle();
    reclaim();
    var acts = document.querySelector(ACTS_SEL);
    if (!acts) return;
    if (acts.getAttribute(MARK) !== '1') acts.setAttribute(MARK, '1');
  }

  /* 断点切换不再折叠 / 还原，只重新确认一次「全部常显」标记仍在。
     保留监听是为了兜住 React 重渲染把按钮组换掉的情况。 */
  if (window.matchMedia) {
    var mq = window.matchMedia('(max-width: 640px)');
    var onBp = function () { build(); };
    if (mq.addEventListener) mq.addEventListener('change', onBp);
    else if (mq.addListener) mq.addListener(onBp);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }

  // 等下游补丁（Star / 赞助 / Login / 提交数据 / 帮助入口）把按钮插进来后再确认
  setTimeout(build, 1000);
  setTimeout(build, 2000);

  // ---------- GitHub 登录状态提示 ----------
  // 自定义 modal 弹窗
  function showModal(title, content, btnText) {
    // 遮罩
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
    
    // 弹窗卡片
    var modal = document.createElement('div');
    modal.style.cssText = 'background:#fff;border-radius:16px;max-width:400px;width:100%;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,0.3);';
    
    // 标题
    var h3 = document.createElement('h3');
    h3.style.cssText = 'margin:0 0 12px 0;font-size:16px;font-weight:600;color:#1e293b;';
    h3.textContent = title;
    modal.appendChild(h3);
    
    // 内容
    var p = document.createElement('p');
    p.style.cssText = 'margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#475569;white-space:pre-line;';
    p.textContent = content;
    modal.appendChild(p);
    
    // 按钮
    var btn = document.createElement('button');
    btn.style.cssText = 'width:100%;padding:12px;background:#0F766E;color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:500;cursor:pointer;';
    btn.textContent = btnText || '知道了';
    btn.onclick = function() {
      document.body.removeChild(overlay);
    };
    modal.appendChild(btn);
    
    overlay.appendChild(modal);
    overlay.onclick = function(e) {
      if (e.target === overlay) {
        document.body.removeChild(overlay);
      }
    };
    document.body.appendChild(overlay);
  }

  /* 2026-12-14 站长定路线 A：大陆直连 workers.dev 常整段挂起。
     点「仍然登录」若直接导航过去，用户会被丢在浏览器错误页、回不到站点，
     所以跳转前先花最多 2.5 秒探一次 /api/capabilities：
     通 → 正常跳 OAuth；不通 → 原地给中文提示并留「重新检测 / 仍然尝试」双出口。
     结果缓存 60 秒，避免连点重复探测。 */
  const LOGIN_PROBE_ENDPOINT = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/api/capabilities';
  var loginProbe = { at: 0, ok: null };
  function probeLoginService(done) {
    if (loginProbe.ok !== null && Date.now() - loginProbe.at < 60000) { done(loginProbe.ok); return; }
    var settled = false;
    var finish = function (ok) {
      if (settled) return;
      settled = true;
      loginProbe = { at: Date.now(), ok: ok };
      done(ok);
    };
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 2500) : null;
    try {
      fetch(LOGIN_PROBE_ENDPOINT, { method: 'GET', signal: ctl ? ctl.signal : undefined, credentials: 'omit' })
        .then(function (r) { finish(!!r && r.status === 200); })
        .catch(function () { finish(false); })
        .then(function () { if (timer) clearTimeout(timer); });
    } catch (e) { finish(false); }
  }

  // VPN 提示弹窗（点击 Login GitHub 时先弹这个）
  function showVpnWarningModal(loginUrl) {
    // 遮罩
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
    
    // 弹窗卡片
    var modal = document.createElement('div');
    modal.style.cssText = 'background:#fff;border-radius:16px;max-width:400px;width:100%;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,0.3);';
    
    // 标题
    var h3 = document.createElement('h3');
    h3.style.cssText = 'margin:0 0 12px 0;font-size:16px;font-weight:600;color:#1e293b;';
    h3.textContent = '⚠️ 提示';
    modal.appendChild(h3);
    
    // 内容
    var p = document.createElement('p');
    p.style.cssText = 'margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#475569;white-space:pre-line;';
    p.innerHTML = 'GitHub 在大陆可能无法直接访问，如遇打不开请先开启 VPN。\n\n站长推荐：<a href="https://47.112.97.173:8000/register?aff=v17mHNYv" target="_blank" style="color:#0F766E;">点此购买</a>\n\n新用户可享 1 元 1G 试用，先体验后付费，不满意随时停。';
    modal.appendChild(p);
    
    // 按钮容器
    var btnContainer = document.createElement('div');
    btnContainer.style.cssText = 'display:flex;gap:10px;';
    
    // 仍然登录按钮
    var continueBtn = document.createElement('button');
    continueBtn.style.cssText = 'flex:1;padding:12px;background:#0F766E;color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:500;cursor:pointer;';
    continueBtn.textContent = '仍然登录';
    var doProbe = function () {
      continueBtn.disabled = true;
      continueBtn.textContent = '正在检测登录服务…';
      probeLoginService(function (ok) {
        continueBtn.disabled = false;
        if (ok) { document.body.removeChild(overlay); window.location.href = loginUrl; return; }
        // 探测失败不导航：原地换成可读提示，并保留「仍然尝试」硬跳出口，绝不把用户锁死。
        h3.textContent = '⚠️ 连不上登录服务';
        p.textContent = '刚才探测登录服务（Cloudflare）2.5 秒内没有响应，多半是当前网络到不了它。\n\n请先开启 VPN / 代理，再点「重新检测」；也可以点「仍然尝试」直接跳一次。';
        continueBtn.textContent = '仍然尝试';
        continueBtn.onclick = function () { window.location.href = loginUrl; };
        cancelBtn.textContent = '重新检测';
        cancelBtn.onclick = doProbe;
      });
    };
    continueBtn.onclick = doProbe;
    btnContainer.appendChild(continueBtn);
    
    // 取消按钮
    var cancelBtn = document.createElement('button');
    cancelBtn.style.cssText = 'flex:1;padding:12px;background:#f1f5f9;color:#64748b;border:none;border-radius:12px;font-size:15px;font-weight:500;cursor:pointer;';
    cancelBtn.textContent = '取消';
    cancelBtn.onclick = function() {
      document.body.removeChild(overlay);
    };
    btnContainer.appendChild(cancelBtn);
    
    modal.appendChild(btnContainer);
    
    overlay.appendChild(modal);
    overlay.onclick = function(e) {
      if (e.target === overlay) {
        document.body.removeChild(overlay);
      }
    };
    document.body.appendChild(overlay);
  }

  /* 2026-12-11：AI 页在本页弹窗登录。弹窗落到首页的 ?ai_login=1，
     这里直接转 OAuth（GitHub 已登录时无需重复输密码），回调依旧写同一份 localStorage；
     回调完成后把结果 postMessage 给 opener 并关窗，AI 页只做监听，不自建第二套 OAuth。 */
  const SXG_LOGIN_ORIGIN = 'https://dujeongil-galaxy.github.io';
  const SXG_GITHUB_LOGIN = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github';

  function checkLoginStatusOnLoad() {
    // 检查 URL 参数里的 star_check
    const urlParams = new URLSearchParams(window.location.search);
    // AI 页弹窗专用入口：只在本页确实是弹窗时转 OAuth，单独打开首页不受影响。
    if (urlParams.get('ai_login') === '1' && window.opener && window.opener !== window) {
      /* 探测不通就别把弹窗导航走：否则它停在浏览器错误页，
         opener 永远等不到 postMessage，AI 页一直显示「等待登录」。
         改为回传 loginBlocked 并关窗，由 AI 页自己提示开代理。 */
      probeLoginService(function (ok) {
        if (ok) { window.location.replace(SXG_GITHUB_LOGIN); return; }
        try {
          window.opener.postMessage({ type: 'sxg-login-done', loginBlocked: true }, SXG_LOGIN_ORIGIN);
        } catch (e) {}
        setTimeout(function () { try { window.close(); } catch (e) {} }, 200);
      });
      return;
    }
    const starCheck = urlParams.get('star_check');
    const starDays = parseInt(urlParams.get('star_days') || '0');
    const starDate = urlParams.get('star_date') || '未知';
    // 服务端签发的加密会话令牌（含用户 token，前端解不开/改不了）：
    // labor-ai 页打开时用它实时复核 Star 状态，取消 Star 后自动失效。
    const sat = urlParams.get('sat') || '';

    // 2026-12-16 会话级独立登录：notes / ai 各自在新标签页 OAuth。回调只把 sat 经
    // postMessage 回传 opener，由 opener 门禁写入自己标签页的 sessionStorage；不写
    // localStorage、不记录登录状态，关标签页即失效。两者用各自的 inflight 标记区分，
    // 必须分别登录一次。首页 login 按钮（无门禁标记）维持原样：写 localStorage + 弹窗。
    const fromNotesGate = localStorage.getItem('sxg_notes_login_inflight') === '1';
    const fromAiGate = localStorage.getItem('sxg_ai_login_inflight') === '1';

    if (starCheck) {
      if (fromNotesGate || fromAiGate) {
        try {
          if (fromNotesGate) localStorage.removeItem('sxg_notes_login_inflight');
          if (fromAiGate) localStorage.removeItem('sxg_ai_login_inflight');
        } catch (e) {}
        try {
          if (window.opener && window.opener !== window) {
            window.opener.postMessage({
              type: fromNotesGate ? 'sxg-notes-login-done' : 'sxg-ai-login-done',
              sat: sat
            }, SXG_LOGIN_ORIGIN);
          }
        } catch (e) {}
        try { history.replaceState({}, document.title, window.location.pathname); } catch (e) {}
        setTimeout(function () { try { window.close(); } catch (e) {} }, 200);
        return;
      }

      // 首页 login 按钮发起：保持原有行为——写 localStorage 快照 + 弹窗 + 回传 opener。
      if (sat) localStorage.setItem('sxg_star_session', sat);

      let title = '';
      let message = '';

      if (starCheck === 'success') {
        // 2026-11-21 新口径：文字问答不再看 Star，Star 只管附件；不再写历史封禁标记。
        localStorage.setItem('sxg_github_logged_in', '1');
        localStorage.setItem('sxg_github_has_star', '1');
        localStorage.setItem('sxg_star_days', starDays.toString());
        localStorage.setItem('sxg_star_date', starDate);
        title = '✅ GitHub 登录成功';
        message = `已确认你给本仓库点了 Star ✅（${starDate}）。\n\n登录GitHub并Star可获取更多额度。`;
      } else {
        localStorage.setItem('sxg_github_logged_in', '1');
        localStorage.setItem('sxg_github_has_star', '0');
        localStorage.setItem('sxg_star_days', starDays.toString());
        localStorage.setItem('sxg_star_date', starDate);
        title = '⏳ 尚未 Star';
        message = `你 GitHub 已登录，但还没给本仓库点 Star。\n\n登录GitHub并Star可获取更多额度。`;
      }
      showModal(title, message, '知道了');
      // 从 AI 页弹窗进来的：把结果回传给 opener（同源白名单），再由 opener 重渲染
      // 登录态 / 模型档位；延迟关窗，留时间让 postMessage 与本地写入落地。
      if (window.opener && window.opener !== window) {
        try {
          window.opener.postMessage({
            type: 'sxg-login-done',
            starCheck: starCheck,
            starred: localStorage.getItem('sxg_github_has_star') === '1',
            revoked: localStorage.getItem('sxg_star_revoked') === '1',
            hasSession: !!localStorage.getItem('sxg_star_session')
          }, SXG_LOGIN_ORIGIN);
        } catch (e) {}
        setTimeout(function () { try { window.close(); } catch (e) {} }, 500);
      }
      // 清除 URL 参数，避免刷新重复提示
      history.replaceState({}, document.title, window.location.pathname);
    }
  }

  /* 已登录状态弹窗（2026-11-30）：点 Login GitHub 时若本地已有服务端签发的会话令牌，
     说明已经登录过，不再重复跳 OAuth，只展示当前登录 / Star 状态。
     判据用 sxg_star_session（服务端签发、前端改不了），不用 sxg_github_logged_in 快照。
     弹窗必须留「换账号重新登录」出口 → 仍走原来的网络提示 + OAuth，绝不把用户锁死。 */
  function showLoginStatusModal(loginUrl) {
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
    var modal = document.createElement('div');
    modal.style.cssText = 'background:#fff;border-radius:16px;max-width:400px;width:100%;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,0.3);';

    var h3 = document.createElement('h3');
    h3.style.cssText = 'margin:0 0 12px 0;font-size:16px;font-weight:600;color:#1e293b;';
    h3.textContent = '✅ 已登录 GitHub';
    modal.appendChild(h3);

    var starred = localStorage.getItem('sxg_github_has_star') === '1';
    var revoked = localStorage.getItem('sxg_star_revoked') === '1';
    var days = localStorage.getItem('sxg_star_days') || '0';
    // 2026-12-01 站长： revoked 状态用条件语气陈述规则，不断言用户「曾取消过」——
    // 服务端判撤销有边界情况，直接下断语会让没取消过的用户被冤枉。
    var stateLine = revoked ? '若你曾取消过 Star，相关权益不再恢复。'
      : starred ? '已确认你给本仓库点亮 Star（第 ' + days + ' 天）。'
      : '你还没给本仓库点亮 Star。';

    var p = document.createElement('p');
    p.style.cssText = 'margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#475569;white-space:pre-line;';
    p.textContent = stateLine + '\n\n登录GitHub并Star可获取更多额度。\n\n若要换账号，或登录状态已过期，请点下面的「换账号重新登录」。';
    modal.appendChild(p);

    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;';

    var reBtn = document.createElement('button');
    reBtn.style.cssText = 'flex:1;padding:12px;background:#0F766E;color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:500;cursor:pointer;';
    reBtn.textContent = '换账号重新登录';
    reBtn.onclick = function () {
      document.body.removeChild(overlay);
      showVpnWarningModal(loginUrl);
    };
    row.appendChild(reBtn);

    var okBtn = document.createElement('button');
    okBtn.style.cssText = 'flex:1;padding:12px;background:#f1f5f9;color:#64748b;border:none;border-radius:12px;font-size:15px;font-weight:500;cursor:pointer;';
    okBtn.textContent = '知道了';
    okBtn.onclick = function () { document.body.removeChild(overlay); };
    row.appendChild(okBtn);

    modal.appendChild(row);
    overlay.appendChild(modal);
    overlay.onclick = function (e) { if (e.target === overlay) document.body.removeChild(overlay); };
    document.body.appendChild(overlay);
  }

  // 拦截 Login GitHub 按钮点击：已登录展示状态，未登录仍走 OAuth 网络提示。
  /* 2026-11-29 站长反馈：顶栏那颗 GitHub 按钮，即使已登录也一直显示「未知」。
     原因：sxg_star_date 只在 OAuth 回调那一次写入——回调发生在本次修复之前时，
     写进去的就是「未知」，本地快照再也没人更新。
     修法：已登录的访客进站时用会话令牌向 /api/check-star 复核一次，拿到服务端
     现查的 starred_at 就地更新；网络失败/令牌失效一律静默降级，不打断首屏。 */
  var STAR_CHECK_ENDPOINT = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/api/check-star';
  function refreshStarState() {
    var sat = '';
    try { sat = localStorage.getItem('sxg_star_session') || ''; } catch (e) { return; }
    if (!sat) return; // 未登录/老访客：没有令牌，维持原行为
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 2500) : null;
    fetch(STAR_CHECK_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sat: sat }),
      signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (d) {
      if (!d) return;
      if (d.status !== 'starred' && d.status !== 'not-starred') return;
      try {
        localStorage.setItem('sxg_github_logged_in', '1');
        localStorage.setItem('sxg_github_has_star', d.status === 'starred' ? '1' : '0');
        // 服务端权威值双向写回：撤销标志只写 1 不清 0，会让重新 Star 的人
        // 在本地永远停留在 revoked 档（模型锁第 0 档、额度 5 次/小时）。
        // 以服务端本次判定为准，1/0 都写，避免首屏快照过期把人锁死。
        localStorage.setItem('sxg_star_revoked', d.starRevoked ? '1' : '0');
        if (typeof d.starDays === 'number') localStorage.setItem('sxg_star_days', String(d.starDays));
        if (d.starredAtDate) localStorage.setItem('sxg_star_date', d.starredAtDate);
      } catch (e) {}
    }).catch(function () {
      /* 断网/超时：静默降级，保持首屏快照 */
    }).then(function () {
      if (timer) clearTimeout(timer);
    });
  }

  function interceptLoginButton() {
    const loginBtn = document.querySelector('a[href*="/auth/github"]');
    if (loginBtn) {
      // 先移除之前的监听，避免重复
      const newBtn = loginBtn.cloneNode(true);
      loginBtn.parentNode.replaceChild(newBtn, loginBtn);

      newBtn.addEventListener('click', function(e) {
        e.preventDefault();
        /* 2026-11-30：已登录不再重复跳 OAuth，只弹状态窗；未登录照旧走网络提示 + OAuth。
           判据只用服务端签发的会话令牌（前端解不开/改不了），不用可篡改的登录快照。 */
        var sat = '';
        try { sat = localStorage.getItem('sxg_star_session') || ''; } catch (err) {}
        if (sat) showLoginStatusModal(newBtn.href);
        else showVpnWarningModal(newBtn.href);
      });
    }
  }

  // 页面加载时检查登录状态
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      checkLoginStatusOnLoad();
      refreshStarState(); // 进站复核一次 Star 日期（已登录才有）
    });
  } else {
    checkLoginStatusOnLoad();
    refreshStarState();
  }
  // 等按钮加载出来后拦截点击
  setTimeout(interceptLoginButton, 1000);
  setTimeout(interceptLoginButton, 2000);
})();

/* notes-owner-gate.js — 随笔网页版「站长本人」GitHub 身份门禁（2026-12-14）
 *
 * 双因子口径（站长指令）：GitHub 登录 + 原来的访问密码，缺一不可；
 *   并且 GitHub 只认站长本人那一个账号（数字 UID 230189353 / dujeongil-galaxy），
 *   其他 GitHub UID 登录一律不放行。
 *
 * 为什么身份判断必须回 Worker：
 *   本站是静态站，localStorage 里的登录快照（sxg_github_logged_in / username）
 *   改一下就能伪造；真正可信的判据是首页 OAuth 回调签发的加密会话令牌 sat
 *   （sxg_star_session）。本脚本把 sat 发给 Worker /api/verify-owner，
 *   服务端解密后比对白名单 UID，只回 { owner, username, uid } 结论，前端改不出
 *   一个 owner=true。令牌缺失 / 无效 / 过期 / 不是本人 → owner=false。
 *
 * 防「点了没反应」（2026-12-14 故障复盘）：
 *   Worker 偶发不可达时，fetch 若一直挂起，提交处理器会永久 await，按钮看起来
 *   像死了。这里每一次请求都带 8 秒 AbortController 超时；进行中的复核请求用
 *   in-flight Promise 复用（focus / visibilitychange 重复触发不会叠加）；
 *   超时 / 网络异常落 error 状态，面板给「重试」按钮，绝不把按钮卡死在等待态。
 * 探活前置 + 三态清晰（2026-12-15）：
 *   有旧会话令牌进站先探活 Worker（2.5 秒），不通直接落 unreachable「网络不可达」，
 *   不再先发复核空挂 8 秒；面板分清未登录 / 网络不可达 / 已本人三态，网络问题
 *   不被说成身份没通过。
 *
 * 流程（纯前端编排，密码校验仍在 notes.html 内联脚本里做，本脚本只管 GitHub 这一因子）：
 *   1. 页面加载：读 localStorage 里的 sat，有就先向 Worker 复核当前登录身份；
 *   2. 未登录 / 不是本人 → 面板上「GitHub 身份」一栏显示未确认，提供「用 GitHub 登录」
 *      按钮，跳转 Worker OAuth；回调回首页后再带 sat 落地，再回到本页复核；
 *   3. 已是本人 → 该栏显示「已确认站长本人」，密码通过后才解正文。
 *
 * 与 notes-mobile-guard.js 的关系：
 *   移动端/APP 门禁继续由它负责；本脚本只在 PC 网页解锁面板里加 GitHub 因子，
 *   不拦截、不重定向，不影响 APP 内置版与 owner 隐藏入口的既有放行路径。
 *
 * 暴露：window.SXGNotesOwnerGate = { getState, isBusy, check, loginUrl, maybeReturnHome }
 */
(function () {
  'use strict';

  var WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
  var SESSION_KEY = 'sxg_star_session';      // 与首页回调 / labor-ai 页一致
  var OWNER_LOGIN = 'dujeongil-galaxy';
  var VERIFY_TIMEOUT_MS = 8000;             // 单次身份复核超时，避免永久挂起
  // 回跳地址：登录完成后回到随笔页，保留既有的 owner 隐藏入口参数（若有）。
  var NOTES_URL = new URL('./notes.html', window.location.href);
  var params = new URLSearchParams(window.location.search);
  if (params.get('owner')) NOTES_URL.searchParams.set('owner', params.get('owner'));

  var state = {
    // checking 复核中 | owner 本人 | not-owner 非本人 | no-session 未登录 |
    // error 复核请求失败 | unreachable 探活前置即判定服务端不可达（网络阻断）
    status: 'checking',
    username: '',
    uid: '',
    owner: false
  };

  // 进行中的复核请求 Promise：focus / visibilitychange / 提交处理器复用同一份，
  // 不并发打多个 Worker 请求，也不会出现一个挂起把后续状态覆盖掉。
  var inflight = null;

  function readSession() {
    try { return localStorage.getItem(SESSION_KEY) || ''; } catch (e) { return ''; }
  }

  function loginUrl() {
    // 回跳回 notes.html；Worker OAuth 回调默认投首页，sat 由首页落地写 localStorage，
    // 这里先把「回随笔页」记进 sessionStorage，首页回调写完令牌后我们再跳回来。
    try { sessionStorage.setItem('sxg_notes_return', NOTES_URL.href); } catch (e) {}
    return WORKER + '/auth/github';
  }

  function verify(sat) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, VERIFY_TIMEOUT_MS);
    return fetch(WORKER + '/api/verify-owner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sat: sat }),
      signal: controller.signal
    }).then(function (resp) {
      clearTimeout(timer);
      if (!resp.ok) throw new Error('verify-owner http ' + resp.status);
      return resp.json();
    }).catch(function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  // 登录前探活：大陆直连 workers.dev 常被整段阻断（RST / 超时）。
  // 点登录前先花最多 2.5 秒探一次 /api/capabilities，不通就原地提示并留重试出口，
  // 不直接导航到打不开的 OAuth（否则会被丢在浏览器「连接已重置」错误页，回不到站点）。
  // 结果缓存 60 秒，避免连点重复探测。
  var PROBE_TIMEOUT_MS = 2500;
  var probeCache = { at: 0, ok: null };
  function clearProbe() { probeCache = { at: 0, ok: null }; }
  function probeWorker(done) {
    if (probeCache.ok !== null && Date.now() - probeCache.at < 60000) { done(probeCache.ok); return; }
    var settled = false;
    var finish = function (ok) {
      if (settled) return;
      settled = true;
      probeCache = { at: Date.now(), ok: ok };
      done(ok);
    };
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, PROBE_TIMEOUT_MS);
    fetch(WORKER + '/api/capabilities', { method: 'GET', signal: ctl.signal, credentials: 'omit' })
      .then(function (r) { finish(!!r && r.status === 200); })
      .catch(function () { finish(false); })
      .then(function () { clearTimeout(timer); });
  }

  function settle(d) {
    if (d && d.owner) {
      state.status = 'owner';
      state.owner = true;
      state.username = d.username || '';
      state.uid = d.uid || '';
    } else {
      state.status = 'not-owner';
      state.owner = false;
      state.username = (d && d.username) || '';
      state.uid = (d && d.uid) || '';
    }
  }

  async function check() {
    var sat = readSession();
    if (!sat) {
      state.status = 'no-session';
      state.owner = false;
      render();
      return state;
    }
    // 探活前置已判定服务端不可达（缓存 60 秒内）：不再发复核请求空挂 8 秒，
    // 直接落「网络不可达」态，把「连不上服务、需代理」这件事摆明给用户。
    if (probeCache.ok === false && Date.now() - probeCache.at < 60000) {
      state.status = 'unreachable';
      state.owner = false;
      render();
      return state;
    }
    // 已有进行中请求：复用，不叠加；等它落定后再回当前状态。
    if (inflight) {
      return inflight.then(function () { return state; });
    }
    state.status = 'checking';
    render();
    inflight = verify(sat).then(function (d) {
      settle(d);
    }).catch(function () {
      state.status = 'error';
      state.owner = false;
    }).finally(function () {
      inflight = null;
    });
    return inflight.then(function () { return state; });
  }

  /* ---------- 面板渲染 ---------- */
  var els = {};

  function el(id) { return document.getElementById(id); }

  function buildPanel() {
    var card = document.querySelector('.lock__card');
    if (!card || el('gh-gate')) return;

    var wrap = document.createElement('div');
    wrap.id = 'gh-gate';
    wrap.className = 'gh-gate';
    wrap.innerHTML =
      '<div class="gh-gate__row" id="gh-row">' +
        '<span class="gh-gate__label">GitHub 身份</span>' +
        '<span class="gh-gate__status" id="gh-status">正在确认…</span>' +
      '</div>' +
      '<button type="button" class="gh-gate__btn" id="gh-login" hidden>用 GitHub 登录</button>' +
      '<p class="gh-gate__hint" id="gh-hint" hidden>仅站长本人账号可进入，其他 GitHub 账号不放行。</p>';

    // 插到密码表单之前
    var form = document.getElementById('f');
    card.insertBefore(wrap, form);

    els.row = el('gh-row');
    els.status = el('gh-status');
    els.login = el('gh-login');
    els.hint = el('gh-hint');

    els.login.addEventListener('click', function () {
      // 先探一次服务端是否可达；被阻断 / 超时则原地提示并留重试，不硬跳 OAuth。
      // 手动触发一律清掉 60 秒缓存强制重探，避免「重新检测」仍读到旧的不可达结论。
      clearProbe();
      els.login.disabled = true;
      els.login.textContent = '正在检测登录服务…';
      probeWorker(function (ok) {
        if (!ok) {
          state.status = 'unreachable';
          state.owner = false;
          render();
          els.login.disabled = false;
          return;
        }
        // 服务端可达：error / 不可达态先本地复核一次，仍失败就不跳走；其余态直接走 OAuth。
        if (state.status === 'error' || state.status === 'unreachable') {
          els.login.textContent = '校验中…';
          check().then(function (st) {
            els.login.disabled = false;
            if (st.status === 'error' || st.status === 'unreachable') { els.login.textContent = '重新检测'; return; }
            window.location.href = loginUrl();
          });
          return;
        }
        window.location.href = loginUrl();
      });
    });
    render();
  }

  function render() {
    if (!el('gh-gate')) buildPanel();
    if (!els.status) return;

    var s = state.status;
    if (s === 'checking') {
      els.status.textContent = '正在复核身份…';
      els.status.className = 'gh-gate__status is-checking';
      els.login.hidden = true;
      els.hint.hidden = true;
    } else if (s === 'owner') {
      els.status.textContent = '✅ 已确认站长本人（' + (state.username || OWNER_LOGIN) + '）';
      els.status.className = 'gh-gate__status is-owner';
      els.login.hidden = true;
      els.hint.hidden = true;
    } else if (s === 'unreachable') {
      // 探活前置即判定服务端不可达：摆明是网络到不了登录服务，不是身份没通过。
      els.status.textContent = '登录服务连不上（网络不可达）';
      els.status.className = 'gh-gate__status is-error';
      els.login.hidden = false;
      els.login.textContent = '重新检测';
      els.hint.hidden = false;
      els.hint.textContent = '当前网络到不了登录服务（Cloudflare workers.dev）。请先开启代理 / 换个网络，再点「重新检测」；仅站长本人 GitHub 账号可进入。';
    } else if (s === 'error') {
      els.status.textContent = '网络异常，身份未确认（请重试）';
      els.status.className = 'gh-gate__status is-error';
      els.login.hidden = false;
      els.login.textContent = '重试身份校验';
      els.hint.hidden = false;
    } else {
      // no-session / not-owner：未登录或不是本人
      els.status.textContent = '未确认（需站长本人 GitHub 登录）';
      els.status.className = 'gh-gate__status is-not-owner';
      els.login.hidden = false;
      els.login.textContent = '用 GitHub 登录';
      els.hint.hidden = false;
    }
  }

  /* 首页 OAuth 回调落地后，若之前是从随笔页跳走的，跳回随笔页继续门禁。
   * 首页回调把 sat 写进 localStorage 后，本页（若仍开着）也会在 focus / 回来时复核。 */
  function maybeReturnHome() {
    var back = '';
    try { back = sessionStorage.getItem('sxg_notes_return') || ''; } catch (e) {}
    if (back && /notes\.html/.test(back)) {
      try { sessionStorage.removeItem('sxg_notes_return'); } catch (e) {}
      window.location.href = back;
    }
  }

  function init() {
    buildPanel();
    if (!readSession()) {
      // 无会话令牌：未登录态，直接露登录按钮，不必先探活（点登录时再探服务端）。
      state.status = 'no-session';
      render();
    } else {
      // 有旧令牌：先花 2.5 秒探一次 Worker 是否可达。不通就不发身份复核、不空挂 8 秒，
      // 直接落「网络不可达」，让用户一眼分清是网络到不了、还是身份没通过。
      probeWorker(function (ok) {
        if (!ok) {
          state.status = 'unreachable';
          state.owner = false;
          render();
          return;
        }
        check();
      });
    }
    window.addEventListener('focus', function () { check(); });
    // 首页回调落地后若被带回（本页作为 opener / 标签页恢复），复核一次身份。
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) check();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.SXGNotesOwnerGate = {
    getState: function () { return state; },
    isBusy: function () { return !!inflight; },
    check: check,
    loginUrl: loginUrl,
    maybeReturnHome: maybeReturnHome
  };
})();

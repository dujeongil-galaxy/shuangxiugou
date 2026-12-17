/* ai-login-gate.js — labor-ai 登录 / 额度门禁（2026-12-16 架构重写）
 *
 * 为什么要重写：
 *   旧版把整套登录状态机内联在 labor-ai.html 里——starStatus() 读 6 个
 *   localStorage 快照自己算档位 / 天数，verifyStarSession() 再调 Worker
 *   check-star 把结果写回快照，四通道监听散落在页面主逻辑里。快照可被手改、
 *   天数还被前端 starDaysFromDate() 重算一遍，和 Worker 的权威结论两套真相，
 *   既啰嗦又容易漂（取消 Star / 换账号后尤其明显）。
 *
 * 现在（与 notes-owner-gate.js 同款架构）：
 *   登录与鉴权全部交给 Worker 托管，本脚本只做「编排 + 内存状态」：
 *     1. 唯一可信凭据是 OAuth 回调写在同源 localStorage 的加密会话令牌 sat
 *        （sxg_star_session）。前端解不开、改不了，改了验签失败按无效处理。
 *     2. check() 把 sat 发给 Worker /api/check-star。服务端实时问 GitHub
 *        「现在还 Star 吗」+ 查 KV 首次 Star / 撤销记录，**权威算出档位与 Star 天数**，
 *        回 { status, hasStar, starDays, starredAtDate, starRevoked, username }。
 *     3. Star 天数直接采用 Worker 返回的 d.starDays——前端不再从 starredAtDate
 *        自己算，也不写回任何 localStorage 快照。页面读本脚本内存里的结论即可。
 *
 * 登录入口（站长硬要求，2026-12-15）：
 *   真 <a target="_blank" rel="opener" href="Worker/auth/github">，点击只打标记 +
 *   给即时反馈，绝不 preventDefault、绝不探活阻塞、绝不导航本页。回调页写 sat 后
 *   postMessage 自关，本页靠 message / storage / focus / visibilitychange 四通道复核。
 *
 * 防「点了没反应」（notes 同款故障复盘）：
 *   每次复核 8 秒 AbortController 超时；并发复核复用同一 inflight Promise；
 *   Worker 不可达落 error / unreachable 态，页面照常显示登录入口，绝不卡死等待。
 *
 * 暴露：window.SXGAiLoginGate = { getState, check, loginUrl, isBusy }
 *   getState() 返回的内存 state 字段：
 *     status    'checking' | 'guest' | 'full' | 'revoked' | 'no-session' | 'error' | 'unreachable'
 *     logged    boolean  有有效 sat（Worker 确认过身份）
 *     star      boolean  当前有效 Star
 *     revoked   boolean  曾 Star 后取消，权益永久作废
 *     days      number   Star 天数（Worker 权威值，前端不算）
 *     tier      'guest' | 'full' | 'revoked'
 *     username  string
 */
(function () {
  'use strict';

  var WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
  var SESSION_KEY = 'sxg_ai_session';            // 会话级令牌：只存本标签页 sessionStorage，关标签页即失效
  var LOGIN_MARKER = 'sxg_ai_login_inflight';     // AI 页独立授权标记（与 notes 分开，各自登录一次）
  var SITE_ORIGIN = 'https://dujeongil-galaxy.github.io';
  var VERIFY_TIMEOUT_MS = 8000;
  var PROBE_TIMEOUT_MS = 2500;

  var state = {
    status: 'checking',
    logged: false,
    star: false,
    revoked: false,
    days: 0,
    tier: 'guest',
    username: ''
  };

  var inflight = null;
  var probeCache = { at: 0, ok: null };

  function readSession() {
    // 会话级登录态（2026-12-16 站长指令）：只读本标签页 sessionStorage，
    // 取消自动登录——不再读 localStorage 历史 sat，进新标签页必须重新登录一次。
    try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) { return ''; }
  }

  function loginUrl() {
    return WORKER + '/auth/github';
  }

  function markLogin() {
    try { localStorage.setItem(LOGIN_MARKER, '1'); } catch (e) {}
  }

  /* 登录前探活：只用于「进站已有旧令牌」时把「网络不通」和「身份不对」分开说。
     绝插在登录点击之前——点登录必须即时开新标签页。结果缓存 60 秒。 */
  function probeWorker(done) {
    if (probeCache.ok !== null && Date.now() - probeCache.at < 60000) { done(probeCache.ok); return; }
    var settled = false;
    var finish = function (ok) {
      if (settled) return;
      settled = true;
      probeCache = { at: Date.now(), ok: ok };
      done(ok);
    };
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, PROBE_TIMEOUT_MS) : null;
    try {
      fetch(WORKER + '/api/capabilities', { method: 'GET', signal: ctl ? ctl.signal : undefined, credentials: 'omit' })
        .then(function (r) { finish(!!r && r.status === 200); })
        .catch(function () { finish(false); })
        .then(function () { if (timer) clearTimeout(timer); });
    } catch (e) { finish(false); }
  }

  /* 把 Worker 的权威结论落到内存 state。天数用 Worker 的 d.starDays，
     档位按服务端 status / starRevoked 归一（与 Worker resolveEntitlement 同口径）。 */
  function settle(d) {
    var status = (d && d.status) || '';
    state.username = (d && d.username) || '';
    if (status === 'starred') {
      state.status = 'full';
      state.logged = true;
      state.star = true;
      state.revoked = false;
      state.tier = 'full';
      state.days = typeof d.starDays === 'number' && d.starDays > 0 ? d.starDays : 0;
    } else if (d && d.starRevoked) {
      state.status = 'revoked';
      state.logged = true;
      state.star = false;
      state.revoked = true;
      state.tier = 'revoked';
      state.days = 0; // 撤销后 Worker 权威 days 即 0（effectiveStar=false）
    } else if (status === 'not-starred') {
      state.status = 'guest';
      state.logged = true;
      state.star = false;
      state.revoked = false;
      state.tier = 'guest';
      state.days = 0;
    } else {
      // session-unavailable / invalid-session / upstream-error 等降级态：
      // 不推翻已有结论也不伪造高权限。无令牌时 init 直接落 no-session。
      if (state.status !== 'full' && state.status !== 'revoked' && state.status !== 'guest') {
        state.status = 'error';
      }
    }
  }

  function verify(sat) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, VERIFY_TIMEOUT_MS) : null;
    return fetch(WORKER + '/api/check-star', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sat: sat }),
      signal: ctl ? ctl.signal : undefined
    }).then(function (resp) {
      if (timer) clearTimeout(timer);
      if (!resp.ok) throw new Error('check-star http ' + resp.status);
      return resp.json();
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function check() {
    var sat = readSession();
    if (!sat) {
      state.status = 'no-session';
      state.logged = false;
      state.star = false;
      state.revoked = false;
      state.tier = 'guest';
      state.days = 0;
      state.username = '';
      notify();
      return Promise.resolve(state);
    }
    if (probeCache.ok === false && Date.now() - probeCache.at < 60000) {
      state.status = 'unreachable';
      notify();
      return Promise.resolve(state);
    }
    if (inflight) return inflight.then(function () { return state; });
    state.status = 'checking';
    notify();
    inflight = verify(sat).then(function (d) {
      settle(d);
    }).catch(function () {
      state.status = 'error';
    }).then(function () {
      inflight = null;
      notify();
      return state;
    });
    return inflight;
  }

  /* 页面通过 onStateChange 注册重绘回调；门禁状态一变就通知，
     页面本身不监听 storage / message —— 全部收敛在本脚本一处。 */
  var listeners = [];
  function notify() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](state); } catch (e) {}
    }
  }
  function onStateChange(fn) {
    if (typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn);
  }

  function init() {
    if (!readSession()) {
      state.status = 'no-session';
      notify();
    } else {
      // 有旧令牌：先探活区分「网络不通」和「身份不对」，再复核。探活不插在点击前。
      probeWorker(function (ok) {
        if (!ok) {
          state.status = 'unreachable';
          notify();
          return;
        }
        check();
      });
    }
    window.addEventListener('message', function (e) {
      if (e && e.origin === SITE_ORIGIN && e.data
          && (e.data.type === 'sxg-login-done' || e.data.type === 'sxg-ai-login-done')) {
        // 会话级登录态（2026-12-16）：回调页带 sat 回来，写入本页 sessionStorage 再复核。
        // sat 只存内存会话，关标签页即消失，不写 localStorage。
        if (e.data.sat) { try { sessionStorage.setItem(SESSION_KEY, e.data.sat); } catch (err) {} }
        check();
      }
    });
    window.addEventListener('storage', function (e) {
      if (!e || !e.key) return;
      if (e.key === SESSION_KEY || e.key === LOGIN_MARKER) check();
    });
    window.addEventListener('focus', function () { check(); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) check();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.SXGAiLoginGate = {
    getState: function () { return state; },
    // 问 Worker 发请求用的加密令牌只从门禁取，页面不直接碰 localStorage。
    getSession: readSession,
    check: check,
    loginUrl: loginUrl,
    markLogin: markLogin,
    isBusy: function () { return !!inflight; },
    onStateChange: onStateChange
  };
})();

/* notes-owner-gate.js — 随笔网页版「站长本人」GitHub 身份门禁（2026-12-14）
 *
 * 单因子口径（2026-12-15 站长指令）：只用 GitHub 本人身份，页面不再有密码框。
 *   GitHub 只认站长本人那一个账号（数字 UID 230189353 / dujeongil-galaxy），
 *   其他 GitHub UID 登录一律不放行。确认本人即自动解锁正文。
 *
 * 为什么身份判断必须回 Worker：
 *   本站是静态站，localStorage 里的登录快照（sxg_github_logged_in / username）
 *   改一下就能伪造；真正可信的判据是首页 OAuth 回调签发的加密会话令牌 sat
 *   （sxg_star_session）。本脚本把 sat 发给 Worker /api/verify-owner，
 *   服务端解密后比对白名单 UID，回 { owner, username, uid } 结论。确认本人时
 *   也不回带任何口令（2026-12-17 起 NOTES_KEY 只在 Worker 里用，永不下发浏览器）。
 *   令牌缺失 / 无效 / 过期 / 不是本人 → owner=false。
 *
 * 正文怎么拿（2026-12-17 站长加固）：只有 read() 一条路 ——
 *   POST /api/notes/read { sat }，Worker 内部确认站长 UID 后用 NOTES_KEY
 *   解 PBKDF2 + AES-GCM，只把明文 HTML 回给本站（no-store，不落缓存）。
 *   浏览器侧既没有钥匙，也不再请求 notes.enc，抓包拿不到可离线解密的东西。
 *
 * 防「点了没反应」（2026-12-14 故障复盘）：
 *   Worker 偶发不可达时，fetch 若一直挂起，提交处理器会永久 await，按钮看起来
 *   像死了。这里每一次请求都带 8 秒 AbortController 超时；进行中的复核请求用
 *   in-flight Promise 复用（focus / visibilitychange 重复触发不会叠加）；
 *   超时 / 网络异常落 error 状态，面板给「重试」按钮，绝不把按钮卡死在等待态。
 * 新标签页授权（2026-12-15 站长明确指令：「点登录按钮，去新标签页授权」）：
 *   登录入口是真 <a target="_blank" rel="opener">，不是 JS 本页跳转。
 *   这里刻意保留 opener：回调页要 postMessage 通知本页并自行关窗；
 *   目标只走我们自己的 Worker → GitHub → 自家首页，回调 origin 仍白名单校验。
 *   点击时写 localStorage 标记 sxg_notes_login_inflight，新标签页走完 GitHub OAuth
 *   回到首页、sat 落地后会自动关掉；本页靠 storage / focus / message 三条通道
 *   收到信号再复核身份。原标签页始终不被导航走，也不会出现「正在复核身份」
 *   把登录按钮藏死、用户点不到授权入口的情况。
 *
 * 探活只用于「进站已有旧令牌」的预览判断（2.5 秒），绝不插在登录点击之前；
 *   点击登录必须即时开新标签页，网络通不通让新标签页自己呈现。
 *
 * 流程（纯前端编排；确认本人后 notes.html 通过 gate.read() 取服务端解好的正文）：
 *   1. 进页面：只读本标签页 sessionStorage 的 sat（同标签页刷新才免重复）；新标签页 /
 *      关掉再进都没有历史 sat → 必须点登录按钮走一次 OAuth（取消自动登录）；
 *   2. 未登录 / 不是本人 / 复核中 → 登录按钮始终可见，点它在新标签页授权；
 *   3. 回调页把 sat 经 postMessage 带回，本页写进自己 sessionStorage 再复核；
 *      已是本人 → 该栏显示「已确认站长本人」，正文由 read() 向服务端要来。
 *      关标签页 → sessionStorage 即失效，下次进页重新登录。与 labor-ai 各自独立。
 *
 * 与 notes-mobile-guard.js 的关系：
 *   移动端/APP 门禁继续由它负责；本脚本只在 PC 网页解锁面板里加 GitHub 因子，
 *   不拦截、不重定向本页，不影响 APP 内置版与 owner 隐藏入口的既有放行路径。
 *
 * 2026-12-17 站长加固（前端不再有「解密能力」这件事）：
 *   上一版仍是「先确认、再在前端解密」，本质没变：Worker 把 NOTES_KEY 明文
 *   下发给浏览器，key 一旦进 JS 内存，就存在被读走 → 配合公网 notes.enc
 *   永久离线解开的窗口（登录后那几秒正是抓包/注入的黄金窗口）。
 *   现在彻底断掉这条路：
 *   ① 本脚本不再持有、也不请求任何口令；/api/verify-owner 不再返回 key；
 *   ② 取正文唯一入口是 read()：把本标签页 sat 发给 Worker /api/notes/read，
 *      Worker 解 sat → UID 必须等于站长 UID → 自己用 NOTES_KEY 做
 *      PBKDF2 + AES-GCM 解密 → 只回明文 HTML（no-store）；
 *   ③ 任何一步不过（无 sat / sat 过期 / 非本人 / 服务未升级 / 网络错）就直接
 *      reject，浏览器拿不到一个字节正文，也拿不到任何能解密 notes.enc 的东西；
 *   ④ epoch 代际号仍然生效：离开页面/换账号后回来的旧响应一律作废；
 *   ⑤ 前端不再派发 sxg-notes-owner-ready 之类「可以开始解密」的信号。
 *
 * 暴露：window.SXGNotesOwnerGate = { getState, isBusy, check, loginUrl, read, wipe }
 */
(function () {
  'use strict';

  var WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
  var SESSION_KEY = 'sxg_notes_session';     // 会话级：只存本标签页 sessionStorage，关标签页即失效；与 AI 页独立
  var LOGIN_MARKER = 'sxg_notes_login_inflight'; // 本页发起的新标签页授权标记（一次性信号，回调后即删，非登录态）
  var SITE_ORIGIN = 'https://dujeongil-galaxy.github.io';
  var OWNER_LOGIN = 'dujeongil-galaxy';
  var VERIFY_TIMEOUT_MS = 8000;             // 单次身份复核超时，避免永久挂起

  var state = {
    // checking 复核中 | owner 本人 | not-owner 非本人 | no-session 未登录 |
    // error 复核请求失败 | unreachable 探活前置即判定服务端不可达（网络阻断）
    status: 'checking',
    username: '',
    uid: '',
    // 2026-12-17：state 里不再有任何口令字段 —— 前端根本没有可解密的钥匙。
    owner: false
  };

  // 进行中的复核请求 Promise：focus / visibilitychange / 提交处理器复用同一份，
  // 不并发打多个 Worker 请求，也不会出现一个挂起把后续状态覆盖掉。
  var inflight = null;

  // 代际 / 触发戳（2026-12-16 站长加固：必须先检测到是站长，才开始解密）：
  //   epoch —— wipe() 或换 sat 时 ++，上一代还没回来的 verify 响应一律作废，
  //            绝不让「已经作废的会话」把 owner 结论又写回面板。
  //   stamp —— 每一次「回到本页」的外部信号（focus / visibilitychange /
  //            storage / message）都 ++，同时清掉内存里的解密口令。这样
  //            「上一轮留下的身份结论」不能拿去当取正文的依据：取正文必须现场问服务端。
  var epoch = 0;
  var stamp = 0;

  function readSession() {
    // 会话级登录态（2026-12-16 站长指令）：只读本标签页 sessionStorage，
    // 不读 localStorage 历史 sat —— 关标签页即失效，进新标签页必须重新登录一次。
    try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) { return ''; }
  }

  function loginUrl() {
    // Worker OAuth 回调固定回首页；sat 写进同源 localStorage 后回调页自动关掉，
    // 本页收到信号再复核。这里不再写 sessionStorage，也不在本页做任何导航。
    return WORKER + '/auth/github';
  }

  function markLogin() {
    try { localStorage.setItem(LOGIN_MARKER, '1'); } catch (e) {}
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
      // 解密口令只在内存里供 notes.html 用一次；绝不写 localStorage / sessionStorage。
    } else {
      state.status = 'not-owner';
      state.owner = false;
      state.username = (d && d.username) || '';
      state.uid = (d && d.uid) || '';
    }
  }

  // 作废当前授权（2026-12-16 站长加固）：任何「回到本页」的外部信号都说明
  // 会话可能已经变了（换了 GitHub 账号、sat 过期或被撤销），此时必须把内存里的
  // 解密口令立刻清掉、并把触发戳推进一代，让「上一轮确认过的结论」失效。
 // 效果：身份结论永远不能用旧的回放，取正文必须现场由服务端确认是站长本人才放行。
  function invalidate() {
    stamp += 1;
    try { render(); } catch (e) {}
  }

  // 授权失败的错误码（notes.html 据此给准确文案，不猜）
  function authError(code) {
    var e = new Error(code);
    e.code = code;
    return e;
  }

  /* 取正文（2026-12-17 站长加固：唯一入口，前端不再拥有解密能力）
   * ============================================================
   * 旧实现的死结：NOTES_KEY 明文下发到浏览器，key 一进 JS 内存，
   * 「先确认再解密」只是把窗口从永久缩到几秒 —— 抓包/注入读到一次响应体，
   * 配上公网 notes.enc 就能永久离线解开全部随笔。
   *
   * 现在前端彻底不碰钥匙、也不请求 notes.enc：
   *   read() → POST /api/notes/read（带本标签页 sat）
   *   Worker 内部：解 sat → UID 必须是站长 → 服务端 PBKDF2+AES-GCM 解密
   *                → 只回明文 HTML（no-store）。
   * 任何一步不过就 reject，一个字节正文都不会返回；浏览器侧无法自行解密任何东西。
   */
  function read() {
    var sat = readSession();
    if (!sat) { return Promise.reject(authError('no-session')); }
    var reqEpoch = epoch;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, VERIFY_TIMEOUT_MS * 3);
    return fetch(WORKER + '/api/notes/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sat: sat }),
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store'
    }).then(function (res) {
      clearTimeout(timer);
      return res.text().then(function (text) {
        if (reqEpoch !== epoch || readSession() !== sat) { throw authError('session-changed'); }
        var ct = res.headers.get('Content-Type') || '';
        if (res.ok && ct.indexOf('text/html') === 0) {
          if (!state.owner) { settle({ owner: true, username: state.username, uid: state.uid }); }
          try { render(); } catch (e) {}
          return text;
        }
        var code = 'network';
        try { code = JSON.parse(text).error || 'network'; } catch (e) {}
        if (code === 'not-owner' || code === 'invalid-session') {
          settle({ owner: false, username: state.username, uid: state.uid });
          try { render(); } catch (e) {}
          if (code === 'invalid-session') { throw authError('no-session'); }
        }
        throw authError(code);
      });
    }).catch(function (e) {
      clearTimeout(timer);
      if (e && e.code) { throw e; }
      throw authError('network');
    });
  }

  // 一次性会话（2026-12-16 站长指令）：sat 只覆盖「本次进入页面的一次授权链路」，
  // 解密完成或页面一离开就销毁。离开页面（哪怕标签页没关、只是跳回首页）再进来，
  // 必须重新走 GitHub 登录，不再用旧 sat 自动解密。
  // 刻意不动 LOGIN_MARKER：「新标签页授权 → postMessage 回传 sat」这条路径还要用它。
  function wipe() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    clearProbe();
    inflight = null;
    // 代际推进：本次会话已销毁，上一代（以及正在飞的那一个）verify 响应一律作废。
    epoch += 1;
    stamp += 1;
    state.status = 'no-session';
    state.owner = false;
    state.username = '';
    state.uid = '';
    try { render(); } catch (e) {}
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
    // 记下发起请求那一刻的代际与 sat：响应回来时若两者有变化，说明这份结论已过期，
    // 不能写回 state、更不能拿它去解密（否则就是「解密抢在认证结果之前」）。
    var reqEpoch = epoch;
    var reqStamp = stamp;
    inflight = verify(sat).then(function (d) {
      if (reqEpoch !== epoch || readSession() !== sat) { return; }
      settle(d);
    }).catch(function () {
      if (reqEpoch !== epoch || readSession() !== sat) { return; }
      state.status = 'error';
      state.owner = false;
    }).finally(function () {
      inflight = null;
      // 上一代的响应不许影响本代面板（例如已经离开页面 / 换了账号）。
      if (reqEpoch !== epoch) { return; }
      // 关键（2026-12-16）：settle()/catch() 只改 state，原先不重绘，
      // 面板永远停在「正在复核身份…」，非本人的错误文案根本显示不出来。
      // 复核一落定就重绘，未登录→请登录、非本人→明确报错才会真正上屏。
      render();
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
      '<a class="gh-gate__btn" id="gh-login" href="' + loginUrl() + '" target="_blank" rel="opener">点此在新标签页用 GitHub 登录</a>' +
      '<p class="gh-gate__hint" id="gh-hint" hidden>仅站长本人账号可进入，其他 GitHub 账号不放行。</p>';

    // 插到错误提示之前（2026-12-15：密码表单已删，改用 err 作锚点）
    var anchor = document.getElementById('err') || card.querySelector('.lock__warn');
    card.insertBefore(wrap, anchor);

    els.row = el('gh-row');
    els.status = el('gh-status');
    els.login = el('gh-login');
    els.hint = el('gh-hint');

    // 点击即开新标签页：链接本身带 target="_blank"，这里只打标记 + 给反馈，
    // 绝不 preventDefault、绝不探活阻塞、绝不把本页导航走（站长 2026-12-15 硬要求）。
    els.login.addEventListener('click', function () {
      markLogin();
      if (els.status) {
        els.status.textContent = '已打开新标签页，请完成 GitHub 授权';
        els.status.className = 'gh-gate__status is-checking';
      }
      if (els.hint) {
        els.hint.hidden = false;
        els.hint.textContent = '授权完成后回到这个标签页即可；没反应就再点一次上面的按钮。';
      }
    });
    render();
  }

  function render() {
    if (!el('gh-gate')) buildPanel();
    if (!els.status) return;

    var s = state.status;
    // 除「已确认本人」外，任何状态都必须露出登录入口——复核中也不能把按钮藏起来，
    // 否则用户干等却点不到授权，正是站长这次点名要修的毛病。
    // 2026-12-16：未登录态文案统一「请登录」，不再写「正在复核身份…」吓人；
    // 已登录但非本人明确报「不是站长本人」，不再含糊成「未确认」。
    if (s === 'owner') {
      // 服务端已确认站长本人（2026-12-17：正文由服务端解密后下发，前端不留任何口令，
      // 因此这里不再是「确认了但key被作废」的中间态）。
      els.status.textContent = '✅ 已确认站长本人（' + (state.username || OWNER_LOGIN) + '）';
      els.status.className = 'gh-gate__status is-owner';
      els.login.hidden = true;
      els.hint.hidden = true;
      return;
    }

    els.login.hidden = false;
    if (s === 'checking') {
      els.status.textContent = '请登录';
      els.status.className = 'gh-gate__status is-checking';
      els.login.textContent = '点此在新标签页用 GitHub 登录';
      els.hint.hidden = false;
      els.hint.textContent = '仅站长本人账号可进入；登录成功回到本页即自动解锁正文。';
    } else if (s === 'unreachable') {
      els.status.textContent = '登录服务连不上（网络不可达）';
      els.status.className = 'gh-gate__status is-error';
      els.login.textContent = '点此在新标签页重试授权';
      els.hint.hidden = false;
      els.hint.textContent = '当前网络到不了登录服务（Cloudflare workers.dev）。可先开代理，或点按钮在新标签页里直接试；仅站长本人 GitHub 账号可进入。';
    } else if (s === 'error') {
      els.status.textContent = '网络异常，身份未确认（请重试）';
      els.status.className = 'gh-gate__status is-error';
      els.login.textContent = '点此在新标签页重试授权';
      els.hint.hidden = false;
    } else if (s === 'not-owner') {
      // 已登录但不是站长本人：明确说清「这个账号不是本人」，不再含糊成「未确认」
      els.status.textContent = '当前 GitHub 账号不是站长本人，无法解锁';
      els.status.className = 'gh-gate__status is-not-owner';
      els.login.textContent = '点此换本人账号重新登录';
      els.hint.hidden = false;
      els.hint.textContent = '本站随笔仅站长本人可读，其他账号一律不放行。';
    } else {
      // no-session：未登录，直接请登录，不提「复核」
      els.status.textContent = '请登录';
      els.status.className = 'gh-gate__status is-not-owner';
      els.login.textContent = '点此在新标签页用 GitHub 登录';
      els.hint.hidden = false;
      els.hint.textContent = '仅站长本人账号可进入；登录成功回到本页即自动解锁正文。';
    }
  }

  function init() {
    buildPanel();
    if (!readSession()) {
      // 无会话令牌：未登录态，登录按钮直接可见，不做任何探活。
      state.status = 'no-session';
      render();
    } else {
      // 有旧令牌：进站预览一次 Worker 可达性（2.5 秒），只为把「网络不通」
      // 和「身份不对」分开说；复查仍走 check()，登录点击绝不受这里影响。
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
    // 三条回到本页的信号通道：新标签页关掉后的 focus、同时开着的 visibility、
    // 以及同源 localStorage 变化（回调页写 sat / 清标记的瞬间）。任一触发都复核。
    // 2026-12-16 站长加固：触发时先 invalidate() —— 作废内存里的解密口令并推进
    // 触发戳，保证「回到本页之前那一轮的确认结论」不能直接拿去解密；解密必须
    // 等这一轮服务端确认回来（见 authorize()）。
    window.addEventListener('focus', function () { invalidate(); check(); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { invalidate(); check(); }
    });
    window.addEventListener('storage', function (e) {
      if (!e || e.key === SESSION_KEY || e.key === LOGIN_MARKER) { invalidate(); check(); }
    });
    window.addEventListener('message', function (e) {
      if (e.origin !== SITE_ORIGIN) return;
      if (!e.data || e.data.type !== 'sxg-notes-login-done') return;
      // 会话级登录态（2026-12-16）：回调页在另一个标签页，无法直接写本页 sessionStorage，
      // 只能把 sat 随 postMessage 带回，由本页写入自己的 sessionStorage 再复核。sat 只存内存会话，
      // 关标签页即消失；不写 localStorage，避免"记住登录状态"。
      if (e.data.sat) { try { sessionStorage.setItem(SESSION_KEY, e.data.sat); } catch (err) {} }
      invalidate();
      check();
    });
 // 离开即失效（2026-12-16 站长指令）：跳转 / 关闭标签页 / 进 bfcache 一律销毁 sat。
    // 新标签页授权不会触发本页 pagehide，所以不影响「授权完回到本页」这条路径。
    window.addEventListener('pagehide', function () { wipe(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.SXGNotesOwnerGate = {
    // 只给快照：外部脚本改这个对象改不到内部 state，更不能靠改 owner 骗过解密。
    getState: function () {
      return {
        status: state.status,
        username: state.username,
        uid: state.uid,
        owner: state.owner === true,
      };
    },
    isBusy: function () { return !!inflight; },
    check: check,
    loginUrl: loginUrl,
    // ★ 取正文唯一入口（2026-12-17 站长加固）：把 sat 发给 Worker，
    // 服务端确认站长本人后自己解密、只回明文 HTML；前端拿不到任何密钥。
    read: read,
    // 一次性会话销毁：notes.html 写入正文后、页面离开时都会调，清 sat。
    wipe: wipe
  };
})();

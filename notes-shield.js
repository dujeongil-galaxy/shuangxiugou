/* notes.html 解锁后由 document.write 注入的防搬运脚本（2026-11 / 12）。
   只管网页能管的：事件、键盘、打印、失焦遮蔽、水印。
   微信/QQ 的系统级截图工具与 OCR 不在网页权限内，无法「杀死」。 */
(function () {
  'use strict';
  // 锁屏页不激活；只有正文解锁后由注入的标记打开。
  if (document.body.getAttribute('data-sxg-notes-unlocked') !== '1') return;

  // ── 统一遮蔽延迟 ──────────────────────────────────────────────
  // 2026-12-11 站长口径：QQ/微信截图快捷键（Ctrl+Alt+A / Ctrl+Shift+A
  // 等）按下去时窗口未必失焦，光靠 blur 拦不住。所以「任意键按下」
  // 都先遮蔽正文，锁这么久再自动恢复；统一成一个常量、稍微拉长，
  // 提高门槛、防住大部分只会按快捷键的电脑小白。
  var SXG_LOCK_MS = 8000;

  function stop(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  // 1. 右键 / 复制 / 剪切 / 选中 / 拖拽 / 放置 / 粘贴：全禁。
  ['contextmenu', 'copy', 'cut', 'selectstart', 'dragstart',
    'dragover', 'drop', 'paste'].forEach(function (ev) {
    document.addEventListener(ev, stop, true);
  });

  // 遮蔽状态分两路：窗口失焦（回来即恢复）+ 键盘临时锁（延迟自动恢复）。
  // 任一成立就盖住正文；必须分开，否则按键锁到期会把失焦态也一起解开。
  var awayByFocus = false;
  var awayByKey = false;
  var keyTimer = null;
  function refreshAway() {
    document.body.classList.toggle('sxg-blurred', awayByFocus || awayByKey);
  }

  // 2. 键盘：任意键按下都先锁住正文 SXG_LOCK_MS 毫秒。
  //    PrintScreen（含 keyCode 44 / Snapshot）与 Ctrl/Alt/Meta/Shift
  //    组合键再额外拦掉默认行为（打印、另存、开发者工具、截图快捷键）。
  document.addEventListener('keydown', function (e) {
    awayByKey = true;
    refreshAway();
    if (keyTimer) clearTimeout(keyTimer);
    keyTimer = setTimeout(function () {
      awayByKey = false;
      keyTimer = null;
      refreshAway();
    }, SXG_LOCK_MS);
    if (e.key === 'PrintScreen' || e.key === 'Snapshot' || e.keyCode === 44
      || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) {
      stop(e);
    }
  }, true);
  // 某些浏览器只在 keyup 上报 PrintScreen，补一道（不重复计时）。
  document.addEventListener('keyup', function (e) {
    if (e.key === 'PrintScreen' || e.key === 'Snapshot' || e.keyCode === 44) stop(e);
  }, true);

  // 3. 打印：直接废掉 window.print，并在 beforeprint 再藏一次（菜单触发也盖住）。
  window.print = function () { return false; };

  var veil = document.getElementById('sxgAntiShotVeil');
  if (!veil) {
    veil = document.createElement('div');
    veil.id = 'sxgAntiShotVeil';
    veil.textContent = '正文已临时隐藏 · 返回本页稍候自动恢复';
    document.body.appendChild(veil);
  }
  window.addEventListener('beforeprint', function () { awayByFocus = true; refreshAway(); }, true);
  window.addEventListener('afterprint', function () { awayByFocus = false; refreshAway(); }, true);

  // 4. 失焦 / 切标签：截图工具抢焦点时拍到的是提示页，不是正文。
  //    ⚠️ 只认窗口本身的 blur/focus。捕获阶段会把子元素（目录 <a>、
  //    锚点 <h2>）之间的焦点转移也送进来，必须过滤 target，否则点目录
  //    项换焦点时会误判为「窗口失焦」、正文闪一下遮挡。
  document.addEventListener('visibilitychange', function () {
    awayByFocus = document.visibilityState !== 'visible';
    refreshAway();
  }, true);
  window.addEventListener('blur', function (e) {
    if (e.target !== window) return;
    awayByFocus = true;
    refreshAway();
  }, true);
  window.addEventListener('focus', function (e) {
    if (e.target !== window) return;
    awayByFocus = false;
    refreshAway();
  }, true);

  // 5. 会话水印：随机会话号 + 打开时间，截图外传可追溯；不影响 OCR 阅读，
  //    但能明确「这份截图是哪次访问流出去的」。
  var wm = document.getElementById('sxgNotesWatermark');
  if (!wm) {
    wm = document.createElement('div');
    wm.id = 'sxgNotesWatermark';
    var sid;
    try {
      sid = sessionStorage.getItem('sxg-notes-wm');
      if (!sid) {
        sid = Math.random().toString(36).slice(2, 8).toUpperCase();
        sessionStorage.setItem('sxg-notes-wm', sid);
      }
    } catch (_) {
      sid = 'LOCAL';
    }
    var d = new Date();
    var pad = function (n) { return ('0' + n).slice(-2); };
    var stamp = 'SXG NOTES · ' + sid + ' · '
      + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
      + ' · 禁止外传 ';
    wm.textContent = new Array(19).join(stamp + '\n');
    document.body.appendChild(wm);
  }
})();

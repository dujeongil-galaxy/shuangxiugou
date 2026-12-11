/* notes.html 解锁后由 document.write 注入的防搬运脚本（2026-12-11）。
   只管网页能管的：事件、键盘、打印、失焦遮蔽、水印。
   微信/QQ 的系统级截图工具与 OCR 不在网页权限内，无法「杀死」。 */
(function () {
  'use strict';
  // 锁屏页不激活；只有正文解锁后由注入的标记打开。
  if (document.body.getAttribute('data-sxg-notes-unlocked') !== '1') return;

  function stop(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  // 1. 右键 / 复制 / 剪切 / 选中 / 拖拽 / 放置 / 粘贴：全禁。
  ['contextmenu', 'copy', 'cut', 'selectstart', 'dragstart',
    'dragover', 'drop', 'paste'].forEach(function (ev) {
    document.addEventListener(ev, stop, true);
  });

  // 2. 键盘：PrintScreen（含 keyCode 44 / Snapshot）单独拦；
  //    Ctrl / Alt / Meta / Shift 组合键全拦（打印、另存、开发者工具、选择）。
  document.addEventListener('keydown', function (e) {
    if (e.key === 'PrintScreen' || e.key === 'Snapshot' || e.keyCode === 44) {
      stop(e);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) stop(e);
  }, true);
  // 某些浏览器只在 keyup 上报 PrintScreen，补一道。
  document.addEventListener('keyup', function (e) {
    if (e.key === 'PrintScreen' || e.key === 'Snapshot' || e.keyCode === 44) stop(e);
  }, true);

  // 3. 打印：直接废掉 window.print，并在 beforeprint 再藏一次（菜单触发也盖住）。
  window.print = function () { return false; };

  var veil = document.getElementById('sxgAntiShotVeil');
  if (!veil) {
    veil = document.createElement('div');
    veil.id = 'sxgAntiShotVeil';
    veil.textContent = '窗口失去焦点，正文已隐藏 · 返回本页继续阅读';
    document.body.appendChild(veil);
  }
  function setAway(on) {
    document.body.classList.toggle('sxg-blurred', !!on);
  }
  window.addEventListener('beforeprint', function () { setAway(true); }, true);
  window.addEventListener('afterprint', function () { setAway(false); }, true);

  // 4. 失焦 / 切标签：截图工具抢焦点时拍到的是提示页，不是正文。
  document.addEventListener('visibilitychange', function () {
    setAway(document.visibilityState !== 'visible');
  }, true);
  window.addEventListener('blur', function () { setAway(true); }, true);
  window.addEventListener('focus', function () { setAway(false); }, true);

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

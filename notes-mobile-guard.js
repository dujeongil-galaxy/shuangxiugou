/* notes-mobile-guard.js — 随笔网页版总闸（2026-12-15 口径调整）
 *
 * 沿革：2026-12-11 起网页版整页改「APP 专用、不公开下载」提示；2026-12-15
 * 站长口径调整为「引导说明 + 站长本人解锁门禁」同框——图2 的 APP ONLY 引导
 * 文案并入 notes.html 门禁卡片，图1 的 GitHub 身份栏 + 密码框 + 打开按钮嵌在
 * 文案下方。普通访客也能看到这张合并卡片与解锁入口，本脚本不再整页隐藏正文、
 * 不再单独拼装引导卡片。
 *
 * 仅保留两类短路：
 *   ① APP 内置版：build-android-assets.mjs 注入 window.__SXG_NATIVE_APP__=true，
 *      本脚本见到立即 return，避免网页版逻辑干扰 APP 内授权页。
 *   ② 站长隐藏入口：URL 带 ?owner=SXG-OWNER-9ACD02DB90E9（兼容旧链接）。
 *
 * 绝不提供 APK 下载按钮或链接（站长铁律：未经当次明确同意不得公开 .apk）。
 */
(function () {
  'use strict';
  try {
    // ① APP 内置版短路
    if (window.__SXG_NATIVE_APP__ === true) return;

    // ② 站长隐藏入口（兼容旧链接参数）
    var OWNER_KEY = 'SXG-OWNER-9ACD02DB90E9';
    var params = new URLSearchParams(window.location.search);
    if (params.get('owner') === OWNER_KEY) return;

    // 其余访问：引导说明与解锁门禁已并入 notes.html 卡片，脚本不再拦截、不隐藏正文。
  } catch (e) {
    /* 任何异常静默放行，绝不拖垮锁屏页本身 */
  }
})();

#!/usr/bin/env node
/**
 * 顶部公告栏单行滚动补丁（notice-marquee.js）
 *
 * 站长 2026-11-15 指令：「算了，滚动起来，别展开折叠了」。
 * 撤掉 2026-11-02 那套 checkbox + label 折叠后，公告栏固定一行：
 * 左边正文横向无缝滚动，右边由 recent-brands.js 注入固定按钮。
 *
 * 铁律：
 *  - 绝不改压缩 bundle（assets/index-YXthXZ9eP.js 之类）。
 *  - 正文真相源在 DOM 里，不在这里硬编码文案：#evidence-notice（生成器托管）
 *    + #sxg-vote-notice + #sxg-360-notice（手写段）。循环用的副本**深克隆**轨道里
 *    这几段 span，段数改了也不用动本文件。
 *  - 副本 aria-hidden，读屏与爬虫只拿到一份完整原文。
 *  - 只有成功克隆并加上 .is-marquee 才启动 CSS 动画：
 *    脚本挂了就退化成「一行 + 可手动横滑」，不会把唯一一份文本滚成空白。
 *  - prefers-reduced-motion 直接不启动（CSS 里另有运行期切换兜底）。
 *
 * 幂等：轨道里已有 .notice-copy 就跳过，重复执行不会插出第三份、第四份。
 *
 * 2026-11-20 变更（v3）：
 *   公告从「一句话」扩成三段（证据链 / 用脚投票 / 360 说明），原实现
 *   `copy.textContent = src.textContent` 只会复制第一段，滚一圈就会出现
 *   「证据链 + 用脚投票 … 证据链」的错位接缝。改为深克隆轨道全部子节点。
 *
 * 2026-12-07 变更（v4）：入场静止从 CSS 写死 8s 改成脚本每次执行摇一个
 *   [6,8) 秒的随机延迟，刷新一次换一个数（站长指令）。CSS 的 8s 仅作脚本
 *   未跑到时的兜底，不再宣称为现行口径。
 */
(function () {
  'use strict';

  var notice = document.getElementById('site-notice');
  var track = document.getElementById('notice-track');
  var src = document.getElementById('evidence-notice');
  if (!notice || !track || !src) return;
  if (track.querySelector('.notice-copy')) return;

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduce && reduce.matches) return;

  var copy = document.createElement('span');
  copy.className = 'notice-copy';
  copy.setAttribute('aria-hidden', 'true');
  Array.prototype.forEach.call(track.children, function (node) {
    if (node === copy) return;
    if (node.classList && node.classList.contains('notice-copy')) return;
    copy.appendChild(node.cloneNode(true));
  });
  track.appendChild(copy);

  // 一份文本（含每段 56px 间隔）走完所需时间：按宽度算时长，双端速度一致，
  // 不让宽屏上短短一句话拖成慢动作。CSS 里的 26s 只是没跑到 JS 时的兜底值。
  // 2026-11-20 站长反馈「上面滚动太快了」：速度从 62px/s 降到 48px/s，
  // 一圈更长（6400px 轨道约 130 秒），但每段字能看清；入场前另有 8 秒静止
  // （CSS 的 animation-delay: 8s，等站长点评弹窗倒计时走完再动）。
  var oneWidth = track.scrollWidth / 2;
  var seconds = Math.max(14, oneWidth / 48);
  track.style.animationDuration = seconds.toFixed(2) + 's';

  /* 2026-12-07 站长指令：「顶部滚动现在设置为随机 6-8 秒后才开始滚动，
     每次刷新均会产生随机值」。CSS 里的 animation-delay:8s 只是脚本没跑到时
     的兜底；这里每次执行脚本（=每次刷新/每次新标签页）都重新摇一个数，
     落在 [6,8) 秒，写进 inline style 覆盖 CSS 固定值。
     不用 localStorage/sessionStorage 记住上次的值——站长明确要「每次刷新
     均会产生随机值」，记住就等于刷新不变。
     用 Math.random() 而非时间派生：同一毫秒打开两个标签也要各自独立。 */
  var delay = 6 + Math.random() * 2;
  track.style.animationDelay = delay.toFixed(2) + 's';

  notice.classList.add('is-marquee');
})();

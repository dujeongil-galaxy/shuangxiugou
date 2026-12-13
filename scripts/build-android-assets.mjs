/* ==========================================================================
   Android APP 内置随笔构建脚本（2026-12-11 授权版）
   --------------------------------------------------------------------------
   2026-12-13 交互调整（站长明确要求）：
     - 第②步「MBTI 64 人格测试」加回 toolxq 链接（需配套 MainActivity 白名单）。
     - 已申请（pending/issue）或已授权的用户重进 APP：probeApplied 隐藏第②步上传区，
       无需重复上传；放权仍走第③步权威复核。
     - 检测统一到第③步「检查授权状态」：通过后置绿底部按钮；底部按钮只做进入、不再检测。
     - 删 GitHub 授权 issue = 失去授权（写死）：第③步静态警告 + checkStatus 读 issueDeleted
       显示「授权已失效、须重新申请」。服务端 Webhook deleted + status 复核双保险。
     - 观点选择最后一项后加「补充留言（可选）」输入框：灰色占位提示用户说明同意/不同意的
       理由以及对站长或审核的话，随申请提交并写入 GitHub Issue。
     - 版本门槛（2026-12-13 站长定，v2.0.1）：所有 /notes/* 请求带 X-Notes-App-Version；
       Worker 拒 <2.0.1 的旧 APK（426 app-version-too-old），旧包残留也拿不到授权。
     - 站点不再公开 APK：notes-mobile-guard.js 只提示「APP 专用、向站长索取」，
       仓库根不再放APK；发布/上传 .apk 需站长当次明确同意（README 写死铁律）。

   用途：从仓库唯一的密文源 notes.html 抽取 PAYLOAD，生成 APP 自包含 assets/notes.html。
   这样 git 里始终只有一份密文（notes.html），APP assets 产物不入库，
   避免「两份密文不同步」的老坑，也不扩大明文/密文泄露面。

   APP 版与网页版的区别（关键）：
     - 网页版：整页下载引导，仅站长隐藏入口 ?owner=<key> 才见密码框（自查用）。
     - APP 版：注入 __SXG_NATIVE_APP__=true + 纯授权 UI（无密码框）：
         GitHub 登录（系统浏览器 OAuth，深链接回传 sat）→ Worker 权威校验 Star≥7 天
         → 上传 MBTI 全屏截图申请 → 站长在 issue 点 approved 标签放权
         → Webhook 写 KV → 底部「检测授权」按钮点按才查 /notes/status（每次重进重新检测，
           不缓存授权、防取消 Star 后被放行）→ key 只在内存 → 再点「进入阅读」才解密。
       阅读器：电子小说风格目录树（只做跳转，不做书签）+ 每章方形「看过」勾选；
       勾选指纹=标题+正文文字，章节改动即对不上、自动取消；只存本机 localStorage，卸载清空。
       解密口令只在 Worker secret（NOTES_KEY），不进 APP 包、不进仓库。

   用法：node scripts/build-android-assets.mjs
   产物：android-app/app/src/main/assets/notes.html（自包含、无明文口令）
   唯一外链：申请页「加分项（可选）」里的自测页 dujeongil-galaxy.github.io（纯提示、非强制）。
   产物被 .gitignore 忽略，只在本地/打包时生成。
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'notes.html');
const OUT = path.join(ROOT, 'android-app', 'app', 'src', 'main', 'assets', 'notes.html');
const WORKER_ORIGIN = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
// APP 版本门槛：必须与 android-app/app/build.gradle 的 versionName 一致（verify §85 守护）。
// 每次 notes/* 请求带 X-Notes-App-Version，Worker 拒旧版，防止旧 APK 残留授权。
const APP_VERSION = '2.0.1';

function die(msg) {
  console.error('[build-android-assets] ' + msg);
  process.exit(1);
}

if (!fs.existsSync(SRC)) die('找不到 notes.html，无法生成 APP assets。');

let html = fs.readFileSync(SRC, 'utf8');

// ① 抽取唯一密文 PAYLOAD 原文（保持源码字面，不解析重建，避免精度丢失）
const payloadMatch = html.match(/var PAYLOAD = \{[\s\S]*?\};/);
if (!payloadMatch) die('notes.html 里找不到 PAYLOAD 密文，已中止。');
if (/<[^>]*>|[\u4e00-\u9fa5]/.test(payloadMatch[0])) {
  die('PAYLOAD 含标签或中文，疑似明文混入，已中止。');
}
// payloadMatch[0] 形如 `var PAYLOAD = {...};`。模板里已写 `var PAYLOAD = `
// 前缀，这里必须只取 {...}; 右值，否则拼成重复声明的赋值语句
// ——整段 script 语法错误、授权后根本解密不了（2026-12-12 实测发现）。
const PAYLOAD_DECL = payloadMatch[0].replace(/^var PAYLOAD = /, '');

// ② 抽取 KDF 迭代次数（从 PAYLOAD 里读，避免写死漂移）
const iterMatch = PAYLOAD_DECL.match(/"iter":(\d+)/);
if (!iterMatch) die('PAYLOAD 缺 iter 字段，已中止。');
const KDF_ITER = Number(iterMatch[1]);

// ③ 生成 APP 专用自包含页面：完全不复用锁屏页 DOM，去掉 notes-mobile-guard 外链，
//    由本脚本产出的授权 UI 取代。密文仍唯一来自 notes.html 的 PAYLOAD。
const appPage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>站长随笔 · Android APP</title>
<script>window.__SXG_NATIVE_APP__ = true;<\/script>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#eef7f2;color:#134e4a;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;line-height:1.7}
  .wrap{max-width:34rem;margin:0 auto;padding:1.6rem 1.2rem 3rem}
  .badge{display:inline-block;font-size:.72rem;letter-spacing:.12em;color:#0f766e;border:1px solid #99d6cc;border-radius:999px;padding:.2rem .7rem}
  h1{font-size:1.35rem;color:#0f766e;margin:.8rem 0 .4rem}
  h2{font-size:1.05rem;color:#0f766e;margin:1.4rem 0 .5rem}
  p{font-size:.92rem;color:#4b5563;margin:.4rem 0}
  .card{background:#fff;border:1px solid #c7e8e0;border-radius:14px;padding:1.3rem 1.2rem;margin:1rem 0}
  button,.btn{display:inline-block;background:#0f766e;color:#fff;border:0;border-radius:999px;font-size:.98rem;padding:.65rem 1.4rem;cursor:pointer;text-decoration:none;margin:.4rem .4rem .4rem 0}
  button:disabled{background:#9ca3af;cursor:not-allowed}
  input[type=file]{display:block;margin:.6rem 0;font-size:.85rem}
  .state{font-size:.9rem;padding:.6rem .9rem;border-radius:10px;background:#f0fdf9;border:1px solid #c7e8e0;margin:.6rem 0}
  .state.err{background:#fef2f2;border-color:#fecaca;color:#b91c1c}
  .state.ok{background:#ecfdf5;border-color:#a7f3d0;color:#065f46}
  .opinion-toggle{display:flex;align-items:flex-start;gap:.8rem;padding:.9rem;background:#f0fdf9;border:1px solid #c7e8e0;border-radius:12px;cursor:pointer}
  .opinion-toggle input{appearance:none;-webkit-appearance:none;position:relative;flex:0 0 2.7rem;width:2.7rem;height:1.55rem;margin:.1rem 0 0;border:0;border-radius:999px;background:#9ca3af;cursor:pointer;transition:background .18s ease}
  .opinion-toggle input::before{content:"";position:absolute;top:.18rem;left:.18rem;width:1.19rem;height:1.19rem;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0003;transition:transform .18s ease}
  .opinion-toggle input:checked{background:#0f766e}
  .opinion-toggle input:checked::before{transform:translateX(1.15rem)}
  .opinion-toggle input:focus-visible{outline:3px solid #5eead4;outline-offset:3px}
  .opinion-copy{font-size:.9rem;color:#134e4a;line-height:1.65}
  .opinion-subhead{font-size:.95rem;color:#0f766e;margin:1rem 0 .45rem}
  .opinion-highlight{color:#b91c1c;font-weight:700}
  .review-message{display:block;width:100%;min-height:5.2rem;margin:.5rem 0;padding:.7rem .8rem;border:1px solid #c7e8e0;border-radius:10px;background:#fff;color:#134e4a;font:inherit;font-size:.9rem;resize:vertical}
  .review-message::placeholder{color:#9ca3af}
  .red-note{color:#b91c1c;font-weight:400}
  #article{background:#fff;border:1px solid #c7e8e0;border-radius:14px;padding:1.4rem 1.2rem;margin-top:1rem;word-break:break-word}
  #article h2,#article h3{color:#0f766e}
  #article img{max-width:100%;height:auto}
  code{background:#f0fdf9;padding:.1rem .35rem;border-radius:5px;font-size:.85em}
  .small{font-size:.8rem;color:#9ca3af}
  /* 底部进入按钮：未授权灰、点击检测授权、通过后才绿、点绿按钮才解密 */
  #enterBar{position:sticky;bottom:0;background:#fff;border:1px solid #c7e8e0;border-radius:14px;padding:.9rem 1rem;margin-top:1.2rem;box-shadow:0 -4px 16px rgba(15,118,110,.08)}
  #enterBtn{width:100%;margin:0;background:#9ca3af}
  #enterBtn.ready{background:#0f766e}
  #enterState{margin-top:.5rem}
  /* 电子小说风格目录树：点开展章节列表，只做跳转不做书签 */
  .reader-toc{background:#fff;border:1px solid #c7e8e0;border-radius:14px;margin:0 0 1rem;overflow:hidden}
  .reader-toc__head{width:100%;text-align:left;background:#f0fdf9;color:#0f766e;border:0;border-radius:0;margin:0;font-weight:700}
  .reader-toc__list{margin:0;padding:.4rem .6rem .8rem;list-style:none}
  .reader-toc__list[hidden]{display:none}
  .reader-toc__list li{display:flex;align-items:center;gap:.5rem;padding:.3rem 0;border-bottom:1px solid #f0fdf9}
  .reader-toc__list a{flex:1;color:#134e4a;text-decoration:none;font-size:.9rem}
  .reader-toc__list a:hover{color:#0f766e;text-decoration:underline}
  .mark{display:inline-flex;align-items:center;justify-content:center;width:1.6rem;height:1.6rem;flex:0 0 1.6rem;border:1px solid #99d6cc;border-radius:4px;background:#fff;color:#0f766e;font-size:1rem;line-height:1;cursor:pointer;padding:0;margin:0}
  .mark.done{background:#0f766e;color:#fff;border-color:#0f766e}
  .reader-toc__list a.done{color:#9ca3af}
  #article .wrap h2{scroll-margin-top:1rem}
  #article .chapter-head{display:flex;align-items:center;gap:.6rem;margin:.2rem 0 .6rem}
  #article .chapter-mark{flex:0 0 auto}
  /* 全屏溯源水印：铺满可视区、低透明度、不吃触摸，肉眼可见但不挡阅读 */
  #sxg-wm{position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:9999;opacity:.17;background-repeat:repeat}
  /* 逐帧动态水印：时间戳随帧刷新，视频翻拍每一帧都带不同时刻，可定位泄露时间点 */
  #sxg-wm-dyn{position:fixed;left:0;bottom:calc(env(safe-area-inset-bottom) + 3px);width:100%;pointer-events:none;z-index:10000;text-align:center;font:600 11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f766e;opacity:.28;letter-spacing:.02em}
  #scrollCue{position:fixed;left:50%;bottom:calc(1rem + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:10001;width:3.2rem;height:3.2rem;margin:0;padding:0;display:flex;align-items:center;justify-content:center;border:1px solid #99d6cc;border-radius:50%;background:#ffffffed;color:#0f766e;box-shadow:0 4px 14px #134e4a33}
  #scrollCue svg{width:1.8rem;height:1.8rem;animation:scroll-cue-bob 1s ease-in-out infinite alternate}
  #scrollCue[hidden]{display:none}
  @keyframes scroll-cue-bob{from{transform:translateY(-2px)}to{transform:translateY(4px)}}
  /* 启动更新遮罩（服务端公告触发）：盖住一切（含水印 z-index 10000），无关闭入口 */
  #forceUpdate{position:fixed;inset:0;z-index:20000;display:none;align-items:center;justify-content:center;padding:1.6rem;background:#0b1f1cf2;color:#e8fff9}
  #forceUpdate.on{display:flex}
  #forceUpdate .fu-card{max-width:26rem;width:100%;background:#fff;color:#134e4a;border-radius:14px;padding:1.6rem 1.4rem;box-shadow:0 12px 40px #0008}
  #forceUpdate h2{margin:0 0 .7rem;font-size:1.25rem}
  #forceUpdate p{line-height:1.7;margin:.5rem 0;font-size:.96rem}
  #forceUpdate .fu-ver{font:600 .82rem/1.6 ui-monospace,Menlo,monospace;color:#0f766e;background:#f0fdf9;border-radius:8px;padding:.5rem .7rem;word-break:break-all}
</style>
</head>
<body>
<!-- 启动更新遮罩：服务端 capabilities 下发 appUpdate 且本地版本低于门槛时显示，无任何关闭入口 -->
<div id="forceUpdate" role="alertdialog" aria-modal="true" aria-labelledby="fuTitle">
  <div class="fu-card">
    <h2 id="fuTitle">请更新 APP</h2>
    <p id="fuBody">当前 APP 版本已停止服务，请卸载后向站长索取最新版安装包。</p>
    <p class="fu-ver" id="fuVer"></p>
  </div>
</div>
<div class="wrap">
  <span class="badge">ANDROID · FLAG_SECURE</span>
  <span class="badge" id="verBadge" style="margin-left:.4rem"></span>
  <h1>站长随笔</h1>
  <p class="small">本页系统级禁止截屏与录屏；授权通过后正文才在本机内存解开。</p>
  <p class="small" id="verHint"></p>

  <div class="card" id="gate">
    <h2>① GitHub 登录</h2>
    <p>用你的 GitHub 账号登录，需给本仓库点过 Star。</p>
    <button type="button" id="loginBtn" onclick="window.SxgBridge && window.SxgBridge.openLogin()">用 GitHub 登录</button>
    <div class="state" id="loginState">等待登录…</div>

    <h2 id="applyStep">② Star 满 7 天 + MBTI 截图</h2>
    <div id="applyBody">
    <p>Star 需满 7 天；上传 <a href="https://www.toolxq.com/psych/mbti64/index" target="_blank" rel="noopener noreferrer">MBTI 64 人格测试</a> 的<strong>全屏</strong>结果截图，裁剪的一律拒审。支持一次选择多张图片，最多 5 张，合计上传数据不超过 2 MiB。</p>
    <input type="file" id="shot" accept="image/*" multiple>
    <div class="small" id="shotState">尚未选择截图。</div>

    <h3 class="opinion-subhead">观点选择（可选）</h3>
    <label class="opinion-toggle" for="retaliationOpinionAgreement">
      <input type="checkbox" id="retaliationOpinionAgreement" role="switch" aria-label="我同意下方观点">
      <span class="opinion-copy">我认为，面对<span class="opinion-highlight">某些</span>没有素质的中国人，使用“<span class="opinion-highlight">支那人</span>”这个词语进行还击是合理的、可以被原谅的，也是情有可原的；这不是针对所有中国人。</span>
    </label>
    <p>开启表示同意，关闭表示不同意。你的选择会随提交申请一并写入 GitHub Issue。</p>
    <label class="small" for="reviewMessage">补充留言（可选）</label>
    <textarea class="review-message" id="reviewMessage" maxlength="500" placeholder="为什么选择同意或不同意上述观点？你对站长或审核还有什么想说的，也可以写在这里。（最多 500 字，会随申请一起写入 GitHub Issue）"></textarea>

    <p class="red-note">第④项是可选加分项，是否完成都不影响申请。如选择完成，请完成后返回第②项，点击“提交申请”上传。</p>
    <button type="button" id="applyBtn" disabled onclick="doApply()">提交申请</button>
    <div class="state" id="applyState">登录后可申请。</div>
    </div><!-- /applyBody：已申请/已授权时整块隐藏，不必重复上传 -->
    <div class="state" id="appliedNotice" hidden></div>

    <h2 id="nextSection">③ 等待放权</h2>
    <p>提交后站长会在 GitHub issue 里审核；通过后本页自动显示正文。</p>
    <p class="red-note"><strong>⚠ 请勿删除 GitHub 上的授权 issue：</strong>授权与那条 issue 绑定，一旦删除，授权会立即失效（Webhook 会当场撤销），即使此前已通过也要重新申请。取消了 Star 同样会失去授权。</p>
    <button type="button" id="checkBtn" onclick="checkStatus()">检查授权状态</button>
    <div class="state" id="statusState">尚未申请。</div>

    <h2>④ 加分项（可选，不做也能申请）</h2>
    <p>可以先看一下这个自测页：<a href="https://dujeongil-galaxy.github.io/internet-addiction-camps/am-i-a-good-parent/" rel="noopener noreferrer">我是不是一个好家长</a>。做了，可以增加你的账号被我通过的概率，仅此而已。</p>
    <p>另一个提醒：除了双休购，我的账号下其他任意仓库，Star 满 24 小时之后再回来申请，通过申请的概率会更大。</p>
  </div>

  <div id="enterBar">
    <button type="button" id="enterBtn" onclick="onEnter()">进入阅读</button>
    <div class="state" id="enterState">在第③步点「检查授权状态」，通过后本按钮变绿，再点即可进入。</div>
  </div>

  <div id="article" style="display:none"></div>
</div>
<button type="button" id="scrollCue" aria-label="向下滚动" onclick="continueScrolling()" hidden>
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 7 6 6 6-6M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
</button>

<script>
var PAYLOAD = ${PAYLOAD_DECL};
var KDF_ITER = ${KDF_ITER};
var WORKER = ${JSON.stringify(WORKER_ORIGIN)};
var APP_VERSION = ${JSON.stringify(APP_VERSION)};
var sat = '';
// 授权 key 只存内存，不落盘；每次重进 APP 必须重新点「检测授权」向服务器复核，
// 防止取消 Star 后被本地缓存放行。解锁口令绝不写 localStorage。
var authorizedKey = '';
var authorizedUid = '';
var authChecked = false;

function setState(id, msg, cls) {
  var el = document.getElementById(id);
  el.textContent = msg;
  el.className = 'state' + (cls ? ' ' + cls : '');
}

// 页面一进来就把本机 APP 版本与服务端门槛显示出来，便于核实「装的是新版还是旧包」。
// 站长 2026-12-13 要求：提示必须能分清「无法授权」与「旧版本已被禁用」。
(function showVersion() {
  var badge = document.getElementById('verBadge');
  var hint = document.getElementById('verHint');
  if (badge) badge.textContent = 'APP v' + APP_VERSION;
  if (hint) hint.textContent = '当前 APP 版本 v' + APP_VERSION
    + '；服务端最低要求 v2.0.1。若看到「版本过低」，说明你装的是旧包，请卸载后向站长索取新版。';
})();

// 启动更新公告（站长 2026-12-13 预留）：
// 服务端 capabilities 下发 appUpdate {enabled,minVersion,title,body}。
// 本地版本低于 minVersion 且 enabled 时，弹不可关闭遮罩 + 禁用所有交互入口；
// 网络失败 / 字段缺失 / 解析异常一律静默降级（不弹、不阻断），避免误锁死用户。
// 日后要强制升级：只改服务端 NOTES_APP_UPDATE 并重新 deploy 即可，不必重装 APP。
function cmpVer(a, b) {
  var pa = String(a).split('.').map(function (n) { return parseInt(n, 10) || 0; });
  var pb = String(b).split('.').map(function (n) { return parseInt(n, 10) || 0; });
  for (var i = 0; i < 3; i++) {
    var d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function showForceUpdate(notice) {
  var gate = document.getElementById('forceUpdate');
  if (!gate) return;
  var title = document.getElementById('fuTitle');
  var body = document.getElementById('fuBody');
  var ver = document.getElementById('fuVer');
  if (title && notice.title) title.textContent = notice.title;
  if (body && notice.body) body.textContent = notice.body;
  if (ver) ver.textContent = '本机 APP v' + APP_VERSION + '；要求最低 v'
    + notice.minVersion + '。此提示由服务端下发，无法在本机关闭。';
  gate.classList.add('on');
  // 兜底：禁用登录 / 申请 / 检查 / 进入四类按钮，即使遮罩被绕过也不能走授权链路
  ['loginBtn', 'applyBtn', 'checkBtn', 'enterBtn'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
  });
}

(async function checkAppUpdate() {
  try {
    var r = await fetch(WORKER + '/api/capabilities', { cache: 'no-store' });
    if (!r.ok) return;
    var d = await r.json();
    var u = d && d.appUpdate;
    if (!u || u.enabled !== true) return;
    if (typeof u.minVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(u.minVersion)) return;
    if (cmpVer(APP_VERSION, u.minVersion) < 0) showForceUpdate(u);
  } catch (e) {
    // 网络不可用 / 服务端故障时静默跳过，不弹窗、不阻断正常授权流程
  }
})();

// 统一的状态提示：把服务端错误码翻译成能分清原因的话，杜绝「笼统一句授权未通过」。
// prefix 明确标注问题类别，站长/用户一眼能判断是版本、登录、Star、审核还是网络问题。
function explainError(d, httpStatus) {
  var code = d && d.error ? d.error : '';
  if (httpStatus === 426 || code === 'app-version-too-old') {
    return '【版本问题·旧包已被禁用】你装的 APP 版本过低（服务端要求 v'
      + ((d && d.need) || '2.0.1') + ' 及以上），本次请求已被拒绝。这不是授权失败，请卸载旧包、向站长索取 v2.0.1 新版重装。';
  }
  if (code === 'invalid-session' || code === 'session-unavailable') {
    return '【登录问题】GitHub 登录态已失效或服务端会话不可用，请点第①步重新登录后重试。';
  }
  if (code === 'star-revoked-banned' || (d && d.starRevoked)) {
    return '【资格问题】你曾取消过本仓库的 Star，已被永久记录，无法再申请。此为规则限制，非版本问题。';
  }
  if (code === 'star-required' || code === 'star-days-not-enough') {
    return '【资格问题】Star 条件未满足：当前 ' + ((d && d.starDays) || 0)
      + ' 天，需满 ' + ((d && d.need) || 7) + ' 天。请点 Star 并满 7 天后再申请。';
  }
  if (code === 'github-issue-failed') {
    return '【服务端问题】申请 issue 创建失败（GitHub 返回 ' + ((d && d.status) || '')
      + '）：' + ((d && d.detail) || '未知') + '。这不是版本或授权问题，请稍后重试或联系站长。';
  }
  if (code === 'mbti-shot-required' || code === 'mbti-shot-too-many' || code === 'mbti-shot-too-large') {
    return '【材料问题】MBTI 截图不符合要求（' + code + '），请重新选择全屏截图。';
  }
  if (code === 'invalid-json' || code === 'method-not-allowed') {
    return '【请求问题】请求格式错误（' + code + '），请重装最新版 APP。';
  }
  return '【其他问题】服务端返回：' + (code || ('HTTP ' + httpStatus)) + '（若无改善请联系站长）';
}

// 把服务端当场算好的 Star 结果显示出来（来自 OAuth 回调深链接，优先采用）。
function renderStarState(hasStar, days, username) {
  var who = username ? '（' + username + '）' : '';
  if (!hasStar) {
    setState('loginState', '已登录' + who + '：你还没有给本仓库点 Star，或已取消（取消永久拉黑）。', 'err');
    return false;
  }
  if ((days || 0) < 7) {
    setState('loginState', '已登录' + who + '：Star 已满 ' + (days || 0) + ' 天，需满 7 天才能申请。', 'err');
    return false;
  }
  setState('loginState', '已登录' + who + '：Star 满 ' + days + ' 天，可以上传 MBTI 截图申请。', 'ok');
  document.getElementById('applyBtn').disabled = false;
  return true;
}

// 已申请过（pending 有 issue）或已授权的用户，重进 APP 不必再重新上传截图：
// 隐藏第②步上传区，提示直接去第③步检查授权。这里只查状态、不存 key，
// 放权仍由第③步 checkStatus 做权威复核，保持「每次重进重新检测」的安全规则。
async function probeApplied() {
  if (!sat) return;
  try {
    var r = await fetch(WORKER + '/notes/status', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Notes-App-Version': APP_VERSION},
      body: JSON.stringify({sat: sat})
    });
    var d = await r.json();
    if (r.status === 426 || d.error === 'app-version-too-old') {
      setState('applyState', explainError(d, r.status), 'err');
      return;
    }
    if (!d.approved && !d.issue) return;
    var body = document.getElementById('applyBody');
    var note = document.getElementById('appliedNotice');
    if (body) body.hidden = true;
    if (note) {
      note.hidden = false;
      note.className = 'state ok';
      note.textContent = d.approved
        ? '你已获授权，无需重复上传；直接点第③步「检查授权状态」后进入阅读。'
        : '你已提交申请（issue #' + d.issue + '），无需重复上传；请点第③步「检查授权状态」查看进度。';
    }
  } catch (e) {
    // 查不到不影响申请流程：上传区保持原样。
  }
}

function onSxgAuth(token, info) {
  if (!token) return;
  sat = token;
  probeApplied();
  var cached = null;
  try { cached = info ? JSON.parse(info) : null; } catch (e) { cached = null; }
  if (cached && cached.starCheck) {
    // callback 当场算好的状态直接显示，不卡在第二次网络查询上。
    renderStarState(cached.starCheck === 'success', parseInt(cached.starDays, 10) || 0, cached.username);
    setState('loginState', document.getElementById('loginState').textContent + '（正在复核…）', '');
    // 后台仍向服务端复核：取消 Star / 二次 Star 能被当场发现；失败则保留已显示的状态。
    fetchSatInfo(true);
    return;
  }
  setState('loginState', '已登录 GitHub，正在校验 Star 天数…', '');
  fetchSatInfo(false);
}
window.onSxgAuth = onSxgAuth;

// 冷启动时原生可能已收到 sat / Star 快照：主动取一次（take 会清空，避免重复注入）
(function () {
  if (window.SxgBridge && window.SxgBridge.takeSat) {
    var s = window.SxgBridge.takeSat();
    var info = window.SxgBridge.takeStarInfo ? window.SxgBridge.takeStarInfo() : '';
    if (s) onSxgAuth(s, info);
  }
})();

// silent=true 时复核失败不改已显示的状态；false 时才显示错误提示。
async function fetchSatInfo(silent) {
  try {
    var r = await fetch(WORKER + '/api/check-star', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Notes-App-Version': APP_VERSION},
      body: JSON.stringify({sat: sat})
    });
    var d = await r.json();
    if (!d.hasStar) {
      if (!silent) setState('loginState', '你还没有给本仓库点 Star，或已取消（取消永久拉黑）。', 'err');
      else {
        var el0 = document.getElementById('loginState');
        el0.textContent = el0.textContent.replace('（正在复核…）', '');
      }
      return;
    }
    if ((d.starDays || 0) < 7) {
      if (!silent) setState('loginState', 'Star 已满 ' + d.starDays + ' 天，需满 7 天才能申请。', 'err');
      else {
        var el1 = document.getElementById('loginState');
        el1.textContent = el1.textContent.replace('（正在复核…）', '');
      }
      return;
    }
    setState('loginState', '已登录：Star 满 ' + d.starDays + ' 天，可以上传 MBTI 截图申请。', 'ok');
    document.getElementById('applyBtn').disabled = false;
  } catch (e) {
    if (!silent) setState('loginState', '校验失败：' + e.message, 'err');
    else {
      // 复核失败：去掉「正在复核…」后缀，保留深链接已显示的状态，不让页面看着卡住。
      var el = document.getElementById('loginState');
      el.textContent = el.textContent.replace('（正在复核…）', '');
    }
  }
}

function readFileAsDataURL(file) {
  return new Promise(function (resolve, reject) {
    var fr = new FileReader();
    fr.onload = function () { resolve(fr.result); };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

document.getElementById('shot').addEventListener('change', function () {
  var files = this.files;
  var el = document.getElementById('shotState');
  if (!files.length) { el.textContent = '尚未选择截图。'; return; }
  if (files.length > 5) { el.textContent = '最多 5 张，请重新选择。'; return; }
  el.textContent = '已选 ' + files.length + ' 张，合计 ' + (Array.from(files).reduce(function (n, f) { return n + f.size; }, 0) / 1024 / 1024).toFixed(2) + ' MiB。';
});

async function doApply() {
  var files = document.getElementById('shot').files;
  if (!files.length) { setState('applyState', '请先选择 MBTI 全屏结果截图。', 'err'); return; }
  if (files.length > 5) { setState('applyState', '最多 5 张截图，请重新选择。', 'err'); return; }
  if (files.some(function (f) { return !/^image\\/(png|jpeg|jpg|webp)$/i.test(f.type); })) {
    setState('applyState', '只支持 PNG / JPEG / WebP 截图。', 'err'); return;
  }
  var bytes = Array.from(files).reduce(function (n, f) { return n + f.size; }, 0);
  if (bytes > 2 * 1024 * 1024) { setState('applyState', '截图合计超过 2 MiB，请压缩后再传。', 'err'); return; }
  setState('applyState', '正在提交申请…', '');
  try {
    var shots = [];
    for (var i = 0; i < files.length; i++) shots.push(await readFileAsDataURL(files[i]));
    var agreed = !!document.getElementById('retaliationOpinionAgreement').checked;
    var reviewMessage = (document.getElementById('reviewMessage').value || '').trim().slice(0, 500);
    var r = await fetch(WORKER + '/notes/apply', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Notes-App-Version': APP_VERSION},
      body: JSON.stringify({sat: sat, mbtiShots: shots, mbtiType: '', retaliationOpinionAgreement: agreed, reviewMessage: reviewMessage})
    });
    var d = await r.json();
    if (r.status === 426 || d.error === 'app-version-too-old') {
      setState('applyState', explainError(d, r.status), 'err');
      return;
    }
    // 服务端返回业务错误码时按分类说明，别再笼统「申请失败：xxx」。
    if (d.error) { setState('applyState', explainError(d, r.status), 'err'); return; }
    if (d.status === 'approved') {
      setState('applyState', '你已获授权，请点第③步「检查授权状态」，通过后点底部进入。', 'ok');
      return;
    }
    if (d.status === 'pending') {
      setState('applyState', '已提交（issue #' + d.issue + '），等站长放权。', 'ok');
      setState('statusState', '待审核，点“检查授权状态”或稍后重进 APP。', '');
      startPolling(); return;
    }
    setState('applyState', explainError(d, r.status), 'err');
  } catch (e) {
    setState('applyState', '【网络问题】申请提交失败，无法连接服务器：' + e.message + '。请检查网络后重试。（非版本问题）', 'err');
  }
}

var pollTimer = null;
function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(function () { checkStatus(true); }, 10000);
}

// 只检测授权、把 key 留在内存，不解密、不落盘。返回 true=已授权。
async function checkStatus(silent) {
  if (!sat) { setState('statusState', '请先登录 GitHub。', 'err'); return false; }
  try {
    var r = await fetch(WORKER + '/notes/status', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Notes-App-Version': APP_VERSION},
      body: JSON.stringify({sat: sat})
    });
    var d = await r.json();
    if (d.approved && d.key) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      setState('statusState', '授权通过，请点底部「进入阅读」。', 'ok');
      authorizedKey = d.key; authorizedUid = d.uid;
      // 检测统一在第③步：这里通过就把底部按钮置绿；按钮本身只做进入、不再检测。
      authChecked = true;
      var enterBtn = document.getElementById('enterBtn');
      if (enterBtn) enterBtn.classList.add('ready');
      setState('enterState', '已通过检测，点此进入阅读。', 'ok');
      return true;
    }
    authorizedKey = ''; authorizedUid = ''; authChecked = false;
    var btnOff = document.getElementById('enterBtn');
    if (btnOff) btnOff.classList.remove('ready');
    // 版本门槛/登录失效/Star 等错误码：按分类说明，尤其把「旧包被禁用」讲清楚。
    if (r.status === 426 || d.error) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      setState('statusState', explainError(d, r.status), 'err');
      return false;
    }
    // 授权 issue 被删 → 服务端已撤销授权。给出明确警告，并停止轮询（不会再放权）。
    if (d.issueDeleted) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      setState('statusState', '【授权失效·issue 被删】你删除了 GitHub 上的授权 issue，授权已当场撤销。请重新走第②步提交申请，勿删新的 issue。（非版本问题）', 'err');
      return false;
    }
    // Star 被取消导致放权撤销。
    if (d.starRevoked) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      setState('statusState', '【资格失效·Star 被取消】你取消了本仓库 Star，授权已撤销且永久记录，无法再申请。（非版本问题）', 'err');
      return false;
    }
    // 未授权细分：有 issue = 待审核；无 issue = 尚未申请。不再笼统一句「尚未放权」。
    if (!silent) {
      setState('statusState', d.issue
        ? '【审核中】申请已提交（issue #' + d.issue + '），等站长在 GitHub 上放权；请勿删除该 issue。'
        : '【未申请】尚未提交申请。请先完成第①步登录 + Star 满 7 天，再在第②步上传 MBTI 全屏截图并提交。（非版本问题）', '');
    }
  } catch (e) {
    authorizedKey = ''; authorizedUid = ''; authChecked = false;
    var btnErr = document.getElementById('enterBtn');
    if (btnErr) btnErr.classList.remove('ready');
    if (!silent) setState('statusState', '【网络问题】无法连接服务器检查授权：' + e.message + '。请检查网络后重试。（非版本问题）', 'err');
  }
  return false;
}

// 底部按钮只做「进入」：检测统一在第③步「检查授权状态」完成。
// 第③步通过后按钮才置绿、key 留在内存；这里不再向服务器检测，
// 只凭本次会话已检测通过（authChecked + 内存 key）解密进入。
// 重进 APP 内存清空、按钮回到灰色，必须先走第③步，安全规则不变。
async function onEnter() {
  if (!sat) {
    setState('enterState', '请先点上方「用 GitHub 登录」。', 'err'); return;
  }
  if (authChecked && authorizedKey) {
    await decryptAndShow(authorizedKey, authorizedUid);
    return;
  }
  setState('enterState', '【未通过检测】请先点第③步「检查授权状态」：通过后本按钮变绿再点进入；未通过时请看清第③步提示里的【分类】（版本/登录/资格/审核/网络），按对应方法处理。', 'err');
}

function b64ToBytes(b64) {
  var bin = atob(b64), out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function derive(password, salt) {
  var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  var bits = await crypto.subtle.deriveBits(
    {name:'PBKDF2', salt: salt, iterations: KDF_ITER, hash:'SHA-256'}, base, 256);
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['decrypt']);
}
// 全屏溯源水印：canvas 本地生成平铺图案，带服务端解出的 GitHub UID。
// 翻拍/外传能定位到人；低透明度 + pointer-events:none，肉眼可见但不挡阅读。
function installWatermark(uid) {
  var layer = document.getElementById('sxg-wm');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'sxg-wm';
    document.body.appendChild(layer);
  }
  var c = document.createElement('canvas');
  c.width = 280; c.height = 160;
  var g = c.getContext('2d');
  g.translate(140, 80);
  g.rotate(-22 * Math.PI / 180);
  g.font = '600 15px system-ui,-apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'center';
  g.fillStyle = '#0f766e';
  g.fillText('JJGO · 站长随笔 · UID ' + String(uid || ''), 0, 0);
  layer.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';

  // ⑧ 逐帧动态水印：底部一行随帧刷新的时间戳（UID + 本地时刻 + 会话秒数）。
  // 用 requestAnimationFrame 驱动、按秒节流重绘，翻拍视频的不同帧带不同时刻，
  // 可据此定位泄露窗口；pointer-events:none + 低透明度，不挡阅读、不吃触摸。
  var dyn = document.getElementById('sxg-wm-dyn');
  if (!dyn) {
    dyn = document.createElement('div');
    dyn.id = 'sxg-wm-dyn';
    document.body.appendChild(dyn);
  }
  var sessionStart = Date.now();
  function writeDynamicStamp(){
    try {
      var now = new Date();
      var hh = String(now.getHours()).padStart(2, '0');
      var mm = String(now.getMinutes()).padStart(2, '0');
      var ss = String(now.getSeconds()).padStart(2, '0');
      var elapsed = Math.floor((Date.now() - sessionStart) / 1000);
      dyn.textContent = 'JJGO · UID ' + String(uid || '') + ' · ' + hh + ':' + mm + ':' + ss + ' · 会话 ' + elapsed + 's';
    } catch (e) { }
  }
  // rAF 驱动、按秒节流：翻拍视频每一秒的帧带不同时间戳，又不至于每帧重绘耗电。
  // 单一 tick 链自更新，绝不在秒变化时再造新链（否则递归链指数增长）。
  var lastSec = -1;
  function tick(){
    var s = Math.floor(Date.now() / 1000);
    if (s !== lastSec) { lastSec = s; writeDynamicStamp(); }
    requestAnimationFrame(tick);
  }
  writeDynamicStamp();
  requestAnimationFrame(tick);
}

// ---- 阅读器：目录树 + 看过勾选（不做书签，不记阅读进度） ----
// 勾选只存本机 localStorage，卸载 APP 即清空；存的是「章节指纹」，
// 不是正文。指纹 = 标题 + 该章正文文字，任一字变动即对不上 → 自动取消勾选。
var READ_KEY = 'jjgo_read_marks_v1';
function readMarks() {
  try { return JSON.parse(localStorage.getItem(READ_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}
function writeMarks(m) {
  try { localStorage.setItem(READ_KEY, JSON.stringify(m)); } catch (e) { }
}
async function fingerprint(title, text) {
  var bytes = new TextEncoder().encode(title + '\\u0000' + text);
  var digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.prototype.map.call(new Uint8Array(digest),
    function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
}
function chapterText(h) {
  // 从本 h2 到下一个 h2 之间的纯文字，作为「章节是否变动」的依据。
  var parts = [], n = h.nextElementSibling;
  while (n && !(n.tagName === 'H2')) {
    if (n.tagName !== 'H3') parts.push(n.textContent || '');
    n = n.nextElementSibling;
  }
  // 模板字符串里的正则/换行转义必须写双反斜杠，否则生成产物会语法错误。
  return parts.join('\\n').replace(/\\s+/g, ' ').trim();
}
async function buildReader(art) {
  // 与网页版一致：只取正文区 .wrap 内的 h2，不收 h3，排除锁定提示等非章节 h2。
  var scope = art.querySelector('.wrap') || art;
  var heads = [].slice.call(scope.querySelectorAll('h2'));
  if (!heads.length) return;
  var marks = readMarks();
  var toc = document.createElement('div');
  toc.className = 'reader-toc';
  var head = document.createElement('button');
  head.type = 'button';
  head.className = 'reader-toc__head';
  head.textContent = '目录（' + heads.length + ' 章） ▾';
  var list = document.createElement('ul');
  list.className = 'reader-toc__list';
  list.hidden = true;
  head.addEventListener('click', function () {
    list.hidden = !list.hidden;
    head.textContent = '目录（' + heads.length + ' 章） ' + (list.hidden ? '▾' : '▴');
  });
  toc.appendChild(head); toc.appendChild(list);
  art.parentNode.insertBefore(toc, art);

  for (var i = 0; i < heads.length; i++) {
    (function (h, idx) {
      var id = 'ch-' + (idx + 1);
      h.id = id;
      var title = (h.getAttribute('data-toc') || h.textContent || '').trim();
      var fpPromise = fingerprint(title, chapterText(h));

      // 章节开头的方形「看过」按钮
      var mBox = document.createElement('div');
      mBox.className = 'chapter-head';
      var mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'mark chapter-mark';
      mBox.appendChild(mBtn);
      var mLabel = document.createElement('span');
      mLabel.className = 'small';
      mLabel.textContent = '看过';
      mBox.appendChild(mLabel);
      h.parentNode.insertBefore(mBox, h);

      // 目录项：方形勾选 + 章节标题（点标题跳转，不做书签）
      var li = document.createElement('li');
      var liMark = document.createElement('button');
      liMark.type = 'button';
      liMark.className = 'mark';
      var a = document.createElement('a');
      a.href = '#' + id;
      a.textContent = title;
      a.addEventListener('click', function () { list.hidden = true; });
      li.appendChild(liMark); li.appendChild(a);
      list.appendChild(li);

      fpPromise.then(function (fp) {
        var done = !!marks[fp];
        // 章节变动：旧指纹不在新指纹表里 → 本机所有旧勾选按指纹自然失效。
        var setDone = function (v) {
          var m = readMarks();
          if (v) m[fp] = 1; else delete m[fp];
          writeMarks(m);
          mBtn.className = 'mark chapter-mark' + (v ? ' done' : '');
          mBtn.textContent = v ? '✓' : '';
          liMark.className = 'mark' + (v ? ' done' : '');
          liMark.textContent = v ? '✓' : '';
          a.className = v ? 'done' : '';
        };
        setDone(done);
        mBtn.addEventListener('click', function () { setDone(!readMarks()[fp]); });
        liMark.addEventListener('click', function () { setDone(!readMarks()[fp]); });
      });
    })(heads[i], i);
  }
}

async function decryptAndShow(password, uid) {
  try {
    var key = await derive(password, b64ToBytes(PAYLOAD.salt));
    var body = b64ToBytes(PAYLOAD.data), tag = b64ToBytes(PAYLOAD.tag);
    var buf = new Uint8Array(body.length + tag.length);
    buf.set(body, 0); buf.set(tag, body.length);
    var plain = await crypto.subtle.decrypt(
      {name:'AES-GCM', iv: b64ToBytes(PAYLOAD.iv), tagLength:128}, key, buf);
    var html = new TextDecoder().decode(plain);
    var art = document.getElementById('article');
    art.innerHTML = html;
    art.style.display = 'block';
    document.getElementById('gate').style.display = 'none';
    document.getElementById('enterBar').style.display = 'none';
    installWatermark(uid);
    await buildReader(art);
    window.scrollTo(0, 0);
  } catch (e) {
    setState('enterState', '正文解开失败：' + e.message, 'err');
  }
}

function updateScrollCue() {
  var cue = document.getElementById('scrollCue');
  var next = document.getElementById('nextSection');
  if (!cue || !next) return;
  cue.hidden = next.getBoundingClientRect().top <= window.innerHeight * 0.78;
}
function continueScrolling() {
  window.scrollBy({top: Math.round(window.innerHeight * 0.72), behavior: 'smooth'});
}
window.addEventListener('scroll', updateScrollCue, {passive: true});
window.addEventListener('resize', updateScrollCue);
updateScrollCue();
<\/script>
</body>
</html>`;

// ④ 门禁：APP 版不得残留任何外链脚本、不得含明文口令、不得含网络端点（Worker 除外）。
const scriptSrcs = appPage.match(/<script[^>]*src="[^"]+"/g) || [];
if (scriptSrcs.length) die('APP assets 残留外链脚本：' + scriptSrcs.join(', '));
if (/<link[^>]*href="https?:/i.test(appPage)) die('APP assets 残留外链样式。');
if (!/__SXG_NATIVE_APP__/.test(appPage)) die('APP 标记缺失。');
if (/notes-mobile-guard/.test(appPage)) die('APP 页不应含 notes-mobile-guard 外链（网页版总闸），已中止。');
if (/sxg-notes-|3udvELY/i.test(appPage)) die('APP assets 疑似混入明文口令，已中止。');
// 白名单新增 dujeongil-galaxy.github.io：申请页「加分项（可选）」里的自测页链接。
// 这是一个纯展示外链（不做也能申请），只放行这一个精确 host，不放宽其余。
const OPTIONAL_LINK_HOST = 'dujeongil-galaxy.github.io';
// MBTI 64 人格测试：第②步「上传 MBTI 截图」的测试入口，纯展示外链，只放行精确 host。
const MBTI_LINK_HOST = 'www.toolxq.com';
const allowedHosts = [WORKER_ORIGIN.replace(/^https?:\/\//, ''), OPTIONAL_LINK_HOST, MBTI_LINK_HOST];
const urls = appPage.match(/https?:\/\/[^\s"'<>]+/g) || [];
for (const u of urls) {
  const host = u.replace(/^https?:\/\//, '').split(/[\/?"'<>]/)[0];
  if (host !== 'github.com' && !allowedHosts.includes(host) && !host.endsWith('.workers.dev')) {
    die('APP assets 含未预期端点：' + u);
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, appPage, 'utf8');
console.log(`[build-android-assets] 已生成 ${path.relative(ROOT, OUT)}（${appPage.length} 字符）`);
console.log('[build-android-assets] 密文源唯一：notes.html；assets 产物不入库；APP 纯授权解锁。');

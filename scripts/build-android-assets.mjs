/* ==========================================================================
   Android APP 内置随笔构建脚本
   --------------------------------------------------------------------------
   用途：从仓库唯一的密文源 notes.html 生成 APP 自包含 assets/notes.html。
   这样 git 里始终只有一份密文（notes.html），APP assets 产物不入库，
   避免「两份密文不同步」的老坑，也不扩大明文/密文泄露面。

   用法：
     node scripts/build-android-assets.mjs

   产物：
     android-app/app/src/main/assets/notes.html   （自包含：内联 shield、去外链）
   产物被 .gitignore 忽略，只在本地/打包时生成。
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'notes.html');
const OUT = path.join(ROOT, 'android-app', 'app', 'src', 'main', 'assets', 'notes.html');
const SHIELD_CSS = path.join(ROOT, 'notes-shield.css');
const SHIELD_JS = path.join(ROOT, 'notes-shield.js');

function die(msg) {
  console.error('[build-android-assets] ' + msg);
  process.exit(1);
}

if (!fs.existsSync(SRC)) die('找不到 notes.html，无法生成 APP assets。');

let html = fs.readFileSync(SRC, 'utf8');

// ① 必须有完整的 PAYLOAD 密文，否则拒绝生成空壳
const payloadMatch = html.match(/var PAYLOAD = \{[\s\S]*?\};/);
if (!payloadMatch) die('notes.html 里找不到 PAYLOAD 密文，已中止。');
if (/<[^>]*>|[\u4e00-\u9fa5]/.test(payloadMatch[0])) {
  die('PAYLOAD 含标签或中文，疑似明文混入，已中止。');
}

// ② 去掉所有外部 JS/CSS 引用（APP 离线自包含，不外链、不发网络请求）
const externalPatterns = [
  /<script[^>]*src="\.\/ua-guard\.js[^"]*"[^>]*><\/script>/gi,
  /<script[^>]*src="\.\/top-button\.js[^"]*"[^>]*><\/script>/gi,
  /<script[^>]*src="\.\/ai-link\.js[^"]*"[^>]*><\/script>/gi,
  /<script[^>]*src="\.\/notes-mobile-guard\.js[^"]*"[^>]*><\/script>/gi,
  /<link[^>]*href="\.\/[^"]+\.css[^"]*"[^>]*>/gi,
];
for (const re of externalPatterns) html = html.replace(re, '');

// ③ 内联 shield CSS / JS（解锁后 document.write 换页要靠它们重建防护）
const css = fs.existsSync(SHIELD_CSS) ? fs.readFileSync(SHIELD_CSS, 'utf8') : '';
const js = fs.existsSync(SHIELD_JS) ? fs.readFileSync(SHIELD_JS, 'utf8') : '';
if (!css || !js) die('notes-shield.css / notes-shield.js 缺失，已中止。');

// 页面锁屏态的样式：把 shield CSS 直接塞进 head（APP 内无外链）
html = html.replace(/<\/head>/i, `<style id="sxgShieldCss">\n${css}\n</style></head>`);

// 解密后注入改用内联脚本，去掉 ./notes-shield.*?v= 外链
html = html.replace(
  "var shieldCss = '<link rel=\"stylesheet\" href=\"./notes-shield.css?v=1\">';",
  "var shieldCss = '<style id=\"sxgShieldCssInline\">' + window.__SXG_SHIELD_CSS__ + '</style>';"
);
html = html.replace(
  "var shieldJs = '<script>document.body.setAttribute(\"data-sxg-notes-unlocked\",\"1\");<\\/script>'\n          + '<script src=\"./notes-shield.js?v=2\"><\\/script>';",
  "var shieldJs = '<script>document.body.setAttribute(\"data-sxg-notes-unlocked\",\"1\");<\\/script>'\n          + '<script>window.__SXG_SHIELD_JS_RUN__=true; ' + window.__SXG_SHIELD_JS__ + '<\\/script>';"
);

// 注入标记：APP 环境；并把 shield 源码以 JSON 字符串形式安全地提供给解密后脚本使用
const esc = (s) => JSON.stringify(s).replace(/<\//g, '<\\/');
const inlineVars = '<script>'
  + 'window.__SXG_NATIVE_APP__=true;'
  + 'window.__SXG_SHIELD_CSS__=' + esc(css) + ';'
  + 'window.__SXG_SHIELD_JS__=' + esc(js) + ';'
  + '<\/script>';
html = html.replace(/<head[^>]*>/i, (m) => m + inlineVars);

// ④ 门禁：APP 版不得残留任何外链脚本，也不得含网络端点
const leftovers = html.match(/<script[^>]*src="[^"]+"/g) || [];
if (leftovers.length) die('APP assets 仍残留外链脚本：' + leftovers.join(', '));
if (/https?:\/\//.test(html.replace(/https?:\/\/github\.com\/dujeongil-galaxy\/shuangxiugou/g, ''))) {
  // 仅允许页面里既有的一条 GitHub 仓库署名链接；其余网络端点一律拒绝
  die('APP assets 含未预期的 http(s) 端点，已中止。');
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log(`[build-android-assets] 已生成 ${path.relative(ROOT, OUT)}（${html.length} 字符）`);
console.log('[build-android-assets] 密文源唯一：notes.html；assets 产物不入库。');

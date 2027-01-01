// 首页 App 下载横条验证（home-app-download-bar.js）。
//
// 站长 2026-12-30 要求：三 tab 下方、搜索框上方插入 App 下载横条，
//   文案「手机查企业更方便，下载双休购企业数据App（仅限Android，鸿蒙未经过测试）」；
//   两枚按钮「百度网盘下载」「夸克网盘下载」新窗口打开，指向指定网盘链接与提取码；
//   百度云二维码严格参照夸克分享弹窗样式，必须保留百度云彩色 Logo，不能只是黑白码。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const zlib = require('zlib');

// 零依赖 PNG 读取（CI 只装 jsdom，不额外引入 pngjs）
function readPng(file) {
  const buf = fs.readFileSync(file);
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not PNG: ' + file);
  let o = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.slice(o + 4, o + 8).toString('ascii');
    const chunk = buf.slice(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]; colorType = chunk[9];
    } else if (type === 'IDAT') idat.push(chunk);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (bitDepth !== 8 || colorType !== 6) throw new Error('expect 8-bit RGBA PNG: ' + file);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4, stride = width * bpp;
  const data = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.slice(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const prev = y > 0 ? data.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? data[y * stride + x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      data[y * stride + x] = v & 0xff;
    }
  }
  return { width, height, data };
}

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

const COPY = '手机查企业更方便，下载双休购企业数据App（仅限Android，鸿蒙未经过测试）';
const BAIDU = 'https://pan.baidu.com/s/122sY_cV0IPNhnXmk_bgNhw';
const QUARK = 'https://pan.quark.cn/s/2b28e5c93b11';

function makeDom(patchJs) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="root">
      <div class="max-w-6xl mx-auto px-4 flex items-center justify-between">
        <div class="flex gap-1 sm:gap-4 py-2">
          <button><svg class="lucide lucide-compass"></svg><span>企业真假双休档案</span><span>197</span></button>
        </div>
      </div>
      <main class="max-w-6xl mx-auto px-4 py-8 flex-1 w-full space-y-6">
        <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div class="relative"><input type="text" placeholder="消费前，先了解这个品牌是否双休；用订单（消费力），反向考核企业"></div>
        </div>
      </main>
    </div>
  </body></html>`, { runScripts: 'outside-only' });
  dom.window.eval(patchJs);
  return dom;
}

function coloredPixels(png) {
  // 中心 30% 区域内彩色像素数（饱和度 > 60），用于确认中心 Logo 非黑白
  let n = 0;
  const x0 = Math.round(png.width * 0.35), x1 = Math.round(png.width * 0.65);
  const y0 = Math.round(png.height * 0.35), y1 = Math.round(png.height * 0.65);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 60) n++;
    }
  }
  return n;
}

(async () => {
  console.log('=== 首页 App 下载横条与带 Logo 二维码验证 ===\n');
  const js = read('home-app-download-bar.js');
  const html = read('index.html');
  const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, '');

  console.log('--- 挂载与文案 ---');
  check('index.html 活跃引用 home-app-download-bar.js?v=6（非注释）',
    /<script[^>]*src="\.\/home-app-download-bar\.js\?v=6"/.test(htmlNoComments));
  check('补丁含 MutationObserver 兜底 React 重渲染', /new MutationObserver/.test(js));

  const dom = makeDom(js);
  const doc = dom.window.document;
  const bar = doc.getElementById('sxg-app-download-bar');
  const main = doc.querySelector('main');
  const tabsRow = doc.querySelector('.flex.gap-1.sm\\:gap-4.py-2');
  const input = doc.querySelector('input[placeholder*="消费前"]');

  check('横条存在且恰好 1 条', !!bar && doc.querySelectorAll('#sxg-app-download-bar').length === 1);
  check('位置在三个 tab 下方、搜索框上方（紧贴 main 之前）',
    !!bar && !!tabsRow && !!main && !!input
    && (tabsRow.compareDocumentPosition(bar) & doc.DOCUMENT_POSITION_FOLLOWING) !== 0
    && bar.nextSibling === main
    && (bar.compareDocumentPosition(input) & doc.DOCUMENT_POSITION_FOLLOWING) !== 0);
  check('文案逐字为站长定稿', !!bar && bar.textContent.includes(COPY), bar && bar.textContent);

  console.log('\n--- 两枚新窗口下载按钮 ---');
  const links = bar ? [...bar.querySelectorAll('a[data-app-dl]')] : [];
  check('恰好两枚按钮，依次为「百度网盘下载」「夸克网盘下载」',
    links.length === 2
    && links[0].textContent.includes('百度网盘下载') && links[0].textContent.includes('6q78')
    && links[1].textContent.includes('夸克网盘下载') && links[1].textContent.includes('B87q'),
    links.map((a) => a.textContent.trim()));
  check('链接与站长给定地址逐字一致',
    links.length === 2 && links[0].getAttribute('href') === BAIDU && links[1].getAttribute('href') === QUARK,
    links.map((a) => a.getAttribute('href')));
  check('两枚按钮均 target="_blank" 且 rel 含 noopener noreferrer',
    links.length === 2 && links.every((a) => a.getAttribute('target') === '_blank'
      && /noopener/.test(a.getAttribute('rel') || '') && /noreferrer/.test(a.getAttribute('rel') || '')));
  check('源码钉死两枚链接与提取码',
    js.includes(BAIDU) && js.includes(QUARK) && js.includes('6q78') && js.includes('B87q'));

  console.log('\n--- 带品牌 Logo 的二维码资产 ---');
  const baiduFile = path.join(ROOT, 'assets/qr-baidu-v1000.png');
  const quarkFile = path.join(ROOT, 'assets/qr-quark-v1000.png');
  const logoFile = path.join(ROOT, 'assets/logo/baidu-netdisk-mark.png');
  const quarkLogoFile = path.join(ROOT, 'assets/logo/quark-share-mark.png');
  check('百度云 / 夸克二维码与两枚真实 Logo 素材真实入库（夸克 Logo 取自站长截图原图）',
    fs.existsSync(baiduFile) && fs.existsSync(quarkFile)
    && fs.existsSync(logoFile) && fs.existsSync(quarkLogoFile)
    && !fs.existsSync(path.join(ROOT, 'assets/logo/quark-mark.png')));
  const bPng = readPng(baiduFile);
  const qPng = readPng(quarkFile);
  const lPng = readPng(logoFile);
  check('两枚二维码均为高分辨率满幅 PNG（1024×1024）',
    bPng.width >= 900 && bPng.height >= 900 && bPng.width === bPng.height
    && qPng.width >= 900 && qPng.height >= 900 && qPng.width === qPng.height,
    { baidu: [bPng.width, bPng.height], quark: [qPng.width, qPng.height] });
  check('百度云二维码中心含彩色百度网盘 Logo（非黑白码）',
    coloredPixels(bPng) > 3000 && coloredPixels(lPng) > 500,
    { qrColor: coloredPixels(bPng), logoColor: coloredPixels(lPng) });
  check('夸克二维码中心含站长截图原版蓝绿云朵 Logo',
    coloredPixels(qPng) > 3000 && coloredPixels(readPng(quarkLogoFile)) > 500,
    { qrColor: coloredPixels(qPng), logoColor: coloredPixels(readPng(quarkLogoFile)) });
  const qrs = bar ? [...bar.querySelectorAll('img[data-qr]')] : [];
  const qrCards = bar ? [...bar.querySelectorAll('[data-qr-card]')] : [];
  check('两枚 96×96 扫码卡一左一右（左百度、右夸克），与 notes.html 同款',
    qrs.length === 2 && qrCards.length === 2
    && qrCards[0].getAttribute('data-qr-card') === 'baidu'
    && qrCards[1].getAttribute('data-qr-card') === 'quark'
    && qrs[0].getAttribute('src') === './assets/qr-baidu-v1000.png'
    && qrs[1].getAttribute('src') === './assets/qr-quark-v1000.png'
    && qrs.every((img) => img.getAttribute('width') === '96' && img.getAttribute('height') === '96'
      && /提取码/.test(img.getAttribute('alt') || ''))
    && /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(js)
    && qrCards[0].textContent.includes('百度网盘扫码') && qrCards[0].textContent.includes('6q78')
    && qrCards[1].textContent.includes('夸克网盘扫码') && qrCards[1].textContent.includes('B87q'),
    qrCards.map((c) => c.textContent.trim()));

  console.log('\n--- 手机端压缩 / 桌面端双卡不变 ---');
  const cssSrc = (js.match(/var CSS = \[([\s\S]*?)\]\.join/) || [])[1] || '';
  const cssText = [...cssSrc.matchAll(/'([^']*)'/g)].map((m) => m[1]).join('\n');
  const mobileBlock = (cssText.match(/@media\(max-width:767px\)\{([\s\S]*?)^}/m) || [])[1] || '';
  check('手机端（≤767px）隐藏二维码卡',
    mobileBlock.includes('#sxg-app-download-bar .sxg-apk-qrs{display:none}')
    && !/@media\(max-width:520px\)/.test(js));
  check('手机端文案完整显示不截断（正常换行、无省略号）',
    mobileBlock.includes('#sxg-app-download-bar .sxg-apk-copy{display:block;width:100%;min-width:0;font-size:12px;line-height:1.45;white-space:normal;overflow:visible;text-overflow:clip}')
    && !/text-overflow:ellipsis/.test(mobileBlock)
    && bar.querySelector('.sxg-apk-copy').textContent === COPY);
  check('括号说明整体不断行（不在「（仅限」后劈开）',
    mobileBlock.includes('#sxg-app-download-bar .sxg-apk-copy-note{display:inline-block;white-space:nowrap}')
    && js.includes("var COPY_MAIN = '手机查企业更方便，下载双休购企业数据App';")
    && js.includes("var COPY_NOTE = '（仅限Android，鸿蒙未经过测试）';")
    && bar.querySelector('.sxg-apk-copy-note')?.textContent === '（仅限Android，鸿蒙未经过测试）'
    && bar.querySelector('.sxg-apk-copy').textContent === COPY);
  check('下载区文案与扫码卡文字楷体加粗，按钮字体保持原样',
    cssText.includes('#sxg-app-download-bar .sxg-apk-copy,#sxg-app-download-bar .sxg-apk-qr-text{font-family:"KaiTi","STKaiti","楷体",serif;font-weight:700}')
    && cssText.includes('#sxg-app-download-bar{max-width:1152px;margin:0 auto;padding:16px 16px 0;box-sizing:border-box;font-family:inherit}')
    && !/#sxg-app-download-bar \.sxg-apk-btn[^{]*\{[^}]*font-family/.test(cssText)
    && !bar.querySelector('.sxg-apk-qr-code .font-mono'));
  check('两枚按钮等宽并排，名称 12px + 完整提取码 10px 上下两行清晰显示',
    /\.sxg-apk-btns\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px;width:100%;flex-wrap:nowrap\}/.test(mobileBlock)
    && /\.sxg-apk-btn\{display:flex;flex-direction:column;/.test(mobileBlock)
    && mobileBlock.includes('#sxg-app-download-bar .sxg-apk-btn-name{font-size:12px;line-height:1.25}')
    && mobileBlock.includes('#sxg-app-download-bar .sxg-apk-code{font-size:10px;line-height:1.25;margin-left:0;opacity:.95}')
    && links.every((a) => a.querySelector('.sxg-apk-btn-name') && a.querySelector('.sxg-apk-code')));
  check('横条高度适中且随全宽 body 自然铺满（不写死 100vw）',
    mobileBlock.includes('#sxg-app-download-bar{padding:8px 12px 0}')
    && mobileBlock.includes('#sxg-app-download-bar .sxg-apk-card{padding:10px;gap:8px;border-radius:12px}')
    && !/100vw/.test(mobileBlock));
  check('桌面端 ≥768px 仍保留左右双卡扫码不变',
    js.includes('#sxg-app-download-bar .sxg-apk-qrs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}'));

  console.log('\n--- 幂等与 React 重渲染自愈 ---');
  dom.window.eval(js);
  check('重复执行补丁不追加第二条横条', doc.querySelectorAll('#sxg-app-download-bar').length === 1);
  const fakeMain = doc.createElement('main');
  fakeMain.innerHTML = '<input placeholder="消费前，先了解这个品牌是否双休；用订单（消费力），反向考核企业">';
  main.parentNode.replaceChild(fakeMain, main);
  await new Promise((r) => setTimeout(r, 60));
  check('React 替换 main 后横条自动挂回新 main 之前',
    bar.nextSibling === fakeMain && doc.querySelectorAll('#sxg-app-download-bar').length === 1);

  console.log('\n--- 故障注入（确认断言有牙）---');
  const badLink = makeDom(js.replace(BAIDU, 'https://pan.baidu.com/s/WRONG'));
  check('注入「改错百度链接」→ 链接断言判红',
    badLink.window.document.querySelector('a[data-app-dl="baidu"]').getAttribute('href') !== BAIDU);
  const badTarget = makeDom(js.replace(/ target="_blank"/g, ''));
  check('注入「去掉新窗口」→ 新窗口断言判红',
    !badTarget.window.document.querySelector('a[data-app-dl="baidu"]').hasAttribute('target'));

  badLink.window.close();
  badTarget.window.close();
  dom.window.close();

  console.log(`\n结果：${pass} 项通过，${fail} 项失败`);
  if (fail) { console.log('失败清单：', fails.join(' | ')); process.exitCode = 1; }
})();

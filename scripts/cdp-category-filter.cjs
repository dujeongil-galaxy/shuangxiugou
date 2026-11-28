// 【本机专用 · 不挂 CI】品类筛选真渲染验收：本地静态服务 + 无头 Edge CDP
// 验证「品类归位 + 四颗新增按钮」在真页面上的行为：
//   ① 家居日用 / 餐饮连锁 / 医药健康 / 金融保险 四颗按钮确实被注入筛选栏
//   ② 点「家居日用」→ 内置卡只剩 IKEA（家居日用那一张），自定义卡只剩 5 张家具/母婴
//   ③ 点回「全部」→ 卡片全部恢复（补丁清场，不残留隐藏）
//   ④ 全程无 JS 异常
// 跑法：node scripts/cdp-category-filter.cjs
// 依赖本机 Edge 绝对路径与 CDP 端口，CI runner 无此文件 → 按 §21o 标「本机专用」。
const { cacheRoot } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8801;
const DBG_PORT = 9294;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = `http://127.0.0.1:${HTTP_PORT}/`;
const MIME = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css',
  '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon' };

let pass = 0, fail = 0;
const fails = [];
const check = (l, c, x) => {
  if (c) { pass++; console.log('  ✓', l); }
  else { fail++; fails.push(l); console.log('  ✗', l, x !== undefined ? JSON.stringify(x) : ''); }
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const fp = path.join(ROOT, p);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404); return res.end('nf');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'text/plain' });
  fs.createReadStream(fp).pipe(res);
});

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', () => reject(new Error('ws connect error ' + url)));
  });
}
let msgId = 0;
function cdp(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const handler = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id === id) {
        ws.removeEventListener('message', handler);
        if (m.error) console.error('CDP_ERR', method, JSON.stringify(m.error));
        resolve(m);
      }
    };
    ws.addEventListener('message', handler);
    try { ws.send(JSON.stringify({ id, method, params })); }
    catch (e) { reject(e); }
  });
}
async function evalJson(ws, expression) {
  const r = await cdp(ws, 'Runtime.evaluate', { expression, returnByValue: true });
  const v = r.result && r.result.result && r.result.result.value;
  try { return JSON.parse(v); } catch (e) { return v; }
}

(async () => {
  await new Promise((r) => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), '.edge-catfilter'),
    '--no-proxy-server', '--disable-gpu', 'about:blank'
  ], { stdio: 'ignore' });

  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, (r) => {
          let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
        }).on('error', rej);
      });
      if (targets && targets.length) break;
    } catch (e) { /* 等 DevTools */ }
    await new Promise(r => setTimeout(r, 500));
  }
  const pageTarget = (targets || []).find(t => t.type === 'page' && t.webSocketDebuggerUrl)
    || (targets || []).find(t => t.webSocketDebuggerUrl);
  if (!pageTarget) { console.error('NO PAGE TARGET'); process.exit(1); }
  const ws = await wsConnect(pageTarget.webSocketDebuggerUrl);
  const errors = [];
  ws.addEventListener('message', (ev) => {
    try { const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails.text || ''));
    } catch (e) {}
  });
  await cdp(ws, 'Page.enable');
  await cdp(ws, 'Runtime.enable');
  await cdp(ws, 'Page.navigate', { url: URL });
  await new Promise(r => setTimeout(r, 16000));

  // 工具：统计当前可见的内置卡 / 自定义卡
  // 工具：统计当前可见的**首页品牌卡**。
  // ⚠️ 口径：`div.bg-white.rounded-2xl.border` 在页面上还会匹配到证据链公示区的
  // 卡片和筛选栏容器，那些不是首页品牌卡，不参与品类筛选。按「品牌名在内置卡
  // 名单里」判定内置卡（名单来自 category-filter-patch.js 的映射表，与 bundle 一致），
  // 带 id 的是自定义卡（index.html 克隆的那批）。
  // 内置卡名单：直接解析 category-filter-patch.js 的映射表（单一真相源，不另存一份）
  const patchSrc = fs.readFileSync(path.join(ROOT, 'category-filter-patch.js'), 'utf8');
  const tbl = (patchSrc.match(/var BUILTIN_CAT = \{([\s\S]*?)\n  \};/) || [, ''])[1];
  const BUILTIN_NAMES = [...tbl.matchAll(/"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)"/g)]
    .map(m => JSON.parse('"' + m[1] + '"'));
  if (!BUILTIN_NAMES.length) { console.error('解析不到内置卡映射表'); process.exit(1); }
  console.log('内置卡名单（来自补丁映射表）：' + BUILTIN_NAMES.length + ' 张');
  const COUNTS = `(function(){
    var SEL='div.bg-white.rounded-2xl.border';
    var NAMES=${JSON.stringify(BUILTIN_NAMES)};
    var all=Array.prototype.slice.call(document.querySelectorAll(SEL));
    function visible(c){
      if(c.classList&&c.classList.contains('sxg-cat-off'))return false;
      if(c.style&&c.style.display==='none')return false;
      return true;
    }
    function nm(c){var h=c.querySelector('h2')||c.querySelector('h3');return h?(h.textContent||'').trim():'';}
    var builtin=[],custom=[];
    all.forEach(function(c){
      var n=nm(c);
      if(NAMES.indexOf(n)!==-1) builtin.push({name:n,el:c});
      else if(c.id) custom.push({id:c.id,name:n,el:c});
    });
    var bv=builtin.filter(function(x){return visible(x.el);});
    var cv=custom.filter(function(x){return visible(x.el);});
    return JSON.stringify({
      builtinTotal:builtin.length,
      builtinVisible:bv.length,
      builtinVisibleNames:bv.map(function(x){return x.name;}),
      customTotal:custom.length,
      customVisible:cv.length,
      customVisibleNames:cv.map(function(x){return x.name;})
    });
  })()`;

  const btnText = `(function(){
    var out=[];
    Array.prototype.slice.call(document.querySelectorAll('button')).forEach(function(b){
      var t=(b.textContent||'').trim();
      if(['家居日用','餐饮连锁','医药健康','金融保险'].indexOf(t)!==-1) out.push(t);
    });
    return JSON.stringify(out);
  })()`;

  console.log('① 四颗新增按钮是否注入');
  const btns = await evalJson(ws, btnText);
  for (const n of ['家居日用', '餐饮连锁', '医药健康', '金融保险']) {
    check('筛选栏里有「' + n + '」按钮', Array.isArray(btns) && btns.indexOf(n) !== -1, btns);
  }

  console.log('② 点「家居日用」后的筛选结果');
  await evalJson(ws, `(function(){
    var bs=Array.prototype.slice.call(document.querySelectorAll('button'));
    for(var i=0;i<bs.length;i++){ if((bs[i].textContent||'').trim()==='家居日用'){ bs[i].click(); return 'clicked'; } }
    return 'not-found';
  })()`);
  await new Promise(r => setTimeout(r, 1200));
  const home = await evalJson(ws, COUNTS);
  // bundle 里「家居日用」本来就有 3 张内置卡（IKEA / 胖东来 / 名创优品），
  // 这正是新增按钮要覆盖的那一类——不是只剩 1 张。
  check('内置卡只剩「家居日用」那 3 张（IKEA/胖东来/名创优品）',
    home.builtinVisible === 3
      && ['IKEA', '胖东来', '名创优品'].every(k => (home.builtinVisibleNames || []).some(n => n.indexOf(k) !== -1)),
    home);
  check('自定义卡只剩 5 张（好孩子/慕思/欧派/索菲亚/顾家）',
    home.customVisible === 5, home.customVisibleNames);
  const want = ['好孩子', '慕思', '欧派', '索菲亚', '顾家'];
  check('自定义卡留对的 5 个', want.every(n => (home.customVisibleNames || []).some(x => x.indexOf(n) !== -1)),
    home.customVisibleNames);

  console.log('③ 点「医药健康」（纯自定义卡品类）');
  await evalJson(ws, `(function(){
    var bs=Array.prototype.slice.call(document.querySelectorAll('button'));
    for(var i=0;i<bs.length;i++){ if((bs[i].textContent||'').trim()==='医药健康'){ bs[i].click(); return 'clicked'; } }
    return 'not-found';
  })()`);
  await new Promise(r => setTimeout(r, 1000));
  const med = await evalJson(ws, COUNTS);
  check('医药健康：内置卡 0 张可见、自定义卡 8 张可见',
    med.builtinVisible === 0 && med.customVisible === 8, med);

  console.log('④ 点回「全部」→ 补丁清场，卡片全恢复');
  await evalJson(ws, `(function(){
    var bs=Array.prototype.slice.call(document.querySelectorAll('button'));
    for(var i=0;i<bs.length;i++){ if((bs[i].textContent||'').trim()==='全部'){ bs[i].click(); return 'clicked'; } }
    return 'not-found';
  })()`);
  await new Promise(r => setTimeout(r, 1200));
  const all = await evalJson(ws, COUNTS);
  check('点「全部」后内置卡全部恢复',
    all.builtinVisible === all.builtinTotal, all);
  check('点「全部」后自定义卡全部恢复', all.customVisible === all.customTotal, all);

  console.log('⑤ 无 JS 异常');
  check('页面无未捕获异常', errors.length === 0, errors.slice(0, 3));

  console.log('\n' + '='.repeat(56));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  try { edge.kill(); } catch (e) {}
  server.close();
  if (fail) { console.log('失败项：\n  ' + fails.join('\n  ')); process.exit(1); }
  console.log('全部通过');
})();

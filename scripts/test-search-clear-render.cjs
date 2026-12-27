// 【本机专用 · 不挂 CI】依赖本机无头 Edge 绝对路径，CI runner 无此文件；真渲染验收只在本机跑（verify §21o 咬此标记）。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
// 真渲染验收：搜索框删空 + 顺序复位回放，全程不再有任何闪屏（2026-12-17 站长裁定「整块遮罩提示全部取消」）
// 历史：11-05 删空闪一次整屏 frosted 磨砂 → 11-07 加回放挂起/撤除 → 11-10 改强制 6 秒 + 倒计时
//   → 12-17 遮罩、加载动画、倒计时、0.5s 评级闪屏全部下线，页面必须完全不闪。
// 做法：无头 Edge + CDP，先把抖音弹窗 .dyp 清掉，再真键盘输入「银行」→ 删一个 → 删空，
//   页内 40ms 采样器把整条时间线（含 search-clear-order-fix.js 的合成回放窗口）逐帧记下，
//   同时在这条时间线里点一次评级「A 级」，确认两处都不闪。
// 红线：时间线上任意一帧出现 #sxg-flash-mask / body.sxg-filter-flashing / 卡片 blur /
//   .sxg-flash-box|spin|tip / 「正在加载缓存」→ 判红。故障注入任一处旧逻辑都会被打回。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 19332;
const DBG = 19432;
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'shot-search-clear-flash.png');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = path.join(cacheRoot(), 'edgeprof-scr' + Date.now());

const server = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (p.endsWith('/') || p.endsWith('\\')) p = path.join(p, 'index.html');
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    const ext = path.extname(p);
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    res.end(data);
  });
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

(async () => {
  console.log('=== 搜索清空不再闪屏：真渲染时间线验收（无头 Edge + CDP）===\n');
  await new Promise(r => server.listen(PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', '--disk-cache-size=1', `--remote-debugging-port=${DBG}`,
    '--no-first-run', '--window-size=1280,900',
    '--user-data-dir=' + PROFILE,
    `http://127.0.0.1:${PORT}/?nocache=${Date.now()}`
  ], { stdio: 'ignore' });

  await sleep(7000);
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
  const page = list.find(t => t.type === 'page' && /127\.0\.0\.1/.test(t.url)) || list.find(t => t.type === 'page');
  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  await new Promise(r => ws.on('open', r));
  let mid = 0; const pending = new Map();
  ws.on('message', raw => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const call = (method, params) => new Promise(res => { const i = ++mid; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __err: String(r.result.exceptionDetails.text) };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const key = async (k, code, vk) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };

  await call('Runtime.enable');
  await call('Page.enable');

  let ready = false;
  for (let i = 0; i < 30; i++) {
    ready = await ev(`(()=>{const el=document.getElementById('site-search-input'); return !!(el && document.querySelectorAll('div.bg-white.rounded-2xl.border').length>0);})()`);
    if (ready) break;
    await sleep(500);
  }
  check('页面挂载完成：搜索框 #site-search-input 与卡片均已渲染', ready === true);

  await ev(`(()=>{const d=document.querySelector('.dyp'); if(d) d.remove(); return 'ok';})()`);

  check('★ filter-flash.js 仍被 index.html 引用且版本戳为 ?v=8',
    await ev(`!!document.querySelector('script[src*="filter-flash.js?v=8"]')`) === true);
  /* 2026-12-28：filter-flash.js 以 <script defer> 挂在 index.html 末尾（第 11430 行），
     首页 defer 队列里还有大 JSON / 补丁脚本，实测该文件请求耗时可达 5.6s；若页面 DOM 已渲染
     就去取值，会读到「脚本还没轮到执行」的假红（readyState=interactive）。故先等标记出现
     （最多 15s），再严格判定真值；断言本身未放宽，仍要求 flag 为布尔 true。 */
  let ff = { flag: 'undefined', val: 'undefined', ready: 'loading', reqs: [] };
  for (let i = 0; i < 50; i++) {
    ff = JSON.parse(await ev(`(()=>{
      const e=(performance.getEntriesByType('resource')||[]).filter(r=>r.name.indexOf('filter-flash')>=0)
        .map(r=>({n:r.name.split('/').pop(), dur:Math.round(r.duration), size:r.transferSize}));
      return JSON.stringify({flag:typeof window.__SXG_FLASH_DISABLED,
        val:String(window.__SXG_FLASH_DISABLED), ready:document.readyState, reqs:e});
    })()`));
    if (ff.flag === 'boolean' && ff.val === 'true') break;
    await sleep(300);
  }
  console.log('  [诊断] filter-flash 执行情况 =', JSON.stringify(ff));
  check('★ filter-flash.js 真被下载执行（禁用标记为 true）',
    ff.flag === 'boolean' && ff.val === 'true');
  check('★ 初始状态就没有 #sxg-flash-mask 遮罩节点',
    await ev(`!document.getElementById('sxg-flash-mask')`) === true);

  // 2026-12-28：首页卡片是分批渐进渲染的（首屏先出一批，其余随后补齐）。
  // 原来只取一次数量当基线，实测会取到 102 这种「半成品」值，之后页面继续补齐到 147+，
  // 于是「输入关键词后卡片变少」永远判红（其实功能正常，是基线取早了）。
  // 这里改为等卡片数连续 4 次采样不变（≈1.6s 无新增）再锁定基线，断言本身不变。
  let baseline = 0, prevCards = -1, stableRounds = 0;
  for (let i = 0; i < 30; i++) {
    const c = await ev(`document.querySelectorAll('div.bg-white.rounded-2xl.border').length`);
    baseline = typeof c === 'number' ? c : baseline;
    if (baseline === prevCards) stableRounds++; else { stableRounds = 0; prevCards = baseline; }
    if (stableRounds >= 4 && baseline > 0) break;
    await sleep(400);
  }
  const kidsBase = await ev(`document.body.children.length`);
  console.log('基线卡片数:', baseline, '| body 子节点:', kidsBase);

  // 页内 40ms 采样器：整条时间线逐帧记录遮罩/闪屏类/卡片模糊/加载动画/残留节点
  await ev(`(()=>{
    window.__ffLog = []; window.__ffStop = false; window.__ffClicks = 0;
    document.addEventListener('click', function(){ window.__ffClicks++; }, true);
    window.__ffTimer = setInterval(function(){
      if (window.__ffStop) return;
      var m = document.getElementById('sxg-flash-mask');
      var cards = [].slice.call(document.querySelectorAll('div.bg-white.rounded-2xl.border'), 0, 40);
      var blurred = 0;
      for (var i=0;i<cards.length;i++){ if (/blur/.test(getComputedStyle(cards[i]).filter || '')) blurred++; }
      var el = document.getElementById('site-search-input');
      window.__ffLog.push({
        t: Math.round(performance.now()),
        flashing: document.body.classList.contains('sxg-filter-flashing'),
        mask: !!m,
        maskShown: !!(m && getComputedStyle(m).display !== 'none'),
        blurred: blurred,
        anims: document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length,
        flashNodes: document.querySelectorAll('[id*="sxg-flash"],[class*="sxg-flash"],[class*="sxg-filter-flashing"]').length,
        kids: document.body.children.length,
        value: el ? el.value : null
      });
    }, 40);
    return 'ok';})()`);

  // 真键盘输入「银行」
  await ev(`(()=>{const el=document.getElementById('site-search-input'); el.focus(); return 'ok';})()`);
  await sleep(120);
  // React 受控输入 + 拼音索引都有异步，输入落地到结果过滤存在抖动，这里轮询等待而不是定长 sleep
  let v1 = '', c1 = baseline, typed = false;
  for (let i = 0; i < 24; i++) {
    v1 = await ev(`document.getElementById('site-search-input').value`);
    if (v1 !== '银行') { await call('Input.insertText', { text: '银行' }); }
    c1 = await ev(`document.querySelectorAll('div.bg-white.rounded-2xl.border').length`);
    if (v1 === '银行' && c1 < baseline) { typed = true; break; }
    await sleep(250);
  }
  check('真键盘输入「银行」后搜索生效（卡片被过滤）', typed === true, { value: v1, cards: c1, baseline: baseline });
  const mid1 = await ev(`(()=>{const l=window.__ffLog; return {n:l.length, bad:l.filter(x=>x.flashing||x.mask||x.blurred||x.anims||x.flashNodes).length};})()`);
  check('打字过程中不闪（时间线无遮罩 / 无闪屏类 / 无模糊）', mid1.bad === 0, mid1);

  // 删到一半
  await key('Backspace', 'Backspace', 8);
  await sleep(320);
  const v2 = await ev(`document.getElementById('site-search-input').value`);
  check('真键盘删除一个字符（删到一半）不闪',
    await ev(`(()=>{const l=window.__ffLog.slice(-12); return l.every(x=>!x.flashing&&!x.mask&&!x.blurred&&!x.anims);})()`) === true, { value: v2 });

  // 删空：历史上这一帧要挂 6 秒整屏磨砂 + 倒计时
  // 注：Input.insertText 后首个 Backspace 可能被输入法组合态吃掉，逐次按到真的为空为止
  for (let i = 0; i < 8; i++) {
    const cur = await ev(`document.getElementById('site-search-input').value`);
    if (cur === '') break;
    await key('Backspace', 'Backspace', 8);
    await sleep(140);
  }
  await sleep(220);
  const v3 = await ev(`document.getElementById('site-search-input').value`);
  check('★ 真键盘删空搜索框（value 归零）', v3 === '', { value: v3 });
  check('★ 删空瞬间：无 #sxg-flash-mask、无 body.sxg-filter-flashing、无卡片模糊、无加载动画',
    await ev(`(()=>{const m=document.getElementById('sxg-flash-mask'); return !m
      && !document.body.classList.contains('sxg-filter-flashing')
      && document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length===0
      && [].slice.call(document.querySelectorAll('div.bg-white.rounded-2xl.border'),0,40).every(function(c){return !/blur/.test(getComputedStyle(c).filter||'');});})()`) === true);

  // 清空后（评级过滤之前）必须先确认结果恢复全量：清空逻辑本身仍然工作
  await sleep(700);
  const cRestored = await ev(`document.querySelectorAll('div.bg-white.rounded-2xl.border').length`);
  const vRestored = await ev(`document.getElementById('site-search-input').value`);
  check('★ 删空后搜索框为空且结果已恢复全量（清空逻辑本身仍然工作）',
    vRestored === '' && cRestored >= baseline, { value: vRestored, cards: cRestored, baseline: baseline });

  // 已空后重复按 Backspace（历史上会重复触发）
  await key('Backspace', 'Backspace', 8);
  await key('Backspace', 'Backspace', 8);
  await sleep(260);

  // 在回放窗口里点评级「A 级」，确认评级切换同样不闪
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').trim()==='A 级'); if(!b) return {found:false}; b.click(); return {found:true};})()`);
  check('评级「A 级」点击成功', clicked && clicked.found === true);

  // 覆盖旧的 6 秒强制期 + 倒计时窗口
  await sleep(1700);
  const d1 = await ev(`(()=>{const m=document.getElementById('sxg-flash-mask'); const l=window.__ffLog; return {
      mask: !!m, flashing: document.body.classList.contains('sxg-filter-flashing'),
      blurred: [].slice.call(document.querySelectorAll('div.bg-white.rounded-2xl.border'),0,40).filter(function(c){return /blur/.test(getComputedStyle(c).filter||'');}).length,
      anims: document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length,
      samples: l.length, bad: l.filter(x=>x.flashing||x.mask||x.maskShown||x.blurred||x.anims||x.flashNodes).length,
      maxTop: 0 };})()`);
  check('★ 删空 + 回放 + 评级点击后 1.7s：仍无遮罩 / 无闪屏类 / 无模糊 / 无加载动画',
    d1 && d1.mask === false && d1.flashing === false && d1.blurred === 0 && d1.anims === 0, d1);

  // 再等过旧的 6 秒 hard deadline 与 450ms 宽限，确认没有延迟出现的遮罩
  await sleep(3600);
  const d2 = await ev(`(()=>{const m=document.getElementById('sxg-flash-mask'); const l=window.__ffLog; return {
      mask: !!m, flashing: document.body.classList.contains('sxg-filter-flashing'),
      anims: document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length,
      countdownText: /正在加载缓存/.test(document.body.innerText || ''),
      ratingText: /加载中…/.test(document.body.innerText || ''),
      flashNodes: document.querySelectorAll('[id*="sxg-flash"],[class*="sxg-flash"]').length };})()`);
  check('★ 删空后 5s+（越过旧的 6 秒强制期与 450ms 宽限）：依然无遮罩，没有「延迟出现」',
    d2 && d2.mask === false && d2.flashing === false && d2.anims === 0 && d2.flashNodes === 0, d2);
  check('★ 页面不存在「正在加载缓存」倒计时文案', d2 && d2.countdownText === false, d2);
  check('★ 页面不存在「加载中…」闪屏文案', d2 && d2.ratingText === false, d2);

  // 顺序复位的 hold / release 事件：filter-flash 已不监听，必须退化为 no-op
  const holdOk = await ev(`(()=>{try{ document.dispatchEvent(new CustomEvent('sxg-scof-hold'));
      document.dispatchEvent(new CustomEvent('sxg-scof-release')); return 'ok'; }catch(e){ return 'err:'+e.message; }})()`);
  await sleep(600);
  const d3 = await ev(`(()=>{const m=document.getElementById('sxg-flash-mask'); return { mask: !!m,
      flashing: document.body.classList.contains('sxg-filter-flashing'),
      anims: document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length };})()`);
  check('★ sxg-scof-hold / release 事件派发不报错（挂起-撤除状态机已删除）', holdOk === 'ok', holdOk);
  check('★ hold / release 之后仍无遮罩（含 600ms 后）',
    d3 && d3.mask === false && d3.flashing === false && d3.anims === 0, d3);

  // 整条时间线汇总
  const log = await ev(`(()=>{window.__ffStop=true; clearInterval(window.__ffTimer); const l=window.__ffLog;
    return { n: l.length, bad: l.filter(x=>x.flashing||x.mask||x.maskShown||x.blurred||x.anims||x.flashNodes).length,
      badSample: l.filter(x=>x.flashing||x.mask||x.maskShown||x.blurred||x.anims||x.flashNodes)[0] || null,
      minKids: Math.min.apply(null, l.map(x=>x.kids)), maxKids: Math.max.apply(null, l.map(x=>x.kids)),
      sawEmpty: l.some(x=>x.value === ''), sawTyped: l.some(x=>x.value === '银行') };})()`);
  check('页内时间线采样足够密（≥60 帧，40ms 一帧覆盖输入/删空/回放全过程）', log && log.n >= 60, log && log.n);
  check('★ 整条时间线（输入 → 删半 → 删空 → 回放 → 评级点击）零帧出现遮罩/闪屏类/模糊/加载动画',
    log && log.bad === 0, log && log.badSample);
  check('时间线里确实出现「银行」与空值两态（不是没跑起来导致的空时间线）',
    log && log.sawTyped === true && log.sawEmpty === true, log);
  check('全程 body 子节点数只增不减（页面内容没被闪屏逻辑删掉）',
    log && log.minKids >= kidsBase, log && { min: log.minKids, max: log.maxKids, base: kidsBase });

  const c2 = await ev(`document.querySelectorAll('div.bg-white.rounded-2xl.border').length`);
  const v4 = await ev(`document.getElementById('site-search-input').value`);
  check('评级过滤后页面仍正常渲染（点击真的生效，不是没点中才「不闪」）',
    v4 === '' && c2 > 0, { value: v4, cards: c2 });

  const r = await call('Page.captureScreenshot', { format: 'png' });
  const shotOk = !!(r.result && r.result.data);
  if (shotOk) { fs.writeFileSync(OUT, Buffer.from(r.result.data, 'base64')); console.log('截图已存:', OUT); }
  check('截图已存证（便于人工肉眼复核页面完全不闪）', shotOk);

  console.log(`\n${pass} 通过, ${fail} 失败`);
  if (fail) console.log('FAIL:', fails.join(' | '));

  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  await sleep(300);
  try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });

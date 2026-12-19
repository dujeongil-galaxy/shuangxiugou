// 本机专用（不挂 CI）：首页 BGM 状态机行为模拟
// 目标：证明「从 video.html 返回首页」这一场景下，用户此前开启的 BGM 会被恢复，
//       此前关闭的仍保持关闭；pagehide 不篡改期望状态；点按钮自身不被手势补播拉回。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const i = html.indexOf("var KEY='sxg-bgm'");
const s = html.lastIndexOf('<script>', i) + '<script>'.length;
const e = html.indexOf('</script>', i);
const code = html.slice(s, e);

const store = {};
function makePage(opts) {
  const clicks = [];
  const listeners = { doc: {}, win: {} };
  const btnEl = null;
  const audio = [];
  class AudioStub {
    constructor(src) {
      this.src = src; this.paused = true; this.loop = false; this.volume = 1; this.preload = '';
      this._ev = {}; audio.push(this);
    }
    play() {
      if (opts.autoplayAllowed) { this.paused = false; this._fire('play'); return Promise.resolve(); }
      return Promise.reject(new Error('NotAllowedError'));
    }
    pause() { this.paused = true; this._fire('pause'); }
    addEventListener(t, f) { (this._ev[t] = this._ev[t] || []).push(f); }
    _fire(t) { (this._ev[t] || []).forEach((f) => f()); }
  }
  const mkEl = (tag) => ({
    tagName: tag, id: '', style: {}, _text: '', _attrs: {}, _ev: {},
    set textContent(v) { this._text = v; }, get textContent() { return this._text; },
    setAttribute(k, v) { this._attrs[k] = v; }, getAttribute(k) { return this._attrs[k]; },
    addEventListener(t, f, cap) { (this._ev[t] = this._ev[t] || []).push(f); },
    appendChild() {}, closest(sel) { return this.id && sel === '#' + this.id ? this : null; },
  });
  const body = mkEl('body');
  const document = {
    body, visibilityState: 'visible',
    _els: {},
    getElementById(id) { return this._els[id] || null; },
    createElement(tag) { return mkEl(tag); },
    querySelectorAll() { return []; },
    addEventListener(t, f) { (listeners.doc[t] = listeners.doc[t] || []).push(f); },
  };
  // 让 document.body.appendChild 把按钮登记进 getElementById
  body.appendChild = (el) => { document._els[el.id] = el; };
  const window = {
    __sxgBgm: null,
    listeners,
    addEventListener(t, f) { (listeners.win[t] = listeners.win[t] || []).push(f); },
  };
  window.window = window;
  const ctx = {
    window, document, Audio: AudioStub,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
    navigator: { userAgent: opts.mobile ? 'Mozilla/5.0 (iPhone)' : 'Mozilla/5.0 (Windows NT 10.0)', platform: 'Win32', maxTouchPoints: 0 },
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const fire = (target, type, ev) => (listeners[target][type] || []).forEach((f) => f(ev || {}));
  return { ctx, window, document, audio, body, fire, listeners };
}

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };

// —— 场景 1：首访（自动播放被浏览器拒绝）→ 手势补播放行
console.log('\n场景 1：首访自动播放被拒，首个手势补播');
{
  for (const k of Object.keys(store)) delete store[k];
  const p = makePage({ autoplayAllowed: false, mobile: true });
  ok(p.audio.length === 1, '只创建 1 个 Audio 实例（此前是 2 个）');
  ok(store['sxg-bgm'] === undefined, '页面加载不写期望状态（只有点按钮才写）');
  ok(p.audio[0].paused === true, '自动播放被拒后处于暂停');
  const btn = p.document.getElementById('sxg-bgm-btn');
  ok(!!btn, '移动端挂出 #sxg-bgm-btn');
  ok(btn.textContent === '\uD83D\uDD07', '未放行时按钮显示 🔇');
  // 模拟浏览器允许播放后的一次手势
  p.audio[0].play = function () { this.paused = false; this._fire('play'); return Promise.resolve(); };
  p.fire('doc', 'click', { target: { closest: () => null } });
  ok(p.audio[0].paused === false, '首个手势后补播成功');
}

// —— 场景 2：用户开启 → 跳到 video.html（pagehide）→ 返回（pageshow）→ 继续播放
console.log('\n场景 2：开启状态下跳走再返回（本次 bug 主场景）');
{
  for (const k of Object.keys(store)) delete store[k];
  const p = makePage({ autoplayAllowed: true, mobile: true });
  ok(p.audio[0].paused === false, '首访即播放');
  const btn = p.document.getElementById('sxg-bgm-btn');
  ok(btn.textContent === '\uD83C\uDFB5', '播放中按钮显示 🎵');
  p.fire('win', 'pagehide');                       // 跳去 video.html
  ok(p.audio[0].paused === true, 'pagehide 暂停音频（不跨页继续响）');
  ok(store['sxg-bgm'] === undefined, 'pagehide 未写期望状态（不等于用户关闭）');
  p.fire('win', 'pageshow');                       // 返回首页
  ok(p.audio[0].paused === false, 'pageshow 后按期望状态恢复播放（bug 修复点）');
  ok(btn.textContent === '\uD83C\uDFB5', '返回后按钮回到 🎵');
}

// —— 场景 3：用户主动关闭 → 跳走再返回 → 保持关闭
console.log('\n场景 3：关闭状态下跳走再返回');
{
  for (const k of Object.keys(store)) delete store[k];
  const p = makePage({ autoplayAllowed: true, mobile: true });
  const btn = p.document.getElementById('sxg-bgm-btn');
  btn._ev.click[0]({ stopPropagation() {} });       // 点按钮 → 关
  ok(store['sxg-bgm'] === 'off', '点按钮关闭后写入 off');
  ok(p.audio[0].paused === true, '关闭后音频停止');
  p.fire('win', 'pagehide');
  p.fire('win', 'pageshow');
  ok(p.audio[0].paused === true, '返回后仍保持关闭（不强行放歌）');
  // 新文档重新加载首页
  const p2 = makePage({ autoplayAllowed: true, mobile: true });
  ok(p2.audio[0].paused === true, '整页重载后也保持关闭');
  ok(p2.audio.length === 1, '重载仍只有 1 个 Audio 实例');
}

// —— 场景 4：点按钮本身不被手势补播干扰；被拦下时点击＝重试而不是关闭
console.log('\n场景 4：点 BGM 按钮自身时手势补播让路，被拦下时点击＝重试播放');
{
  for (const k of Object.keys(store)) delete store[k];
  const p = makePage({ autoplayAllowed: false, mobile: true });
  p.audio[0].play = function () { this.paused = false; this._fire('play'); return Promise.resolve(); };
  const btn = p.document.getElementById('sxg-bgm-btn');
  p.fire('doc', 'click', { target: btn });          // 手势命中按钮
  ok(p.audio[0].paused === true, '手势补播跳过按钮自身（否则关了又被拉回来）');
  // 此刻是「期望开启、却被浏览器拦在暂停态」——这一下点击必须当重试，不能翻转成 off
  btn._ev.click[0]({ stopPropagation() {} });
  ok(p.audio[0].paused === false && !store['sxg-bgm'],
    '被拦下时点击＝重试播放，不写 off（否则用户越点越静音）');
  btn._ev.click[0]({ stopPropagation() {} });        // 正在播放时才轮到 toggle：on → off
  ok(p.audio[0].paused === true && store['sxg-bgm'] === 'off', '播放中点击才关闭并记 off');
  btn._ev.click[0]({ stopPropagation() {} });        // 再点：off → on
  ok(p.audio[0].paused === false && store['sxg-bgm'] === 'on', '再点按钮开启并记 on');
}

// —— 场景 5：桌面端恢复入口（站长第二轮：桌面返回首页被拦后无处可点）
console.log('\n场景 5：桌面端不常驻，但被浏览器拦下自动播放时露出恢复入口');
{
  for (const k of Object.keys(store)) delete store[k];
  const p = makePage({ autoplayAllowed: false, mobile: false });
  const btn = p.document.getElementById('sxg-bgm-btn');
  ok(!!btn, '桌面端也挂了恢复入口（不再 if(!isMobile)return）');
  ok(p.audio[0].paused === true && btn.style.display === '',
    '被拦下时桌面入口可见（display 未被置 none）');
  ok(/浏览器暂未放行/.test(btn.getAttribute('aria-label') || ''),
    '入口 aria 写清「浏览器暂未放行，点击重试」');
  p.audio[0].play = function () { this.paused = false; this._fire('play'); return Promise.resolve(); };
  btn._ev.click[0]({ stopPropagation() {} });
  ok(p.audio[0].paused === false && btn.style.display === 'none',
    '播放一放行桌面入口立刻收起，不长期占位');
}
{
  for (const k of Object.keys(store)) delete store[k];
  const q = makePage({ autoplayAllowed: true, mobile: false });
  ok(q.document.getElementById('sxg-bgm-btn').style.display === 'none',
    '正常放行时桌面端不显示悬浮球（不打扰访客）');
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
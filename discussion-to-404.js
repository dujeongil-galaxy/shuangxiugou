/* 讨论广场「发布交流」→ 真实投稿通道
 *
 * 历史：该表单原先只把内容写进 React 本地 state，刷新即丢，站点无后端，
 * 收不到任何提交，于是按钮曾被改道到 discussion-closed.html 说明页。
 *
 * 现在：投稿改由 Cloudflare Worker + KV 承接（/api/discussion/submit），
 * 内容真实入库、站长审核后展示。接口不可用时仍回退 discussion-closed.html，
 * 不做假提交。
 */
(function () {
'use strict';
  if (window.__discussionSubmitV1) return;
  window.__discussionSubmitV1 = true;

  var WORKER = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev';
  var SUBMIT_URL = WORKER + '/api/discussion/submit';
  var FALLBACK = 'discussion-closed.html';
  var TYPE_MAP = { '避雷曝光': 'avoid_trap', '良心平替': 'recommend_wlb', '企业求扒': 'ask_intel',
    '避雷单休曝光': 'avoid_trap', '良心双休平替': 'recommend_wlb', '求扒企业工时': 'ask_intel' };
  var TYPE_KEYS = [['避雷', '单休', '曝光'], ['平替', '良心', '双休'], ['求扒', '扒', '工时']];
  var TYPE_ORDER = ['avoid_trap', 'recommend_wlb', 'ask_intel'];
  var chosenType = 'avoid_trap';
  function typeOf(txt) {
    var t = String(txt || '').replace(/\s+/g, '');
    if (!t) return '';
    if (TYPE_MAP[t]) return TYPE_MAP[t];
    for (var i = 0; i < TYPE_KEYS.length; i++) {
      for (var j = 0; j < TYPE_KEYS[i].length; j++) {
        if (t.indexOf(TYPE_KEYS[i][j]) >= 0) return TYPE_ORDER[i];
      }
    }
    return '';
  }
function formEl() { return document.querySelector('form.p-6.space-y-4'); }

  function val(root, sel) {
    var el = root ? root.querySelector(sel) : null;
    return el ? String(el.value || '').trim() : '';
  }

  function child(f, i) { return f && f.children ? (f.children[i] || null) : null; }

  function readForm(f) {
    var two = child(f, 1);
    return {
      type: chosenType,
      brand: val(child(two, 0), 'input'),
      identity: val(child(two, 1), 'input'),
      title: val(child(f, 2), 'input'),
      content: val(child(f, 3), 'textarea'),
      proof: val(child(f, 4), 'input'),
      hp: ''
    };
  }
function toast(msg, bad) {
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:2147483647;'
      + 'padding:12px 18px;border-radius:12px;font-size:14px;line-height:1.5;max-width:80vw;'
      + 'box-shadow:0 8px 24px rgba(0,0,0,.18);' + (bad ? 'background:#fee2e2;color:#991b1b;' : 'background:#dcfce7;color:#166534;');
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 4200);
  }
function closeModal(f) {
    var cancel = child(f, 5) ? child(f, 5).querySelector('button') : null;
    if (cancel) { cancel.click(); return; }
    var box = f.closest('div[class*="fixed inset-0"]');
    if (box) box.style.display = 'none';
  }

  function send(f) {
    var payload = readForm(f);
    if (!payload.brand) { toast('请先填写品牌/企业名称', true); return; }
    if (payload.title.length < 4) { toast('标题至少 4 个字', true); return; }
    if (payload.content.length < 10) { toast('客观陈述至少 10 个字', true); return; }
var btn = f.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.setAttribute('data-sending', '1'); }
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;

    fetch(SUBMIT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    })
.then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (d) {
        if (timer) clearTimeout(timer);
        if (btn) { btn.disabled = false; btn.removeAttribute('data-sending'); }
        if (!d || !d.ok) {
          if (d && d.error === 'daily-limit') { toast('今天提交次数已达上限，明天再来', true); return; }
          toast('提交失败：' + ((d && d.error) || '未知原因'), true);
          return;
        }
        toast('已收到，审核通过后会展示在墙上');
        closeModal(f);
      })
      .catch(function () { location.href = FALLBACK; });
  }
document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document.body) {
      if (t.tagName === 'BUTTON') {
        var txt = String(t.textContent || '').trim();
        var ty = typeOf(txt);
        if (ty) chosenType = ty;
        break;
      }
      t = t.parentNode;
    }
  }, true);
document.addEventListener('submit', function (e) {
    var f = formEl();
    if (!f || e.target !== f) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    send(f);
  }, true);

  })();

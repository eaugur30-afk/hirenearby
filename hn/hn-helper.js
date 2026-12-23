/* hn-helper.js  (the Helper chat window, version 1.0.0)
   A small floating chat that helps visitors find their house, see a price, understand the plans, and report a wrong outline.
   It works on the lawn page (lawn.html) and on the main page (index.html). Free, no API key.
   Needs: hn-config.js, hn-core.js, hn-brain.js (and hn-log.js if you want records saved). Style: hn.css.
   The page can pass a "host" (window.HNHost) so the Helper can drive the map; on the main page the default host sends the visitor to lawn.html. */
(function (root, factory) {
  var api = factory(root.HN || {}, root.HNLog || null);
  root.HNHelper = api;
  var go = function () { try { if (!root.HN_NO_AUTOMOUNT) api.mount(); } catch (e) { if (root.console) console.error('HNHelper', e); } };
  if (root.document) { if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', go); else setTimeout(go, 0); }
})(typeof self !== 'undefined' ? self : this, function (HN, HNLogMod) {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : self;
  var doc = root.document;
  var CHAT_KEY = 'hn_chat', OPEN_KEY = 'hn_open', TIP_KEY = 'hn_tip';
  var inst = null;

  function store(k, v) { try { if (v === undefined) return root.sessionStorage.getItem(k); if (v === null) root.sessionStorage.removeItem(k); else root.sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } return null; }
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function telDigits(p) { var d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '+1' + d : (d.length === 11 && d.charAt(0) === '1' ? '+' + d : (d ? '+' + d : '')); }

  function mount(o) {
    o = o || {};
    if (inst) return inst;
    if (!doc || doc.getElementById('hnh-root')) return inst;
    if (!HN.createBrain || !HN.createFinder) { if (root.console) console.warn('HNHelper: hn-core.js and hn-brain.js must load first'); return null; }
    var rawCfg = root.HN_CONFIG || {}, cfg = HN.cfg(rawCfg), host = Object.assign({}, defaultHost(rawCfg), o.host || root.HNHost || {});
    var brain = null, brainP = null, finder = null, dataVersion = '', log = null, history = [], busy = false, lastChips = [];
    var onLawn = host.getStep && host.getStep() >= 0;

    /* ---------- the window ---------- */
    var rootEl = el('div', 'hnh'); rootEl.id = 'hnh-root';
    rootEl.innerHTML =
      '<button type="button" class="hnh-fab" aria-label="Open the helper chat" aria-expanded="false" aria-controls="hnh-panel">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12Z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg><span>Need help?</span></button>' +
      '<section class="hnh-panel" id="hnh-panel" role="dialog" aria-label="' + cfg.brand + ' helper" hidden>' +
        '<header class="hnh-head"><div><strong>' + cfg.brand + ' helper</strong><small>Automatic helper, not a person</small></div><button type="button" class="hnh-x" aria-label="Close the helper">\u00d7</button></header>' +
        '<div class="hnh-log" role="log" aria-live="polite"></div><div class="hnh-chips"></div>' +
        '<form class="hnh-form" autocomplete="off"><input type="text" name="hnh-msg" aria-label="Type a message to the helper" placeholder="Type here\u2026" maxlength="300"><button type="submit">Send</button></form>' +
        '<p class="hnh-note">Chats can be saved so we can fix map mistakes. Don\u2019t share phone numbers or passwords here.</p></section>';
    doc.body.appendChild(rootEl);
    var fab = rootEl.querySelector('.hnh-fab'), panel = rootEl.querySelector('.hnh-panel'), logEl = rootEl.querySelector('.hnh-log'), chipsEl = rootEl.querySelector('.hnh-chips'),
      form = rootEl.querySelector('.hnh-form'), input = form.querySelector('input'), tipEl = null, tipTimer = null;

    /* the little "Need help finding your house?" bubble must never stay in the way */
    function hideTip(remember) {
      if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
      if (tipEl) { tipEl.remove(); tipEl = null; }
      if (remember) store(TIP_KEY, '1');
    }

    function scrollDown() { logEl.scrollTop = logEl.scrollHeight; }
    function remember() { store(CHAT_KEY, JSON.stringify({ m: history.slice(-24), c: lastChips })); }
    function addMsg(who, text, cls) {
      var m = el('div', 'hnh-msg ' + who + (cls ? ' ' + cls : ''), text); logEl.appendChild(m); scrollDown();
      if (!cls) { history.push({ w: who, t: text }); remember(); }
      return m;
    }
    function setChips(list) {
      lastChips = (list || []).slice(0, 6); chipsEl.textContent = '';
      lastChips.forEach(function (c) { var b = el('button', 'hnh-chip', c); b.type = 'button'; b.addEventListener('click', function () { send(c); }); chipsEl.appendChild(b); });
      remember();
    }
    function addCands(list) {
      if (!list || !list.length) return;
      var wrap = el('div', 'hnh-cands');
      list.slice(0, 5).forEach(function (c) {
        var b = el('button', 'hnh-cand'); b.type = 'button'; b.appendChild(doc.createTextNode(c.address));
        b.appendChild(el('small', '', (c.nb ? c.nb + ' \u00b7 ' : '') + (c.outlined ? 'lawn measured' : 'not measured yet')));
        b.addEventListener('click', function () { wrap.remove(); pickCandidate(c); }); wrap.appendChild(b);
      });
      logEl.appendChild(wrap); scrollDown();
    }
    function addContact() {
      if (!cfg.phone) return;
      var d = telDigits(cfg.phone), w = el('div', 'hnh-contact'), a = el('a', '', 'Call'), b = el('a', '', 'Text');
      a.href = 'tel:' + d; b.href = 'sms:' + d; w.appendChild(a); w.appendChild(b); logEl.appendChild(w); scrollDown();
    }

    /* ---------- data, brain, logging ---------- */
    function ensureBrain() {
      if (brain) return Promise.resolve(brain);
      if (brainP) return brainP;
      brainP = Promise.resolve(host.data()).then(function (d) {
        finder = HN.createFinder({ parcels: d.parcels || [], homes: (d.homes && d.homes.homes) || d.homes || [] });
        dataVersion = (d.homes && d.homes.dataVersion) || '';
        return finder;
      }).catch(function () { finder = null; }).then(function () {
        brain = HN.createBrain({ cfg: rawCfg, finder: finder, getSelected: host.getSelected, getStep: host.getStep });
        try { log = host.log ? host.log() : makeLog(); } catch (e) { log = null; }
        return brain;
      });
      return brainP;
    }
    function makeLog() {
      var HL = HNLogMod || root.HNLog; if (!HL || !root.firebase) return null;
      var d = null; try { d = (typeof db !== 'undefined' && db) ? db : (root.firebase.apps && root.firebase.apps.length ? root.firebase.firestore() : null); } catch (e) { d = null; }
      return d ? HL.create({ db: d, firebase: root.firebase, cfg: rawCfg, dv: dataVersion }) : null;
    }

    /* ---------- doing what the brain asks for ---------- */
    function addressOf(pid) { var r = finder && finder.byPid(pid); return r ? r.address : ''; }
    function act(a) {
      if (!a) return;
      if (a.type === 'flag') {
        var info = { n: a.n, pid: a.pid, address: addressOf(a.pid) };
        if (host.flag) host.flag(info, a.kinds, a.note); else if (log) log.flag(info, a.kinds, a.note);
      } else if (a.type === 'log_unknown') { if (log) log.question(a.text, a.seq); }
      else if (a.type === 'contact') { addContact(); }
      else if (a.type === 'show_step') { host.showStep(a.step); }
      else if (a.type === 'start_over') { host.startOver(); }
      else if (a.type === 'select_home') { host.selectLot(a.pid, 'helper', a.n, a.outlined); }
    }
    function handle(r) {
      if (!r) return;
      addMsg('b', r.text);
      addCands(r.candidates);
      setChips(r.chips);
      /* records first, then anything that moves the page (on the main page selecting a house leaves the page) */
      var later = [];
      (r.actions || []).forEach(function (a) { if (a.type === 'select_home' || a.type === 'show_step' || a.type === 'start_over') later.push(a); else act(a); });
      later.forEach(act);
    }
    function pickCandidate(c) {
      addMsg('u', c.address); busy = true;
      ensureBrain().then(function (b) { busy = false; handle(b.choose(c.pid)); });
    }

    /* ---------- sending ---------- */
    function aiAssist(text, fallbackReply) {
      var ep = rawCfg.assistantEndpoint; if (!ep || !root.fetch) { handle(fallbackReply); return; }
      var wait = addMsg('b', 'One moment\u2026', 't'), ctrl = root.AbortController ? new root.AbortController() : null, timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 9000);
      var sel = host.getSelected(), ctx = { page: onLawn ? 'lawn' : 'main', step: host.getStep(), house: sel ? { address: sel.address, outlined: !!sel.outlined, grass: sel.grass, drive: sel.drive, path: sel.path } : null };
      var msgs = history.slice(-8).map(function (m) { return { role: m.w === 'u' ? 'user' : 'assistant', content: HN.scrub(m.t, 300) }; });
      if (!msgs.length || msgs[msgs.length - 1].role !== 'user') msgs.push({ role: 'user', content: HN.scrub(text, 300) });
      root.fetch(ep, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: msgs, context: ctx }), signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
        .then(function (j) {
          clearTimeout(timer); wait.remove();
          var said = false;
          if (j && j.text) { addMsg('b', String(j.text).slice(0, 700)); said = true; }
          (j && j.tools || []).slice(0, 2).forEach(function (t) {
            var i = (t && t.input) || {};
            if (t.name === 'find_house' && i.query) handle(brain.findAddress(String(i.query)));
            else if (t.name === 'flag_outline') handle(brain.flagSelected(Array.isArray(i.kinds) ? i.kinds : [i.kind].filter(Boolean), String(i.note || '')));
            else if (t.name === 'show_step' && typeof i.step === 'number') { if (host.showStep(Math.max(0, Math.min(4, Math.floor(i.step))))) said = true; }
            else if (t.name === 'show_contact') handle(brain.contact());
          });
          if (!said && !(j && j.tools && j.tools.length)) handle(fallbackReply); else setChips(fallbackReply.chips);
        })
        .catch(function () { clearTimeout(timer); wait.remove(); handle(fallbackReply); });
    }
    function send(text) {
      text = String(text == null ? '' : text).trim(); if (!text || busy) return;
      addMsg('u', text); input.value = ''; busy = true;
      ensureBrain().then(function (b) {
        busy = false; var r = b.say(text);
        if (r.intent === 'unknown' && rawCfg.assistantEndpoint) aiAssist(text, r); else handle(r);
      });
    }

    /* ---------- opening and closing ---------- */
    function open() {
      hideTip(true);
      panel.hidden = false; rootEl.classList.add('hnh-open'); fab.setAttribute('aria-expanded', 'true'); store(OPEN_KEY, '1');
      ensureBrain().then(function (b) {
        if (!logEl.children.length) { var r = b.greeting(); addMsg('b', r.text); setChips(r.chips); }
        scrollDown();
      });
      setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 60);
    }
    function close() { panel.hidden = true; rootEl.classList.remove('hnh-open'); fab.setAttribute('aria-expanded', 'false'); store(OPEN_KEY, null); try { fab.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    fab.addEventListener('click', open);
    rootEl.querySelector('.hnh-x').addEventListener('click', close);
    form.addEventListener('submit', function (e) { e.preventDefault(); send(input.value); });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) close(); });

    /* restore the chat if the visitor moved between pages */
    (function restore() {
      var raw = store(CHAT_KEY), s = null; try { s = raw ? JSON.parse(raw) : null; } catch (e) { s = null; }
      if (s && s.m && s.m.length) { s.m.forEach(function (m) { if (m && typeof m.t === 'string') { logEl.appendChild(el('div', 'hnh-msg ' + (m.w === 'u' ? 'u' : 'b'), m.t)); history.push({ w: m.w === 'u' ? 'u' : 'b', t: m.t }); } }); setChips(s.c || []); }
      if (store(OPEN_KEY) === '1') open();
    })();

    /* a small nudge on the lawn page */
    if (host.nudge && !store(TIP_KEY) && panel.hidden) {
      setTimeout(function () {
        if (!panel.hidden || host.getSelected() || store(TIP_KEY)) return;
        tipEl = el('div', 'hnh-tip'); tipEl.appendChild(doc.createTextNode('Need help finding your house? '));
        var a = el('a', '', 'Ask me'); a.addEventListener('click', open); tipEl.appendChild(a);
        var x = el('button', '', '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.addEventListener('click', function () { hideTip(true); }); tipEl.appendChild(x);
        rootEl.appendChild(tipEl);
        tipTimer = setTimeout(function () { hideTip(true); }, 12000);   /* it goes away by itself so it never covers prices or buttons */
      }, 22000);
    }

    inst = {
      open: open, close: close, say: send, root: rootEl,
      /* the page tells the Helper that a house was picked (tap, search, or by the Helper itself) */
      notifySelected: function (info, from) {
        hideTip(true);
        if (panel.hidden || from === 'helper') { if (from === 'helper' && !panel.hidden) { /* the Helper already said it */ } return; }
        ensureBrain().then(function (b) { handle(b.onSelected(info)); });
      },
      brain: function () { return brain; }, ready: function () { return ensureBrain(); }, history: function () { return history.slice(); }
    };
    return inst;
  }

  /* On the main page the Helper cannot show the map, so "find my house" takes the visitor to the lawn page with the house chosen. */
  function defaultHost(rawCfg) {
    var base = (rawCfg && rawCfg.dataBase) || 'hn/data/', pUrl = (rawCfg && rawCfg.parcelsUrl) || 'data/briarcliff.json', cache = null;
    return {
      getSelected: function () { return null }, getStep: function () { return -1 },
      selectLot: function (pid) { root.location.href = 'lawn.html?lot=' + encodeURIComponent(pid); },
      showStep: function () { root.location.href = 'lawn.html'; return true; },
      startOver: function () { root.location.href = 'lawn.html'; },
      data: function () {
        if (cache) return cache;
        cache = Promise.all([root.fetch(base + 'homes.json').then(function (r) { return r.json(); }), root.fetch(pUrl).then(function (r) { return r.json(); })])
          .then(function (a) { return { homes: a[0], parcels: a[1].parcels.features }; });
        return cache;
      },
      nudge: false
    };
  }

  return { mount: mount, instance: function () { return inst; } };
});

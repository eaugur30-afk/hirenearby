/* hn-lawn.js  (the logic of lawn.html, version 1.0.0)
   What the page does, in order:
     1. loads the house data (hn/data/*.json and data/briarcliff.json),
     2. starts the real satellite map (hn-map.js) and the address search (hn-core.js finder),
     3. when a house is picked: draws its lawn and driveway, counts up the square feet, shows time per visit,
     4. then Plan -> Schedule -> Details -> saves the sign-up in Firebase (collection hire_lawn_signups),
     5. saves which house was picked and any "something looks wrong" report (collection hire_house_log), and
     6. tells the Helper chat (hn-helper.js) about the page through window.HNHost.
   The prices come from hn-core.js (same numbers the Helper quotes). The look is in lawn.css.
   Nothing here needs editing for normal changes: prices, phone and hours are in hn-config.js. */
(function () {
  'use strict';
  var HN = window.HN, HNMap = window.HNMap, HNBase = window.HNBase, HNLog = window.HNLog;
  var RAW = window.HN_CONFIG || {}, CFG = HN.cfg(RAW);
  var doc = document;
  function $(s, r) { return (r || doc).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /* the "includes gas and equipment" wording shows only when overheadPerVisit in hn-config.js is above 0 */
  (function () { var on = Number(CFG.overheadPerVisit) > 0; $$('[data-ovh]').forEach(function (e) { e.hidden = !on; }); $$('[data-no-ovh]').forEach(function (e) { e.hidden = on; }); })();

  var S = { step: 0, pick: null, plan: 'basic', n: 1, per: 'week', bill: 'weekly', name: '', phone: '', email: '', notes: '', sending: false };
  /* S.pick = the house the visitor chose: {pid, n, address, outlined, nb, grass, drive, path, lot, from} (outlined=false means we have not measured it yet) */
  var steps = $$('.step'), LABELS = $$('#progLabels span'), fillEl = $('#progFill');
  var mapEl = $('#map'), sheetEl = $('#sheet'), toastEl = $('#toast'), loadEl = $('#mapLoad');
  var ctrl = null, finder = null, DB = null, LOG = null, DV = '', D = null, mT = [], toastT = 0, mapDead = false, baseIdx = 0;
  var BASES = [['auto', 'Auto', 'automatic'], ['aerial', 'Photo', 'satellite photo'], ['street', 'Map', 'street map']];

  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ease(t) { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); }
  /* a number that counts up. A newer roll on the same number replaces an older one still running, and one that is interrupted carries on from what is on screen. */
  function roll(el, to, o) {
    o = o || {}; var from = el._live ? el._shown : (parseFloat(el.dataset.v || 0) || 0), dur = o.dur || 900, delay = o.delay || 0, f = o.fmt || fmt;
    el.dataset.v = to; var id = el._rid = (el._rid || 0) + 1;
    if (reduce) { el._live = false; el.textContent = f(to); return; }
    el._live = true; el._shown = from;
    var t0 = null;
    (function tick(ts) {
      if (el._rid !== id) return;
      if (t0 === null) t0 = ts + delay; var p = (ts - t0) / dur;
      if (p < 0) { requestAnimationFrame(tick); return; }
      el._shown = from + (to - from) * ease(p); el.textContent = f(el._shown);
      if (p < 1) requestAnimationFrame(tick); else { el._live = false; el.textContent = f(to); }
    })(performance.now());
  }
  /* put a number straight on screen (no count) and cancel any count still running on it */
  function setNum(el, n, text) { el._rid = (el._rid || 0) + 1; el._live = false; el.dataset.v = n; el.textContent = text; }
  function say(msg, ms) { toastEl.textContent = msg; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 3200); }
  function getJSON(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }
  function logKind(from) { return from === 'helper' ? 'helper' : (from === 'tap' || from === 'key') ? 'tap' : 'search'; }

  /* ================= Firebase (optional: the page works without it, but cannot save anything) ================= */
  function initFirebase() {
    var c = window.HN_FIREBASE_CONFIG || {};
    if (!window.firebase || !c.apiKey || !c.projectId) return null;
    try {
      if (!(firebase.apps && firebase.apps.length)) firebase.initializeApp(c);
      var d = firebase.firestore();
      try { d.settings({ ignoreUndefinedProperties: true, experimentalAutoDetectLongPolling: true }); } catch (e) { /* already started on this page */ }
      return d;
    } catch (e) { if (window.console) console.warn('Firebase did not start:', e); return null; }
  }
  DB = initFirebase();

  /* ================= data ================= */
  var base = RAW.dataBase || 'hn/data/', parcelsUrl = RAW.parcelsUrl || 'data/briarcliff.json';
  var P_DATA = Promise.all([getJSON(base + 'homes.json'), getJSON(base + 'outlines.json'), getJSON(base + 'offsets.json').catch(function () { return { dxM: 0, dyM: 0, homes: {} }; }), getJSON(parcelsUrl)])
    .then(function (r) {
      var j = r[3];
      D = { homes: r[0], outlines: r[1], offsets: r[2], parcels: (j.parcels && j.parcels.features) || [], buildings: (j.buildings && j.buildings.features) || [], bounds: j.bounds };
      DV = String(r[0].dataVersion || '');
      finder = HN.createFinder({ parcels: D.parcels, homes: r[0].homes });
      LOG = HNLog.create({ db: DB, firebase: window.firebase, cfg: RAW, dv: DV });
      return D;
    });

  /* ================= small UI pieces ================= */
  function resetStats() {
    mT.forEach(clearTimeout); mT = [];
    ['st0', 'st1', 'st2'].forEach(function (id) { $('#' + id).classList.remove('on'); });
    ['nLawn', 'nDrive'].forEach(function (id) { setNum($('#' + id), 0, '0'); });
    setNum($('#nTime'), 0, '0 min');
    $('#go1').disabled = true; $('#go1b').disabled = true; $('#legend').style.display = 'none'; sheetEl.classList.remove('measured');
  }
  function setPicked() {
    var p = S.pick, shown = !!p, none = !!(p && !p.outlined);
    sheetEl.classList.toggle('show', shown); sheetEl.classList.toggle('none', none); mapEl.classList.toggle('has-sheet', shown);
    $('#pickHint').style.display = shown ? 'none' : '';
    $('#chipTxt').textContent = shown ? 'Tap another house to change' : 'Zoom in and find your house';
    if (p) { $('#shAddr').textContent = p.address + ', Kansas City, MO'; $('#shMeta').textContent = p.outlined ? 'Lot about ' + fmt(p.lot) + ' sq ft' : ''; }
    if (!p || !p.outlined) { $('#go1').disabled = true; $('#go1b').disabled = true; }
  }
  function stats() { return HN.statsOf(S.pick); }
  function visitMinutes() { return HN.visitMinutes(stats(), CFG); }
  function pricing() { var pv = HN.perVisit(stats(), S.plan, CFG); return { pv: pv, t: HN.totals(pv, S.n, S.per, CFG) }; }
  function finishSel() {
    var p = S.pick; if (!p || !p.outlined || p.counted) return; p.counted = true;
    $('#driveLbl').textContent = (p.drive + p.path) > 0 ? 'sq ft of driveway and walks' : 'no driveway found';
    var gap = reduce ? 0 : 230; sheetEl.classList.add('measured');
    $('#st0').classList.add('on'); roll($('#nLawn'), p.grass, { dur: 1100 });
    mT.push(setTimeout(function () { $('#st1').classList.add('on'); roll($('#nDrive'), p.drive + p.path, { dur: 900 }); }, gap));
    mT.push(setTimeout(function () { $('#st2').classList.add('on'); roll($('#nTime'), visitMinutes(), { dur: 900, fmt: HN.fmtTime }); $('#go1').disabled = false; $('#go1b').disabled = false; $('#legend').style.display = ''; }, gap * 2));
  }

  /* ================= picking a house ================= */
  /* info has the same shape as the map's "select" event: {pid, n, outlined, address, zip, nb, home, lon, lat, from} */
  function onSelect(info) {
    resetStats();
    var h = info.home || null;
    S.pick = { pid: String(info.pid), n: info.n || 0, address: info.address, outlined: !!info.outlined && !!h, nb: info.nb || '', from: info.from || 'search',
      grass: h ? h.grass : 0, drive: h ? h.drive : 0, path: h ? h.path : 0, lot: h ? h.lot : 0 };
    setPicked();
    if (LOG) { var rec = { n: S.pick.n, pid: S.pick.pid, address: S.pick.address }; LOG.select(rec, logKind(info.from)); if (!S.pick.outlined) LOG.want(rec, logKind(info.from)); }
    var H = window.HNHelper && window.HNHelper.instance && window.HNHelper.instance();
    if (H && H.notifySelected) { try { H.notifySelected(Object.assign({}, S.pick), info.from === 'helper' ? 'helper' : info.from); } catch (e) { /* the chat must never break the page */ } }
    if (window.innerWidth < 700) {
      var r = mapEl.getBoundingClientRect();
      if (r.bottom > window.innerHeight - 8 || r.top < 0) window.scrollBy({ top: Math.min(r.bottom - window.innerHeight + 14, r.top - 8), behavior: reduce ? 'auto' : 'smooth' });
    }
  }
  function onRevealed(info) {
    if (!S.pick || S.pick.pid !== String(info.pid) || !S.pick.outlined) return;
    finishSel();
  }
  /* pick a house by its county lot number (pid). Uses the map when it is ready, otherwise just shows the numbers. */
  function chooseLot(pid, from) {
    pid = String(pid);
    if (ctrl && ctrl.isReady() && !mapDead) { var i = ctrl.selectPid(pid, { from: from || 'search' }); if (i) return true; }
    if (!finder) return false;
    var row = finder.byPid(pid); if (!row) return false;
    var h = null; D.homes.homes.forEach(function (x) { if (String(x.pid) === pid) h = x; });
    var info = { pid: pid, n: h ? h.n : 0, outlined: !!h, address: row.address, nb: row.nb, zip: row.zip, home: h, lon: row.lon, lat: row.lat, from: from || 'search' };
    onSelect(info); setTimeout(function () { onRevealed(info); }, 80);
    return true;
  }

  /* ================= the map ================= */
  function mapPadding() {
    var w = mapEl.clientWidth || 600, h = mapEl.clientHeight || 500, sh = sheetEl.classList.contains('show') ? sheetEl.offsetHeight + 26 : 60;
    return { top: 56, left: 24, right: w < 560 ? 24 : 64, bottom: Math.min(sh, Math.round(h * 0.62)) };
  }
  function failMap(why) {
    mapDead = true; loadEl.textContent = 'The map could not load. You can still search your address below.'; loadEl.classList.add('err'); loadEl.classList.remove('gone');
    if (window.console) console.warn('Map problem:', why);
  }
  function startMap(d) {
    if (!window.maplibregl) { failMap('maplibre-gl.js did not load'); return; }
    try {
      ctrl = HNMap.create({ maplibregl: window.maplibregl, container: $('#mapCanvas'), style: HNBase.styleWithImagery(), homes: d.homes, outlines: d.outlines, parcels: d.parcels, buildings: d.buildings,
        bounds: d.bounds, labelLayers: HNBase.roadLabelLayers(), offsets: d.offsets, padding: mapPadding, attributionPosition: 'bottom-right' });
    } catch (e) { failMap(e && e.message); return; }
    var slow = setTimeout(function () { if (!ctrl.isReady()) { failMap('map took too long'); } }, 25000);
    ctrl.on('ready', function () {
      clearTimeout(slow); mapDead = false; loadEl.classList.add('gone'); loadEl.classList.remove('err');
      setTimeout(function () { if (!S.pick) say('Drag to move. Pinch or scroll to zoom, then tap your house.', 4200); }, 1400);
      deepLink();
    });
    ctrl.on('select', onSelect);
    ctrl.on('revealed', onRevealed);
    ctrl.on('toofar', function () { say('Zoom in a little more, then tap your house.', 2600); });
    ctrl.on('miss', function () { say('That is not a house lot. Tap the house itself.', 2600); });
    ctrl.on('error', function (e) { if (window.console) console.warn('map:', e && e.message); });
    if (window.ResizeObserver) new ResizeObserver(function () { if (ctrl) ctrl.resize(); }).observe(mapEl);
    $('#zin').onclick = function () { ctrl.zoomIn(); };
    $('#zout').onclick = function () { ctrl.zoomOut(); };
    $('#zhome').onclick = function () { ctrl.showAll(); };
    $('#baseBtn').onclick = function () {
      baseIdx = (baseIdx + 1) % BASES.length; var b = BASES[baseIdx]; ctrl.setBase(b[0]);
      this.textContent = b[1]; this.setAttribute('aria-label', 'Map style: ' + b[2] + '. Tap to change.'); say('Showing the ' + b[2] + (b[0] === 'auto' ? ' (photos appear as you zoom in)' : ''), 2200);
    };
  }
  /* links like lawn.html?lot=83842 (from the main page Helper), ?home=186 or ?q=4500 normandy */
  function deepLink() {
    var qs; try { qs = new URLSearchParams(window.location.search); } catch (e) { return; }
    var lot = qs.get('lot'), home = parseInt(qs.get('home'), 10), q = (qs.get('q') || '').slice(0, 80);
    if (lot && /^[A-Za-z0-9_-]{1,20}$/.test(lot)) { if (!chooseLot(lot, 'helper')) say('We could not find that house on the map.', 3200); return; }
    if (home > 0 && D) { var h = null; D.homes.homes.forEach(function (x) { if (x.n === home) h = x; }); if (h) { chooseLot(h.pid, 'helper'); return; } }
    if (q) { $('#addr').value = q; submitSearch(); }
  }

  /* ================= address search ================= */
  var addrIn = $('#addr'), suggEl = $('#sugg'), addrMsg = $('#addrMsg'), found = [], hl = -1;
  function drawSugg(list, title) {
    found = list || [];
    suggEl.innerHTML = (title ? '<li class="note" aria-hidden="true" style="cursor:default;color:var(--mute);font-size:12.5px">' + esc(title) + '</li>' : '') +
      found.map(function (e, i) {
        return '<li role="option" id="sg' + i + '" data-i="' + i + '"' + (i === hl ? ' class="on" aria-selected="true"' : '') + '><span>' + esc(e.address) + '</span><small><i' + (e.outlined ? '' : ' class="off"') + '></i>' + (e.outlined ? 'measured' : 'not measured yet') + '</small></li>';
      }).join('');
    suggEl.classList.toggle('open', found.length > 0); addrIn.setAttribute('aria-expanded', found.length > 0 ? 'true' : 'false');
    if (hl >= 0) addrIn.setAttribute('aria-activedescendant', 'sg' + hl); else addrIn.removeAttribute('aria-activedescendant');
  }
  function goEntry(e) { addrIn.value = e.address; drawSugg([]); addrMsg.textContent = ''; hl = -1; addrIn.blur(); if (!chooseLot(e.pid, 'search')) addrMsg.textContent = 'We could not open that house. Tap it on the map.'; }
  function submitSearch() {
    if (!finder) { addrMsg.textContent = 'The map data is still loading. One moment.'; return; }
    var q = addrIn.value.trim();
    if (!q) { addrMsg.textContent = 'Type an address first, or tap your house on the map.'; return; }
    if (hl >= 0 && found[hl]) { goEntry(found[hl]); return; }
    var sug = finder.suggest(q, 8);
    if (sug.length === 1) { goEntry(sug[0]); return; }
    var res = finder.find(q, 5);
    if (res.mode === 'exact' && res.candidates.length === 1) { goEntry(res.candidates[0]); return; }
    if (res.mode === 'exact' || res.mode === 'near') { addrMsg.textContent = res.mode === 'exact' ? 'We found more than one. Pick yours.' : 'We could not find that exact number. Did you mean one of these?'; hl = -1; drawSugg(res.candidates); return; }
    if (sug.length) { addrMsg.textContent = ''; hl = -1; drawSugg(sug); return; }
    if (res.mode === 'street' && res.streets.length) { addrMsg.textContent = 'Which number on ' + res.streets[0].label + '? Add your house number.'; return; }
    addrMsg.textContent = 'No match in the Briarcliff map. Try just the house number and street, or tap your house on the map.';
  }
  addrIn.addEventListener('input', function () { hl = -1; addrMsg.textContent = ''; drawSugg(finder ? finder.suggest(addrIn.value, 8) : []); });
  addrIn.addEventListener('focus', function () { if (finder && addrIn.value.trim()) drawSugg(finder.suggest(addrIn.value, 8)); });
  addrIn.addEventListener('blur', function () { setTimeout(function () { suggEl.classList.remove('open'); addrIn.setAttribute('aria-expanded', 'false'); }, 160); });
  addrIn.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!found.length) return; e.preventDefault();
      hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; drawSugg(found);
    } else if (e.key === 'Escape') { suggEl.classList.remove('open'); }
  });
  suggEl.addEventListener('mousedown', function (e) { var li = e.target.closest('li[data-i]'); if (!li) return; e.preventDefault(); goEntry(found[+li.dataset.i]); });
  suggEl.addEventListener('touchend', function (e) { var li = e.target.closest('li[data-i]'); if (!li) return; e.preventDefault(); goEntry(found[+li.dataset.i]); });
  $('#addrForm').addEventListener('submit', function (e) { e.preventDefault(); submitSearch(); });

  /* ================= steps ================= */
  function show(i) {
    S.step = i;
    steps.forEach(function (el, k) { el.classList.toggle('active', k === i); el.classList.toggle('past', k < i); });
    var pct = i >= 4 ? 100 : (i / 3) * 100; fillEl.style.width = Math.max(pct, 6) + '%';
    LABELS.forEach(function (l, k) { l.classList.toggle('on', k === Math.min(i, 3)); });
    $('#prog').style.display = i >= 4 ? 'none' : '';
    if (i === 1 && S.pick) $$('[data-pv]').forEach(function (el) { roll(el, HN.perVisit(stats(), el.dataset.pv, CFG), { dur: 800, delay: 300, fmt: money }); });
    if (i === 2) { setNum($('#price'), 0, money(0)); setNum($('#wkNum'), 0, money(0)); renderPrice(true, 380); }   /* the big total counts up from $0 every time you arrive, starting as its card slides in */
    if (i === 4) renderDone();
    if (i === 0 && ctrl) setTimeout(function () { ctrl.resize(); }, 60);
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }
  function renderPrice(animate, delay) {
    if (!S.pick) return;
    var P = pricing(), t = P.t;
    roll($('#price'), t.month, { dur: animate ? 800 : 1, delay: delay || 0, fmt: money });
    roll($('#wkNum'), t.week, { dur: animate ? 800 : 1, delay: delay || 0, fmt: money });
    $('#sideNote').innerHTML = money(P.pv) + ' per visit<br>' + t.n + ' visit' + (t.n === 1 ? '' : 's') + ' a ' + t.per + '<br>' + (S.plan === 'premium' ? 'Premium' : 'Basic') + ' plan';
    $('#billNote').textContent = S.bill === 'weekly' ? 'You pay about ' + money(t.week) + ' each week.' : 'You pay about ' + money(t.month) + ' once a month.';
    var vi = $('#visitN'); if (doc.activeElement !== vi) vi.value = S.n;
    $('#segPer').style.setProperty('--pos', S.per === 'week' ? 0 : 1);
    $('#segBill').style.setProperty('--pos', S.bill === 'weekly' ? 0 : 1);
    $$('#segPer button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.per === S.per); });
    $$('#segBill button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.bill === S.bill); });
    $$('.plan').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.plan === S.plan); });
  }
  $('#go1').onclick = $('#go1b').onclick = function () { if (S.pick && S.pick.outlined) show(1); };
  $$('.plan').forEach(function (b) { b.onclick = function () { S.plan = b.dataset.plan; renderPrice(false); }; });
  $('#go3').onclick = function () { show(2); };
  /* visits: any number from 1 up (the cap is only a safety limit). Press and hold the buttons to count fast, or type a number. */
  function setN(v) { S.n = Math.max(1, Math.min(CFG.maxVisits, Math.floor(v) || 1)); }
  function bump(d) { setN(S.n + d); renderPrice(true); }
  [['#minus', -1], ['#plus', 1]].forEach(function (p) {
    var b = $(p[0]), d = p[1], t1 = null, t2 = null;
    function stop() { clearTimeout(t1); clearInterval(t2); t1 = t2 = null; }
    b.addEventListener('pointerdown', function () { stop(); bump(d); t1 = setTimeout(function () { t2 = setInterval(function () { bump(d); }, 80); }, 420); });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (ev) { b.addEventListener(ev, stop); });
    b.addEventListener('click', function (e) { if (e.detail === 0) bump(d); });
  });
  var vin = $('#visitN');
  vin.addEventListener('input', function () { var v = parseInt(vin.value, 10); if (v >= 1) { setN(v); renderPrice(true); } });
  vin.addEventListener('blur', function () { vin.value = S.n; });
  $$('#segPer button').forEach(function (b) { b.onclick = function () { S.per = b.dataset.per; renderPrice(true); }; });
  $$('#segBill button').forEach(function (b) { b.onclick = function () { S.bill = b.dataset.bill; renderPrice(true); }; });
  $('#go4').onclick = function () { show(3); };
  $$('[data-back]').forEach(function (b) { b.onclick = function () { show(Math.max(0, S.step - 1)); }; });

  /* ================= details and sign-up ================= */
  ['name', 'phone', 'email', 'notes'].forEach(function (k) { var e = $('#' + k); e.addEventListener('input', function () { S[k] = e.value; }); });
  function bad(id) { var f = $('#' + id); f.classList.remove('bad'); void f.offsetWidth; f.classList.add('bad'); }
  function setErr(msg, ok) { var e = $('#err'); e.textContent = msg || ''; e.classList.toggle('ok', !!ok); }
  function contactHint() { return CFG.phone ? ' You can also call or text ' + CFG.phone + '.' : ''; }
  function submitSignup() {
    if (S.sending) return;
    ['fName', 'fPhone', 'fEmail'].forEach(function (id) { $('#' + id).classList.remove('bad'); });
    var okName = S.name.trim().length > 1, okPhone = S.phone.replace(/\D/g, '').length >= 10, okMail = /^\S+@\S+\.\S+$/.test(S.email.trim());
    if (!okName) { bad('fName'); setErr('Add your name.'); return; }
    if (!okPhone && !okMail) { bad('fPhone'); bad('fEmail'); setErr('Add a phone number or an email so we can reach you.'); return; }
    if (!S.pick || !S.pick.outlined) { setErr('Pick your house on the map first.'); return; }
    setErr('');
    if ($('#hpCheck').value) { show(4); return; }                     /* a robot filled the hidden box: pretend it worked, save nothing */
    var made = HN.makeSignupDoc({ name: S.name, phone: okPhone ? S.phone : '', email: okMail ? S.email : '', notes: S.notes, home: S.pick, plan: S.plan, n: S.n, per: S.per, bill: S.bill, cfg: RAW, dv: DV, sid: LOG ? LOG.sid : '' });
    if (made.error) { setErr('Please check your details (' + made.error + ').'); return; }
    if (!DB) { setErr('Sign-ups are not connected yet, so we could not save this.' + contactHint()); return; }
    var btn = $('#go5'), label = btn.textContent; S.sending = true; btn.disabled = true; btn.textContent = 'Sending…';
    var slow = setTimeout(function () { setErr('Still sending. Check your connection. You can keep this page open.', true); }, 15000);
    function done() { clearTimeout(slow); S.sending = false; btn.disabled = false; btn.textContent = label; }
    DB.collection('hire_lawn_signups').add(Object.assign({}, made.data, { ts: firebase.firestore.FieldValue.serverTimestamp() }))
      .then(function () { done(); setErr(''); show(4); }, function (err) {
        done(); if (window.console) console.warn('sign-up not saved:', err && err.code);
        setErr('We could not send your sign-up right now. Please try again.' + contactHint());
      });
  }
  $('#go5').onclick = submitSignup;
  $('#signForm').addEventListener('submit', function (e) { e.preventDefault(); submitSignup(); });
  function renderDone() {
    var P = pricing(), t = P.t, first = S.name.trim().split(/\s+/)[0] || 'neighbor';
    $('#doneTitle').textContent = 'You are signed up, ' + first + '.';
    $('#doneSub').textContent = 'The boss will contact you to confirm your first visit. This price is an estimate until then.';
    var rows = [['Address', S.pick ? S.pick.address : ''], ['Plan', S.plan === 'premium' ? 'Premium' : 'Basic'], ['Visits', t.n + ' per ' + t.per], ['Billing', S.bill === 'weekly' ? 'Weekly' : 'Monthly'], ['Estimate', money(t.month) + ' / month'], ['That is about', money(t.week) + ' / week']];
    $('#summary').innerHTML = rows.map(function (r) { return '<div><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('');
  }
  function again() {
    S.pick = null; S.plan = 'basic'; S.n = 1; S.per = 'week'; S.bill = 'weekly'; S.sending = false;
    if (ctrl && ctrl.isReady()) { ctrl.clear(); ctrl.showAll(); }
    $('#addr').value = ''; addrMsg.textContent = ''; drawSugg([]); resetStats(); setPicked(); setErr(''); renderPrice(false); show(0);
  }
  $('#again').onclick = again;

  /* ================= "Something look wrong?" ================= */
  var modal = $('#flagModal'), flagForm = $('#flagForm'), flagNote = $('#flagNote'), flagMsg = $('#flagMsg'), lastFocus = null, flagBusy = false;
  function sendFlag(info, kinds, note) {
    if (!LOG) return Promise.resolve({ ok: false, error: 'off' });
    return LOG.flag(info, kinds, note).then(function (r) {
      var first = r.results && r.results[0]; return { ok: !!r.ok, error: first && first.error };
    });
  }
  function openFlag() {
    if (!S.pick || !S.pick.outlined) return;
    lastFocus = doc.activeElement; flagForm.reset(); flagMsg.textContent = ''; flagMsg.classList.remove('ok'); $('#flagCount').textContent = '0';
    $('#flagAddr').textContent = S.pick.address; modal.classList.add('open');
    setTimeout(function () { var c = $('input[type=checkbox]', modal); if (c) c.focus(); }, 30);
  }
  function closeFlag() { modal.classList.remove('open'); if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* ignore */ } } }
  $('#flagBtn').onclick = openFlag;
  $('#flagCancel').onclick = closeFlag;
  modal.addEventListener('click', function (e) { if (e.target === modal) closeFlag(); });
  flagNote.addEventListener('input', function () { $('#flagCount').textContent = flagNote.value.length; });
  doc.addEventListener('keydown', function (e) {
    if (!modal.classList.contains('open')) return;
    if (e.key === 'Escape') { closeFlag(); return; }
    if (e.key === 'Tab') {   /* keep the keyboard inside the box */
      var f = $$('input,textarea,button', modal).filter(function (x) { return !x.disabled && x.offsetParent !== null; });
      if (!f.length) return; var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && doc.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && doc.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });
  flagForm.addEventListener('submit', function (e) {
    e.preventDefault(); if (flagBusy || !S.pick) return;
    var kinds = $$('input[name=kind]:checked', modal).map(function (x) { return x.value; }), note = flagNote.value.trim();
    if (!kinds.length && !note) { flagMsg.classList.remove('ok'); flagMsg.textContent = 'Pick what looks off, or tell us in the box.'; return; }
    if (!kinds.length) kinds = ['other'];
    flagBusy = true; $('#flagSend').disabled = true; flagMsg.classList.remove('ok'); flagMsg.textContent = 'Sending…';
    sendFlag({ n: S.pick.n, pid: S.pick.pid, address: S.pick.address }, kinds, note).then(function (r) {
      flagBusy = false; $('#flagSend').disabled = false;
      if (r.ok) { flagMsg.classList.add('ok'); flagMsg.textContent = 'Thank you. The boss will look at this house and fix it.'; setTimeout(closeFlag, 1700); }
      else { flagMsg.textContent = r.error === 'off' ? 'Reports are not connected yet, so this could not be saved.' + contactHint() : 'We could not send that right now. Please try again.' + contactHint(); }
    });
  });

  /* ================= contact lines ================= */
  (function () {
    var tel = String(CFG.phone || '').replace(/\D/g, ''), link = tel ? '+' + (tel.length === 10 ? '1' : '') + tel : '';
    $('#info').innerHTML = '<span>Serving ' + esc(CFG.area) + '</span><span>' + esc(CFG.hours) + '</span>' + (link ? '<span><a href="tel:' + link + '">Call ' + esc(CFG.phone) + '</a> · <a href="sms:' + link + '">Text us</a></span>' : '');
    $('#foot').innerHTML = '<span>' + esc(CFG.area) + ' · ' + esc(CFG.hours) + '</span>' + (link ? '<a href="tel:' + link + '">Call ' + esc(CFG.phone) + '</a><a href="sms:' + link + '">Text us</a>' : '');
  })();

  /* ================= what the Helper chat can do on this page ================= */
  window.HNHost = {
    getSelected: function () {
      var p = S.pick; if (!p) return null;
      return { n: p.n, pid: p.pid, address: p.address, outlined: p.outlined, grass: p.grass, drive: p.drive, path: p.path, lot: p.lot, nb: p.nb };
    },
    getStep: function () { return S.step; },
    selectLot: function (pid, from) { return chooseLot(pid, from || 'helper'); },
    showStep: function (i) {
      i = Math.max(0, Math.min(4, Math.floor(i)));
      if (i > 0 && (!S.pick || !S.pick.outlined)) { say('Pick your house on the map first.', 2600); return false; }
      if (i === 4 && S.step !== 4) return false;
      show(i); return true;
    },
    startOver: function () { again(); },
    flag: function (info, kinds, note) { return sendFlag(info, kinds, note).then(function (r) { if (r.ok) say('Thanks. The boss will check that house.', 3200); return r; }); },
    log: function () { return LOG; },
    data: function () { return P_DATA.then(function (d) { return { homes: d.homes, parcels: d.parcels }; }); },
    nudge: true
  };
  window.HNLawn = { state: S, show: show, chooseLot: chooseLot, map: function () { return ctrl; }, db: function () { return DB; }, log: function () { return LOG; }, ready: P_DATA };

  /* ================= start ================= */
  setPicked(); resetStats(); show(0);
  P_DATA.then(startMap).catch(function (e) {
    loadEl.textContent = 'The map data could not load. Please refresh the page.'; loadEl.classList.add('err'); mapDead = true;
    if (window.console) console.warn('data:', e);
  });
})();

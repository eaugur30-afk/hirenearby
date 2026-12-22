/* hn-admin.js  (the boss dashboard tabs "House checks" and "Lawn plans", version 1.0.0)
   Used by index.html: renderAdmin() calls HNAdmin.render('housechecks') or HNAdmin.render('lawnplans') and gets back the page HTML.
   - House checks: "this outline looks wrong" reports (grouped by house), houses people picked that are not measured yet, recent activity.
   - Lawn plans:   Summer Lawn Plan sign-ups from lawn.html.
   It reads and updates the Firestore collections hire_house_log and hire_lawn_signups (only the signed-in boss is allowed to, see firestore-rules-additions.txt).
   It keeps its own state, draws into its own container, and listens at document level, so the main site's re-drawing never breaks it. */
(function (root, factory) {
  var HNc = (typeof module === 'object' && module.exports) ? require('./hn-core.js') : root.HN;
  var api = factory(HNc);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HNAdmin = api;
})(typeof self !== 'undefined' ? self : this, function (HN) {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : self;

  var KIND_LABEL = { lawn: 'Lawn (red)', driveway: 'Driveway (blue)', walks: 'Walks (purple)', wrong_house: 'Not their house', photo: 'Old photo', other: 'Something else' };
  var KIND_ORDER = ['lawn', 'driveway', 'walks', 'wrong_house', 'photo', 'other'];
  var LOG_STATUS = [['new', 'New'], ['checking', 'Checking'], ['fixed', 'Fixed'], ['wont_fix', "Won't fix"]];
  var SIGNUP_STATUS = [['new', 'New'], ['contacted', 'Contacted'], ['active', 'Active customer'], ['declined', 'Declined']];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function labelOf(list, id) { for (var i = 0; i < list.length; i++) if (list[i][0] === id) return list[i][1]; return id; }

  /* ================= pure functions (tested in Node) ================= */

  /* the overall status of a house from the status of each of its reports */
  function overallStatus(statuses) {
    if (statuses.indexOf('new') >= 0) return 'new';
    if (statuses.indexOf('checking') >= 0) return 'checking';
    if (statuses.every(function (s) { return s === 'wont_fix'; })) return 'wont_fix';
    return 'fixed';
  }
  /* rows: normalized log records {id,type,kind,homeN,parcelId,address,note,sid,status,adminNote,ts(ms)} */
  function groupFlags(rows) {
    var by = {}, order = [];
    rows.forEach(function (r) {
      if (r.type !== 'flag') return;
      var key = r.parcelId || ('n' + r.homeN);
      var g = by[key]; if (!g) { g = by[key] = { key: key, parcelId: r.parcelId, homeN: r.homeN, address: r.address, kinds: {}, total: 0, notes: [], ids: [], statuses: [], sids: {}, first: r.ts, last: r.ts, adminNote: '' }; order.push(key); }
      g.kinds[r.kind] = (g.kinds[r.kind] || 0) + 1; g.total++; g.ids.push(r.id); g.statuses.push(r.status); g.sids[r.sid] = 1;
      if (r.ts && (!g.first || r.ts < g.first)) g.first = r.ts; if (r.ts && r.ts > g.last) g.last = r.ts;
      if (r.note) { var dup = g.notes.some(function (n) { return n.text === r.note && n.sid === r.sid; }); if (!dup) g.notes.push({ text: r.note, kind: r.kind, ts: r.ts, sid: r.sid }); }
      if (r.adminNote && !g.adminNote) g.adminNote = r.adminNote;
      if (r.homeN && !g.homeN) g.homeN = r.homeN; if (r.address && !g.address) g.address = r.address;
    });
    var out = order.map(function (k) { var g = by[k]; g.status = overallStatus(g.statuses); g.people = Object.keys(g.sids).length; g.notes.sort(function (a, b) { return b.ts - a.ts; }); return g; });
    var rank = { new: 0, checking: 1, fixed: 2, wont_fix: 3 };
    out.sort(function (a, b) { return (rank[a.status] - rank[b.status]) || (b.people - a.people) || (b.last - a.last); });
    return out;
  }
  /* houses people picked that have no outline: rows of type 'want'. outlinedPids = {pid: true} of houses that have an outline now. */
  function groupWants(rows, outlinedPids) {
    var by = {}, out = [];
    rows.forEach(function (r) {
      if (r.type !== 'want') return; if (outlinedPids && outlinedPids[r.parcelId]) return;
      var g = by[r.parcelId]; if (!g) { g = by[r.parcelId] = { parcelId: r.parcelId, address: r.address, picks: 0, last: 0, sids: {} }; out.push(g); }
      g.sids[r.sid] = 1; g.picks = Object.keys(g.sids).length; if (r.ts > g.last) g.last = r.ts;
    });
    out.sort(function (a, b) { return (b.picks - a.picks) || (b.last - a.last); });
    return out;
  }
  function topPicked(rows, limit) {
    var by = {}, out = [];
    rows.forEach(function (r) {
      if (r.type !== 'select') return; var g = by[r.parcelId]; if (!g) { g = by[r.parcelId] = { parcelId: r.parcelId, homeN: r.homeN, address: r.address, picks: 0, last: 0 }; out.push(g); }
      g.picks++; if (r.ts > g.last) g.last = r.ts;
    });
    out.sort(function (a, b) { return (b.picks - a.picks) || (b.last - a.last); });
    return out.slice(0, limit || 10);
  }
  function groupQuestions(rows) {
    var by = {}, out = [];
    rows.forEach(function (r) {
      if (r.type !== 'question' || !r.note) return; var k = r.note.toLowerCase(); var g = by[k]; if (!g) { g = by[k] = { text: r.note, count: 0, last: 0 }; out.push(g); }
      g.count++; if (r.ts > g.last) g.last = r.ts;
    });
    out.sort(function (a, b) { return (b.count - a.count) || (b.last - a.last); });
    return out;
  }
  function csvCell(v) { var s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCsv(header, rows) { return [header].concat(rows).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function fmtTime(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return new Date(ms).toISOString(); }
  }
  function normLog(id, d) {
    var ts = d.ts && d.ts.toMillis ? d.ts.toMillis() : (typeof d.ts === 'number' ? d.ts : 0);
    return { id: id, type: d.type || '', kind: d.kind || '', homeN: d.homeN || 0, parcelId: d.parcelId || '', address: d.address || '', note: d.note || '', sid: d.sid || '', status: d.status || 'new', adminNote: d.adminNote || '', ts: ts };
  }
  function normSignup(id, d) {
    var ts = d.ts && d.ts.toMillis ? d.ts.toMillis() : (typeof d.ts === 'number' ? d.ts : 0);
    var o = { id: id, ts: ts, adminNote: d.adminNote || '' }; ['name', 'phone', 'email', 'notes', 'address', 'parcelId', 'plan', 'per', 'billing', 'status', 'source', 'dv'].forEach(function (k) { o[k] = d[k] == null ? '' : d[k]; });
    ['homeN', 'grass', 'drive', 'path', 'visits', 'perVisit', 'weekly', 'monthly', 'minutes'].forEach(function (k) { o[k] = typeof d[k] === 'number' ? d[k] : 0; });
    return o;
  }
  var pure = { overallStatus: overallStatus, groupFlags: groupFlags, groupWants: groupWants, topPicked: topPicked, groupQuestions: groupQuestions, toCsv: toCsv, csvCell: csvCell, normLog: normLog, normSignup: normSignup, esc: esc, fmtTime: fmtTime, KIND_LABEL: KIND_LABEL };

  /* everything below needs a browser */
  var api = Object.assign({ VERSION: '1.0.0' }, pure);
  if (typeof root.document === 'undefined') return api;
  var doc = root.document;

  /* ================= state ================= */
  var ST = {
    flagsLive: null, flagsDone: null, wants: null, recent: null, signups: null, homes: null,
    err: {}, loading: {}, flt: { status: 'open', kind: '', q: '' }, sflt: { status: 'new', q: '' }, openNote: {}, busy: {}, flash: '', flashT: 0, map: null
  };

  function fdb() {
    try { if (typeof db !== 'undefined' && db) return db; } catch (e) { /* not defined */ }
    return root.firebase && root.firebase.apps && root.firebase.apps.length ? root.firebase.firestore() : null;
  }
  function currentTab() { try { if (typeof state !== 'undefined' && state && state.adminTab) return state.adminTab; } catch (e) { /* ignore */ } return ST.tab || 'housechecks'; }
  function body() { return doc.getElementById('hnAdminBody'); }
  function refresh() { var b = body(); if (b) b.innerHTML = currentTab() === 'lawnplans' ? lawnBody() : checksBody(); }
  function flash(msg) { ST.flash = msg; refresh(); clearTimeout(ST.flashT); ST.flashT = setTimeout(function () { ST.flash = ''; refresh(); }, 2600); }
  function errText(e) {
    var c = e && e.code ? String(e.code) : '';
    if (c.indexOf('permission-denied') >= 0) return 'Not allowed. Make sure you are signed in as the boss, and that the new Firestore rules (firestore-rules-additions.txt) are published.';
    if (!fdb()) return 'The database is not connected on this page.';
    return 'Could not load this list' + (c ? ' (' + c + ')' : '') + '. Check your connection and tap Reload.';
  }

  /* ================= loading ================= */
  function snapRows(snap, fn) { var out = []; snap.forEach(function (d) { out.push(fn(d.id, d.data())); }); return out; }
  function load(key, label, makeQuery, fn) {
    if (ST.loading[key]) return; var d = fdb();
    if (!d) { ST.err[key] = errText(null); return; }
    ST.loading[key] = true; delete ST.err[key];
    Promise.resolve().then(function () { return makeQuery(d).get(); }).then(function (snap) { ST[label] = snapRows(snap, fn); }, function (e) { ST.err[key] = errText(e); ST[label] = ST[label] || []; })
      .then(function () { ST.loading[key] = false; refresh(); });
  }
  function loadChecks(force) {
    if (force) { ST.flagsLive = ST.wants = ST.recent = null; ST.flagsDone = null; }
    if (ST.flagsLive === null) load('flags', 'flagsLive', function (d) {
      /* two small equality queries need no special index */
      return { get: function () { return Promise.all([d.collection('hire_house_log').where('type', '==', 'flag').where('status', '==', 'new').limit(1000).get(), d.collection('hire_house_log').where('type', '==', 'flag').where('status', '==', 'checking').limit(1000).get()]).then(function (a) { var rows = []; a.forEach(function (s) { s.forEach(function (x) { rows.push(x); }); }); return { forEach: function (f) { rows.forEach(f); } }; }); } };
    }, normLog);
    if (ST.wants === null) load('wants', 'wants', function (d) { return d.collection('hire_house_log').where('type', '==', 'want').limit(1000); }, normLog);
    if (ST.recent === null) load('recent', 'recent', function (d) { return d.collection('hire_house_log').orderBy('ts', 'desc').limit(400); }, normLog);
    if (ST.homes === null && !ST.loading.homes) {
      ST.loading.homes = true;
      var base = (root.HN_CONFIG && root.HN_CONFIG.dataBase) || 'hn/data/';
      root.fetch(base + 'homes.json').then(function (r) { return r.json(); }).then(function (j) { var m = {}; j.homes.forEach(function (h) { m[String(h.pid)] = h; }); ST.homes = m; }, function () { ST.homes = {}; })
        .then(function () { ST.loading.homes = false; refresh(); });
    }
  }
  function loadDone() {
    if (ST.flagsDone === null) load('done', 'flagsDone', function (d) { return d.collection('hire_house_log').where('type', '==', 'flag').where('status', 'in', ['fixed', 'wont_fix']).limit(500); }, normLog);
  }
  function loadSignups(force) {
    if (force) ST.signups = null;
    if (ST.signups === null) load('signups', 'signups', function (d) { return d.collection('hire_lawn_signups').orderBy('ts', 'desc').limit(300); }, normSignup);
  }

  /* ================= drawing: House checks ================= */
  var BTN = 'px-3 py-1.5 rounded-full text-xs font-semibold bg-paper border border-forest/10 hover:bg-sand/60';
  var BTN_ON = 'px-3 py-1.5 rounded-full text-xs font-semibold bg-forest text-cream';
  var CARD = 'bg-paper rounded-2xl border border-forest/10 shadow-card px-4 py-3 sm:px-5';
  var H2 = 'font-display text-xl';
  var EYE = 'text-xs uppercase tracking-[0.14em] font-semibold text-teal';
  function chip(text, cls) { return '<span class="inline-block px-2.5 py-1 rounded-full text-xs font-semibold ' + (cls || 'bg-sand') + '">' + esc(text) + '</span>'; }
  function statusChip(s) { return chip(labelOf(LOG_STATUS, s), s === 'new' ? 'bg-amber-100 text-amber-950' : s === 'checking' ? 'bg-mist' : s === 'fixed' ? 'bg-teal text-cream' : 'bg-sand'); }
  function wrapPage(title, intro, inner) {
    var tabs = ''; try { if (typeof adminTabs === 'function') tabs = adminTabs(); } catch (e) { tabs = ''; }
    return '<div class="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10"><p class="text-xs uppercase tracking-[0.18em] text-teal font-semibold">Boss dashboard</p><h1 class="font-display text-3xl sm:text-4xl mt-1">' + esc(title) + '</h1>' +
      '<p class="text-sm text-forest/70 mt-2 max-w-2xl">' + esc(intro) + '</p>' + tabs + '<div id="hnAdminBody">' + inner + '</div></div>';
  }
  function errBox(keys) {
    var msgs = keys.map(function (k) { return ST.err[k]; }).filter(Boolean); if (!msgs.length) return '';
    return '<p class="mt-4 text-sm bg-amber-50 text-amber-950 rounded-xl px-3 py-2">' + esc(msgs[0]) + ' <button type="button" class="underline font-semibold" data-hn-act="reload">Reload</button></p>';
  }
  function filteredGroups() {
    var f = ST.flt, live = (ST.flagsLive || []), done = (f.status === 'done' || f.status === 'all') ? (ST.flagsDone || []) : [];
    var rows = f.status === 'done' ? done : f.status === 'all' ? live.concat(done) : live;
    var groups = groupFlags(rows), q = f.q.trim().toLowerCase();
    return groups.filter(function (g) {
      if (f.status === 'open' && g.status !== 'new' && g.status !== 'checking') return false;
      if (f.status === 'done' && g.status !== 'fixed' && g.status !== 'wont_fix') return false;
      if (f.kind && !g.kinds[f.kind]) return false;
      if (q && (g.address + ' ' + g.homeN + ' ' + g.parcelId).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function groupCard(g) {
    var kinds = KIND_ORDER.filter(function (k) { return g.kinds[k]; }).map(function (k) { return chip(KIND_LABEL[k] + (g.kinds[k] > 1 ? ' x' + g.kinds[k] : ''), 'bg-sand'); }).join(' ');
    var notes = g.notes.slice(0, 4).map(function (n) { return '<p class="mt-1 text-sm"><span class="text-forest/60">' + esc(KIND_LABEL[n.kind] || n.kind) + ':</span> ' + esc(n.text) + '</p>'; }).join('');
    var more = g.notes.length > 4 ? '<p class="mt-1 text-xs text-forest/60">and ' + (g.notes.length - 4) + ' more notes</p>' : '';
    var key = esc(g.key), busy = ST.busy[g.key];
    var stBtns = LOG_STATUS.map(function (s) { return '<button type="button" class="' + (g.status === s[0] ? BTN_ON : BTN) + '" data-hn-act="set-status" data-key="' + key + '" data-status="' + s[0] + '"' + (busy ? ' disabled' : '') + '>' + esc(s[1]) + '</button>'; }).join(' ');
    var noteOpen = ST.openNote[g.key];
    return '<li class="' + CARD + '"><div class="flex flex-wrap items-start justify-between gap-2"><div><p class="font-semibold">' + esc(g.address || 'Unknown address') + '</p>' +
      '<p class="text-xs text-forest/60 mt-0.5">' + (g.homeN ? 'Home #' + g.homeN + ' · ' : 'Not outlined · ') + 'Lot ' + esc(g.parcelId) + ' · ' + g.people + (g.people === 1 ? ' person' : ' people') + ' · last report ' + esc(fmtTime(g.last)) + '</p></div>' + statusChip(g.status) + '</div>' +
      '<div class="mt-2 flex flex-wrap gap-1.5">' + kinds + '</div>' + notes + more +
      (g.adminNote ? '<p class="mt-2 text-sm rounded-xl bg-mist px-3 py-2"><span class="' + EYE + '">Your note</span><br>' + esc(g.adminNote) + '</p>' : '') +
      '<div class="mt-3 flex flex-wrap gap-2"><button type="button" class="' + BTN_ON + '" data-hn-act="show-map" data-key="' + key + '">Show on map</button>' + stBtns +
      '<button type="button" class="' + BTN + '" data-hn-act="toggle-note" data-key="' + key + '">' + (g.adminNote ? 'Edit note' : 'Add note') + '</button></div>' +
      (noteOpen ? '<div class="mt-2 flex gap-2"><input type="text" maxlength="300" value="' + esc(g.adminNote) + '" placeholder="A note only you can see" class="flex-1 rounded-2xl border border-forest/15 bg-paper px-3.5 py-2 text-sm" data-hn-input="note" data-key="' + key + '"><button type="button" class="' + BTN_ON + '" data-hn-act="save-note" data-key="' + key + '">Save</button></div>' : '') + '</li>';
  }
  function checksBody() {
    var live = ST.flagsLive, groups = filteredGroups(), f = ST.flt;
    var all = groupFlags(live || []), nNew = all.filter(function (g) { return g.status === 'new'; }).length, nChk = all.filter(function (g) { return g.status === 'checking'; }).length;
    var outl = {}; if (ST.homes) Object.keys(ST.homes).forEach(function (p) { outl[p] = true; });
    var wants = groupWants(ST.wants || [], ST.homes ? outl : null), recent = ST.recent || [];
    var loadingAny = ST.loading.flags || ST.loading.wants || ST.loading.recent;
    var stOpt = [['open', 'New and checking'], ['done', 'Fixed and won\'t fix'], ['all', 'Everything']].map(function (o) { return '<option value="' + o[0] + '"' + (f.status === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');
    var kOpt = '<option value="">Any problem</option>' + KIND_ORDER.map(function (k) { return '<option value="' + k + '"' + (f.kind === k ? ' selected' : '') + '>' + esc(KIND_LABEL[k]) + '</option>'; }).join('');
    var nums = groups.filter(function (g) { return g.homeN; }).map(function (g) { return g.homeN; });
    var top = topPicked(recent, 8), qs = groupQuestions(recent);
    var h = '';
    h += (ST.flash ? '<p class="mt-4 text-sm bg-mist rounded-xl px-3 py-2" role="status">' + esc(ST.flash) + '</p>' : '');
    h += errBox(['flags', 'wants', 'recent', 'done']);
    h += '<div class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">' +
      [['New reports', nNew, 'houses to look at'], ['Checking', nChk, 'houses you are looking at'], ['Not measured yet', wants.length, 'houses people picked'], ['Records loaded', recent.length, 'latest activity']].map(function (c) { return '<div class="' + CARD + '"><p class="' + EYE + '">' + c[0] + '</p><p class="font-display text-3xl mt-1">' + (loadingAny && live === null ? '…' : c[1]) + '</p><p class="text-xs text-forest/60">' + c[2] + '</p></div>'; }).join('') + '</div>';
    h += '<div class="mt-8"><h2 class="' + H2 + '">Outlines people say look wrong</h2><p class="text-sm text-forest/70 mt-1">One card per house. Tap Show on map to compare the outline with the photo, fix the house (re-outline it), then mark it Fixed.</p>' +
      '<div class="mt-3 flex flex-wrap gap-2 items-end"><label class="text-sm font-medium">Show<select class="mt-1 block rounded-2xl border border-forest/15 bg-paper px-3 py-2 text-sm" data-hn-input="flt-status">' + stOpt + '</select></label>' +
      '<label class="text-sm font-medium">Problem<select class="mt-1 block rounded-2xl border border-forest/15 bg-paper px-3 py-2 text-sm" data-hn-input="flt-kind">' + kOpt + '</select></label>' +
      '<label class="text-sm font-medium">Search<input type="search" value="' + esc(f.q) + '" placeholder="Address or home number" class="mt-1 block rounded-2xl border border-forest/15 bg-paper px-3.5 py-2 text-sm" data-hn-input="flt-q"></label>' +
      '<button type="button" class="' + BTN + '" data-hn-act="copy-nums"' + (nums.length ? '' : ' disabled') + '>Copy home numbers (' + nums.length + ')</button>' +
      '<button type="button" class="' + BTN + '" data-hn-act="csv-flags"' + (groups.length ? '' : ' disabled') + '>Download CSV</button>' +
      '<button type="button" class="' + BTN + '" data-hn-act="reload">Reload</button></div>' +
      '<ul class="mt-4 grid gap-3 lg:grid-cols-2">' + (groups.length ? groups.map(groupCard).join('') : '<li class="text-sm text-forest/70">' + (loadingAny && live === null ? 'Loading…' : (live && live.length === 0 && f.status === 'open' ? 'No reports waiting. When someone taps "Something look wrong?" it shows up here.' : 'Nothing matches.')) + '</li>') + '</ul></div>';
    h += '<div class="mt-10"><h2 class="' + H2 + '">Houses people picked that are not measured yet</h2><p class="text-sm text-forest/70 mt-1">Do these next. The count is how many different visitors picked the house.</p>' +
      '<div class="mt-3 flex flex-wrap gap-2"><button type="button" class="' + BTN + '" data-hn-act="copy-wants"' + (wants.length ? '' : ' disabled') + '>Copy these addresses</button></div>' +
      '<ul class="mt-3 grid gap-2 sm:grid-cols-2">' + (wants.length ? wants.slice(0, 40).map(function (w) { return '<li class="' + CARD + ' flex items-center justify-between gap-3"><div><p class="font-semibold text-sm">' + esc(w.address) + '</p><p class="text-xs text-forest/60">' + w.picks + (w.picks === 1 ? ' visitor' : ' visitors') + ' · ' + esc(fmtTime(w.last)) + '</p></div><button type="button" class="' + BTN + '" data-hn-act="show-want" data-pid="' + esc(w.parcelId) + '">Show on map</button></li>'; }).join('') : '<li class="text-sm text-forest/70">' + (ST.wants === null ? 'Loading…' : 'None yet.') + '</li>') + '</ul></div>';
    h += '<div class="mt-10 grid gap-6 lg:grid-cols-2"><div><h2 class="' + H2 + '">Most picked houses lately</h2><ul class="mt-3 grid gap-2">' +
      (top.length ? top.map(function (t) { return '<li class="' + CARD + ' flex items-center justify-between gap-3"><span class="text-sm font-semibold">' + esc(t.address) + '</span><span class="text-xs text-forest/60">' + t.picks + (t.picks === 1 ? ' pick' : ' picks') + '</span></li>'; }).join('') : '<li class="text-sm text-forest/70">' + (ST.recent === null ? 'Loading…' : 'Nothing yet.') + '</li>') + '</ul></div>' +
      '<div><h2 class="' + H2 + '">Questions the Helper could not answer</h2><p class="text-sm text-forest/70 mt-1">Only saved when logChats is true in hn-config.js. Numbers and emails are blanked out first.</p><ul class="mt-3 grid gap-2">' +
      (qs.length ? qs.slice(0, 15).map(function (q) { return '<li class="' + CARD + ' text-sm">' + esc(q.text) + ' <span class="text-xs text-forest/60">x' + q.count + ' · ' + esc(fmtTime(q.last)) + '</span></li>'; }).join('') : '<li class="text-sm text-forest/70">None saved.</li>') + '</ul></div></div>';
    return h;
  }

  /* ================= drawing: Lawn plans ================= */
  function sfilter() {
    var f = ST.sflt, q = f.q.trim().toLowerCase();
    return (ST.signups || []).filter(function (s) {
      if (f.status !== 'all' && s.status !== f.status) return false;
      if (q && [s.name, s.email, s.phone, s.address].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function telLink(p) { var d = String(p || '').replace(/\D/g, ''); return d ? '+' + (d.length === 10 ? '1' : '') + d : ''; }
  function signupCard(s) {
    var tel = telLink(s.phone), busy = ST.busy['s' + s.id];
    var btns = SIGNUP_STATUS.map(function (o) { return '<button type="button" class="' + (s.status === o[0] ? BTN_ON : BTN) + '" data-hn-act="set-signup" data-id="' + esc(s.id) + '" data-status="' + o[0] + '"' + (busy ? ' disabled' : '') + '>' + esc(o[1]) + '</button>'; }).join(' ');
    var noteOpen = ST.openNote['s' + s.id];
    return '<li class="' + CARD + '"><div class="flex flex-wrap items-start justify-between gap-2"><div><p class="font-semibold">' + esc(s.name) + '</p><p class="text-sm">' + esc(s.address) + '</p></div><div class="text-right"><p class="font-display text-xl">$' + esc(s.monthly) + '<span class="text-xs font-sans text-forest/60"> / month</span></p><p class="text-xs text-forest/60">about $' + esc(s.weekly) + ' a week</p></div></div>' +
      '<p class="mt-1 text-sm">' + (s.plan === 'premium' ? 'Premium' : 'Basic') + ' · ' + esc(s.visits) + ' visit' + (s.visits === 1 ? '' : 's') + ' per ' + esc(s.per) + ' · billed ' + esc(s.billing) + ' · $' + esc(s.perVisit) + ' a visit · about ' + esc(Math.round(s.minutes)) + ' min</p>' +
      '<p class="mt-1 text-sm">' + (tel ? '<a class="underline font-semibold" href="tel:' + esc(tel) + '">' + esc(s.phone) + '</a> · <a class="underline font-semibold" href="sms:' + esc(tel) + '">Text</a>' : '') + (tel && s.email ? ' · ' : '') + (s.email ? '<a class="underline font-semibold" href="mailto:' + esc(s.email) + '">' + esc(s.email) + '</a>' : '') + '</p>' +
      '<p class="mt-1 text-xs text-forest/60">Lawn ' + esc(HN.fmtNum(s.grass)) + ' · driveway ' + esc(HN.fmtNum(s.drive)) + ' · walks ' + esc(HN.fmtNum(s.path)) + ' sq ft · Home #' + esc(s.homeN) + ' · signed up ' + esc(fmtTime(s.ts)) + '</p>' +
      (s.notes ? '<p class="mt-2 text-sm rounded-xl bg-mist px-3 py-2"><span class="' + EYE + '">Their note</span><br>' + esc(s.notes) + '</p>' : '') +
      (s.adminNote ? '<p class="mt-2 text-sm rounded-xl bg-sand/60 px-3 py-2"><span class="' + EYE + '">Your note</span><br>' + esc(s.adminNote) + '</p>' : '') +
      '<div class="mt-3 flex flex-wrap gap-2">' + btns + '<button type="button" class="' + BTN + '" data-hn-act="toggle-note" data-key="s' + esc(s.id) + '">' + (s.adminNote ? 'Edit note' : 'Add note') + '</button></div>' +
      (noteOpen ? '<div class="mt-2 flex gap-2"><input type="text" maxlength="300" value="' + esc(s.adminNote) + '" placeholder="A note only you can see" class="flex-1 rounded-2xl border border-forest/15 bg-paper px-3.5 py-2 text-sm" data-hn-input="snote" data-id="' + esc(s.id) + '"><button type="button" class="' + BTN_ON + '" data-hn-act="save-snote" data-id="' + esc(s.id) + '">Save</button></div>' : '') + '</li>';
  }
  function lawnBody() {
    var rows = sfilter(), all = ST.signups || [], f = ST.sflt;
    var cnt = {}; all.forEach(function (s) { cnt[s.status] = (cnt[s.status] || 0) + 1; });
    var tabs = [['new', 'New'], ['contacted', 'Contacted'], ['active', 'Active'], ['declined', 'Declined'], ['all', 'All']].map(function (o) { return '<button type="button" class="' + (f.status === o[0] ? BTN_ON : BTN) + '" data-hn-act="signup-filter" data-status="' + o[0] + '">' + o[1] + (o[0] === 'all' ? ' (' + all.length + ')' : ' (' + (cnt[o[0]] || 0) + ')') + '</button>'; }).join(' ');
    var monthly = all.filter(function (s) { return s.status === 'active'; }).reduce(function (a, s) { return a + s.monthly; }, 0);
    return (ST.flash ? '<p class="mt-4 text-sm bg-mist rounded-xl px-3 py-2" role="status">' + esc(ST.flash) + '</p>' : '') + errBox(['signups']) +
      '<div class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">' + [['New sign-ups', cnt['new'] || 0, 'waiting for a call'], ['Active customers', cnt['active'] || 0, 'on a lawn plan'], ['Active per month', '$' + monthly, 'estimated total'], ['All sign-ups', all.length, 'newest 300 shown']].map(function (c) { return '<div class="' + CARD + '"><p class="' + EYE + '">' + c[0] + '</p><p class="font-display text-3xl mt-1">' + (ST.signups === null ? '…' : c[1]) + '</p><p class="text-xs text-forest/60">' + c[2] + '</p></div>'; }).join('') + '</div>' +
      '<div class="mt-6 flex flex-wrap gap-2 items-end">' + tabs + '<label class="text-sm font-medium ml-auto">Search<input type="search" value="' + esc(f.q) + '" placeholder="Name, phone, email or address" class="mt-1 block rounded-2xl border border-forest/15 bg-paper px-3.5 py-2 text-sm" data-hn-input="sflt-q"></label>' +
      '<button type="button" class="' + BTN + '" data-hn-act="csv-signups"' + (rows.length ? '' : ' disabled') + '>Download CSV</button><button type="button" class="' + BTN + '" data-hn-act="reload">Reload</button></div>' +
      '<ul class="mt-4 grid gap-3 lg:grid-cols-2">' + (rows.length ? rows.map(signupCard).join('') : '<li class="text-sm text-forest/70">' + (ST.signups === null ? 'Loading…' : (all.length ? 'Nothing matches.' : 'No sign-ups yet. When someone joins the Summer Lawn Plan on the lawn page it shows up here.')) + '</li>') + '</ul>';
  }

  /* ================= actions ================= */
  function groupByKey(key) { var rows = (ST.flagsLive || []).concat(ST.flagsDone || []); var g = groupFlags(rows).filter(function (x) { return x.key === key; })[0]; return g || null; }
  function batchUpdate(col, ids, fields) {
    var d = fdb(); if (!d) return Promise.reject({ code: 'no-db' });
    var stamp = root.firebase.firestore.FieldValue.serverTimestamp(), jobs = [], i = 0;
    while (i < ids.length) {                         /* a batch holds up to 500 writes */
      var b = d.batch(); ids.slice(i, i + 400).forEach(function (id) { b.update(d.collection(col).doc(id), Object.assign({}, fields, { updatedAt: stamp })); }); jobs.push(b.commit()); i += 400;
    }
    return Promise.all(jobs);
  }
  function flagRowsOf(key) { return (ST.flagsLive || []).concat(ST.flagsDone || []).filter(function (r) { return r.type === 'flag' && (r.parcelId || 'n' + r.homeN) === key; }); }
  function resort() {
    var all = (ST.flagsLive || []).concat(ST.flagsDone || []);
    ST.flagsLive = all.filter(function (r) { return r.status === 'new' || r.status === 'checking'; });
    if (ST.flagsDone !== null) ST.flagsDone = all.filter(function (r) { return r.status === 'fixed' || r.status === 'wont_fix'; });
  }
  function setGroupStatus(key, status) {
    var g = groupByKey(key); if (!g || ST.busy[key]) return;
    var rows = flagRowsOf(key), ids = rows.filter(function (r) { return r.status !== status; }).map(function (r) { return r.id; });
    if (!ids.length) return;
    ST.busy[key] = true; refresh();
    batchUpdate('hire_house_log', ids, { status: status, adminNote: g.adminNote || '' }).then(function () {
      rows.forEach(function (r) { if (ids.indexOf(r.id) >= 0) r.status = status; });
      resort(); ST.busy[key] = false; flash('Saved: ' + (g.address || 'that house') + ' is now ' + labelOf(LOG_STATUS, status).toLowerCase() + '.');
    }, function (e) { ST.busy[key] = false; flash(errText(e)); });
  }
  function saveGroupNote(key, text) {
    var g = groupByKey(key); if (!g || ST.busy[key]) return; text = String(text || '').slice(0, 300);
    var rows = flagRowsOf(key), byStatus = {}; rows.forEach(function (r) { (byStatus[r.status] = byStatus[r.status] || []).push(r.id); });
    ST.busy[key] = true; refresh();
    Promise.all(Object.keys(byStatus).map(function (st) { return batchUpdate('hire_house_log', byStatus[st], { status: st, adminNote: text }); })).then(function () {
      rows.forEach(function (r) { r.adminNote = text; }); ST.openNote[key] = false; ST.busy[key] = false; flash('Note saved.');
    }, function (e) { ST.busy[key] = false; flash(errText(e)); });
  }
  function setSignupStatus(id, status) {
    var s = (ST.signups || []).filter(function (x) { return x.id === id; })[0]; if (!s || ST.busy['s' + id]) return;
    ST.busy['s' + id] = true; refresh();
    batchUpdate('hire_lawn_signups', [id], { status: status, adminNote: s.adminNote || '' }).then(function () { s.status = status; ST.busy['s' + id] = false; flash(s.name + ' is now ' + labelOf(SIGNUP_STATUS, status).toLowerCase() + '.'); }, function (e) { ST.busy['s' + id] = false; flash(errText(e)); });
  }
  function saveSignupNote(id, text) {
    var s = (ST.signups || []).filter(function (x) { return x.id === id; })[0]; if (!s) return; text = String(text || '').slice(0, 300); ST.busy['s' + id] = true; refresh();
    batchUpdate('hire_lawn_signups', [id], { status: s.status, adminNote: text }).then(function () { s.adminNote = text; ST.openNote['s' + id] = false; ST.busy['s' + id] = false; flash('Note saved.'); }, function (e) { ST.busy['s' + id] = false; flash(errText(e)); });
  }
  function copy(text, okMsg) {
    var done = function () { flash(okMsg); };
    try { if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { flash('Could not copy. Select the text yourself: ' + text.slice(0, 120)); }); return; } } catch (e) { /* fall through */ }
    flash('Could not copy on this browser.');
  }
  function download(name, text) {
    try { var a = doc.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); a.download = name; doc.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch (e) { flash('Could not make the file.'); }
  }

  /* ================= the "Show on map" window ================= */
  var libsP = null, dataP = null;
  function loadScript(src) { return new Promise(function (ok, no) { var s = doc.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { no(new Error('load ' + src)); }; doc.head.appendChild(s); }); }
  function libs() {
    if (libsP) return libsP; var base = (root.HN_ADMIN_HN_DIR || 'hn/');
    libsP = Promise.resolve().then(function () { return root.HNBase || loadScript(base + 'hn-basemap.js'); }).then(function () { return root.HNMap || loadScript(base + 'hn-map.js'); }).catch(function (e) { libsP = null; throw e; });
    return libsP;
  }
  function mapData() {
    if (dataP) return dataP; var raw = root.HN_CONFIG || {}, base = raw.dataBase || 'hn/data/', pu = raw.parcelsUrl || 'data/briarcliff.json';
    function gj(u) { return root.fetch(u).then(function (r) { if (!r.ok) throw new Error(u); return r.json(); }); }
    dataP = Promise.all([gj(base + 'homes.json'), gj(base + 'outlines.json'), gj(base + 'offsets.json').catch(function () { return { dxM: 0, dyM: 0, homes: {} }; }), gj(pu)]).then(function (r) {
      return { homes: r[0], outlines: r[1], offsets: r[2], parcels: r[3].parcels.features, buildings: r[3].buildings.features, bounds: r[3].bounds };
    }).catch(function (e) { dataP = null; throw e; });
    return dataP;
  }
  function closeMap() { if (ST.map) { try { ST.map.ctrl && ST.map.ctrl.destroy(); } catch (e) { /* ignore */ } ST.map = null; } var m = doc.getElementById('hnAdminModal'); if (m) m.remove(); }
  function openMap(pid, title, lines) {
    closeMap();
    var m = doc.createElement('div'); m.id = 'hnAdminModal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'House on the map');
    m.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:14px';
    m.innerHTML = '<div style="background:#FBFAF7;border-radius:22px;width:min(980px,100%);max-height:94vh;overflow:auto;padding:16px 18px;box-shadow:0 20px 60px rgba(0,0,0,.35)">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div><p style="font:600 12px DM Sans,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#1A7A6D;margin:0">House on the map</p><h2 style="font:500 24px Fraunces,Georgia,serif;margin:2px 0 0">' + esc(title) + '</h2></div>' +
      '<button type="button" data-hn-act="close-map" aria-label="Close" style="border:0;background:#E8DFD0;border-radius:99px;width:38px;height:38px;font-size:22px;cursor:pointer">&times;</button></div>' +
      '<p id="hnAdminMapMsg" style="margin:8px 0;font-size:14px;color:rgba(15,61,51,.75)">' + lines + '</p>' +
      '<div id="hnAdminMapBox" style="position:relative;height:min(62vh,560px);border-radius:16px;overflow:hidden;background:#E9E3D4"></div>' +
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button type="button" class="' + BTN + '" data-hn-act="map-outline">Hide the outline</button><button type="button" class="' + BTN + '" data-hn-act="map-base">Photo: on</button><button type="button" class="' + BTN_ON + '" data-hn-act="close-map">Close</button></div></div>';
    doc.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) closeMap(); });
    var msg = doc.getElementById('hnAdminMapMsg');
    Promise.all([libs(), mapData()]).then(function (r) {
      var d = r[1], box = doc.getElementById('hnAdminMapBox'); if (!box || !doc.getElementById('hnAdminModal')) return;
      var ctrl = root.HNMap.create({ maplibregl: root.maplibregl, container: box, style: root.HNBase.styleWithImagery(), homes: d.homes, outlines: d.outlines, parcels: d.parcels, buildings: d.buildings, bounds: d.bounds,
        labelLayers: root.HNBase.roadLabelLayers(), offsets: d.offsets, reduceMotion: true, padding: { top: 30, bottom: 30, left: 30, right: 30 }, attributionPosition: 'bottom-right' });
      ST.map = { ctrl: ctrl, outline: true, photo: true };
      ctrl.on('ready', function () { ctrl.setBase('aerial'); if (!ctrl.selectPid(pid, { from: 'api', instant: true })) msg.textContent = 'This house is not in the map data.'; });
      ctrl.on('error', function (e) { if (root.console) console.warn('admin map:', e && e.message); });
    }).catch(function (e) { msg.textContent = 'The map could not load (' + (e && e.message || 'error') + ').'; });
  }
  function toggleOutline(btn) {
    if (!ST.map) return; ST.map.outline = !ST.map.outline; var v = ST.map.outline ? 'visible' : 'none', mp = ST.map.ctrl.map;
    ['hn-reveal-fill', 'hn-reveal-line'].forEach(function (id) { try { mp.setLayoutProperty(id, 'visibility', v); } catch (e) { /* layer not there yet */ } });
    btn.textContent = ST.map.outline ? 'Hide the outline' : 'Show the outline';
  }
  function toggleBase(btn) { if (!ST.map) return; ST.map.photo = !ST.map.photo; ST.map.ctrl.setBase(ST.map.photo ? 'aerial' : 'street'); btn.textContent = ST.map.photo ? 'Photo: on' : 'Photo: off (street map)'; }

  /* ================= one set of listeners on the document (installed once) ================= */
  var wired = false;
  function wire() {
    if (wired) return; wired = true;
    doc.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-hn-act]'); if (!t) return;
      var act = t.getAttribute('data-hn-act'), key = t.getAttribute('data-key'), id = t.getAttribute('data-id'), status = t.getAttribute('data-status');
      if (t.disabled) return;
      if (act === 'reload') { if (currentTab() === 'lawnplans') loadSignups(true); else { loadChecks(true); } refresh(); return; }
      if (act === 'set-status') return setGroupStatus(key, status);
      if (act === 'toggle-note') { ST.openNote[key] = !ST.openNote[key]; refresh(); return; }
      if (act === 'save-note') { var inp = doc.querySelector('[data-hn-input="note"][data-key="' + key + '"]'); return saveGroupNote(key, inp ? inp.value : ''); }
      if (act === 'save-snote') { var i2 = doc.querySelector('[data-hn-input="snote"][data-id="' + id + '"]'); return saveSignupNote(id, i2 ? i2.value : ''); }
      if (act === 'set-signup') return setSignupStatus(id, status);
      if (act === 'signup-filter') { ST.sflt.status = status; refresh(); return; }
      if (act === 'show-map') { var g = groupByKey(key); if (g) openMap(g.parcelId, g.address || 'House', g.homeN ? 'Home #' + g.homeN + '. Reports: ' + KIND_ORDER.filter(function (k) { return g.kinds[k]; }).map(function (k) { return KIND_LABEL[k]; }).join(', ') + '.' : 'No outline yet.'); return; }
      if (act === 'show-want') { var pid = t.getAttribute('data-pid'); var w = groupWants(ST.wants || [], null).filter(function (x) { return x.parcelId === pid; })[0]; openMap(pid, w ? w.address : 'House', 'No outline yet. This is the lot people picked.'); return; }
      if (act === 'close-map') return closeMap();
      if (act === 'map-outline') return toggleOutline(t);
      if (act === 'map-base') return toggleBase(t);
      if (act === 'copy-nums') { var nums = filteredGroups().filter(function (g2) { return g2.homeN; }).map(function (g2) { return g2.homeN; }); return copy(nums.join(', '), 'Copied ' + nums.length + ' home numbers.'); }
      if (act === 'copy-wants') { var ws = groupWants(ST.wants || [], ST.homes || null).map(function (w2) { return w2.address; }); return copy(ws.join('\n'), 'Copied ' + ws.length + ' addresses.'); }
      if (act === 'csv-flags') {
        var rows = []; filteredGroups().forEach(function (g3) { var ids = {}; g3.ids.forEach(function (x) { ids[x] = 1; }); (ST.flagsLive || []).concat(ST.flagsDone || []).forEach(function (r) { if (ids[r.id]) rows.push([fmtTime(r.ts), r.status, r.homeN, r.address, r.parcelId, r.kind, r.note, r.adminNote]); }); });
        return download('house-reports.csv', toCsv(['time', 'status', 'home number', 'address', 'lot id', 'problem', 'note', 'boss note'], rows));
      }
      if (act === 'csv-signups') return download('lawn-plan-signups.csv', toCsv(['time', 'status', 'name', 'phone', 'email', 'address', 'plan', 'visits', 'per', 'billing', 'per visit', 'weekly', 'monthly', 'lawn sqft', 'driveway sqft', 'walks sqft', 'notes', 'boss note'],
        sfilter().map(function (s) { return [fmtTime(s.ts), s.status, s.name, s.phone, s.email, s.address, s.plan, s.visits, s.per, s.billing, s.perVisit, s.weekly, s.monthly, s.grass, s.drive, s.path, s.notes, s.adminNote]; })));
    });
    doc.addEventListener('change', function (e) {
      var t = e.target, k = t && t.getAttribute && t.getAttribute('data-hn-input'); if (!k) return;
      if (k === 'flt-status') { ST.flt.status = t.value; if (t.value !== 'open') loadDone(); refresh(); }
      if (k === 'flt-kind') { ST.flt.kind = t.value; refresh(); }
    });
    var typing = 0;
    doc.addEventListener('input', function (e) {
      var t = e.target, k = t && t.getAttribute && t.getAttribute('data-hn-input'); if (!k) return;
      if (k !== 'flt-q' && k !== 'sflt-q') return;
      if (k === 'flt-q') ST.flt.q = t.value; else ST.sflt.q = t.value;
      clearTimeout(typing); typing = setTimeout(function () {          /* redraw the list only, keep the cursor in the box */
        var pos = t.selectionStart, id = k; refresh(); var again = doc.querySelector('[data-hn-input="' + id + '"]'); if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (er) { /* ignore */ } }
      }, 220);
    });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && doc.getElementById('hnAdminModal')) closeMap(); });
  }

  /* ================= what index.html calls ================= */
  api.render = function (tab) {
    ST.tab = tab === 'lawnplans' ? 'lawnplans' : 'housechecks'; wire();
    if (ST.tab === 'lawnplans') {
      loadSignups(false);
      return wrapPage('Lawn plans', 'Summer Lawn Plan sign-ups from the lawn page. Call or text the person, then mark them Contacted. The price on each card is the estimate they saw.', lawnBody());
    }
    loadChecks(false);
    return wrapPage('House checks', 'What visitors tell us about the map: outlines that look wrong, and houses we have not measured yet. Nothing here shows names or phone numbers.', checksBody());
  };
  api.refresh = refresh;
  api._state = ST;
  return api;
});

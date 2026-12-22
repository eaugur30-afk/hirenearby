/* hn-log.js  (writes the house log, version 1.0.0)
   Every record is a tiny, checked document in Firestore collection "hire_house_log":
     select   a visitor picked a house on the map       (kind: tap, search or helper)
     want     a visitor picked a house with NO outline  (so you know which ones to do next)
     flag     a visitor says an outline looks wrong      (kind: lawn, driveway, walks, wrong_house, photo, other)
     question the Helper could not answer (only when logChats is true; numbers and emails are blanked out first)
   It never stores names, phone numbers or emails. Nothing is sent if Firebase is not set up (it just does nothing).
   The same checks run here and in firestore-rules-additions.txt, so a bad record is refused on both sides. */
(function (root, factory) {
  var HNc = (typeof module === 'object' && module.exports) ? require('./hn-core.js') : root.HN;
  var api = factory(HNc);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HNLog = api;
})(typeof self !== 'undefined' ? self : this, function (HN) {
  'use strict';

  var MAX_PER_VISIT = 40;     /* a visitor can only create this many records per visit (a stuck loop cannot flood the log) */

  /* o: { db, firebase, cfg, dv, sid }  (db = firebase.firestore(); firebase = the global; dv = data version string) */
  function create(o) {
    o = o || {};
    var cfg = HN.cfg(o.cfg || {}), logChats = !!(o.cfg && o.cfg.logChats);
    var sid = o.sid || (function () {
      try { var s = root.sessionStorage.getItem('hn_sid'); if (s && /^[a-z0-9]{8,32}$/.test(s)) return s; s = HN.newSid(); root.sessionStorage.setItem('hn_sid', s); return s; }
      catch (e) { return HN.newSid(); }
    })();
    var enabled = !!(o.db && o.firebase && o.firebase.firestore && o.firebase.firestore.FieldValue);
    var sent = {}, count = 0, results = [];

    function write(type, kind, info) {
      info = info || {};
      var made = HN.makeLogDoc({ type: type, kind: kind, homeN: info.n, parcelId: info.pid, address: info.address, note: info.note, sid: sid, dv: o.dv });
      var res = { type: type, kind: kind, ok: false };
      if (made.error) { res.error = made.error; results.push(res); return Promise.resolve(res); }
      if (sent[made.id]) { res.ok = true; res.dup = true; return Promise.resolve(res); }
      if (count >= MAX_PER_VISIT) { res.error = 'limit'; return Promise.resolve(res); }
      sent[made.id] = 1; count++; res.id = made.id;
      if (!enabled) { res.error = 'off'; results.push(res); return Promise.resolve(res); }
      var data = Object.assign({}, made.data, { ts: o.firebase.firestore.FieldValue.serverTimestamp() });
      return o.db.collection('hire_house_log').doc(made.id).set(data).then(function () { res.ok = true; results.push(res); return res; },
        function (err) { res.error = String((err && err.code) || err); results.push(res); return res; });
    }

    var api = {
      sid: sid, enabled: enabled, results: results,
      select: function (info, kind) { return write('select', kind || 'tap', info); },
      want: function (info, kind) { return write('want', kind || 'tap', info); },
      /* kinds: array of 'lawn','driveway','walks','wrong_house','photo','other'; one record per kind */
      flag: function (info, kinds, note) {
        var list = (kinds && kinds.length ? kinds : ['other']).slice(0, 6), all = [];
        list.forEach(function (k) { all.push(write('flag', k, Object.assign({}, info, { note: note }))); });
        return Promise.all(all).then(function (rs) { return { ok: rs.some(function (r) { return r.ok; }), results: rs }; });
      },
      question: function (text, seq) {
        if (!logChats) return Promise.resolve({ ok: false, error: 'chats-not-saved' });
        var n = Math.max(1, Math.min(5, parseInt(seq, 10) || 1));
        return write('question', 'unknown' + n, { note: text });
      },
      logChats: logChats
    };
    return api;
  }

  return { create: create, MAX_PER_VISIT: MAX_PER_VISIT };
});

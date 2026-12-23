/* hn-pay.js  (HireNearby helper pay plans)
   Pure logic only: no page code and no network calls. It works in the browser (window.HNPay) and in Node (require).
   A pay plan is five numbers the boss picks: the day it starts, the starting pay per hour, how much each raise is,
   how many months pass between raises, and (optionally) a top pay where the raises stop.
   Example: starts Dec 23, $10.00 an hour, +$2.50 every 2 months, top $15.00  ->  $10.00, then $12.50 on Feb 23, then $15.00 on Apr 23.
   Dates are plain calendar dates in Kansas City time, written 'YYYY-MM-DD'. The same five numbers are saved as
   payStart, payBase, payRaise, payEvery, payMax (see toRecord / fromRecord) and firestore.rules checks the same limits. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HNPay = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var HNPay = {};

  /* limits: keep these the same as hire_staff in firestore.rules */
  HNPay.LIMITS = { base: [1, 100], raise: [0, 50], every: [1, 24], max: [1, 200] };
  HNPay.RECORD_KEYS = ['payStart', 'payBase', 'payRaise', 'payEvery', 'payMax'];
  /* what the form starts with when a helper has no plan yet (the boss can change every number) */
  HNPay.STARTER = { base: 10, raise: 2.5, every: 2, max: 15 };

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function round2(x) { return Math.round(x * 100) / 100; }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function daysIn(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }   // m is 1 to 12

  /* ---------- dates ---------- */
  HNPay.parseYmd = function (s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
    return { y: y, m: mo, d: d };
  };
  HNPay.ymd = function (y, m, d) { return y + '-' + pad(m) + '-' + pad(d); };
  /* the same day of the month, n months later (Jan 31 + 1 month = Feb 28 or 29) */
  HNPay.addMonths = function (ymd, n) {
    var p = HNPay.parseYmd(ymd);
    if (!p || !isNum(n)) return null;
    var t = p.y * 12 + (p.m - 1) + n, y = Math.floor(t / 12), m = (t % 12) + 1;
    return HNPay.ymd(y, m, Math.min(p.d, daysIn(y, m)));
  };
  HNPay.fmtDate = function (ymd) {
    var p = HNPay.parseYmd(ymd);
    return p ? MONTHS[p.m - 1] + ' ' + p.d + ', ' + p.y : '';
  };

  /* ---------- money text ---------- */
  HNPay.money = function (n) { return isNum(Number(n)) ? '$' + Number(n).toFixed(2) : ''; };
  HNPay.rateText = function (n) { return HNPay.money(n) + ' an hour'; };

  /* ---------- the plan itself ---------- */
  function num(v) {
    if (v == null) return NaN;
    if (typeof v === 'string') { v = v.replace(/[$,\s]/g, ''); if (v === '') return NaN; }
    var x = Number(v);
    return isFinite(x) ? x : NaN;
  }
  /* form is {start, base, raise, every, max} as typed (text is fine). Returns a list of plain-English problems; empty = good. */
  HNPay.problems = function (form) {
    var f = form || {}, out = [], L = HNPay.LIMITS;
    if (!HNPay.parseYmd(f.start)) out.push('Pick the day the plan starts.');
    var base = num(f.base), raise = num(f.raise), every = num(f.every);
    if (!(base >= L.base[0] && base <= L.base[1])) out.push('Starting pay should be between $' + L.base[0] + ' and $' + L.base[1] + ' an hour.');
    if (!(raise >= L.raise[0] && raise <= L.raise[1])) out.push('The raise should be between $' + L.raise[0] + ' and $' + L.raise[1] + ' an hour. Use 0 for no raises.');
    if (!(every >= L.every[0] && every <= L.every[1] && Math.floor(every) === every)) out.push('Months between raises should be a whole number from ' + L.every[0] + ' to ' + L.every[1] + '.');
    var hasMax = !(f.max == null || String(f.max).trim() === '');
    if (hasMax) {
      var max = num(f.max);
      if (!(max >= L.max[0] && max <= L.max[1])) out.push('Top pay should be between $' + L.max[0] + ' and $' + L.max[1] + ' an hour, or left empty for no top.');
      else if (base >= L.base[0] && base <= L.base[1] && max < base) out.push('Top pay can’t be lower than the starting pay.');
    }
    return out;
  };
  /* typed values -> a clean plan {start, base, raise, every, max|null}, or null when something is wrong */
  HNPay.fromForm = function (form) {
    if (HNPay.problems(form).length) return null;
    var f = form, hasMax = !(f.max == null || String(f.max).trim() === '');
    return { start: String(f.start), base: round2(num(f.base)), raise: round2(num(f.raise)), every: num(f.every), max: hasMax ? round2(num(f.max)) : null };
  };
  /* the five saved fields <-> a plan */
  HNPay.toRecord = function (plan) {
    if (!plan) return null;
    var rec = { payStart: plan.start, payBase: plan.base, payRaise: plan.raise, payEvery: plan.every };
    if (plan.max != null) rec.payMax = plan.max;
    return rec;
  };
  HNPay.fromRecord = function (rec) {
    if (!rec || typeof rec !== 'object') return null;
    return HNPay.fromForm({ start: rec.payStart, base: rec.payBase, raise: rec.payRaise, every: rec.payEvery, max: rec.payMax });
  };
  /* the boss keeps one record per helper id: {gabriel: {payStart, ...}}. Bad entries are skipped. */
  HNPay.fromMap = function (map) {
    var out = {};
    if (!map || typeof map !== 'object') return out;
    Object.keys(map).forEach(function (id) { var p = HNPay.fromRecord(map[id]); if (p) out[id] = p; });
    return out;
  };

  /* ---------- the schedule ---------- */
  /* [{from, rate, top}] oldest first. Stops at the top pay, or after limit rows when there is no top. */
  HNPay.steps = function (plan, opts) {
    var limit = (opts && opts.limit) || 8, out = [];
    if (!plan) return out;
    for (var k = 0; k < 600 && out.length < limit; k++) {
      var rate = round2(plan.base + plan.raise * k), top = false;
      if (plan.max != null && rate >= plan.max) { rate = plan.max; top = true; }
      out.push({ from: HNPay.addMonths(plan.start, plan.every * k), rate: rate, top: top });
      if (top || plan.raise === 0) break;
    }
    return out;
  };
  /* dollars per hour in effect on that day, or null when the plan has not started yet */
  HNPay.rateOn = function (plan, ymd) {
    if (!plan || !HNPay.parseYmd(ymd) || ymd < plan.start) return null;
    var best = plan.base;
    for (var k = 0; k < 600; k++) {
      var from = HNPay.addMonths(plan.start, plan.every * k);
      if (from > ymd) break;
      var rate = round2(plan.base + plan.raise * k);
      if (plan.max != null && rate >= plan.max) { best = plan.max; break; }
      best = rate;
      if (plan.raise === 0) break;
    }
    return best;
  };
  /* where things stand today: {started, rate, since, next:{from, rate}|null, atTop, open} */
  HNPay.status = function (plan, todayYmd) {
    var st = { started: false, rate: null, since: null, next: null, atTop: false, open: false };
    if (!plan || !HNPay.parseYmd(todayYmd)) return st;
    var steps = HNPay.steps(plan, { limit: 600 }), cur = -1;
    for (var i = 0; i < steps.length; i++) { if (steps[i].from <= todayYmd) cur = i; else break; }
    if (cur < 0) { st.next = { from: steps[0].from, rate: steps[0].rate }; return st; }
    st.started = true; st.rate = steps[cur].rate; st.since = steps[cur].from;
    if (cur + 1 < steps.length) st.next = { from: steps[cur + 1].from, rate: steps[cur + 1].rate };
    st.atTop = !st.next && (steps[cur].top || plan.raise === 0);
    st.open = plan.max == null && plan.raise > 0;
    return st;
  };

  /* ---------- hours and estimates ---------- */
  /* How long one helper is on a job: the final hours the boss saved (hourly jobs), else the visit time stored with the job,
     else the booked time slot. Returns hours (0 when nothing is known). */
  HNPay.jobHours = function (req) {
    if (!req) return 0;
    var pos = function (v) { v = Number(v); return isFinite(v) && v > 0 ? v : 0; };
    var est = req.estimate || {}, h = 0;
    if (req.payType === 'hour') h = pos(req.hoursFinal) || pos(req.hours);
    if (!h) h = pos(req.crewHours) || pos(est.crewHours);
    if (!h && req.startMs && req.endMs && req.endMs > req.startMs) h = (req.endMs - req.startMs) / 3600000;
    return Math.round(h * 10000) / 10000;
  };
  /* jobs: list of requests. dateOf(ms) -> 'YYYY-MM-DD' in Kansas City time. Returns {hours, pay, rated, unrated}.
     pay adds hours x the rate in effect on each job's day; jobs from before the plan starts count as hours only. */
  HNPay.estimate = function (plan, jobs, dateOf) {
    var out = { hours: 0, pay: 0, rated: 0, unrated: 0 };
    (jobs || []).forEach(function (r) {
      var h = HNPay.jobHours(r);
      out.hours += h;
      var rate = plan && r && r.startMs ? HNPay.rateOn(plan, dateOf(r.startMs)) : null;
      if (rate == null) { out.unrated++; return; }
      out.rated++; out.pay += Math.round(h * rate * 100) / 100;
    });
    out.hours = Math.round(out.hours * 100) / 100;
    out.pay = Math.round(out.pay * 100) / 100;
    return out;
  };
  /* one plain sentence for the Team tab */
  HNPay.summary = function (plan, todayYmd) {
    if (!plan) return '';
    var st = HNPay.status(plan, todayYmd);
    if (!st.started) return 'Starts ' + HNPay.fmtDate(plan.start) + ' at ' + HNPay.rateText(plan.base) + '.';
    var s = HNPay.rateText(st.rate) + ' now';
    if (st.next) s += ', ' + HNPay.rateText(st.next.rate) + ' from ' + HNPay.fmtDate(st.next.from);
    else if (st.atTop) s += ' (top pay)';
    return s + '.';
  };

  return HNPay;
});

/* hn-core.js  (HireNearby lawn tools, version 1.0.0)
   Pure logic only: no page code, no map code, no network calls.
   It works in the browser (window.HN) and in Node (require).
   Everything here is covered by hn/selftest.html and by the tests Claude ran.
   Do not rewrite these functions. Call them. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HN = Object.assign(root.HN || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var HN = { VERSION: '1.0.0' };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ================= settings (defaults; hn-config.js overrides them) ================= */
  HN.DEFAULTS = {
    hourlyRate: 25,                 // dollars per hour per helper (same as CONFIG.defaultHourlyRate on the live site)
    mowSqftPerHour: 5500,           // middle of the live site's mowing range (4,000 to 7,000 sq ft per hour)
    blowMinutes: { min: 10, max: 15, smallSqft: 500, bigSqft: 2500 },    // driveway + walks
    whipMinutes: { min: 10, max: 20, smallSqft: 3000, bigSqft: 15000 },  // weed whipping, Premium only
    weeksPerMonth: 52 / 12,
    overheadPerVisit: 0,            // dollars added to every visit for gas and equipment (hn-config.js sets it; the main site uses gas $2 + tools $3 = $5)
    maxVisits: 9999,
    phone: '',                      // shown as call / text buttons only when this is filled in
    hours: 'Weekdays 4:30 to 8:30 PM, weekends 8 AM to 8 PM',
    area: 'Briarcliff, Kansas City, MO',
    brand: 'HireNearby'
  };
  HN.cfg = function (c) {
    var d = HN.DEFAULTS, o = {};
    c = c || {};
    Object.keys(d).forEach(function (k) { o[k] = (c[k] !== undefined && c[k] !== null) ? c[k] : d[k]; });
    return o;
  };

  /* ================= small formatters ================= */
  HN.fmtNum = function (n) { return Math.round(n).toLocaleString('en-US'); };
  HN.fmtMoney = function (n) { return '$' + Math.round(n).toLocaleString('en-US'); };
  HN.fmtTime = function (min) { min = Math.round(min); return min >= 60 ? Math.floor(min / 60) + 'h ' + (min % 60) + 'm' : min + ' min'; };

  /* ================= geometry ================= */
  HN.ringsOf = function (g) {
    if (!g) return [];
    if (g.type === 'Polygon') return [g.coordinates];
    if (g.type === 'MultiPolygon') return g.coordinates;
    return [];
  };
  HN.pointInRing = function (x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };
  HN.pointInGeom = function (x, y, g) {
    var polys = HN.ringsOf(g);
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      if (!poly.length || !HN.pointInRing(x, y, poly[0])) continue;
      var inHole = false;
      for (var h = 1; h < poly.length; h++) if (HN.pointInRing(x, y, poly[h])) { inHole = true; break; }
      if (!inHole) return true;
    }
    return false;
  };
  HN.bboxOfGeom = function (g) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    HN.ringsOf(g).forEach(function (poly) { poly.forEach(function (ring) { ring.forEach(function (c) {
      if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1];
    }); }); });
    return [x0, y0, x1, y1];
  };
  HN.bboxOfFeatures = function (feats) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    feats.forEach(function (f) {
      var g = HN.bboxOfGeom(f.geometry);
      if (g[0] < b[0]) b[0] = g[0]; if (g[1] < b[1]) b[1] = g[1]; if (g[2] > b[2]) b[2] = g[2]; if (g[3] > b[3]) b[3] = g[3];
    });
    return b;
  };
  function ringArea(r) { var a = 0; for (var i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] * r[i][1]) - (r[i][0] * r[j][1]); return Math.abs(a) / 2; }
  /* planar area in square degrees (only for comparing shapes with each other) */
  HN.areaGeom = function (g) {
    var s = 0;
    HN.ringsOf(g).forEach(function (poly) { poly.forEach(function (r, k) { s += (k === 0 ? 1 : -1) * ringArea(r); }); });
    return s;
  };

  /* a grid index so a tap can be matched to a lot quickly (same idea as parcelAt on the live site) */
  HN.createParcelIndex = function (features, cell) {
    cell = cell || 0.002;
    var grid = {}, boxes = [], byPid = {};
    features.forEach(function (f, i) {
      var b = HN.bboxOfGeom(f.geometry); boxes.push(b);
      var pid = f.properties && f.properties.i; if (pid !== undefined) byPid[String(pid)] = f;
      for (var gx = Math.floor(b[0] / cell); gx <= Math.floor(b[2] / cell); gx++)
        for (var gy = Math.floor(b[1] / cell); gy <= Math.floor(b[3] / cell); gy++) {
          var k = gx + ':' + gy; (grid[k] || (grid[k] = [])).push(i);
        }
    });
    return {
      features: features, byPid: byPid, boxes: boxes,
      at: function (lng, lat) {
        var list = grid[Math.floor(lng / cell) + ':' + Math.floor(lat / cell)] || [], best = null, bestArea = Infinity;
        for (var k = 0; k < list.length; k++) {
          var i = list[k], b = boxes[i];
          if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
          if (HN.pointInGeom(lng, lat, features[i].geometry)) {
            var a = (b[2] - b[0]) * (b[3] - b[1]);
            if (a < bestArea) { bestArea = a; best = features[i]; }
          }
        }
        return best;
      },
      /* nearest lot within maxM metres of the tap (0 m = the tap is inside it). Lets a tap that lands on the street or the neighbour's fence still pick the closest house. */
      near: function (lng, lat, maxM) {
        maxM = maxM || 12;
        var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110574;
        var dLng = maxM / kx, dLat = maxM / ky, seen = {}, best = null, bestD = Infinity;
        for (var gx = Math.floor((lng - dLng) / cell); gx <= Math.floor((lng + dLng) / cell); gx++)
          for (var gy = Math.floor((lat - dLat) / cell); gy <= Math.floor((lat + dLat) / cell); gy++) {
            var list = grid[gx + ':' + gy] || [];
            for (var k = 0; k < list.length; k++) {
              var i = list[k]; if (seen[i]) continue; seen[i] = 1;
              var b = boxes[i];
              if (lng < b[0] - dLng || lng > b[2] + dLng || lat < b[1] - dLat || lat > b[3] + dLat) continue;
              var d = HN.pointInGeom(lng, lat, features[i].geometry) ? 0 : HN.distToGeomM(lng, lat, features[i].geometry);
              if (d < bestD) { bestD = d; best = features[i]; }
            }
          }
        return best && bestD <= maxM ? { feature: best, dist: bestD } : null;
      }
    };
  };

  /* distance in metres from a point to the nearest edge of a Polygon/MultiPolygon (rings only; use pointInGeom to test "inside") */
  HN.distToGeomM = function (lng, lat, geom) {
    var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110574, best = Infinity;
    HN.ringsOf(geom).forEach(function (poly) {
      poly.forEach(function (ring) {
        for (var i = 0; i + 1 < ring.length; i++) {
          var ax = (ring[i][0] - lng) * kx, ay = (ring[i][1] - lat) * ky, bx = (ring[i + 1][0] - lng) * kx, by = (ring[i + 1][1] - lat) * ky;
          var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
          var px = ax + t * dx, py = ay + t * dy, d = Math.sqrt(px * px + py * py);
          if (d < best) best = d;
        }
      });
    });
    return best;
  };

  /* move shapes by metres (used only if hn/data/offsets.json is not all zeros) */
  HN.shiftCoords = function (coords, dLon, dLat) {
    if (typeof coords[0] === 'number') return [coords[0] + dLon, coords[1] + dLat];
    return coords.map(function (c) { return HN.shiftCoords(c, dLon, dLat); });
  };
  HN.shiftFeature = function (f, dxM, dyM) {
    var lat = HN.bboxOfGeom(f.geometry); lat = (lat[1] + lat[3]) / 2;
    var dLon = dxM / (111320 * Math.cos(lat * Math.PI / 180)), dLat = dyM / 110574;
    return { type: 'Feature', id: f.id, properties: f.properties, geometry: { type: f.geometry.type, coordinates: HN.shiftCoords(f.geometry.coordinates, dLon, dLat) } };
  };

  /* ================= half-plane clip (for the left-to-right "scan" reveal) ================= */
  function clipRingX(ring, X) {
    var pts = ring.slice();
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length], ai = a[0] <= X, bi = b[0] <= X;
      if (ai) out.push(a);
      if (ai !== bi) { var t = (X - a[0]) / (b[0] - a[0]); out.push([X, a[1] + t * (b[1] - a[1])]); }
    }
    if (out.length < 3) return null;
    out.push(out[0]);
    return out;
  }
  /* keep only the part of a (Multi)Polygon with longitude <= X */
  HN.clipGeomX = function (g, X) {
    var res = [];
    HN.ringsOf(g).forEach(function (poly) {
      var outer = clipRingX(poly[0], X);
      if (!outer) return;
      var rings = [outer];
      for (var h = 1; h < poly.length; h++) { var r = clipRingX(poly[h], X); if (r) rings.push(r); }
      res.push(rings);
    });
    return res.length ? { type: 'MultiPolygon', coordinates: res } : null;
  };
  HN.clipFeaturesX = function (feats, X) {
    var out = [];
    feats.forEach(function (f) {
      var g = HN.clipGeomX(f.geometry, X);
      if (g) out.push({ type: 'Feature', id: f.id, properties: f.properties, geometry: g });
    });
    return { type: 'FeatureCollection', features: out };
  };

  /* ================= address finder ================= */
  var DIRS = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', n: 'n', s: 's', e: 'e', w: 'w', ne: 'ne', nw: 'nw', se: 'se', sw: 'sw' };
  var SUFS = { street: 'st', st: 'st', str: 'st', avenue: 'ave', ave: 'ave', av: 'ave', drive: 'dr', dr: 'dr', lane: 'ln', ln: 'ln', road: 'rd', rd: 'rd', boulevard: 'blvd', blvd: 'blvd',
    parkway: 'pkwy', pkwy: 'pkwy', pky: 'pkwy', court: 'ct', ct: 'ct', circle: 'cir', cir: 'cir', place: 'pl', pl: 'pl', terrace: 'ter', ter: 'ter', terr: 'ter', trail: 'trl', trl: 'trl',
    way: 'way', loop: 'loop', highway: 'hwy', hwy: 'hwy', trafficway: 'trfy', trfy: 'trfy' };
  var STOP = {};
  ('my house home is at address i live lives on the in its it s a an to find where please located of mine this that and im am me show lawn yard are you can kansas city mo missouri usa ' +
   'hi hello hey yes no ok okay just um uh with for so want need help looking look search quote price get thanks thank pls plz our we us do does what whats how much').split(' ').forEach(function (w) { STOP[w] = 1; });

  function words(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  }
  function lev(a, b) {
    if (a === b) return 0; var m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      var t = prev; prev = cur; cur = t;
    }
    return prev[n];
  }
  /* a stored county address, like "205 NW 44th St" */
  function parseStored(addr) {
    var t = words(addr), num = null, dir = '', suf = '', name = [];
    if (t.length && /^\d+$/.test(t[0])) { num = parseInt(t.shift(), 10); }
    if (t.length && DIRS[t[0]]) dir = DIRS[t.shift()];
    if (t.length > 1 && SUFS[t[t.length - 1]]) suf = SUFS[t.pop()];
    name = t.map(function (x) { var m = /^(\d+)(st|nd|rd|th)$/.exec(x); return m ? m[1] : x; });
    return { num: num, dir: dir, suf: suf, name: name };
  }
  /* what the visitor typed */
  function parseQuery(q) {
    var toks = words(q).filter(function (w) { return !STOP[w]; });
    var num = null, dir = '', suf = '', name = [], ordinalOnly = false, rest = [];
    // a plain number at the start is the house number (43rd is an ordinal, so it is a street)
    if (toks.length > 1 && /^\d{1,6}$/.test(toks[0])) { num = parseInt(toks.shift(), 10); }
    else if (toks.length === 1 && /^\d{1,6}$/.test(toks[0])) { num = parseInt(toks.shift(), 10); }
    toks.forEach(function (w) { if (DIRS[w] && !dir) dir = DIRS[w]; else rest.push(w); });
    if (rest.length > 1 && SUFS[rest[rest.length - 1]]) suf = SUFS[rest.pop()];
    rest.forEach(function (w) {
      var m = /^(\d+)(st|nd|rd|th)$/.exec(w);
      if (m) { name.push(m[1]); ordinalOnly = true; } else name.push(w);
    });
    return { num: num, dir: dir, suf: suf, name: name, ordinalOnly: ordinalOnly };
  }
  function nameScore(qt, rt) {
    if (qt === rt) return 10;
    if (qt.length >= 3 && rt.indexOf(qt) === 0) return 8;
    if (/^\d+$/.test(qt) || /^\d+$/.test(rt)) return -1;
    var d = lev(qt, rt), lim = qt.length >= 9 ? 2 : (qt.length >= 5 ? 1 : 0);
    if (d <= lim) return 6 - d;
    if (qt.length >= 4 && rt.length >= 4 && (rt.indexOf(qt) >= 0 || qt.indexOf(rt) >= 0)) return 4;
    return -1;
  }
  HN.parseAddress = parseStored;
  HN.parseQuery = parseQuery;

  /* opts: {parcels: [parcel features from briarcliff.json], homes: [records from homes.json]} */
  HN.createFinder = function (opts) {
    var homeByPid = {}, homeByN = {};
    (opts.homes || []).forEach(function (h) { homeByPid[String(h.pid)] = h; homeByN[h.n] = h; });
    var rows = [], byPid = {};
    (opts.parcels || []).forEach(function (f) {
      var p = f.properties || {};
      if (p.h !== 1 || !p.a) return;
      var ps = parseStored(p.a), h = homeByPid[String(p.i)];
      var row = { pid: String(p.i), address: p.a, num: ps.num, dir: ps.dir, suf: ps.suf, name: ps.name, zip: p.z || '', nb: p.n || '',
        lon: p.c ? p.c[0] : null, lat: p.c ? p.c[1] : null, n: h ? h.n : 0, outlined: !!h, key: ps.dir + ' ' + ps.name.join(' ') + ' ' + ps.suf };
      rows.push(row); byPid[row.pid] = row;
    });
    function outRow(r, score, near) {
      var h = homeByPid[r.pid], o = { pid: r.pid, address: r.address, n: r.n, outlined: r.outlined, nb: r.nb, zip: r.zip, lon: r.lon, lat: r.lat, score: score, near: !!near };
      if (h) { o.grass = h.grass; o.drive = h.drive; o.path = h.path; o.lot = h.lot; }
      return o;
    }
    function matchStreet(q, r) {
      // at least one typed street word must match; words that match nothing cost points
      if (!q.name.length) return 0;
      var total = 0, matched = 0, miss = 0;
      for (var i = 0; i < q.name.length; i++) {
        var best = -1;
        for (var j = 0; j < r.name.length; j++) { var sc = nameScore(q.name[i], r.name[j]); if (sc > best) best = sc; }
        if (best >= 4) { total += best; matched++; } else miss++;
      }
      if (!matched) return -1;
      return total - miss * 3 - Math.max(0, r.name.length - matched) * 1.5;
    }
    function dirSuf(q, r) {
      var s = 0;
      if (q.dir) s += (q.dir === r.dir) ? 4 : -6;
      if (q.suf) s += (q.suf === r.suf) ? 2 : -1;
      return s;
    }
    var finder = {
      rows: rows,
      byPid: function (pid) { var r = byPid[String(pid)]; return r ? outRow(r, 100) : null; },
      /* typeahead: every typed word must start a word of the address ("4500 nw norm" finds 4500 NW Normandy Ln). Outlined houses first. */
      suggest: function (query, limit) {
        limit = limit || 8;
        var toks = words(query).filter(function (w) { return !STOP[w]; }).map(function (w) {
          if (DIRS[w]) return { w: DIRS[w] }; if (SUFS[w]) return { w: SUFS[w] };
          var m = /^(\d+)(st|nd|rd|th)$/.exec(w); return m ? { w: m[1], ord: true } : { w: w };
        });
        if (!toks.length) return [];
        var hit = [], i, j, t;
        for (i = 0; i < rows.length; i++) {
          var r = rows[i], hw = [String(r.num)].concat(r.dir ? [r.dir] : [], r.name, r.suf ? [r.suf] : []), all = true;
          for (t = 0; t < toks.length && all; t++) {
            var f = false;
            for (j = 0; j < hw.length; j++) { if (toks[t].ord ? (j > 0 && hw[j] === toks[t].w) : hw[j].indexOf(toks[t].w) === 0) { f = true; break; } }
            all = f;
          }
          if (all) hit.push(r);
        }
        hit.sort(function (a, b) {
          if (a.outlined !== b.outlined) return a.outlined ? -1 : 1;
          var an = a.name.join(' '), bn = b.name.join(' ');
          return an < bn ? -1 : an > bn ? 1 : (a.num || 0) - (b.num || 0);
        });
        return hit.slice(0, limit).map(function (r) { return outRow(r, 90); });
      },
      byHome: function (n) { var h = homeByN[n]; return h && byPid[String(h.pid)] ? outRow(byPid[String(h.pid)], 100) : null; },
      /* returns {parsed, candidates:[...], streets:[...], mode:'exact'|'near'|'street'|'none'} */
      find: function (query, limit) {
        limit = limit || 5;
        var q = parseQuery(query), res = { parsed: q, candidates: [], streets: [], mode: 'none' };
        if (!q.name.length && q.num === null) return res;
        var scored = [], i, r, s;
        if (q.num !== null && q.name.length) {
          for (i = 0; i < rows.length; i++) {
            r = rows[i]; if (r.num !== q.num) continue;
            s = matchStreet(q, r); if (s < 0) continue;
            scored.push(outRow(r, 50 + s + dirSuf(q, r), false));
          }
          scored.sort(function (a, b) { return b.score - a.score; });
          if (scored.length) {
            // keep close seconds only (for example NW and NE with the same number and name)
            var top = scored[0].score;
            res.candidates = scored.filter(function (c) { return c.score >= top - 5; }).slice(0, limit);
            res.mode = 'exact'; return res;
          }
          // no house with that number: show nearest numbers on the matching street
          var near = [];
          for (i = 0; i < rows.length; i++) {
            r = rows[i]; s = matchStreet(q, r); if (s < 0) continue;
            near.push({ row: r, s: s + dirSuf(q, r), d: Math.abs((r.num || 0) - q.num) });
          }
          near.sort(function (a, b) { return (b.s - a.s) || (a.d - b.d); });
          if (near.length) {
            var bestS = near[0].s;
            res.candidates = near.filter(function (x) { return x.s >= bestS - 3; }).sort(function (a, b) { return a.d - b.d; }).slice(0, limit).map(function (x) { return outRow(x.row, 10, true); });
            res.mode = 'near'; return res;
          }
          return res;
        }
        if (q.name.length) {
          var seen = {}, streets = [];
          for (i = 0; i < rows.length; i++) {
            r = rows[i]; s = matchStreet(q, r); if (s < 0) continue; s += dirSuf(q, r);
            var key = r.dir.toUpperCase() + ' ' + r.name.join(' ') + ' ' + r.suf;
            var label = r.address.replace(/^\d+\s+/, '');
            if (!seen[label]) { seen[label] = { label: label, score: s, count: 0 }; streets.push(seen[label]); }
            seen[label].count++;
          }
          streets.sort(function (a, b) { return b.score - a.score || b.count - a.count; });
          if (streets.length) { res.streets = streets.slice(0, 4); res.mode = 'street'; }
          return res;
        }
        return res; // only a number was typed: not enough
      }
    };
    return finder;
  };

  /* ================= lawn plan prices ================= */
  HN.scale = function (x, small, big, lo, hi) {
    if (big === small) return lo;
    var t = clamp((x - small) / (big - small), 0, 1);
    return lo + (hi - lo) * t;
  };
  /* stats: {grass, drive, path} in square feet. plan: 'basic' | 'premium'. Returns minutes of work for one visit. */
  HN.minutes = function (stats, plan, cfg) {
    cfg = HN.cfg(cfg);
    var grass = Math.max(0, stats.grass || 0), hard = Math.max(0, (stats.drive || 0) + (stats.path || 0));
    var mow = grass / cfg.mowSqftPerHour * 60, B = cfg.blowMinutes, W = cfg.whipMinutes;
    var blow = hard > 0 ? HN.scale(hard, B.smallSqft, B.bigSqft, B.min, B.max) : 0;
    var whip = plan === 'premium' ? HN.scale(grass, W.smallSqft, W.bigSqft, W.min, W.max) : 0;
    return mow + blow + whip;
  };
  HN.visitMinutes = function (stats, cfg) { return Math.round(HN.minutes(stats, 'basic', cfg)); };
  HN.perVisit = function (stats, plan, cfg) {
    cfg = HN.cfg(cfg);
    var min = HN.minutes(stats, plan, cfg), extra = min > 0 ? clamp(Number(cfg.overheadPerVisit) || 0, 0, 500) : 0;   /* gas and equipment, only when there is a lawn to work on */
    return Math.round(min / 60 * cfg.hourlyRate + extra);
  };
  /* n visits per 'week' or per 'month' */
  HN.totals = function (perVisit, n, per, cfg) {
    cfg = HN.cfg(cfg);
    n = clamp(Math.floor(+n || 1), 1, cfg.maxVisits);
    var W = cfg.weeksPerMonth, perWeek = per === 'month' ? n / W : n, perMonth = per === 'month' ? n : n * W;
    return { pv: perVisit, n: n, per: per === 'month' ? 'month' : 'week', vWeek: perWeek, vMonth: perMonth, week: perVisit * perWeek, month: perVisit * perMonth };
  };
  HN.statsOf = function (rec) {
    if (!rec) return null;
    return { grass: rec.grass || 0, drive: rec.drive || 0, path: rec.path || 0, hard: (rec.drive || 0) + (rec.path || 0), lot: rec.lot || 0 };
  };

  /* ================= privacy helpers and log documents ================= */
  HN.scrub = function (text, max) {
    max = max || 300;
    var s = String(text == null ? '' : text);
    s = s.replace(/https?:\/\/\S+|www\.\S+/gi, '[link]')
      .replace(/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/\(?\+?\d(?:[\s().\-]{0,2}\d){6,}/g, '[number]')
      .replace(/\b\d{5,}\b/g, '[number]')
      .replace(/\b(password|passcode|pin|ssn|social security|card number)\b[^.\n]{0,40}/gi, '[removed]')
      .replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max) : s;
  };
  HN.newSid = function () {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', out = '', i;
    try {
      var buf = new Uint8Array(16); (typeof crypto !== 'undefined' ? crypto : require('crypto').webcrypto).getRandomValues(buf);
      for (i = 0; i < 16; i++) out += a.charAt(buf[i] % 36);
    } catch (e) { for (i = 0; i < 16; i++) out += a.charAt(Math.floor(Math.random() * 36)); }
    return out;
  };
  HN.LOG_KINDS = {
    select: ['tap', 'search', 'helper'],
    want: ['tap', 'search', 'helper'],
    flag: ['lawn', 'driveway', 'walks', 'wrong_house', 'photo', 'other'],
    question: ['unknown1', 'unknown2', 'unknown3', 'unknown4', 'unknown5']
  };
  HN.LOG_KEYS = ['type', 'kind', 'homeN', 'parcelId', 'address', 'note', 'sid', 'status', 'dv', 'ts'];
  HN.logId = function (d) { return d.type + '_' + d.sid + '_' + (d.parcelId === '' ? 'none' : d.parcelId) + '_' + d.kind; };
  /* builds the document a visitor's browser writes to Firestore (the caller adds ts = serverTimestamp()) */
  HN.makeLogDoc = function (o) {
    var d = {
      type: o.type, kind: o.kind,
      homeN: isNum(o.homeN) ? Math.max(0, Math.floor(o.homeN)) : 0,
      parcelId: o.parcelId ? String(o.parcelId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) : '',
      address: String(o.address || '').slice(0, 120),
      note: HN.scrub(o.note || '', 300),
      sid: String(o.sid || ''), status: 'new', dv: String(o.dv || '').slice(0, 24)
    };
    var err = HN.validLogDoc(HN.logId(d), d, true);
    return err ? { error: err } : { id: HN.logId(d), data: d };
  };
  /* mirrors the Firestore rule for hire_house_log (see firestore-rules-additions.txt). Returns '' when fine. */
  HN.validLogDoc = function (id, d, skipTs) {
    var keys = Object.keys(d), allowed = HN.LOG_KEYS.filter(function (k) { return !(skipTs && k === 'ts'); });
    if (keys.length !== allowed.length || keys.some(function (k) { return allowed.indexOf(k) < 0; })) return 'wrong fields';
    if (!HN.LOG_KINDS[d.type]) return 'bad type';
    if (HN.LOG_KINDS[d.type].indexOf(d.kind) < 0) return 'bad kind';
    if (typeof d.homeN !== 'number' || d.homeN < 0 || d.homeN > 100000 || Math.floor(d.homeN) !== d.homeN) return 'bad homeN';
    if (typeof d.parcelId !== 'string' || !/^[A-Za-z0-9_-]{0,20}$/.test(d.parcelId)) return 'bad parcelId';
    if (typeof d.address !== 'string' || d.address.length > 120) return 'bad address';
    if (typeof d.note !== 'string' || d.note.length > 300) return 'bad note';
    if (typeof d.sid !== 'string' || !/^[a-z0-9]{8,32}$/.test(d.sid)) return 'bad sid';
    if (d.status !== 'new') return 'bad status';
    if (typeof d.dv !== 'string' || d.dv.length > 24) return 'bad dv';
    if (id !== HN.logId(d)) return 'bad id';
    return '';
  };


  /* ================= lawn plan sign-ups (collection hire_lawn_signups) ================= */
  HN.SIGNUP_KEYS = ['name', 'phone', 'email', 'notes', 'address', 'parcelId', 'homeN', 'grass', 'drive', 'path', 'plan', 'visits', 'per', 'billing', 'perVisit', 'weekly', 'monthly', 'minutes', 'status', 'source', 'dv', 'sid', 'ts'];
  function cleanText(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  function isInt(x, lo, hi) { return typeof x === 'number' && isFinite(x) && Math.floor(x) === x && x >= lo && x <= hi; }
  /* o: {name, phone, email, notes, home:{n,pid,address,grass,drive,path}, plan, n, per, bill, cfg, dv, sid}. Returns {data} or {error}. The caller adds ts = serverTimestamp(). */
  HN.makeSignupDoc = function (o) {
    o = o || {}; var home = o.home || {}, cfg = HN.cfg(o.cfg), st = HN.statsOf(home) || { grass: 0, drive: 0, path: 0 };
    var plan = o.plan === 'premium' ? 'premium' : 'basic', pv = HN.perVisit(st, plan, cfg), t = HN.totals(pv, o.n, o.per, cfg);
    var d = {
      name: cleanText(o.name, 80), phone: String(o.phone == null ? '' : o.phone).replace(/[^0-9 ()+.\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30), email: cleanText(o.email, 120),
      notes: cleanText(o.notes, 400), address: cleanText(home.address, 120), parcelId: String(home.pid == null ? '' : home.pid).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20), homeN: isNum(home.n) ? Math.max(0, Math.floor(home.n)) : 0,
      grass: Math.round(st.grass), drive: Math.round(st.drive), path: Math.round(st.path),
      plan: plan, visits: t.n, per: t.per, billing: o.bill === 'monthly' ? 'monthly' : 'weekly',
      perVisit: pv, weekly: Math.round(t.week), monthly: Math.round(t.month), minutes: Math.round(HN.minutes(st, plan, cfg)),
      status: 'new', source: 'lawn-page', dv: cleanText(o.dv, 24), sid: String(o.sid || '')
    };
    var err = HN.validSignupDoc(d, true);
    return err ? { error: err } : { data: d };
  };
  /* mirrors the Firestore rule for hire_lawn_signups (see firestore-rules-additions.txt). Returns '' when fine. */
  HN.validSignupDoc = function (d, skipTs) {
    var keys = Object.keys(d), allowed = HN.SIGNUP_KEYS.filter(function (k) { return !(skipTs && k === 'ts'); });
    if (keys.length !== allowed.length || keys.some(function (k) { return allowed.indexOf(k) < 0; })) return 'wrong fields';
    function str(k, lo, hi) { return typeof d[k] === 'string' && d[k].length >= lo && d[k].length <= hi; }
    if (!str('name', 2, 80)) return 'bad name';
    if (!str('phone', 0, 30) || !/^[0-9 ()+.\-]*$/.test(d.phone)) return 'bad phone';
    if (!str('email', 0, 120) || (d.email !== '' && !/^[^@ ]+@[^@ ]+\.[^@ ]+$/.test(d.email))) return 'bad email';
    if (d.phone.length < 10 && d.email === '') return 'need a phone or an email';
    if (!str('notes', 0, 400)) return 'bad notes';
    if (!str('address', 1, 120)) return 'bad address';
    if (!str('parcelId', 1, 20) || !/^[A-Za-z0-9_-]+$/.test(d.parcelId)) return 'bad parcelId';
    if (!isInt(d.homeN, 0, 100000)) return 'bad homeN';
    if (!isInt(d.grass, 0, 500000) || !isInt(d.drive, 0, 500000) || !isInt(d.path, 0, 500000)) return 'bad areas';
    if (d.plan !== 'basic' && d.plan !== 'premium') return 'bad plan';
    if (!isInt(d.visits, 1, 9999)) return 'bad visits';
    if (d.per !== 'week' && d.per !== 'month') return 'bad per';
    if (d.billing !== 'weekly' && d.billing !== 'monthly') return 'bad billing';
    if (!isInt(d.perVisit, 0, 5000) || !isInt(d.weekly, 0, 100000000) || !isInt(d.monthly, 0, 100000000) || !isInt(d.minutes, 0, 5000)) return 'bad money';
    if (d.status !== 'new') return 'bad status';
    if (d.source !== 'lawn-page') return 'bad source';
    if (!str('dv', 0, 24)) return 'bad dv';
    if (typeof d.sid !== 'string' || !/^[a-z0-9]{8,32}$/.test(d.sid)) return 'bad sid';
    return '';
  };

  return HN;
});

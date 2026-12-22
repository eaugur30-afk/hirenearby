/* hn-map.js  (the map controller for lawn.html, version 1.0.0)
   Puts the neighborhood on a real MapLibre map and does the "pick your house" experience:
     - zoomed out: teal dots show which houses are outlined; zooming in fades them into teal house shapes and the satellite photos
     - tap a house (or call selectPid / selectHome): the map flies to the lot, a yellow line draws around it,
       then the lawn (red), driveway (blue) and walks (purple) fill in from left to right
   It never touches the page except the map container. The page listens to events: ready, select, revealed, clear, miss, toofar, error.
   Needs hn-core.js, and MapLibre GL JS (the same 5.6.0 the main site uses). Covered by tests/test_map.js (mock map) and hn/selftest.html. */
(function (root, factory) {
  var HNc = (typeof module === 'object' && module.exports) ? require('./hn-core.js') : root.HN;
  var api = factory(HNc);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HNMap = api;
})(typeof self !== 'undefined' ? self : this, function (HN) {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : {});

  var COL = {
    teal: '#1A7A6D', forest: '#0F3D33', cream: '#F3EEE4', lot: '#FFD43B',
    grass: 'rgba(214,62,52,.42)', grassLine: 'rgba(120,20,15,.55)',
    drive: 'rgba(50,102,240,.58)', driveLine: 'rgba(20,50,170,.7)',
    path: 'rgba(168,74,214,.6)', pathLine: 'rgba(100,30,140,.7)'
  };
  var ZOOM_PICK = 15.2;          /* below this zoom a tap zooms in instead of picking (you cannot tell which house you hit) */
  var MAX_FLY_ZOOM = 19.3;
  var REVEAL_MS = 1500;
  var KIND_ORDER = { grass: 0, drive: 1, path: 2 };

  function emptyFC() { return { type: 'FeatureCollection', features: [] }; }
  function gj() { return { type: 'geojson', data: emptyFC() }; }
  function ease(p) { return p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }

  /* ---------- layer definitions (pure data, so tests can check them against the real MapLibre validator) ---------- */
  function overlaySpecs() {
    var sources = { 'hn-avail': gj(), 'hn-dots': gj(), 'hn-lot': gj(), 'hn-reveal': gj(), 'hn-scan': gj() };
    var fade = function (a, b) { return ['interpolate', ['linear'], ['zoom'], a, 0, b, 1]; };
    var layers = [
      { id: 'hn-avail-fill', type: 'fill', source: 'hn-avail', minzoom: 14.8,
        paint: { 'fill-color': COL.teal, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 0, 16.2, 0.5] } },
      { id: 'hn-avail-line', type: 'line', source: 'hn-avail', minzoom: 14.8,
        paint: { 'line-color': COL.forest, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 0, 16.2, 0.75],
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 19, 1.6] } },
      { id: 'hn-dots-halo', type: 'circle', source: 'hn-dots', maxzoom: 16.4,
        paint: { 'circle-color': '#ffffff', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3.6, 14, 5.6, 16, 8],
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 1, 16.2, 0] } },
      { id: 'hn-dots', type: 'circle', source: 'hn-dots', maxzoom: 16.4,
        paint: { 'circle-color': COL.teal, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.3, 14, 3.9, 16, 6],
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 1, 16.2, 0] } },
      { id: 'hn-lot-fill', type: 'fill', source: 'hn-lot', paint: { 'fill-color': COL.lot, 'fill-opacity': 0.2 } },
      { id: 'hn-reveal-fill', type: 'fill', source: 'hn-reveal',
        paint: { 'fill-color': ['match', ['get', 'kind'], 'grass', COL.grass, 'drive', COL.drive, COL.path] } },
      { id: 'hn-reveal-line', type: 'line', source: 'hn-reveal', layout: { 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'kind'], 'grass', COL.grassLine, 'drive', COL.driveLine, COL.pathLine],
          'line-width': ['interpolate', ['linear'], ['zoom'], 16, 0.6, 19, 1.4] } },
      { id: 'hn-lot-halo', type: 'line', source: 'hn-lot', layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': 'rgba(20,34,31,.35)', 'line-blur': 0.6, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 3, 19, 6] } },
      { id: 'hn-lot-line', type: 'line', source: 'hn-lot', layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': COL.lot, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1.6, 19, 3.2] } },
      { id: 'hn-scan-glow', type: 'line', source: 'hn-scan', paint: { 'line-color': COL.teal, 'line-width': 12, 'line-blur': 9, 'line-opacity': 0.75 } },
      { id: 'hn-scan-line', type: 'line', source: 'hn-scan', paint: { 'line-color': COL.cream, 'line-width': 3 } }
    ];
    return { sources: sources, layers: layers };
  }

  /* ---------- the controller ---------- */
  function create(opts) {
    var ml = opts.maplibregl || root.maplibregl;
    var reduce = opts.reduceMotion != null ? !!opts.reduceMotion
      : !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var raf = root.requestAnimationFrame ? function (f) { return root.requestAnimationFrame(f); } : function (f) { return setTimeout(function () { f(Date.now()); }, 16); };
    var caf = root.cancelAnimationFrame ? function (i) { root.cancelAnimationFrame(i); } : function (i) { clearTimeout(i); };

    /* data */
    var homes = (opts.homes && opts.homes.homes) || [], homeByN = {}, homeByPid = {};
    homes.forEach(function (h) { homeByN[h.n] = h; homeByPid[String(h.pid)] = h; });
    var featsByN = {};
    ((opts.outlines && opts.outlines.features) || []).forEach(function (f) { var n = f.properties.n; (featsByN[n] || (featsByN[n] = [])).push(f); });
    Object.keys(featsByN).forEach(function (n) { featsByN[n].sort(function (a, b) { return (KIND_ORDER[a.properties.kind] || 0) - (KIND_ORDER[b.properties.kind] || 0); }); });
    var lots = (opts.parcels || []).filter(function (f) { return f.properties && f.properties.h === 1 && f.geometry; });
    var index = HN.createParcelIndex(lots);
    var offsets = opts.offsets || { dxM: 0, dyM: 0, homes: {} };

    /* start view: all outlined homes */
    var vb = [Infinity, Infinity, -Infinity, -Infinity];
    homes.forEach(function (h) { vb[0] = Math.min(vb[0], h.lon); vb[1] = Math.min(vb[1], h.lat); vb[2] = Math.max(vb[2], h.lon); vb[3] = Math.max(vb[3], h.lat); });
    if (!isFinite(vb[0])) vb = opts.bounds || [-94.6112, 39.15218, -94.55911, 39.18749];
    var maxB = opts.bounds || [-94.6112, 39.15218, -94.55911, 39.18749];

    var handlers = {};
    function on(evt, fn) { (handlers[evt] || (handlers[evt] = [])).push(fn); return api; }
    function off(evt, fn) { handlers[evt] = (handlers[evt] || []).filter(function (f) { return f !== fn; }); return api; }
    function emit(evt, data) { (handlers[evt] || []).slice().forEach(function (fn) { try { fn(data); } catch (e) { if (root.console) console.error('HNMap handler', evt, e); } }); }

    var container = typeof opts.container === 'string' ? root.document.getElementById(opts.container) : opts.container;
    var map = new ml.Map({
      container: container, style: opts.style, minZoom: 11, maxZoom: 20, maxPitch: 0, dragRotate: false, pitchWithRotate: false,
      attributionControl: false, fadeDuration: 150, renderWorldCopies: false,
      bounds: [[vb[0], vb[1]], [vb[2], vb[3]]], fitBoundsOptions: { padding: opts.startPadding || 24 },
      maxBounds: [[maxB[0] - 0.03, maxB[1] - 0.03], [maxB[2] + 0.03, maxB[3] + 0.03]]
    });
    try { map.touchZoomRotate.disableRotation(); } catch (e) { /* older or mock */ }
    try { map.addControl(new ml.AttributionControl({ compact: true, customAttribution: opts.attribution || 'Lots: City of Kansas City, Clay & Platte County GIS' }), opts.attributionPosition || 'bottom-left'); } catch (e) { /* mock */ }

    var ready = false, cur = null, tokenN = 0, rafId = 0, flyTimer = 0, baseMode = 'auto';
    var spec = overlaySpecs();

    map.on('load', function () {
      Object.keys(spec.sources).forEach(function (id) { map.addSource(id, spec.sources[id]); });
      spec.layers.forEach(function (l) { map.addLayer(l); });
      /* street names go on top of everything so they stay readable over the satellite photos */
      (opts.labelLayers || []).forEach(function (l) { map.addLayer(l); });
      /* dots: one per outlined home */
      var dots = homes.map(function (h) { return { type: 'Feature', properties: { n: h.n }, geometry: { type: 'Point', coordinates: [h.lon, h.lat] } }; });
      map.getSource('hn-dots').setData({ type: 'FeatureCollection', features: dots });
      /* teal house shapes for outlined homes (from the buildings in data/briarcliff.json) */
      if (opts.buildings && opts.buildings.length) {
        var hs = [], seen = {};
        homes.forEach(function (h) {
          var p = index.byPid[String(h.pid)]; if (!p) return;
          (p.properties.b || []).forEach(function (bi) { var b = opts.buildings[bi]; if (b && b.geometry && !seen[bi]) { seen[bi] = 1; hs.push({ type: 'Feature', properties: { n: h.n }, geometry: b.geometry }); } });
        });
        map.getSource('hn-avail').setData({ type: 'FeatureCollection', features: hs });
      }
      ready = true; emit('ready', { homes: homes.length, lots: lots.length });
    });
    map.on('error', function (e) {
      var msg = e && e.error && e.error.message ? e.error.message : String(e && e.message || e);
      emit('error', { message: msg });
    });

    /* ----- tapping ----- */
    function metersPerPx(z, lat) { return 156543.03 * Math.cos((lat || 39.17) * Math.PI / 180) / Math.pow(2, z); }
    function tolM(z) { return Math.min(25, 26 * metersPerPx(z)); }
    map.on('click', function (e) {
      if (!ready) return;
      var z = map.getZoom(), ll = e.lngLat;
      if (z < ZOOM_PICK) {
        emit('toofar', { lng: ll.lng, lat: ll.lat, zoom: z });
        map.easeTo({ center: [ll.lng, ll.lat], zoom: Math.max(z + 1.6, 16.2), duration: reduce ? 0 : 700 });
        return;
      }
      var hit = index.near(ll.lng, ll.lat, tolM(z));
      if (!hit) { emit('miss', { lng: ll.lng, lat: ll.lat, zoom: z }); return; }
      selectFeature(hit.feature, { from: 'tap' });
    });
    if (container && container.addEventListener) {
      container.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !ready || map.getZoom() < ZOOM_PICK) return;
        var c = map.getCenter(), hit = index.near(c.lng, c.lat, 30);
        if (hit) { e.preventDefault(); selectFeature(hit.feature, { from: 'key' }); }
      });
    }

    /* ----- selecting ----- */
    function padding() {
      var p = typeof opts.padding === 'function' ? opts.padding() : opts.padding;
      if (p) return p;
      var h = container && container.clientHeight ? container.clientHeight : 500;
      return { top: 52, bottom: Math.min(200, Math.round(h * 0.42)), left: 22, right: 22 };
    }
    function setData(id, data) { var s = map.getSource(id); if (s) s.setData(data); }
    function stopMotion() { if (rafId) { caf(rafId); rafId = 0; } if (flyTimer) { clearTimeout(flyTimer); flyTimer = 0; } }
    function clearShapes() { setData('hn-reveal', emptyFC()); setData('hn-scan', emptyFC()); }
    function shiftFor(n) {
      var o = (offsets.homes && offsets.homes[n]) || {};
      return [(offsets.dxM || 0) + (o.dxM || 0), (offsets.dyM || 0) + (o.dyM || 0)];
    }
    function homeFeatures(n) {
      var f = featsByN[n] || [], s = shiftFor(n);
      return (s[0] || s[1]) ? f.map(function (x) { return HN.shiftFeature(x, s[0], s[1]); }) : f;
    }

    function selectFeature(feature, o) {
      o = o || {};
      stopMotion(); clearShapes();
      var pid = String(feature.properties.i), home = homeByPid[pid] || null, token = ++tokenN;
      cur = { token: token, pid: pid, n: home ? home.n : 0, home: home, feature: feature, revealed: false };
      setData('hn-lot', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: feature.geometry }] });
      var info = describe();
      info.from = o.from || 'api';
      emit('select', info);
      flyTo(feature, o, function () {
        if (!cur || cur.token !== token) return;
        if (home) startReveal(token); else { cur.revealed = true; emit('revealed', Object.assign(describe(), { outlined: false })); }
      });
      return info;
    }
    function describe() {
      if (!cur) return null;
      var p = cur.feature.properties, h = cur.home;
      return { pid: cur.pid, n: cur.n, outlined: !!h, address: (h && h.a) || p.a || '', zip: (h && h.z) || p.z || '', nb: (h && h.nb) || p.n || '',
        home: h, lon: h ? h.lon : (p.c ? p.c[0] : null), lat: h ? h.lat : (p.c ? p.c[1] : null) };
    }
    function flyTo(feature, o, done) {
      var b = HN.bboxOfGeom(feature.geometry), dur = (reduce || o.instant) ? 0 : (o.duration != null ? o.duration : 1300), fired = false;
      function fin() { if (fired) return; fired = true; if (flyTimer) { clearTimeout(flyTimer); flyTimer = 0; } setTimeout(done, reduce ? 0 : 160); }
      try { map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: padding(), maxZoom: MAX_FLY_ZOOM, duration: dur, essential: true }); }
      catch (err) { emit('error', { message: 'fly failed: ' + (err && err.message) }); }
      map.once('moveend', fin);
      flyTimer = setTimeout(fin, dur + 350);
    }

    function startReveal(token) {
      if (!cur || cur.token !== token || !cur.home) return;
      var feats = homeFeatures(cur.n), bb = HN.bboxOfFeatures(feats);
      var padX = (bb[2] - bb[0]) * 0.04 + 1e-6, padY = (bb[3] - bb[1]) * 0.12 + 1e-6, x0 = bb[0] - padX, x1 = bb[2] + padX;
      function finish() {
        if (!cur || cur.token !== token) return;
        setData('hn-reveal', { type: 'FeatureCollection', features: feats }); setData('hn-scan', emptyFC());
        cur.revealed = true; emit('revealed', describe());
      }
      if (reduce) { finish(); return; }
      var t0 = null, last = -1e9;
      function frame(now) {
        rafId = 0;
        if (!cur || cur.token !== token) return;
        if (t0 === null) t0 = now;
        var p = Math.min(1, (now - t0) / REVEAL_MS), X = x0 + (x1 - x0) * ease(p);
        if (p >= 1) { finish(); return; }
        if (now - last >= 30) {
          last = now;
          setData('hn-reveal', HN.clipFeaturesX(feats, X));
          setData('hn-scan', { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[X, bb[1] - padY], [X, bb[3] + padY]] } });
        }
        rafId = raf(frame);
      }
      rafId = raf(frame);
    }

    /* ----- the public object ----- */
    function selectPid(pid, o) { var f = index.byPid[String(pid)]; if (!f) { emit('error', { message: 'unknown lot ' + pid }); return null; } return selectFeature(f, o); }
    function selectHome(n, o) { var h = homeByN[n]; if (!h) { emit('error', { message: 'unknown home ' + n }); return null; } return selectPid(h.pid, o); }
    function clear() { stopMotion(); clearShapes(); setData('hn-lot', emptyFC()); cur = null; emit('clear', {}); }
    function setBase(mode) {
      baseMode = mode === 'aerial' || mode === 'street' ? mode : 'auto';
      var v = baseMode === 'aerial' ? 1 : baseMode === 'street' ? 0 : (opts.imageryRamp || ['interpolate', ['linear'], ['zoom'], 15.6, 0, 16.6, 1]);
      try { map.setPaintProperty('esri-imagery', 'raster-opacity', v); } catch (e) { emit('error', { message: 'base: ' + e.message }); }
      return baseMode;
    }
    function showAll() { map.fitBounds([[vb[0], vb[1]], [vb[2], vb[3]]], { padding: 24, duration: reduce ? 0 : 800, essential: true }); }

    var api = {
      map: map, on: on, off: off, selectPid: selectPid, selectHome: selectHome, clear: clear, setBase: setBase, showAll: showAll,
      getBase: function () { return baseMode; }, isReady: function () { return ready; },
      selected: function () { return describe(); }, revealed: function () { return !!(cur && cur.revealed); },
      zoomIn: function () { map.zoomIn({ duration: reduce ? 0 : 300 }); }, zoomOut: function () { map.zoomOut({ duration: reduce ? 0 : 300 }); },
      resize: function () { map.resize(); },
      homeByN: function (n) { return homeByN[n] || null; }, homeByPid: function (pid) { return homeByPid[String(pid)] || null; },
      lotByPid: function (pid) { return index.byPid[String(pid)] || null; },
      lotAt: function (lng, lat, m) { return index.near(lng, lat, m || 12); },
      homeCount: function () { return homes.length; },
      destroy: function () { stopMotion(); try { map.remove(); } catch (e) { /* ignore */ } handlers = {}; }
    };
    return api;
  }

  return { create: create, overlaySpecs: overlaySpecs, COL: COL, ZOOM_PICK: ZOOM_PICK };
});

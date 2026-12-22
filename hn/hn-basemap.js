/* hn-basemap.js
   The map STYLE used by the lawn page. hireMapStyle(), roadLabelLayers() and the colors below are copied
   word for word from index.html on hirenearbykc.xyz so the lawn page map looks exactly like the main site's map.
   (tests/test_basemap_hash.txt records a fingerprint of the live output so a copy mistake can be spotted.)
   The only addition is styleWithImagery(): it adds the Esri satellite layer, which fades in as you zoom in. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HNBase = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAP_STYLE_COLORS = {"land":"#F1F0EC","residential":"#ECEBE6","green":"#D2ECD8","wood":"#C5E4CD","water":"#B8D6EB","bldBg":"#DFDDD8","bldBgLine":"#D0CDC7","lot":"#F6F5F1","lotLine":"#C8C3BA","house":"#D4D2CC","houseLine":"#B7B3AB","roadMinor":"#FFFFFF","roadMinorCase":"#CBD4DF","roadMajor":"#DCE5EF","roadMajorCase":"#AFBED0","roadHwy":"#C6D3E2","roadHwyCase":"#9EB1C6","roadLabel":"#566679","outline":"#0F3D33","pick":"#1A7A6D"};

  function hireMapStyle() {
    const C = MAP_STYLE_COLORS;
    const roadW = (base, z20) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, base * 0.4, 14, base * 1.3, 17, base * 6.5, 20, z20 * 1.8];
    const nameField = ['coalesce', ['get', 'name_en'], ['get', 'name']];
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' }
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': C.land } },
        { id: 'residential', type: 'fill', source: 'omt', 'source-layer': 'landuse',
          filter: ['in', ['get', 'class'], ['literal', ['residential', 'suburb', 'neighbourhood']]],
          paint: { 'fill-color': C.residential } },
        { id: 'landcover-grass', type: 'fill', source: 'omt', 'source-layer': 'landcover',
          filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland', 'wetland']]],
          paint: { 'fill-color': C.green, 'fill-opacity': 0.9 } },
        { id: 'landcover-wood', type: 'fill', source: 'omt', 'source-layer': 'landcover',
          filter: ['==', ['get', 'class'], 'wood'],
          paint: { 'fill-color': C.wood } },
        { id: 'landuse-green', type: 'fill', source: 'omt', 'source-layer': 'landuse',
          filter: ['in', ['get', 'class'], ['literal', ['cemetery', 'pitch', 'playground', 'stadium', 'school', 'track']]],
          paint: { 'fill-color': C.green, 'fill-opacity': 0.75 } },
        { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park',
          paint: { 'fill-color': C.green } },
        { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water',
          filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': C.water } },
        { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway',
          paint: { 'line-color': C.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 17, 3] } },
        { id: 'building-bg', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14,
          paint: { 'fill-color': C.bldBg, 'fill-outline-color': C.bldBgLine,
            'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
        { id: 'path', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 14,
          filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]],
          paint: { 'line-color': '#B9CDBF', 'line-width': 1.1, 'line-dasharray': [2, 1.5] } },
        { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation',
          filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
          paint: { 'line-color': '#CFCDC8', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 17, 2.2] } },
        { id: 'road-minor-case', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12.5,
          filter: ['in', ['get', 'class'], ['literal', ['minor', 'service']]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadMinorCase, 'line-width': roadW(2.6, 26) } },
        { id: 'road-major-case', type: 'line', source: 'omt', 'source-layer': 'transportation',
          filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'trunk']]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadMajorCase, 'line-width': roadW(4.2, 38) } },
        { id: 'road-hwy-case', type: 'line', source: 'omt', 'source-layer': 'transportation',
          filter: ['==', ['get', 'class'], 'motorway'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadHwyCase, 'line-width': roadW(5, 44) } },
        { id: 'road-minor', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12.5,
          filter: ['in', ['get', 'class'], ['literal', ['minor', 'service']]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadMinor, 'line-width': roadW(1.8, 22) } },
        { id: 'road-major', type: 'line', source: 'omt', 'source-layer': 'transportation',
          filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'trunk']]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadMajor, 'line-width': roadW(3.2, 33) } },
        { id: 'road-hwy', type: 'line', source: 'omt', 'source-layer': 'transportation',
          filter: ['==', ['get', 'class'], 'motorway'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': C.roadHwy, 'line-width': roadW(3.8, 38) } },
        { id: 'water-label', type: 'symbol', source: 'omt', 'source-layer': 'water_name',
          layout: { 'text-field': nameField, 'text-font': ['Noto Sans Italic'], 'text-size': 12 },
          paint: { 'text-color': '#5E86A6', 'text-halo-color': '#fff', 'text-halo-width': 1 } },
        { id: 'park-label', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 14,
          filter: ['==', ['get', 'class'], 'park'],
          layout: { 'text-field': nameField, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 8 },
          paint: { 'text-color': '#4E8A60', 'text-halo-color': '#fff', 'text-halo-width': 1.2 } }
      ]
    };
  }

  function roadLabelLayers() {
    const nameField = ['coalesce', ['get', 'name_en'], ['get', 'name']];
    return [
      { id: 'road-label-minor', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 15,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service']]],
        layout: { 'symbol-placement': 'line', 'text-field': nameField, 'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10.5, 18, 13], 'text-letter-spacing': 0.02 },
        paint: { 'text-color': MAP_STYLE_COLORS.roadLabel, 'text-halo-color': '#fff', 'text-halo-width': 1.6 } },
      { id: 'road-label-major', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 12.5,
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'trunk', 'motorway']]],
        layout: { 'symbol-placement': 'line', 'text-field': nameField, 'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10.5, 17, 13.5] },
        paint: { 'text-color': '#4A5B6E', 'text-halo-color': '#fff', 'text-halo-width': 1.8 } },
      { id: 'place-label', type: 'symbol', source: 'omt', 'source-layer': 'place', maxzoom: 14.5,
        filter: ['in', ['get', 'class'], ['literal', ['suburb', 'neighbourhood', 'town', 'village', 'hamlet', 'city']]],
        layout: { 'text-field': nameField, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-transform': 'uppercase', 'text-letter-spacing': 0.12, 'text-max-width': 8 },
        paint: { 'text-color': '#7A8794', 'text-halo-color': '#fff', 'text-halo-width': 1.4 } }
    ];
  }

  /* The Esri satellite photos (same source the main site uses). They fade in between zoom 15.6 and 16.6. */
  var IMAGERY_RAMP = ['interpolate', ['linear'], ['zoom'], 15.6, 0, 16.6, 1];
  function styleWithImagery() {
    var st = hireMapStyle();
    st.sources['esri-world-imagery'] = {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    };
    st.layers.push({ id: 'esri-imagery', type: 'raster', source: 'esri-world-imagery', paint: { 'raster-opacity': IMAGERY_RAMP } });
    return st;
  }

  /* tiny fingerprint (FNV-1a) used by tests to compare this copy with the live site's functions */
  function fingerprint(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  return { colors: MAP_STYLE_COLORS, hireMapStyle: hireMapStyle, roadLabelLayers: roadLabelLayers, styleWithImagery: styleWithImagery, IMAGERY_RAMP: IMAGERY_RAMP, fingerprint: fingerprint };
});

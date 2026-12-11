// Draws the school bus and its stops on a Google Map. The parent page (same site) sends:
//   { type: 'init', key, mapId }                      once, to load Google Maps with the school's key
//   { type: 'update', stops: [...], bus: {...}|null }  whenever the bus moves
// and hears back { type: 'map-error' } if Google refuses the key, so it can draw a plain map instead.
(function () {
  'use strict';
  var origin = window.location.origin;
  var state = { map: null, Marker: null, bus: null, stops: [], line: null, fitted: false, pending: null, started: false };

  function tell(msg) { if (window.parent !== window) window.parent.postMessage(msg, origin); }

  function el(cls, text) { var d = document.createElement('div'); d.className = cls; if (text) d.textContent = text; return d; }

  function load(key, mapId) {
    if (state.started) return;
    state.started = true;
    state.mapId = mapId || 'DEMO_MAP_ID';
    window.gm_authFailure = function () { tell({ type: 'map-error' }); };
    window.__busMapReady = function () { init().catch(function () { tell({ type: 'map-error' }); }); };
    var s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&loading=async&libraries=marker&callback=__busMapReady';
    s.async = true;
    s.onerror = function () { tell({ type: 'map-error' }); };
    document.head.appendChild(s);
  }

  async function init() {
    var maps = await google.maps.importLibrary('maps');
    var marker = await google.maps.importLibrary('marker');
    state.Marker = marker.AdvancedMarkerElement;
    state.map = new maps.Map(document.getElementById('map'), { center: { lat: 11.0168, lng: 76.9558 }, zoom: 13, mapId: state.mapId, disableDefaultUI: true, zoomControl: true, gestureHandling: 'greedy' });
    state.line = new google.maps.Polyline({ map: state.map, strokeColor: '#1B3A6B', strokeOpacity: 0.55, strokeWeight: 5 });
    if (state.pending) draw(state.pending);
  }

  function draw(m) {
    if (!state.map) { state.pending = m; return; }
    var stops = (m.stops || []).filter(function (s) { return typeof s.lat === 'number' && typeof s.lng === 'number'; });
    state.stops.forEach(function (mk) { mk.map = null; });
    state.stops = stops.map(function (s) {
      return new state.Marker({ map: state.map, position: { lat: s.lat, lng: s.lng }, title: s.name, content: el('stop' + (s.crossed ? ' crossed' : '') + (s.mine ? ' mine' : '')) });
    });
    state.line.setPath(stops.map(function (s) { return { lat: s.lat, lng: s.lng }; }));
    if (m.bus) {
      var pos = { lat: m.bus.lat, lng: m.bus.lng };
      if (!state.bus) state.bus = new state.Marker({ map: state.map, position: pos, zIndex: 1000, content: el('bus', m.bus.label) });
      state.bus.position = pos;
      state.bus.content.textContent = m.bus.label;
      state.bus.content.className = 'bus' + (m.bus.stale ? ' stale' : '');
      state.bus.map = state.map;
    } else if (state.bus) { state.bus.map = null; }
    if (!state.fitted && (stops.length || m.bus)) {
      var b = new google.maps.LatLngBounds();
      stops.forEach(function (s) { b.extend({ lat: s.lat, lng: s.lng }); });
      if (m.bus) b.extend({ lat: m.bus.lat, lng: m.bus.lng });
      state.map.fitBounds(b, 40);
      state.fitted = true;
    } else if (m.bus && !state.map.getBounds().contains({ lat: m.bus.lat, lng: m.bus.lng })) {
      state.map.panTo({ lat: m.bus.lat, lng: m.bus.lng });
    }
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== origin || e.source !== window.parent) return;
    var m = e.data || {};
    if (m.type === 'init' && typeof m.key === 'string') load(m.key, typeof m.mapId === 'string' ? m.mapId : null);
    else if (m.type === 'update') draw(m);
  });
})();

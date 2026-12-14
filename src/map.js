// FaultLine county map (deck.gl). Flat by default: every county filled by pricing status, bright
// state borders and labels, Alaska / Hawaii / Puerto Rico as insets, and a pulsing ring on each
// loss-making county. The 3D toggle extrudes counties by expected annual loss. Click to select
// (shift-click adds), box-select, and a legend that focuses one status.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};

  var STATUS_COLOR = {
    'Covered':      [22, 112, 136],   // climate loss < 25% of margin (recedes)
    'Thin':         [218, 168, 58],   // 25-60%
    'Under-priced': [255, 106, 16],   // 60-100%
    'Loss-making':  [255, 36, 112]    // climate loss exceeds the margin
  };
  FL.STATUS_COLOR = STATUS_COLOR;
  FL.STATUS_ORDER = ['Covered', 'Thin', 'Under-priced', 'Loss-making'];
  var NO_DATA = [40, 48, 70];

  FL.Map = function (container, opts) {
    opts = opts || {};
    this.container = container;
    this.geo = FL.Geo.build();
    this.rows = {};
    this.orphans = [];                 // data rows with no boundary (none expected; see us-counties-new.js)
    this.highlightSet = null;
    this.selection = new Set();
    this.hover = null;
    this.selectMode = false;
    this.is3d = false;
    this.maxElevation = 420000;
    this.onHover = opts.onHover || null;
    this.onSelect = opts.onSelect || null;
    this.onView = opts.onView || null;
    this.deck = null;
    this._t = 0;
  };

  FL.Map.prototype.setData = function (rows) {
    var self = this, geo = this.geo;
    this.rows = {}; this.orphans = [];
    this._maxEal = 1;
    (rows || []).forEach(function (r) {
      self.rows[r.fips] = r;
      self._maxEal = Math.max(self._maxEal, r.eal || 0);
      var c = geo.counties[r.fips];
      var mappable = typeof r.lon === 'number' && r.lon < -60 && r.lat > 15;   // not AS / GU / MP
      r.pos = c && c.c ? c.c : (mappable ? FL.project(r.lon, r.lat, r.fips) : null);
      if (!c && r.pos) { self.orphans.push(r); }
    });
    var labelState = {};
    (rows || []).forEach(function (r) { labelState[String(r.fips).slice(0, 2)] = r.state; });
    this.labels = geo.states.filter(function (s) { return s.label && labelState[s.id]; })
      .map(function (s) { return { text: labelState[s.id], pos: s.label }; });
    this.beacons = (rows || []).filter(function (r) { return r.status === 'Loss-making' && r.pos; });
    this.columns = (rows || []).filter(function (r) { return r.pos; });
    if (this.deck) { this._render(); } else { this._init(); }
    return this;
  };

  // ---- camera ------------------------------------------------------------------------------
  FL.Map.prototype._fit = function (lo, hi, pad) {
    var w = Math.max(200, this.container.clientWidth), h = Math.max(200, this.container.clientHeight);
    var vp = new deck.WebMercatorViewport({ width: w, height: h });
    var p = Math.min(pad == null ? 36 : pad, Math.floor(Math.min(w, h) / 4));
    var f = vp.fitBounds([lo, hi], { padding: p });
    // with spare width, push the map right so the bottom-left legend does not cover Alaska
    var g = vp.fitBounds([lo, hi], { padding: { top: p, bottom: p, right: p, left: p + 230 } });
    if (g.zoom >= f.zoom - 0.26) { f = g; }
    return { longitude: f.longitude, latitude: f.latitude, zoom: Math.min(f.zoom, 9) };
  };
  FL.Map.prototype.homeView = function () {
    var v = this._fit(this.geo.bounds[0], this.geo.bounds[1], 28);
    return Object.assign(v, this.is3d ? { pitch: 48, bearing: -14, zoom: v.zoom + 0.15 } : { pitch: 0, bearing: 0 });
  };
  // Uncontrolled camera: deck owns the view state and runs transitions; we only read it back in onViewStateChange.
  // The camera as rendered (onViewStateChange is not called for transition frames in uncontrolled mode).
  FL.Map.prototype._current = function () {
    var vp = null;
    try { vp = this.deck && this.deck.getViewports()[0]; } catch (e) { vp = null; }   // throws before the first frame
    if (vp && typeof vp.longitude === 'number') {
      this._viewState = Object.assign({}, this._viewState,
        { longitude: vp.longitude, latitude: vp.latitude, zoom: vp.zoom, pitch: vp.pitch, bearing: vp.bearing });
    }
    return this._viewState;
  };
  FL.Map.prototype.flyTo = function (view, ms, linear) {
    if (!this.deck) { return this; }
    this._current();
    var vs = Object.assign({}, this._viewState, view, {
      transitionDuration: ms == null ? 1200 : ms,
      transitionInterpolator: linear ? new deck.LinearInterpolator(['longitude', 'latitude', 'zoom', 'pitch', 'bearing'])
        : new deck.FlyToInterpolator()
    });
    this._viewState = Object.assign({}, this._viewState, view);
    this.deck.setProps({ initialViewState: vs });
    return this;
  };
  FL.Map.prototype.home = function () { return this.flyTo(this.homeView(), 1000); };
  // true while the camera is still on the default framing (so a layout change can safely refit it)
  FL.Map.prototype.isAtHome = function () {
    var c = this._current(), h = this.homeView();
    return Math.abs(c.zoom - h.zoom) < 0.05 && Math.abs(c.longitude - h.longitude) < 0.3 &&
      Math.abs(c.latitude - h.latitude) < 0.3 && Math.abs((c.pitch || 0) - h.pitch) < 1;
  };
  FL.Map.prototype.zoomBy = function (d) { return this.flyTo({ zoom: (this._current().zoom || 3) + d }, 350, true); };
  FL.Map.prototype.fitTo = function (fips, ms) {
    if (!fips || !fips.length) { return this.home(); }
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], self = this;
    fips.forEach(function (f) {
      var c = self.geo.counties[f], pts = c ? [].concat.apply([], c.polys.map(function (p) { return p[0]; })) : (self.rows[f] && self.rows[f].pos ? [self.rows[f].pos] : []);
      pts.forEach(function (p) { lo[0] = Math.min(lo[0], p[0]); lo[1] = Math.min(lo[1], p[1]); hi[0] = Math.max(hi[0], p[0]); hi[1] = Math.max(hi[1], p[1]); });
    });
    if (!isFinite(lo[0])) { return this; }
    var span = 0.6; lo = [lo[0] - span, lo[1] - span]; hi = [hi[0] + span, hi[1] + span];
    var v = this._fit(lo, hi, 60);
    v.zoom = Math.min(v.zoom, 7);
    return this.flyTo(Object.assign(v, this.is3d ? { pitch: 50 } : { pitch: 0, bearing: 0 }), ms || 1200);
  };
  FL.Map.prototype.set3d = function (on) {
    on = !!on;
    if (on === this.is3d) { return this; }
    var cur = this._current(), target;
    if (on) {
      // remember the flat view so switching back returns exactly here
      this._flatView = { longitude: cur.longitude, latitude: cur.latitude, zoom: cur.zoom, pitch: 0, bearing: 0 };
      target = { longitude: cur.longitude, latitude: cur.latitude, zoom: cur.zoom, pitch: 52, bearing: -14 };
    } else {
      target = this._flatView || Object.assign(this.homeView(), { pitch: 0, bearing: 0 });
    }
    this.is3d = on;
    this._controller();
    this._render();
    return this.flyTo(target, 900, true);
  };

  // ---- selection ---------------------------------------------------------------------------
  FL.Map.prototype._fireSelect = function () {
    this._selToken = (this._selToken || 0) + 1;
    this._render();
    if (this.onSelect) { this.onSelect(Array.from(this.selection)); }
  };
  FL.Map.prototype.toggleSelect = function (fips, additive) {
    if (!additive) {
      var only = this.selection.size === 1 && this.selection.has(fips);
      this.selection = new Set(only ? [] : [fips]);
    } else if (this.selection.has(fips)) { this.selection.delete(fips); }
    else { this.selection.add(fips); }
    this._fireSelect();
    return this;
  };
  FL.Map.prototype.setSelection = function (arr, additive) {
    if (!additive) { this.selection = new Set(); }
    (arr || []).forEach(function (f) { this.selection.add(f); }, this);
    this._fireSelect();
    return this;
  };
  FL.Map.prototype.clearSelection = function () {
    if (!this.selection.size) { return this; }
    this.selection = new Set();
    this._fireSelect();
    return this;
  };
  FL.Map.prototype.pickInBox = function (x, y, w, h) {
    if (!this.deck || w < 2 || h < 2) { return []; }
    var picks = this.deck.pickObjects({ x: x, y: y, width: w, height: h, layerIds: this.is3d ? ['columns'] : ['counties', 'orphans'] }) || [];
    var out = {}, list = [];
    picks.forEach(function (p) { var f = p.object && p.object.fips; if (f && !out[f]) { out[f] = 1; list.push(f); } });
    return list;
  };
  FL.Map.prototype.setSelectMode = function (on) { this.selectMode = !!on; this._controller(); return this; };
  FL.Map.prototype.highlight = function (fipsList) {
    this.highlightSet = fipsList && fipsList.length ? new Set(fipsList) : null;
    this._hlToken = (this._hlToken || 0) + 1;
    this._render();
    return this;
  };

  // ---- layers ------------------------------------------------------------------------------
  FL.Map.prototype._emphasis = function () { return this.selection.size ? this.selection : this.highlightSet; };
  FL.Map.prototype._fill = function (fips) {
    var r = this.rows[fips], c = r ? STATUS_COLOR[r.status] || NO_DATA : NO_DATA, emph = this._emphasis();
    var a = r && r.status === 'Covered' ? 215 : 255;
    if (emph && !emph.has(fips)) { return [c[0] * 0.35 + 10, c[1] * 0.35 + 14, c[2] * 0.35 + 28, 200]; }
    return [c[0], c[1], c[2], a];
  };
  // 3D basemap: one quiet land colour, so only the columns carry the signal
  var LAND_3D = [20, 28, 66, 255];
  FL.Map.prototype._base = function () { return LAND_3D; };
  FL.Map.prototype._elev = function (fips) {
    var r = this.rows[fips];
    return r ? 7000 + Math.sqrt(Math.max(0, r.eal || 0) / this._maxEal) * this.maxElevation : 0;
  };
  FL.Map.prototype._outlinePaths = function (set) {
    var out = [], self = this;
    set.forEach(function (f) {
      var c = self.geo.counties[f];
      if (c) { c.polys.forEach(function (p) { out.push({ path: p[0] }); }); }
    });
    return out;
  };

  FL.Map.prototype._layers = function () {
    var self = this, tok = [this._selToken, this._hlToken, this.is3d];
    var pulse = (Math.sin(this._t / 380) + 1) / 2;
    var hoverSet = this.hover ? new Set([this.hover]) : new Set();
    var layers = [
      new deck.PolygonLayer({
        id: 'counties', data: this.geo.pieces, pickable: !this.is3d,
        getPolygon: function (d) { return d.polygon; },
        getFillColor: function (d) { return self.is3d ? self._base(d.fips) : self._fill(d.fips); },
        getLineColor: function () { return self.is3d ? [30, 40, 86, 255] : [6, 9, 22, 255]; },
        getLineWidth: 0.6, lineWidthUnits: 'pixels', lineWidthMinPixels: 0.4,
        stroked: true, extruded: false,
        updateTriggers: { getFillColor: tok, getLineColor: [this.is3d] },
        transitions: { getFillColor: 260 },
        onHover: function (i) { self._hover(i); },
        onClick: function (i) { self._click(i); }
      }),
      new deck.PathLayer({
        id: 'states', data: this.geo.borders, getPath: function (d) { return d.path; },
        getColor: this.is3d ? [170, 190, 255, 55] : [235, 242, 255, 170], getWidth: 1.3, widthUnits: 'pixels', jointRounded: true,
        updateTriggers: { getColor: [this.is3d] }, parameters: { depthTest: false }
      }),
      new deck.ColumnLayer({
        id: 'columns', data: this.columns, visible: this.is3d, pickable: true,
        diskResolution: 6, radius: 15500, coverage: 0.92, radiusUnits: 'meters', extruded: true, elevationScale: 1,
        getPosition: function (d) { return d.pos; },
        getElevation: function (d) { return self._elev(d.fips); },
        getFillColor: function (d) { return self._fill(d.fips); },
        material: { ambient: 0.55, diffuse: 0.6, shininess: 48, specularColor: [40, 50, 70] },
        updateTriggers: { getFillColor: tok },  // no colour transition here: it drops the front walls (deck 9.0)
        onHover: function (i) { self._hover(i); },
        onClick: function (i) { self._click(i); }
      }),
      new deck.ScatterplotLayer({
        id: 'orphans', data: this.orphans, pickable: !this.is3d, visible: !this.is3d, radiusUnits: 'pixels', getRadius: 5,
        getPosition: function (d) { return d.pos; }, stroked: true, getLineColor: [6, 9, 22], lineWidthMinPixels: 1,
        getFillColor: function (d) { return self._fill(d.fips); }, updateTriggers: { getFillColor: tok },
        onHover: function (i) { self._hover(i); }, onClick: function (i) { self._click(i); }
      }),
      new deck.ScatterplotLayer({
        id: 'beacons', data: this.beacons, radiusUnits: 'pixels', filled: false, stroked: true,
        getPosition: function (d) { return d.pos; }, getRadius: 6 + pulse * 10, lineWidthMinPixels: 1.6,
        getLineColor: [255, 70, 130, Math.round(230 - pulse * 190)],
        updateTriggers: { getRadius: pulse, getLineColor: pulse }, parameters: { depthTest: false },
        visible: !this.is3d && (!this._emphasis() || this.beacons.some(function (b) { return self._emphasis().has(b.fips); }))
      }),
      new deck.PathLayer({
        id: 'selected', data: this._outlinePaths(this.selection), getPath: function (d) { return d.path; },
        getColor: [255, 255, 255, 255], getWidth: 2.2, widthUnits: 'pixels', parameters: { depthTest: false },
        updateTriggers: { getPath: tok }
      }),
      new deck.PathLayer({
        id: 'hover', data: this._outlinePaths(hoverSet), getPath: function (d) { return d.path; },
        getColor: [120, 240, 255, 255], getWidth: 2.4, widthUnits: 'pixels', parameters: { depthTest: false }
      }),
      new deck.TextLayer({
        id: 'labels', data: this.labels, getText: function (d) { return d.text; }, getPosition: function (d) { return d.pos; },
        getSize: 11, sizeUnits: 'pixels', getColor: [255, 255, 255, 235], fontWeight: 700,
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        fontSettings: { sdf: true, buffer: 4 }, outlineWidth: 3, outlineColor: [6, 9, 22, 220],
        parameters: { depthTest: false }, visible: !this.is3d
      })
    ];
    return layers;
  };

  FL.Map.prototype._hover = function (info) {
    var f = info && info.object ? info.object.fips : null;
    if (f !== this.hover) { this.hover = f; this._render(); }
    if (this.onHover) { this.onHover(f ? this.rows[f] || null : null, info.x, info.y); }
  };
  FL.Map.prototype._click = function (info) {
    var ev = info && info.srcEvent, f = info && info.object && info.object.fips;
    if (f && this.rows[f]) { this.toggleSelect(f, !!(ev && (ev.shiftKey || ev.metaKey))); }
  };

  FL.Map.prototype._controller = function () {
    if (!this.deck) { return; }
    this.deck.setProps({ controller: { dragRotate: this.is3d, touchRotate: this.is3d, keyboard: true, inertia: 250,
      dragPan: !this.selectMode, doubleClickZoom: true } });
  };

  FL.Map.prototype._init = function () {
    var self = this;
    this._viewState = Object.assign(this.homeView(), { minZoom: 2, maxZoom: 10 });
    var ambient = new deck.AmbientLight({ color: [255, 255, 255], intensity: 1.1 });
    var sun = new deck.DirectionalLight({ color: [255, 245, 230], intensity: 1.5, direction: [-1, -3, -1] });
    var fill = new deck.DirectionalLight({ color: [120, 160, 255], intensity: 0.7, direction: [1, -1, 1] });
    this.deck = new deck.Deck({
      parent: this.container,
      initialViewState: this._viewState,
      controller: { dragRotate: false, touchRotate: false, keyboard: true, inertia: 250 },
      views: new deck.MapView({ repeat: false }),
      effects: [new deck.LightingEffect({ ambient: ambient, sun: sun, fill: fill })],
      parameters: { clearColor: [0, 0, 0, 0] },
      getCursor: function (s) { return self.selectMode ? 'crosshair' : s.isHovering ? 'pointer' : 'grab'; },
      layers: this._layers(),
      onViewStateChange: function (e) {
        self._viewState = e.viewState;
        if (self.onView) { self.onView(e.viewState); }
      }
    });
    window.addEventListener('resize', function () { if (!self.selection.size) { self.flyTo(self.homeView(), 0); } });
    var tick = function (t) { self._t = t; if (self.beacons.length) { self._render(); } requestAnimationFrame(tick); };
    if (!/[?&]static=1/.test(location.search)) { requestAnimationFrame(tick); }
  };

  FL.Map.prototype._render = function () {
    if (this.deck) { this.deck.setProps({ layers: this._layers() }); }
  };
})();

// FaultLine 3D map. deck.gl ColumnLayer: one extruded column per US county, positioned by
// centroid lon/lat, HEIGHT = expected annual climate loss ($), COLOR = pricing status (how
// much of the loan's margin climate loss eats). Reused by both the live app and the preview.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};

  // Pricing-status palette (membership, not a gradient). Dark-theme friendly, colorblind-safe-ish.
  var STATUS_COLOR = {
    'Covered':      [45, 160, 170],   // teal  - climate loss < 25% of margin
    'Thin':         [232, 179, 70],   // amber - 25-60%
    'Under-priced': [232, 120, 60],   // orange - 60-100%
    'Loss-making':  [222, 65, 70]     // red   - climate loss exceeds the margin
  };
  var STATUS_ORDER = ['Covered', 'Thin', 'Under-priced', 'Loss-making'];
  FL.STATUS_COLOR = STATUS_COLOR;
  FL.STATUS_ORDER = STATUS_ORDER;

  var HEIGHT_FIELDS = {
    eal: { key: 'eal', label: 'Expected annual loss' },
    exposure: { key: 'exposure', label: 'Exposure' },
    loss: { key: 'loss', label: 'Allocated climate loss' }
  };

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  FL.Map = function (container, opts) {
    opts = opts || {};
    this.container = container;
    this.data = [];
    this.heightField = opts.heightField || 'eal';
    this.maxElevation = opts.maxElevation || 420000;   // meters at tallest column
    this.highlightSet = null;                            // Set of fips to emphasize (dim others)
    this.selection = new Set();                           // Set of fips the user selected on the map
    this.selectMode = false;                             // box-select mode (drag selects instead of pans)
    this.onHover = opts.onHover || null;
    this.onSelect = opts.onSelect || null;               // (fipsArray) => void, fires on any selection change
    this.deck = null;
    this._max = { eal: 1, exposure: 1, loss: 1 };
  };

  FL.Map.prototype.setData = function (rows) {
    this.data = (rows || []).filter(function (d) {
      return typeof d.lon === 'number' && typeof d.lat === 'number' && d.lon < -60 && d.lat > 15;
    });
    var self = this;
    Object.keys(this._max).forEach(function (k) {
      self._max[k] = Math.max(1, self.data.reduce(function (m, d) { return Math.max(m, d[k] || 0); }, 0));
    });
    if (this.deck) { this._render(); } else { this._init(); }
    return this;
  };

  FL.Map.prototype.setHeightField = function (f) {
    if (HEIGHT_FIELDS[f]) { this.heightField = f; this._render(); }
    return this;
  };

  // Emphasize a subset (e.g. the AI analyst's answer). null = show all at full strength.
  FL.Map.prototype.highlight = function (fipsList) {
    this.highlightSet = fipsList && fipsList.length ? new Set(fipsList) : null;
    this._render();
    return this;
  };

  FL.Map.prototype.flyTo = function (view, ms) {
    if (!this.deck) { return; }
    var vs = Object.assign({}, this._viewState, view, {
      transitionDuration: ms == null ? 1400 : ms,
      transitionInterpolator: new deck.FlyToInterpolator()
    });
    this._viewState = Object.assign({}, this._viewState, view);
    this.deck.setProps({ viewState: vs });
    return this;
  };

  // Nudge the camera (used by the on-map rotate / tilt controls).
  FL.Map.prototype.rotateBy = function (deg) {
    this.flyTo({ bearing: (this._viewState.bearing || 0) + deg }, 500);
    return this;
  };
  FL.Map.prototype.tiltBy = function (deg) {
    var p = Math.max(0, Math.min(70, (this._viewState.pitch || 0) + deg));
    this.flyTo({ pitch: p }, 400);
    return this;
  };
  FL.Map.HOME = { longitude: -96, latitude: 38.5, zoom: 3.55, pitch: 56, bearing: -12 };
  FL.Map.prototype.home = function () { this.flyTo(FL.Map.HOME, 1200); return this; };

  // Frame a set of counties (by FIPS) so the camera fits them.
  FL.Map.prototype.fitTo = function (fips, ms) {
    if (!fips || !fips.length) { return this.home(); }
    var set = {}; fips.forEach(function (f) { set[f] = 1; });
    var pts = this.data.filter(function (d) { return set[d.fips]; });
    if (!pts.length) { return this; }
    var loLon = Infinity, hiLon = -Infinity, loLat = Infinity, hiLat = -Infinity, cl = 0, ca = 0;
    pts.forEach(function (d) {
      loLon = Math.min(loLon, d.lon); hiLon = Math.max(hiLon, d.lon);
      loLat = Math.min(loLat, d.lat); hiLat = Math.max(hiLat, d.lat); cl += d.lon; ca += d.lat;
    });
    var span = Math.max(hiLon - loLon, (hiLat - loLat) * 1.4, 0.6);
    var zoom = Math.max(3.4, Math.min(6.6, 8.5 - Math.log2(span)));
    this.flyTo({ longitude: cl / pts.length, latitude: ca / pts.length, zoom: zoom, pitch: 56 }, ms || 1400);
    return this;
  };

  // ---- selection ---------------------------------------------------------------------------
  FL.Map.prototype._fireSelect = function () {
    this._selToken = (this._selToken || 0) + 1;   // force layer accessor refresh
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
  FL.Map.prototype.setSelection = function (fipsArr, additive) {
    if (!additive) { this.selection = new Set(); }
    (fipsArr || []).forEach(function (f) { this.selection.add(f); }, this);
    this._fireSelect();
    return this;
  };
  FL.Map.prototype.clearSelection = function () {
    if (!this.selection.size) { return this; }
    this.selection = new Set();
    this._fireSelect();
    return this;
  };
  // Return the fips of columns inside a pixel rectangle (for box select).
  FL.Map.prototype.pickInBox = function (x, y, w, h) {
    if (!this.deck || w < 2 || h < 2) { return []; }
    var picks = this.deck.pickObjects({ x: x, y: y, width: w, height: h, layerIds: ['counties'] }) || [];
    var out = {}, list = [];
    picks.forEach(function (p) { if (p.object && !out[p.object.fips]) { out[p.object.fips] = 1; list.push(p.object.fips); } });
    return list;
  };
  FL.Map.prototype.setSelectMode = function (on) {
    this.selectMode = !!on;
    if (this.deck) { this.deck.setProps({ controller: { dragRotate: true, touchRotate: true, keyboard: true, inertia: 250, dragPan: !on } }); }
    return this;
  };

  FL.Map.prototype._elevation = function (d) {
    var max = this._max[this.heightField] || 1;
    var v = d[this.heightField] || 0;
    // sqrt compression so small counties stay visible next to huge ones
    return Math.sqrt(clamp(v, 0, max) / max) * this.maxElevation;
  };

  FL.Map.prototype._emphasis = function () {
    return this.selection.size ? this.selection : this.highlightSet;   // selection overrides analyst highlight
  };
  FL.Map.prototype._color = function (d) {
    var c = STATUS_COLOR[d.status] || [120, 130, 150];
    var emph = this._emphasis();
    var dim = emph && !emph.has(d.fips);
    return [c[0], c[1], c[2], dim ? 35 : 235];
  };
  FL.Map.prototype._lineColor = function (d) {
    return this.selection.has(d.fips) ? [255, 255, 255, 255] : [0, 0, 0, 0];   // white outline on selected
  };

  FL.Map.prototype._layers = function () {
    var self = this;
    return [new deck.ColumnLayer({
      id: 'counties',
      data: this.data,
      diskResolution: 6,              // hexagonal columns
      radius: 11000,
      radiusUnits: 'meters',
      extruded: true,
      pickable: true,
      stroked: true,
      elevationScale: 1,
      lineWidthUnits: 'pixels',
      getPosition: function (d) { return [d.lon, d.lat]; },
      getElevation: function (d) { return self._elevation(d); },
      getFillColor: function (d) { return self._color(d); },
      getLineColor: function (d) { return self._lineColor(d); },
      getLineWidth: function (d) { return self.selection.has(d.fips) ? 2 : 0; },
      material: { ambient: 0.55, diffuse: 0.6, shininess: 48, specularColor: [40, 50, 70] },
      updateTriggers: {
        getElevation: [this.heightField],
        getFillColor: [this.highlightSet, this.selection.size, this._selToken],
        getLineColor: [this.selection.size, this._selToken],
        getLineWidth: [this.selection.size, this._selToken]
      },
      onHover: function (info) { if (self.onHover) { self.onHover(info.object || null, info.x, info.y); } },
      onClick: function (info) {
        var ev = info && info.srcEvent;
        if (info && info.object) { self.toggleSelect(info.object.fips, !!(ev && (ev.shiftKey || ev.metaKey))); }
        else { self.clearSelection(); }
      }
    })];
  };

  FL.Map.prototype._lighting = function () {
    var ambient = new deck.AmbientLight({ color: [255, 255, 255], intensity: 1.0 });
    var sun = new deck.DirectionalLight({ color: [255, 245, 230], intensity: 1.6, direction: [-1, -3, -1] });
    var fill = new deck.DirectionalLight({ color: [120, 160, 255], intensity: 0.7, direction: [1, -1, 1] });
    return new deck.LightingEffect({ ambient: ambient, sun: sun, fill: fill });
  };

  FL.Map.prototype._init = function () {
    this._viewState = {
      longitude: -96, latitude: 38.5, zoom: 3.55, pitch: 56, bearing: -12,
      minZoom: 2.5, maxZoom: 9
    };
    var self = this;
    this.deck = new deck.Deck({
      parent: this.container,
      viewState: this._viewState,                       // controlled: buttons + drag both update it
      controller: { dragRotate: true, touchRotate: true, keyboard: true, inertia: 250 },
      views: new deck.MapView({ repeat: false }),
      effects: [this._lighting()],
      parameters: { clearColor: [0.02, 0.03, 0.06, 1] },
      layers: this._layers(),
      onViewStateChange: function (e) {
        self._viewState = e.viewState;
        self.deck.setProps({ viewState: e.viewState });
      }
    });
  };

  FL.Map.prototype._render = function () {
    if (this.deck) { this.deck.setProps({ layers: this._layers() }); }
  };

  // ---- Spike bootstrap: render the fixture full-window when ?spike=1 -----------------------
  FL.bootSpike = function () {
    var el = document.getElementById('map');
    var m = new FL.Map(el, { heightField: 'eal' });
    var data = window.FAULTLINE_FIXTURE || [];
    m.setData(data);
    window.__FL_MAP = m;

    // Demo "money moment": isolate under-priced / loss-making counties and fly to the Southeast.
    if (/highlight=underpriced/.test(location.search)) {
      var atRisk = data.filter(function (d) {
        return d.status === 'Under-priced' || d.status === 'Loss-making';
      }).map(function (d) { return d.fips; });
      m.highlight(atRisk);
      m.flyTo({ longitude: -86, latitude: 30.2, zoom: 4.8, pitch: 60, bearing: -18 }, 10);
    }
    // quick legend + title for the screenshot
    var tip = document.getElementById('tip');
    m.onHover = function (d) {
      if (!d) { tip.style.display = 'none'; return; }
      tip.style.display = 'block';
      tip.innerHTML = '<b>' + d.county + ', ' + d.state + '</b><br>' +
        'Expected annual loss: $' + (d.eal / 1e6).toFixed(1) + 'M<br>' +
        'Top hazard: ' + d.hazard + '<br>' +
        'Exposure: $' + (d.exposure / 1e9).toFixed(2) + 'B<br>' +
        'Status: ' + d.status + ' (' + Math.round(d.erosion * 100) + '% of margin)';
    };
  };
})();

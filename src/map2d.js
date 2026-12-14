// Standalone web copy only: a Canvas 2D stand-in for the deck.gl county map, used when the page has no WebGL2
// (Tableau Desktop's Web Page object, for one). Keeps FL.Map's data, colors and selection logic and replaces
// drawing, camera and picking. Flat only: the 3D button is hidden. ?canvas=1 forces it in a normal browser.
(function () {
  'use strict';
  var FL = window.FL, KEY = 'fl-canvas';
  function remembered() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  function hasWebGL2() {
    try {
      var gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
      return !!gl && !gl.isContextLost();
    } catch (e) { return false; }
  }
  if (!FL || !FL.Map) { return; }
  if (!/[?&]canvas=1/.test(location.search) && !remembered() && hasWebGL2()) {
    // The probe can pass while deck.gl's own context still fails (Tableau Desktop): remember that and reload flat.
    var defaults = window.deck && deck.Deck && deck.Deck.defaultProps, report = defaults && defaults.onError;
    if (defaults) {
      defaults.onError = function (err) {
        if (report) { report(err); }
        if (!/WebGL/i.test(String(err && err.message))) { return; }
        try { localStorage.setItem(KEY, '1'); location.reload(); } catch (e) {
          location.replace(location.pathname + (location.search ? location.search + '&' : '?') + 'canvas=1');
        }
      };
    }
    return;
  }
  document.documentElement.classList.add('fl-canvas');

  var RAD = Math.PI / 180, KM = 111.32;
  // geo.js stores projected km as pseudo lon/lat (inverse Mercator on y); undo that to draw linearly
  function km(p) { return [p[0] * KM, Math.log(Math.tan(Math.PI / 4 + p[1] * RAD / 2)) / RAD * KM]; }
  function rgba(c) { return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + ((c[3] == null ? 255 : c[3]) / 255) + ')'; }

  var Base = FL.Map;
  function Map2D(container, opts) {
    Base.call(this, container, opts);
    var counties = {}, self = this;
    this.geo.pieces.forEach(function (p) {
      var c = counties[p.fips] || (counties[p.fips] = { fips: p.fips, path: new Path2D(), lo: [Infinity, Infinity], hi: [-Infinity, -Infinity] });
      p.polygon.forEach(function (ring) {
        ring.forEach(function (pt, i) {
          var q = km(pt);
          if (i) { c.path.lineTo(q[0], -q[1]); } else { c.path.moveTo(q[0], -q[1]); }
          c.lo[0] = Math.min(c.lo[0], q[0]); c.lo[1] = Math.min(c.lo[1], q[1]);
          c.hi[0] = Math.max(c.hi[0], q[0]); c.hi[1] = Math.max(c.hi[1], q[1]);
        });
        c.path.closePath();
      });
    });
    this.shapes = Object.keys(counties).map(function (k) { return counties[k]; });
    this.byFips = counties;
    this.borderPath = new Path2D();
    this.geo.borders.forEach(function (b) {
      b.path.forEach(function (pt, i) { var q = km(pt); if (i) { self.borderPath.lineTo(q[0], -q[1]); } else { self.borderPath.moveTo(q[0], -q[1]); } });
    });
    this.view = null;
  }
  Map2D.prototype = Object.create(Base.prototype);
  Map2D.prototype.constructor = Map2D;

  // ---- camera: view = { x, y } centre in km (y up) + k pixels per km -------------------------
  Map2D.prototype._size = function () {
    return [Math.max(200, this.container.clientWidth), Math.max(200, this.container.clientHeight)];
  };
  Map2D.prototype._fitKm = function (lo, hi, pad) {
    var s = this._size(), p = Math.min(pad == null ? 36 : pad, Math.floor(Math.min(s[0], s[1]) / 4));
    var fit = function (left) {
      var k = Math.min((s[0] - left - p) / Math.max(1, hi[0] - lo[0]), (s[1] - 2 * p) / Math.max(1, hi[1] - lo[1]));
      return { k: k, x: (lo[0] + hi[0]) / 2 - (left - p) / 2 / k, y: (lo[1] + hi[1]) / 2 };
    };
    var f = fit(p), g = fit(p + 230);   // leave room for the bottom-left legend when it costs little
    return g.k >= f.k * 0.84 ? g : f;
  };
  Map2D.prototype.homeView = function () {
    var b = this.geo.bounds;
    return this._fitKm(km(b[0]), km(b[1]), 28);
  };
  Map2D.prototype._current = function () { return this.view || this.homeView(); };
  Map2D.prototype.flyTo = function (view, ms) {
    var from = this._current(), to = Object.assign({}, from, view), self = this, t0 = performance.now();
    ms = ms == null ? 700 : ms;
    cancelAnimationFrame(this._anim);
    if (!ms) { this.view = to; this._render(); return this; }
    var step = function (t) {
      var u = Math.min(1, (t - t0) / ms), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      var lk = Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e;
      self.view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: Math.exp(lk) };
      self._render();
      if (u < 1) { self._anim = requestAnimationFrame(step); }
    };
    this._anim = requestAnimationFrame(step);
    return this;
  };
  Map2D.prototype.home = function () { return this.flyTo(this.homeView(), 600); };
  Map2D.prototype.isAtHome = function () {
    var c = this._current(), h = this.homeView();
    return Math.abs(Math.log(c.k / h.k)) < 0.03 && Math.abs(c.x - h.x) < 20 && Math.abs(c.y - h.y) < 20;
  };
  Map2D.prototype.zoomBy = function (d) {
    var c = this._current();
    return this.flyTo({ k: Math.min(c.k * 64, Math.max(c.k / 64, c.k * Math.pow(2, d))) }, 250);
  };
  Map2D.prototype.fitTo = function (fips, ms) {
    if (!fips || !fips.length) { return this.home(); }
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], self = this;
    fips.forEach(function (f) {
      var c = self.byFips[f];
      if (c) { lo = [Math.min(lo[0], c.lo[0]), Math.min(lo[1], c.lo[1])]; hi = [Math.max(hi[0], c.hi[0]), Math.max(hi[1], c.hi[1])]; }
    });
    if (!isFinite(lo[0])) { return this; }
    var m = 60;   // km of breathing room
    var v = this._fitKm([lo[0] - m, lo[1] - m], [hi[0] + m, hi[1] + m], 60);
    v.k = Math.min(v.k, this.homeView().k * 14);
    return this.flyTo(v, ms || 700);
  };
  Map2D.prototype.set3d = function () { return this; };
  Map2D.prototype._controller = function () {};

  Map2D.prototype._toScreen = function (q) {
    var v = this._current(), s = this._size();
    return [(q[0] - v.x) * v.k + s[0] / 2, (v.y - q[1]) * v.k + s[1] / 2];
  };
  Map2D.prototype._transform = function (ctx) {
    var v = this._current(), s = this._size(), r = window.devicePixelRatio || 1;
    ctx.setTransform(r * v.k, 0, 0, r * v.k, r * (s[0] / 2 - v.x * v.k), r * (s[1] / 2 + v.y * v.k));
  };
  Map2D.prototype._pick = function (x, y) {
    var ctx = this.ctx, v = this._current(), s = this._size(), r = window.devicePixelRatio || 1;
    var px = (x - s[0] / 2) / v.k + v.x, py = v.y - (y - s[1] / 2) / v.k;
    this._transform(ctx);
    for (var i = this.shapes.length - 1; i >= 0; i--) {
      var c = this.shapes[i];
      if (px < c.lo[0] || px > c.hi[0] || py < c.lo[1] || py > c.hi[1]) { continue; }
      if (ctx.isPointInPath(c.path, x * r, y * r)) { return c.fips; }
    }
    return null;
  };
  Map2D.prototype.pickInBox = function (x, y, w, h) {
    var out = [], self = this;
    Object.keys(this.rows).forEach(function (f) {
      var c = self.byFips[f];
      if (!c) { return; }
      var p = self._toScreen([(c.lo[0] + c.hi[0]) / 2, (c.lo[1] + c.hi[1]) / 2]);
      if (p[0] >= x && p[0] <= x + w && p[1] >= y && p[1] <= y + h) { out.push(f); }
    });
    return out;
  };

  // ---- drawing -----------------------------------------------------------------------------
  Map2D.prototype._init = function () {
    if (this.canvas) { this._render(); return; }
    var self = this, el = this.container;
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.view = this.homeView();
    this._wire();
    window.addEventListener('resize', function () {
      if (!self.selection.size) { self.view = self.homeView(); }
      self._render();
    });
    this._render();
  };
  Map2D.prototype._render = function () {
    if (!this.canvas) { return; }
    var s = this._size(), r = window.devicePixelRatio || 1, ctx = this.ctx, v = this._current(), self = this;
    if (this.canvas.width !== Math.round(s[0] * r) || this.canvas.height !== Math.round(s[1] * r)) {
      this.canvas.width = Math.round(s[0] * r); this.canvas.height = Math.round(s[1] * r);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this._transform(ctx);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.5 / v.k;
    ctx.strokeStyle = 'rgb(6,9,22)';
    this.shapes.forEach(function (c) {
      ctx.fillStyle = rgba(self._fill(c.fips));
      ctx.fill(c.path); ctx.stroke(c.path);
    });
    ctx.lineWidth = 1.3 / v.k; ctx.strokeStyle = 'rgba(235,242,255,0.67)';
    ctx.stroke(this.borderPath);
    var outline = function (set, color, w) {
      ctx.lineWidth = w / v.k; ctx.strokeStyle = color;
      set.forEach(function (f) { var c = self.byFips[f]; if (c) { ctx.stroke(c.path); } });
    };
    outline(this.selection, '#ffffff', 2.2);
    if (this.hover) { outline([this.hover], 'rgb(120,240,255)', 2.4); }

    ctx.setTransform(r, 0, 0, r, 0, 0);
    var emph = this._emphasis();
    ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,70,130,0.75)';
    this.beacons.forEach(function (b) {
      if (emph && !emph.has(b.fips)) { return; }
      var p = self._toScreen(km(b.pos));
      ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 2 * Math.PI); ctx.stroke();
    });
    ctx.font = '700 11px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,9,22,0.86)'; ctx.fillStyle = 'rgba(255,255,255,0.92)';
    (this.labels || []).forEach(function (l) {
      var p = self._toScreen(km(l.pos));
      ctx.strokeText(l.text, p[0], p[1]); ctx.fillText(l.text, p[0], p[1]);
    });
  };

  // ---- interaction: drag to pan, wheel / double-click to zoom, hover tooltip, click to select -
  Map2D.prototype._wire = function () {
    var self = this, el = this.canvas, drag = null;
    function local(e) { var b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', function (e) {
      if (self.selectMode || e.button !== 0) { return; }
      drag = { p: local(e), v: Object.assign({}, self._current()), moved: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', function (e) {
      var p = local(e);
      if (drag) {
        var dx = p[0] - drag.p[0], dy = p[1] - drag.p[1];
        if (Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; el.style.cursor = 'grabbing'; }
        if (drag.moved) {
          self.view = { x: drag.v.x - dx / drag.v.k, y: drag.v.y + dy / drag.v.k, k: drag.v.k };
          if (self.onHover) { self.onHover(null); }
          self._render();
          return;
        }
      }
      var f = self._pick(p[0], p[1]);
      el.style.cursor = self.selectMode ? 'crosshair' : f ? 'pointer' : 'grab';
      if (f !== self.hover) { self.hover = f; self._render(); }
      if (self.onHover) { self.onHover(f ? self.rows[f] || null : null, p[0], p[1]); }
    });
    el.addEventListener('pointerup', function (e) {
      var d = drag; drag = null; el.style.cursor = 'grab';
      if (!d || d.moved) { return; }
      var p = local(e), f = self._pick(p[0], p[1]);
      if (f && self.rows[f]) { self.toggleSelect(f, e.shiftKey || e.metaKey); }
    });
    el.addEventListener('pointerleave', function () {
      if (self.hover) { self.hover = null; self._render(); }
      if (self.onHover) { self.onHover(null); }
    });
    var zoomAt = function (p, factor) {
      var v = self._current(), s = self._size();
      var k = Math.min(self.homeView().k * 40, Math.max(self.homeView().k * 0.5, v.k * factor));
      var wx = (p[0] - s[0] / 2) / v.k + v.x, wy = v.y - (p[1] - s[1] / 2) / v.k;
      self.view = { k: k, x: wx - (p[0] - s[0] / 2) / k, y: wy + (p[1] - s[1] / 2) / k };
      self._render();
    };
    el.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(local(e), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    el.addEventListener('dblclick', function (e) { zoomAt(local(e), 2); });
  };

  FL.Map = Map2D;
})();

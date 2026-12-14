// FaultLine geometry: decodes the bundled county TopoJSON (window.FL_TOPO) and projects it to an
// Albers "US with insets" layout (Alaska, Hawaii and Puerto Rico moved under the lower 48).
// Projected kilometres are mapped to pseudo lon/lat that Web Mercator draws linearly, so deck.gl's
// MapView (pan / zoom / pitch / bearing) works on the composite layout. Geometry only: no data.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};
  var RAD = Math.PI / 180, R = 6371, KM_PER_DEG = 111.32;

  // Albers equal-area conic on a sphere; s scales, dx/dy (km) place the inset.
  function albers(p) {
    var f1 = p.p1 * RAD, f2 = p.p2 * RAD, f0 = p.p0 * RAD;
    var n = (Math.sin(f1) + Math.sin(f2)) / 2, C = Math.cos(f1) * Math.cos(f1) + 2 * n * Math.sin(f1);
    var r0 = Math.sqrt(C - 2 * n * Math.sin(f0)) / n;
    return function (lon, lat) {
      if (p.wrap && lon > 0) { lon -= 360; }
      var t = n * (lon - p.l0) * RAD, rho = Math.sqrt(Math.max(0, C - 2 * n * Math.sin(lat * RAD))) / n;
      return [R * rho * Math.sin(t) * p.s + p.dx, R * (r0 - rho * Math.cos(t)) * p.s + p.dy];
    };
  }
  var PROJ = {
    L48: albers({ p1: 29.5, p2: 45.5, p0: 37.5, l0: -96, s: 1, dx: 0, dy: 0 }),
    '02': albers({ p1: 55, p2: 65, p0: 50, l0: -154, s: 0.32, dx: -1830, dy: -1680, wrap: true }),
    '15': albers({ p1: 8, p2: 18, p0: 3, l0: -157, s: 1, dx: -760, dy: -3200 }),
    '72': albers({ p1: 8, p2: 18, p0: 3, l0: -66.4, s: 1.7, dx: 1840, dy: -4190 })
  };
  PROJ['78'] = PROJ['72'];   // US Virgin Islands sit beside Puerto Rico in the same inset
  FL.REGION_OF = function (fips) { var s = String(fips).slice(0, 2); return PROJ[s] ? s : 'L48'; };

  // km -> pseudo lon/lat (inverse Mercator on y keeps the layout linear on screen)
  function toLngLat(xy) {
    return [xy[0] / KM_PER_DEG, (2 * Math.atan(Math.exp(xy[1] / KM_PER_DEG * RAD)) - Math.PI / 2) / RAD];
  }
  FL.project = function (lon, lat, fips) {
    return toLngLat(PROJ[FL.REGION_OF(fips)](lon, lat));
  };

  // ---- TopoJSON decode ----------------------------------------------------------------------
  function decodeArcs(topo) {
    var sx = topo.transform.scale[0], sy = topo.transform.scale[1];
    var tx = topo.transform.translate[0], ty = topo.transform.translate[1];
    return topo.arcs.map(function (arc) {
      var x = 0, y = 0;
      return arc.map(function (p) { x += p[0]; y += p[1]; return [x * sx + tx, y * sy + ty]; });
    });
  }
  function ring(arcs, idx, proj) {
    var out = [];
    idx.forEach(function (i, k) {
      var a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
      for (var j = k ? 1 : 0; j < a.length; j++) { out.push(toLngLat(proj(a[j][0], a[j][1]))); }
    });
    return out;
  }
  function polygonsOf(g, arcs, proj) {
    var polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
    return polys.map(function (p) { return p.map(function (r) { return ring(arcs, r, proj); }); });
  }
  function ringArea(r) {
    var a = 0; for (var i = 0, j = r.length - 1; i < r.length; j = i++) { a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); }
    return a / 2;
  }
  function centroid(polys) {
    var A = 0, X = 0, Y = 0;
    polys.forEach(function (p) {
      var r = p[0], a = Math.abs(ringArea(r)) || 1e-9, cx = 0, cy = 0;
      r.forEach(function (pt) { cx += pt[0]; cy += pt[1]; });
      A += a; X += a * cx / r.length; Y += a * cy / r.length;
    });
    return A ? [X / A, Y / A] : null;
  }

  FL.Geo = {
    build: function () {
      var topo = window.FL_TOPO;
      if (!topo) { return null; }
      var arcs = decodeArcs(topo), counties = {}, pieces = [], states = [];
      topo.objects.counties.geometries.forEach(function (g) {
        var polys = polygonsOf(g, arcs, PROJ[FL.REGION_OF(g.id)]);
        counties[g.id] = { fips: g.id, name: g.properties && g.properties.name, polys: polys, c: centroid(polys) };
        polys.forEach(function (p) { pieces.push({ fips: g.id, polygon: p }); });
      });
      // boundaries changed since us-atlas (CT planning regions, AK Chugach / Copper River, VI): us-counties-new.js
      var extra = window.FL_NEW_COUNTIES;
      if (extra) {
        var drop = {};
        extra.replaces.forEach(function (id) { drop[id] = 1; delete counties[id]; });
        pieces = pieces.filter(function (p) { return !drop[p.fips]; });
        extra.counties.forEach(function (c) {
          var proj = PROJ[FL.REGION_OF(c.id)];
          var polys = c.polygons.map(function (p) {
            return p.map(function (r) { return r.map(function (pt) { return toLngLat(proj(pt[0], pt[1])); }); });
          });
          counties[c.id] = { fips: c.id, name: c.name, polys: polys, c: centroid(polys) };
          polys.forEach(function (p) { pieces.push({ fips: c.id, polygon: p }); });
        });
      }
      // state borders: every arc used by a state, drawn once
      var seen = {}, borders = [];
      topo.objects.states.geometries.forEach(function (g) {
        var proj = PROJ[FL.REGION_OF(g.id)], polys = polygonsOf(g, arcs, proj);
        var biggest = polys.slice().sort(function (a, b) { return Math.abs(ringArea(b[0])) - Math.abs(ringArea(a[0])); })[0];
        states.push({ id: g.id, name: g.properties && g.properties.name, label: biggest ? centroid([biggest]) : null });
        var all = g.type === 'Polygon' ? [g.arcs] : g.arcs;
        all.forEach(function (p) { p.forEach(function (r) { r.forEach(function (i) {
          var k = i < 0 ? ~i : i; if (seen[k]) { return; } seen[k] = 1;
          borders.push({ path: arcs[k].map(function (pt) { return toLngLat(proj(pt[0], pt[1])); }) });
        }); }); });
      });
      var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      pieces.forEach(function (p) { p.polygon[0].forEach(function (pt) {
        lo[0] = Math.min(lo[0], pt[0]); lo[1] = Math.min(lo[1], pt[1]); hi[0] = Math.max(hi[0], pt[0]); hi[1] = Math.max(hi[1], pt[1]);
      }); });
      return { counties: counties, pieces: pieces, borders: borders, states: states, bounds: [lo, hi] };
    }
  };
})();

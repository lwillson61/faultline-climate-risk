// FaultLine data layer. ONE live VizQL query against the published datasource at view time
// (the same VizQL Data Service an agent reaches through Tableau MCP). Everything else -
// KPIs, status buckets, rankings, the analyst's answers - is derived in the browser from
// that one result. No numbers are baked in.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};
  FL.DATASOURCE = 'FaultLine Climate Risk';

  // alias (also the in-memory key) -> { caption: published field, fn: aggregation }.
  // One row per county in the extract, so grouping by the FIPS/label dimensions returns one
  // group per county and SUM/AVG just pass the single value through.
  FL.FIELDS = [
    { a: 'fips', c: 'County FIPS' },
    { a: 'county', c: 'County' },
    { a: 'state', c: 'State' },
    { a: 'stateName', c: 'State Name' },
    { a: 'risk', c: 'Risk Rating' },
    { a: 'soviR', c: 'Social Vulnerability' },
    { a: 'reslR', c: 'Community Resilience' },
    { a: 'hazard', c: 'Top Hazard' },
    { a: 'status', c: 'Pricing Status' },
    { a: 'lon', c: 'Longitude', fn: 'AVG' },
    { a: 'lat', c: 'Latitude', fn: 'AVG' },
    { a: 'eal', c: 'Expected Annual Loss', fn: 'SUM' },
    { a: 'ealb', c: 'Expected Annual Loss Building', fn: 'SUM' },
    { a: 'lossrate', c: 'Climate Loss Rate', fn: 'AVG' },
    { a: 'sovi', c: 'Social Vulnerability Score', fn: 'AVG' },
    { a: 'resl', c: 'Community Resilience Score', fn: 'AVG' },
    { a: 'hazShare', c: 'Top Hazard Share', fn: 'AVG' },
    { a: 'exposure', c: 'Exposure', fn: 'SUM' },
    { a: 'loans', c: 'Loan Count', fn: 'SUM' },
    { a: 'margin', c: 'Net Margin', fn: 'SUM' },
    { a: 'loss', c: 'Allocated Climate Loss', fn: 'SUM' },
    { a: 'gap', c: 'Margin Gap', fn: 'SUM' },
    { a: 'gapbps', c: 'Margin Gap Bps', fn: 'AVG' },
    { a: 'erosion', c: 'Margin Erosion', fn: 'AVG' }
  ];
  var NUMERIC = ['lon', 'lat', 'eal', 'ealb', 'lossrate', 'sovi', 'resl', 'hazShare',
    'exposure', 'loans', 'margin', 'loss', 'gap', 'gapbps', 'erosion'];

  FL.rows = [];
  FL.book = null;
  FL.stats = { queries: 0, ms: 0 };
  FL.AT_RISK = ['Under-priced', 'Loss-making'];

  function num(v) {
    if (v === null || v === undefined || v === '') { return null; }
    var n = Number(v); return isFinite(n) ? n : null;
  }

  // ---- formatting -------------------------------------------------------------------------
  FL.fmt = {
    usd: function (v, dp) {
      if (v === null || v === undefined || !isFinite(v)) { return '\u2014'; }
      var a = Math.abs(v), s = v < 0 ? '\u2212' : '';
      if (a >= 1e12) { return s + '$' + (a / 1e12).toFixed(dp == null ? 2 : dp) + 'T'; }
      if (a >= 1e9) { return s + '$' + (a / 1e9).toFixed(dp == null ? 1 : dp) + 'B'; }
      if (a >= 1e6) { return s + '$' + (a / 1e6).toFixed(dp == null ? 0 : dp) + 'M'; }
      if (a >= 1e3) { return s + '$' + (a / 1e3).toFixed(0) + 'K'; }
      return s + '$' + Math.round(a);
    },
    pct: function (v, dp) {
      if (v === null || v === undefined || !isFinite(v)) { return '\u2014'; }
      return (v < 0 ? '\u2212' : '') + Math.abs(v * 100).toFixed(dp == null ? 0 : dp) + '%';
    },
    bps: function (v) {
      if (v === null || v === undefined || !isFinite(v)) { return '\u2014'; }
      return (v < 0 ? '\u2212' : '+') + Math.abs(Math.round(v)) + ' bps';
    },
    num: function (v) {
      if (v === null || v === undefined || !isFinite(v)) { return '\u2014'; }
      return Math.round(v).toLocaleString('en-US');
    }
  };

  // ---- live load --------------------------------------------------------------------------
  FL.load = function (ds) {
    var fields = FL.FIELDS.map(function (f) {
      var o = { fieldCaption: f.c, fieldAlias: f.a };
      if (f.fn) { o.function = f.fn; }
      return o;
    });
    var t0 = (window.performance || Date).now();
    return ds.queryAsync({ fields: fields, filters: [] }).then(function (res) {
      FL.stats.queries += 1;
      FL.stats.ms += (window.performance || Date).now() - t0;
      var data = res && Array.isArray(res.data) ? res.data : [];
      FL.rows = data.map(function (r) {
        var o = {};
        FL.FIELDS.forEach(function (f) {
          o[f.a] = NUMERIC.indexOf(f.a) >= 0 ? num(r[f.a]) : (r[f.a] == null ? null : String(r[f.a]));
        });
        return o;
      }).filter(function (d) {
        return typeof d.lon === 'number' && typeof d.lat === 'number' && d.lon < -60 && d.lat > 15;
      });
      derive();
      return FL.rows;
    });
  };

  // Aggregate any subset of counties into a "book" summary (used for the full book and for a
  // live map selection). Pass FL.rows for the whole book.
  FL.bookOf = function (R) {
    R = R || [];
    var sum = function (k) { return R.reduce(function (s, r) { return s + (r[k] || 0); }, 0); };
    var buckets = {};
    FL.STATUS_ORDER.forEach(function (s) { buckets[s] = { status: s, n: 0, exposure: 0, loss: 0, margin: 0 }; });
    R.forEach(function (r) {
      var b = buckets[r.status]; if (b) { b.n += 1; b.exposure += r.exposure || 0; b.loss += r.loss || 0; b.margin += r.margin || 0; }
    });
    var exposure = sum('exposure'), margin = sum('margin'), loss = sum('loss'), eal = sum('eal');
    var atRisk = R.filter(function (r) { return FL.AT_RISK.indexOf(r.status) >= 0; });
    var atRiskExp = atRisk.reduce(function (s, r) { return s + (r.exposure || 0); }, 0);
    return {
      counties: R.length, exposure: exposure, margin: margin, loss: loss, eal: eal,
      erosion: margin ? loss / margin : 0,
      atRiskN: atRisk.length, atRiskExp: atRiskExp, atRiskPct: exposure ? atRiskExp / exposure : 0,
      loans: sum('loans'), buckets: buckets
    };
  };
  function derive() { FL.book = FL.bookOf(FL.rows); }

  // ---- slices used by the UI + analyst ----------------------------------------------------
  FL.worst = function (n, by) {
    by = by || 'gap';
    var rows = FL.rows.slice();
    rows.sort(by === 'erosion'
      ? function (a, b) { return (b.erosion || 0) - (a.erosion || 0); }
      : function (a, b) { return (a.gap || 0) - (b.gap || 0); });   // most negative margin gap first
    return rows.slice(0, n || 10);
  };

  FL.byState = function () {
    var m = {};
    FL.rows.forEach(function (r) {
      var k = r.state || '??';
      var s = m[k] || (m[k] = { state: k, stateName: r.stateName, counties: 0, exposure: 0, eal: 0, loss: 0, margin: 0, atRiskN: 0, atRiskExp: 0 });
      s.counties += 1; s.exposure += r.exposure || 0; s.eal += r.eal || 0; s.loss += r.loss || 0; s.margin += r.margin || 0;
      if (FL.AT_RISK.indexOf(r.status) >= 0) { s.atRiskN += 1; s.atRiskExp += r.exposure || 0; }
    });
    return Object.keys(m).map(function (k) { var s = m[k]; s.erosion = s.margin ? s.loss / s.margin : 0; return s; });
  };

  FL.byHazard = function () {
    var m = {};
    FL.rows.forEach(function (r) {
      var k = r.hazard || 'Other';
      var h = m[k] || (m[k] = { hazard: k, counties: 0, exposure: 0, loss: 0, atRiskN: 0 });
      h.counties += 1; h.exposure += r.exposure || 0; h.loss += r.loss || 0;
      if (FL.AT_RISK.indexOf(r.status) >= 0) { h.atRiskN += 1; }
    });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.loss - a.loss; });
  };

  FL.fipsFor = function (pred) {
    return FL.rows.filter(pred).map(function (r) { return r.fips; });
  };
})();

// FaultLine (Tableau Agent edition) UI: branded shell, KPI rail, the county map, and a right rail
// with "Ask Tableau Agent" + the action plan. Boots by initializing the Extensions API, finding the
// published datasource, running the one live query (FL.load), then rendering. Live values go in via
// textContent / DOM nodes only.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};
  var map = null, focusStatus = null, selection = [];
  var TXT = FL.TEXT = Object.assign({
    agent: 'Tableau Agent',
    eyebrow: 'Financial services \u00b7 Climate risk \u00b7 Tableau Cloud',
    loading: 'Querying FaultLine Climate Risk \u2026',
    govSource: 'Queried live via the Tableau Extensions API \u00b7 Tableau Agent uses the same certified data source and your permissions'
  }, FL.TEXT || {});

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') { e.className = attrs[k]; }
        else if (k === 'text') { e.textContent = attrs[k]; }
        else if (k.slice(0, 2) === 'on') { e.addEventListener(k.slice(2).toLowerCase(), attrs[k]); }
        else { e.setAttribute(k, attrs[k]); }
      });
    }
    (kids || []).forEach(function (c) {
      if (c == null) { return; }
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  function rgb(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }
  var NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function mark() {
    var g = s('svg', { viewBox: '0 0 36 36', class: 'mark' });
    var defs = s('defs'), lg = s('linearGradient', { id: 'flg', x1: '0', y1: '0', x2: '1', y2: '1' });
    lg.appendChild(s('stop', { offset: '0', 'stop-color': '#22d3ee' }));
    lg.appendChild(s('stop', { offset: '1', 'stop-color': '#a855f7' }));
    defs.appendChild(lg); g.appendChild(defs);
    g.appendChild(s('rect', { width: '36', height: '36', rx: '10', fill: 'url(#flg)' }));
    g.appendChild(s('path', { d: 'M6 23 L12.5 15 L17.5 20 L23 9.5 L30 21', stroke: '#fff', 'stroke-width': '2.6', fill: 'none',
      'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    g.appendChild(s('circle', { cx: '23', cy: '9.5', r: '2.8', fill: '#ff2864', stroke: '#fff', 'stroke-width': '1.2' }));
    return g;
  }

  // ---- shell -------------------------------------------------------------------------------
  function shell() {
    var header = h('div', { class: 'brand' }, [
      h('div', { class: 'brand-left' }, [
        mark(),
        h('div', {}, [
          h('div', { class: 'eyebrow' }, [
            h('span', { class: 'badge', text: 'Data App' }),
            h('span', { class: 'eyebrow-text', text: TXT.eyebrow })
          ]),
          h('h1', {}, ['Fault', h('span', { class: 'h1-accent', text: 'Line' })]),
          h('p', { class: 'tagline', text: 'The climate risk hiding in your mortgage book' })
        ])
      ]),
      h('div', { class: 'brand-right' }, [
        h('button', { class: 'agent-pill', id: 'rail-toggle', 'aria-expanded': 'false', onclick: function () { setRail(!railOpen); } },
          [h('span', { class: 'spark-dot' }), h('span', { id: 'rail-toggle-label', text: 'Show ' + TXT.agent })]),
        h('div', { class: 'live-pill' }, [h('span', { class: 'live-dot' }), h('span', { id: 'live', text: 'Loading \u2026' })])
      ])
    ]);

    var mapWrap = h('div', { class: 'map-wrap' }, [
      h('div', { id: 'map' }),
      h('div', { class: 'map-title' }, [
        h('div', { class: 'mt-main', text: 'Where climate loss eats the margin' }),
        h('div', { class: 'mt-sub', id: 'map-sub', text: 'Every US county, filled by pricing status \u00b7 rings pulse on loss-making counties' })
      ]),
      h('div', { class: 'map-controls', id: 'map-controls' }),
      h('div', { class: 'sel-banner', id: 'sel-banner' }),
      h('div', { class: 'map-legend', id: 'map-legend' }),
      h('div', { class: 'map-hint', text: 'Click a county to select \u00b7 shift-click to add \u00b7 scroll to zoom' }),
      h('div', { class: 'county-tip', id: 'tip' }),
      h('button', { class: 'rail-handle', title: 'Open the ' + TXT.agent + ' panel', 'aria-label': 'Open the ' + TXT.agent + ' panel',
        onclick: function () { setRail(true); } }, [h('span', { class: 'spark-dot' }), h('span', { text: TXT.agent })]),
      h('div', { class: 'boot', id: 'boot' }, [h('div', { class: 'spinner' }), h('div', { text: TXT.loading })])
    ]);

    var gov = h('div', { class: 'gov' }, [
      h('span', { text: 'Risk: FEMA National Risk Index (3,232 counties). Book: representative mortgage portfolio.' }),
      h('span', { text: TXT.govSource })
    ]);

    var app = document.getElementById('app');
    app.textContent = '';
    app.appendChild(header);
    app.appendChild(h('div', { class: 'main rail-closed', id: 'main' }, [mapWrap, rightRail()]));
    app.appendChild(gov);
  }

  function rightRail() {
    var pA = h('div', { class: 'tab-panel', id: 'panel-agent' });
    var pB = h('div', { class: 'tab-panel hidden', id: 'panel-actions' });
    var tA = h('button', { class: 'tab active' }, [h('span', { class: 'spark-dot' }), TXT.agent]);
    var tB = h('button', { class: 'tab', text: 'Action plan' });
    function select(a) {
      tA.classList.toggle('active', a); tB.classList.toggle('active', !a);
      pA.classList.toggle('hidden', !a); pB.classList.toggle('hidden', a);
    }
    tA.addEventListener('click', function () { select(true); });
    tB.addEventListener('click', function () { select(false); });
    var close = h('button', { class: 'rail-close', title: 'Hide panel', 'aria-label': 'Hide panel', text: '\u00d7',
      onclick: function () { setRail(false); } });
    return h('div', { class: 'rail right' }, [h('div', { class: 'tabs' }, [tA, tB, close]), h('div', { class: 'tab-wrap' }, [pA, pB])]);
  }

  // ---- right rail open / closed (closed by default; the map takes the space) ---------------
  var railOpen = false;
  function setRail(open) {
    railOpen = !!open;
    var main = document.getElementById('main');
    var refit = map && !selection.length && map.isAtHome();
    main.classList.toggle('rail-closed', !railOpen);
    var t = document.getElementById('rail-toggle');
    t.setAttribute('aria-expanded', String(railOpen)); t.classList.toggle('on', railOpen);
    document.getElementById('rail-toggle-label').textContent = (railOpen ? 'Hide ' : 'Show ') + TXT.agent;
    if (refit) { setTimeout(function () { map.home(); }, 280); }
  }

  // ---- map chrome --------------------------------------------------------------------------
  function initControls() {
    var mc = document.getElementById('map-controls'); mc.textContent = '';
    function btn(label, glyph, fn, cls) {
      return h('button', { class: 'mapbtn' + (cls ? ' ' + cls : ''), title: label, 'aria-label': label, text: glyph, onclick: fn });
    }
    var b3d = btn('Tilt to 3D: height = expected annual loss', '3D', function () {
      map.set3d(!map.is3d); b3d.classList.toggle('active', map.is3d);
      document.getElementById('map-sub').textContent = map.is3d
        ? 'Height = expected annual loss \u00b7 color = pricing status \u00b7 right-drag to rotate'
        : 'Every US county, filled by pricing status \u00b7 rings pulse on loss-making counties';
    }, 'wide');
    var sel = btn('Box select counties', '\u2B1A', function () {
      var on = !map.selectMode; map.setSelectMode(on);
      sel.classList.toggle('active', on);
      document.querySelector('.map-wrap').classList.toggle('selecting', on);
    });
    [btn('Zoom in', '+', function () { map.zoomBy(0.6); }), btn('Zoom out', '\u2212', function () { map.zoomBy(-0.6); }),
      btn('Reset view', '\u2302', function () { map.home(); }), sel, b3d].forEach(function (b) { mc.appendChild(b); });
  }

  function renderLegend() {
    var lg = document.getElementById('map-legend'), b = FL.book; lg.textContent = '';
    lg.appendChild(h('div', { class: 'lg-head', text: 'Climate loss eats \u2026 of margin' }));
    var labels = { 'Covered': '< 25%', 'Thin': '25\u201360%', 'Under-priced': '60\u2013100%', 'Loss-making': '> 100%' };
    FL.STATUS_ORDER.slice().reverse().forEach(function (st) {
      var bu = b.buckets[st];
      var row = h('button', { class: 'lg-row' + (focusStatus === st ? ' on' : '') + (focusStatus && focusStatus !== st ? ' off' : ''),
        title: 'Focus ' + st + ' counties', onclick: function () { setFocus(focusStatus === st ? null : st); } }, [
        h('span', { class: 'sw' + (st === 'Loss-making' ? ' pulse' : ''), style: 'background:' + rgb(FL.STATUS_COLOR[st]) }),
        h('span', { class: 'lg-name', text: st }),
        h('span', { class: 'lg-range', text: labels[st] }),
        h('span', { class: 'lg-n tnum', text: FL.fmt.num(bu.n) })
      ]);
      lg.appendChild(row);
    });
    lg.appendChild(h('div', { class: 'lg-foot', text: focusStatus ? 'Click again to show all' : 'Click a status to focus it' }));
  }
  function setFocus(st) {
    focusStatus = st;
    renderLegend();
    if (!map) { return; }
    if (!st) { map.highlight(null); return; }
    map.highlight(FL.fipsFor(function (r) { return r.status === st; }));
  }

  // ---- scope -------------------------------------------------------------------------------
  function selectedRows() {
    if (!selection.length) { return FL.rows; }
    var m = {}; selection.forEach(function (f) { m[f] = 1; });
    return FL.rows.filter(function (r) { return m[r.fips]; });
  }
  function insightsHighlight(fips) { if (map) { map.highlight(fips && fips.length ? fips : null); map.fitTo(fips); } }
  function applyScope() {
    var R = selectedRows(), scoped = selection.length ? R : null;
    FL.Agent.render(document.getElementById('panel-agent'), scoped);
    FL.Insights.render(document.getElementById('panel-actions'), insightsHighlight, scoped);
    renderBanner();
  }
  function renderBanner() {
    var banner = document.getElementById('sel-banner');
    banner.textContent = '';
    banner.style.display = selection.length || dashFilter ? 'flex' : 'none';
    if (selection.length) {
      var b = FL.bookOf(selectedRows());
      banner.appendChild(h('span', {}, [FL.fmt.num(b.counties) + ' selected \u00b7 ', h('b', { text: FL.fmt.usd(b.exposure) }),
        ' exposure \u00b7 ', h('b', { text: FL.fmt.pct(b.erosion) }), ' margin eroded \u00b7 action plan updated']));
      banner.appendChild(h('button', { class: 'sel-clear', text: 'Clear', onclick: function () { if (map) { map.clearSelection(); } } }));
    } else if (dashFilter) {
      banner.appendChild(h('span', {}, ['Filtered from the book: ', h('b', { text: dashFilter.label }), ' \u00b7 ' +
        FL.fmt.num(dashFilter.fips.length) + ' counties highlighted']));
      banner.appendChild(h('button', { class: 'sel-clear', text: 'Clear', onclick: function () { location.search = ''; } }));
    }
  }

  // ---- dashboard filter actions (native "The book" sheets beside the app) -------------------
  var TOP_HAZARDS = ['Inland Flooding', 'Earthquake', 'Hurricane', 'Tornado', 'Drought', 'Cold Wave'];
  var OTHER_HAZARDS = 'All other hazards';
  var dashFilter = null;
  function applyDashFilters(filters) {
    var st = [], hz = [];
    (filters || []).forEach(function (f) {
      if (f.filterType !== 'categorical' || f.isAllSelected || f.isExcludeMode) { return; }
      (f.appliedValues || []).forEach(function (v) {
        var x = String(v.value != null ? v.value : v.formattedValue);
        if (FL.STATUS_COLOR[x]) { st.push(x); }
        else if (x === OTHER_HAZARDS || TOP_HAZARDS.indexOf(x) >= 0) { hz.push(x); }
      });
    });
    if (!st.length && !hz.length) {
      if (dashFilter) { dashFilter = null; map.highlight(null); map.home(); renderBanner(); }
      return;
    }
    var other = hz.indexOf(OTHER_HAZARDS) >= 0;
    var fips = FL.fipsFor(function (r) {
      return (!st.length || st.indexOf(r.status) >= 0) &&
        (!hz.length || hz.indexOf(r.hazard) >= 0 || (other && TOP_HAZARDS.indexOf(r.hazard) < 0));
    });
    dashFilter = { label: st.concat(hz).join(' + '), fips: fips };
    focusStatus = null; renderLegend();
    map.highlight(fips.length ? fips : null);
    renderBanner();
  }
  function watchDashboardFilters(T) {
    var ws = T.worksheetContent && T.worksheetContent.worksheet, E = window.tableau.TableauEventType;
    if (!ws || !ws.getFiltersAsync || !E || !E.FilterChanged) { return; }
    function read() {
      ws.getFiltersAsync().then(applyDashFilters).catch(function (e) { console.warn('FaultLine: filters', e); });
    }
    try { ws.addEventListener(E.FilterChanged, read); read(); } catch (e) { console.warn('FaultLine: filter listener', e); }
  }

  function initMap() {
    var el = document.getElementById('map'), tip = document.getElementById('tip');
    map = new FL.Map(el, { onSelect: function (fips) { selection = fips; applyScope(); } });
    map.onHover = function (d, x, y) {
      if (!d) { tip.style.display = 'none'; return; }
      var c = FL.STATUS_COLOR[d.status] || [120, 130, 150];
      tip.textContent = '';
      tip.appendChild(h('div', { class: 't-head' }, [h('span', { class: 't-name', text: d.county + ', ' + d.state }),
        h('span', { class: 't-pill', style: 'background:' + rgb(c), text: d.status })]));
      tip.appendChild(h('div', { class: 't-big' }, [h('b', { class: 'tnum', text: FL.fmt.pct(d.erosion) }), ' of margin eaten by climate loss']));
      [['Exposure', FL.fmt.usd(d.exposure)], ['Net margin / yr', FL.fmt.usd(d.margin)], ['Climate loss / yr', FL.fmt.usd(d.loss)],
        ['Top hazard', d.hazard], ['FEMA risk', d.risk]].forEach(function (kv) {
        tip.appendChild(h('div', { class: 't-row' }, [h('span', { text: kv[0] }), h('b', { class: 'tnum', text: kv[1] || '\u2014' })]));
      });
      tip.style.display = 'block';
      var w = el.clientWidth, tw = 250;
      tip.style.left = (x + 16 + tw > w ? x - tw - 16 : x + 16) + 'px';
      tip.style.top = Math.max(10, Math.min(y - 20, el.clientHeight - 190)) + 'px';
    };
    map.setData(FL.rows);
    initSelectBox(document.querySelector('.map-wrap'), el);
    window.__FL_MAP = map;
  }

  function initSelectBox(wrap, mapEl) {
    var box = null, start = null;
    mapEl.addEventListener('pointerdown', function (e) {
      if (!map || !map.selectMode || e.button !== 0) { return; }
      var r = mapEl.getBoundingClientRect();
      start = { x: e.clientX - r.left, y: e.clientY - r.top, rect: r, shift: e.shiftKey };
      box = h('div', { class: 'sel-box' }); wrap.appendChild(box);
      e.preventDefault();
    });
    window.addEventListener('pointermove', function (e) {
      if (!start || !box) { return; }
      var x = e.clientX - start.rect.left, y = e.clientY - start.rect.top;
      box.style.left = Math.min(x, start.x) + 'px'; box.style.top = Math.min(y, start.y) + 'px';
      box.style.width = Math.abs(x - start.x) + 'px'; box.style.height = Math.abs(y - start.y) + 'px';
    });
    window.addEventListener('pointerup', function (e) {
      if (!start) { return; }
      var x = e.clientX - start.rect.left, y = e.clientY - start.rect.top;
      var left = Math.min(x, start.x), top = Math.min(y, start.y), w = Math.abs(x - start.x), hh = Math.abs(y - start.y);
      if (box) { box.remove(); box = null; }
      if (w >= 3 && hh >= 3) { map.setSelection(map.pickInBox(left, top, w, hh), start.shift); }
      start = null;
    });
  }

  // ---- boot --------------------------------------------------------------------------------
  function bootError(msg) {
    var b = document.getElementById('boot');
    if (!b) { b = h('div', { id: 'boot' }); document.querySelector('.map-wrap').appendChild(b); }
    b.className = 'boot err'; b.textContent = msg;
  }

  FL.ui = {
    boot: function () {
      shell();
      var T = window.tableau && window.tableau.extensions;
      if (!T && !FL.connect) { bootError('Tableau Extensions API not found.'); return; }
      // A host outside Tableau (e.g. Salesforce) sets FL.connect to resolve an object with queryAsync.
      var connect = FL.connect || function () {
        return T.initializeAsync().then(function () {
          return T.workbook.getAllDataSourcesAsync();
        }).then(function (dss) {
          var ds = dss.filter(function (d) { return d.name === FL.DATASOURCE; })[0] || dss[0];
          if (!ds) { throw new Error('No datasource wired into this workbook.'); }
          return ds;
        });
      };
      connect().then(function (ds) {
        return FL.load(ds);
      }).then(function () {
        var boot = document.getElementById('boot'); if (boot) { boot.remove(); }
        initMap();
        initControls();
        renderLegend();
        applyScope();
        if (T && !FL.connect) { watchDashboardFilters(T); }
        document.getElementById('live').textContent =
          'Snapshot \u00b7 ' + FL.fmt.num(FL.book.counties) + ' counties \u00b7 ' + FL.stats.queries + ' query \u00b7 ' + Math.round(FL.stats.ms) + 'ms';
        var q = location.search;
        if (/[?&](rail=1|tab=actions)/.test(q)) { setRail(true); }
        if (true) { document.querySelectorAll('.tab')[1].click(); }
        var m = /[?&]select=([A-Za-z-]+)/.exec(q);
        if (m) { var st = m[1].replace('-', ' '); map.setSelection(FL.fipsFor(function (r) { return r.state === st; })); map.fitTo(selection, 1); }
        var f = /[?&]focus=([A-Za-z-]+)/.exec(q); if (f) { setFocus(f[1]); }
        if (/[?&]3d=1/.test(q)) { document.querySelector('.mapbtn.wide').click(); }
      }).catch(function (e) {
        bootError('Could not load data: ' + (e && e.message ? e.message : e));
      });
    }
  };

  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', FL.ui.boot); }
  else { FL.ui.boot(); }
})();

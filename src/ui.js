// FaultLine UI: branded shell, KPI rail, 3D map mount, and the AI analyst panel. Boots by
// initializing the Extensions API, finding the published datasource, running the one live
// query (FL.load), then rendering. All live values go in via textContent / DOM nodes.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};
  var map = null;

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') { e.className = attrs[k]; }
        else if (k === 'text') { e.textContent = attrs[k]; }
        else if (k === 'html') { /* intentionally unused for live data */ e.innerHTML = attrs[k]; }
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

  var MARK = '<svg class="mark" viewBox="0 0 34 34" fill="none" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="34" height="34" rx="8" fill="rgba(255,255,255,.14)"/>' +
    '<path d="M6 22 L12 14 L17 19 L22 9 L28 20" stroke="#8fe8f0" stroke-width="2.2" fill="none" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<circle cx="22" cy="9" r="2.4" fill="#de4146"/></svg>';

  // ---- shell -------------------------------------------------------------------------------
  function shell() {
    var header = h('div', { class: 'brand' }, [
      h('div', { class: 'brand-left' }, [
        wrapSvg(MARK),
        h('div', {}, [
          h('div', { class: 'eyebrow' }, [
            h('span', { class: 'badge', text: 'Data App' }),
            h('span', { class: 'eyebrow-text', text: 'Financial services \u00b7 Climate risk' })
          ]),
          h('h1', { text: 'FaultLine' }),
          h('p', { class: 'tagline', text: 'The climate risk hiding in your mortgage book' })
        ])
      ]),
      h('div', { class: 'brand-right' }, [
        h('div', { class: 'live-pill' }, [h('span', { class: 'live-dot' }), h('span', { id: 'live', text: 'Loading snapshot \u2026' })])
      ])
    ]);

    var left = h('div', { class: 'rail left', id: 'rail-left' });
    var mapWrap = h('div', { class: 'map-wrap' }, [
      h('div', { id: 'map' }),
      h('div', { class: 'map-controls', id: 'map-controls' }),
      h('div', { class: 'sel-banner', id: 'sel-banner' }),
      mapLegend(),
      h('div', { class: 'map-hint', text: 'Click a column to select \u00b7 shift-click to add \u00b7 \u2922 box-select \u00b7 right-drag to rotate' }),
      h('div', { class: 'county-tip', id: 'tip' }),
      h('div', { class: 'boot', id: 'boot', text: 'Querying FaultLine Climate Risk \u2026' })
    ]);
    var right = rightRail();

    var gov = h('div', { class: 'gov' }, [
      h('span', { text: 'Risk: FEMA National Risk Index (3,232 counties). Book: representative mortgage portfolio.' }),
      h('span', { text: 'Standalone web copy of the FaultLine Tableau Data App, running on a snapshot of its data' })
    ]);

    var app = document.getElementById('app');
    app.textContent = '';
    app.appendChild(header);
    app.appendChild(h('div', { class: 'main' }, [left, mapWrap, right]));
    app.appendChild(gov);
  }

  function wrapSvg(svg) { var d = h('div'); d.innerHTML = svg; return d.firstChild; }

  // Right rail with two tabs: the AI analyst and the action plan (charts + recommendations).
  function rightRail() {
    var panelAnalyst = h('div', { class: 'tab-panel', id: 'panel-analyst' }, [analystPanel()]);
    var panelActions = h('div', { class: 'tab-panel hidden', id: 'panel-actions' });
    var tabA = h('button', { class: 'tab active', text: 'Analyst' });
    var tabB = h('button', { class: 'tab', text: 'Action plan' });
    function select(which) {
      var a = which === 'analyst';
      tabA.classList.toggle('active', a); tabB.classList.toggle('active', !a);
      panelAnalyst.classList.toggle('hidden', !a); panelActions.classList.toggle('hidden', a);
    }
    tabA.addEventListener('click', function () { select('analyst'); });
    tabB.addEventListener('click', function () { select('actions'); });
    return h('div', { class: 'rail right' }, [
      h('div', { class: 'tabs' }, [tabA, tabB]),
      h('div', { class: 'tab-wrap' }, [panelAnalyst, panelActions])
    ]);
  }

  // On-map camera controls (rotate / tilt / reset) so rotation is one click away.
  function initControls() {
    var mc = document.getElementById('map-controls'); if (!mc) { return; }
    mc.textContent = '';
    function btn(label, glyph, fn) { return h('button', { class: 'mapbtn', title: label, 'aria-label': label, text: glyph, onclick: fn }); }
    var selBtn = h('button', { class: 'mapbtn', title: 'Box select counties', 'aria-label': 'Box select counties', text: '\u2922',
      onclick: function () {
        var on = !map.selectMode; map.setSelectMode(on);
        selBtn.classList.toggle('active', on);
        document.querySelector('.map-wrap').classList.toggle('selecting', on);
      } });
    mc.appendChild(selBtn);
    mc.appendChild(btn('Rotate left', '\u21BA', function () { map.rotateBy(-30); }));
    mc.appendChild(btn('Rotate right', '\u21BB', function () { map.rotateBy(30); }));
    mc.appendChild(btn('Tilt', '\u25B3', function () { map.tiltBy((map._viewState.pitch || 0) > 35 ? -40 : 40); }));
    mc.appendChild(btn('Reset view', '\u2302', function () { map.home(); }));
  }

  function mapLegend() {
    return h('div', { class: 'map-legend' }, [
      h('b', { text: 'Climate loss eats\u2026 of margin' })
    ].concat(FL.STATUS_ORDER.map(function (s) {
      var label = { 'Covered': 'Covered (<25%)', 'Thin': 'Thin (25\u201360%)', 'Under-priced': 'Under-priced (60\u2013100%)', 'Loss-making': 'Loss-making (>100%)' }[s];
      return h('div', { class: 'row' }, [h('span', { class: 'sw', style: 'background:' + rgb(FL.STATUS_COLOR[s]) }), label]);
    })));
  }

  // ---- left rail (KPIs + breakdowns) -------------------------------------------------------
  function kpi(label, value, sub, bad) {
    return h('div', { class: 'kpi' + (bad ? ' bad' : '') }, [
      h('div', { class: 'k-label', text: label }),
      h('div', { class: 'k-value tnum', text: value }),
      sub ? h('div', { class: 'k-sub', text: sub }) : null
    ]);
  }

  function renderRail(rows) {
    var scoped = rows && rows.length && rows.length < FL.rows.length;
    var b = FL.bookOf(rows && rows.length ? rows : FL.rows), f = FL.fmt, rail = document.getElementById('rail-left');
    rail.textContent = '';
    if (scoped) {
      rail.appendChild(h('div', { class: 'scope-head' }, [
        h('span', { text: f.num(b.counties) + ' selected' }),
        h('button', { class: 'scope-clear', text: 'Clear', onclick: function () { if (map) { map.clearSelection(); } } })
      ]));
    } else {
      rail.appendChild(h('h2', { text: 'The book' }));
    }
    rail.appendChild(h('div', { class: 'kpis' }, [
      kpi('Exposure', f.usd(b.exposure), f.num(b.counties) + ' counties'),
      kpi('Net margin / yr', f.usd(b.margin), f.num(b.loans) + ' loans'),
      kpi('Climate loss / yr', f.usd(b.loss), f.pct(b.erosion) + ' of margin', true),
      kpi('Margin eroded', f.pct(b.erosion), 'by expected loss', true),
      kpi('Under-priced', f.usd(b.atRiskExp), f.pct(b.atRiskPct) + ' of book', true),
      kpi('Counties at risk', f.num(b.atRiskN), 'under-priced +', true)
    ]));

    // status breakdown
    rail.appendChild(h('h2', { text: 'Pricing status (by exposure)' }));
    var bar = h('div', { class: 'statusbar' });
    var legend = h('div', { class: 'status-legend' });
    FL.STATUS_ORDER.forEach(function (s) {
      var bu = b.buckets[s], share = b.exposure ? bu.exposure / b.exposure : 0;
      bar.appendChild(h('span', { style: 'width:' + (share * 100).toFixed(2) + '%;background:' + rgb(FL.STATUS_COLOR[s]), title: s }));
      legend.appendChild(h('div', { class: 'row' }, [
        h('span', { class: 'sw', style: 'background:' + rgb(FL.STATUS_COLOR[s]) }),
        h('span', { text: s }),
        h('span', { class: 'amt', text: f.usd(bu.exposure) + ' \u00b7 ' + f.num(bu.n) })
      ]));
    });
    rail.appendChild(bar);
    rail.appendChild(legend);

    // hazards
    rail.appendChild(h('h2', { text: 'Loss by dominant hazard' }));
    var haz = FL.byHazard().slice(0, 6), maxLoss = Math.max.apply(null, haz.map(function (x) { return x.loss; }));
    var hz = h('div', { class: 'haz' });
    haz.forEach(function (x) {
      hz.appendChild(h('div', { class: 'row' }, [
        h('span', { class: 'nm', text: x.hazard }),
        h('span', { class: 'bar', style: 'width:' + Math.max(6, (x.loss / maxLoss) * 120) + 'px' }),
        h('span', { class: 'amt', text: f.usd(x.loss) })
      ]));
    });
    rail.appendChild(hz);
  }

  // ---- analyst -----------------------------------------------------------------------------
  function analystPanel() {
    var chips = h('div', { class: 'chips' }, FL.SUGGESTIONS.map(function (q) {
      return h('button', { class: 'chip', text: q, onclick: function () { runAsk(q); } });
    }));
    var input = h('input', { id: 'ask-input', type: 'text', placeholder: 'Ask about your climate risk\u2026',
      onkeydown: function (e) { if (e.key === 'Enter') { runAsk(input.value); } } });
    var ask = h('div', { class: 'ask' }, [input,
      h('button', { text: 'Ask', onclick: function () { runAsk(input.value); } })]);
    return h('div', { class: 'analyst' }, [
      h('div', { class: 'analyst-head' }, [
        h('div', { class: 'ai-mark', text: 'AI' }),
        h('div', { class: 'ttl', text: 'Climate-risk analyst' }),
        h('div', { class: 'src', text: 'Snapshot data' })
      ]),
      chips, ask,
      h('div', { class: 'answer', id: 'answer' })
    ]);
  }

  function runAsk(q) {
    var inp = document.getElementById('ask-input'); if (inp && q) { inp.value = q; }
    FL.Analyst.ask(q).then(renderAnswer);
  }

  function renderAnswer(a) {
    var el = document.getElementById('answer'); el.textContent = '';
    el.appendChild(h('div', { class: 'a-title', text: a.title }));
    if (a.stats && a.stats.length) {
      el.appendChild(h('div', { class: 'a-stats' }, a.stats.map(function (s) {
        return h('div', { class: 'a-stat' + (s.tone === 'bad' ? ' bad' : '') }, [
          h('div', { class: 'l', text: s.label }), h('div', { class: 'v tnum', text: s.value })]);
      })));
    }
    (a.paragraphs || []).forEach(function (p) { el.appendChild(h('p', { text: p })); });
    if (a.actions && a.actions.length) {
      var al = h('div', { class: 'answer-actions' });
      a.actions.forEach(function (x, i) {
        al.appendChild(h('div', { class: 'action' }, [
          h('div', { class: 'a-head' }, [
            h('span', { class: 'a-num', text: String(i + 1) }),
            h('span', { class: 'a-ttl', text: x.title }),
            x.impact ? h('span', { class: 'a-impact', text: x.impact }) : null
          ]),
          h('p', { class: 'a-detail', text: x.detail })
        ]));
      });
      el.appendChild(al);
    }
    if (a.table) {
      var t = h('table', { class: 'a-table' });
      t.appendChild(h('tr', {}, a.table.cols.map(function (c) { return h('th', { text: c }); })));
      a.table.rows.forEach(function (r) {
        t.appendChild(h('tr', {}, r.map(function (cell, i) {
          if (i === 3) { return h('td', {}, [h('span', { class: 'pill ' + cell, text: cell })]); }
          return h('td', { text: cell });
        })));
      });
      el.appendChild(t);
    }
    // drive the map
    if (map) {
      if (a.heightField) { map.setHeightField(a.heightField); }
      map.highlight(a.highlight || null);
      if (a.view) { map.flyTo(a.view, 1500); }
    }
  }

  // ---- selection scope ---------------------------------------------------------------------
  var selection = [];
  function selectedRows() {
    if (!selection.length) { return FL.rows; }
    var s = {}; selection.forEach(function (f) { s[f] = 1; });
    return FL.rows.filter(function (r) { return s[r.fips]; });
  }
  function insightsHighlight(fips) { if (map) { map.highlight(fips && fips.length ? fips : null); map.fitTo(fips); } }
  function applyScope() {
    var R = selectedRows();
    renderRail(selection.length ? R : null);
    if (FL.Insights) { FL.Insights.render(document.getElementById('panel-actions'), insightsHighlight, selection.length ? R : null); }
    var banner = document.getElementById('sel-banner');
    if (banner) { banner.style.display = selection.length ? 'flex' : 'none'; if (selection.length) {
      banner.textContent = ''; var b = FL.bookOf(R);
      banner.appendChild(h('span', {}, [FL.fmt.num(b.counties) + ' counties selected \u00b7 ', h('b', { text: FL.fmt.usd(b.exposure) }), ' exposure \u00b7 ', h('b', { text: FL.fmt.pct(b.erosion) }), ' margin eroded']));
      banner.appendChild(h('button', { class: 'sel-clear', text: 'Clear selection', onclick: function () { if (map) { map.clearSelection(); } } }));
    } }
  }

  // ---- map ---------------------------------------------------------------------------------
  function initMap() {
    var el = document.getElementById('map'), tip = document.getElementById('tip');
    map = new FL.Map(el, { heightField: 'eal', onSelect: function (fips) { selection = fips; applyScope(); } });
    map.onHover = function (d, x, y) {
      if (!d) { tip.style.display = 'none'; return; }
      tip.textContent = '';
      tip.appendChild(h('div', { class: 't-name', text: d.county + ', ' + d.state }));
      tip.appendChild(h('div', { class: 't-row' }, ['Expected annual loss: ', h('b', { text: FL.fmt.usd(d.eal) })]));
      tip.appendChild(h('div', { class: 't-row' }, ['Top hazard: ', h('b', { text: d.hazard })]));
      tip.appendChild(h('div', { class: 't-row' }, ['Exposure: ', h('b', { text: FL.fmt.usd(d.exposure) })]));
      tip.appendChild(h('div', { class: 't-row' }, ['Climate eats ', h('b', { text: FL.fmt.pct(d.erosion) }), ' of margin \u2014 ', h('b', { text: d.status })]));
      tip.style.display = 'block';
      tip.style.left = Math.min(x + 14, el.clientWidth - 250) + 'px';
      tip.style.top = Math.max(10, y - 10) + 'px';
    };
    map.setData(FL.rows);
    initSelectBox(document.querySelector('.map-wrap'), el);
    window.__FL_MAP = map;   // console/debug handle
  }

  // Box select: in select mode, drag a rectangle to pick every county under it.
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
    var b = document.getElementById('boot'); if (b) { b.className = 'boot err'; b.textContent = msg; }
  }

  FL.ui = {
    boot: function () {
      shell();
      var T = window.tableau && window.tableau.extensions;
      if (!T) { bootError('Tableau Extensions API not found.'); return; }
      T.initializeAsync().then(function () {
        return T.workbook.getAllDataSourcesAsync();
      }).then(function (dss) {
        var ds = dss.filter(function (d) { return d.name === FL.DATASOURCE; })[0] || dss[0];
        if (!ds) { throw new Error('No datasource wired into this workbook.'); }
        return FL.load(ds);
      }).then(function () {
        var boot = document.getElementById('boot'); if (boot) { boot.remove(); }
        renderRail();
        initMap();
        initControls();
        applyScope();
        document.getElementById('live').textContent =
          'Snapshot \u00b7 ' + FL.fmt.num(FL.book.counties) + ' counties \u00b7 ' + FL.stats.queries + ' query \u00b7 ' + Math.round(FL.stats.ms) + 'ms';
        // opening answer
        var m = /[?&]ask=([^&]+)/.exec(location.search);
        runAsk(m ? decodeURIComponent(m[1]) : FL.SUGGESTIONS[0]);
        if (/[?&]tab=actions/.test(location.search)) { var tabs = document.querySelectorAll('.tab'); if (tabs[1]) { tabs[1].click(); } }
      }).catch(function (e) {
        bootError('Could not load data: ' + (e && e.message ? e.message : e));
      });
    }
  };

  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', FL.ui.boot); }
  else { FL.ui.boot(); }
})();

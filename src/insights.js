// FaultLine insights + action plan. compute() turns the live book into key takeaways,
// prioritized actions (each tied to the counties it touches), and small bar charts. Used by
// the "Action plan" tab and by the analyst's "what should I do" answers, so the numbers and
// recommendations are identical everywhere.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) { Object.keys(attrs).forEach(function (k) {
      if (k === 'class') { e.className = attrs[k]; }
      else if (k === 'text') { e.textContent = attrs[k]; }
      else if (k.slice(0, 2) === 'on') { e.addEventListener(k.slice(2).toLowerCase(), attrs[k]); }
      else { e.setAttribute(k, attrs[k]); }
    }); }
    (kids || []).forEach(function (c) { if (c != null) { e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } });
    return e;
  }
  function rgb(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }
  function sum(rows, k) { return rows.reduce(function (s, r) { return s + (r[k] || 0); }, 0); }

  FL.Insights = {
    // rows: any subset of counties (default = whole book). Pass a map selection to scope everything.
    compute: function (rows) {
      var f = FL.fmt;
      rows = rows && rows.length ? rows : FL.rows;

      var nameOf = {}; rows.forEach(function (r) { nameOf[r.state] = r.stateName || r.state; });
      var exposure = sum(rows, 'exposure'), margin = sum(rows, 'margin'), loss = sum(rows, 'loss');
      var ero = margin ? loss / margin : 0;
      var lossMaking = rows.filter(function (r) { return r.status === 'Loss-making'; });
      var under = rows.filter(function (r) { return r.status === 'Under-priced'; });
      var atRiskRows = rows.filter(function (r) { return FL.AT_RISK.indexOf(r.status) >= 0; });
      var atRiskExp = sum(atRiskRows, 'exposure');

      // by state (at-risk exposure)
      var byState = {};
      rows.forEach(function (r) {
        var s = byState[r.state] || (byState[r.state] = { state: r.state, name: nameOf[r.state], atRiskExp: 0, loss: 0 });
        s.loss += r.loss || 0;
        if (FL.AT_RISK.indexOf(r.status) >= 0) { s.atRiskExp += r.exposure || 0; }
      });
      var topStates = Object.keys(byState).map(function (k) { return byState[k]; })
        .sort(function (a, b) { return b.atRiskExp - a.atRiskExp; }).slice(0, 5);

      var hz = {}; rows.forEach(function (r) { hz[r.hazard] = (hz[r.hazard] || 0) + (r.loss || 0); });
      var byHazard = Object.keys(hz).map(function (k) { return { hazard: k, loss: hz[k] }; }).sort(function (a, b) { return b.loss - a.loss; });
      var topHazard = byHazard[0] || { hazard: 'natural hazards', loss: 0 };
      var hazFips = rows.filter(function (r) { return r.hazard === topHazard.hazard && FL.AT_RISK.indexOf(r.status) >= 0; }).map(function (r) { return r.fips; });

      var top3 = topStates.slice(0, 3).map(function (s) { return s.name; }).join(', ');

      var takeaways = [
        'Expected climate loss is eating ' + f.pct(ero) + ' of your net margin \u2014 ' + f.usd(loss) + '/yr against ' + f.usd(margin) + '/yr earned.',
        f.usd(atRiskExp) + ' across ' + f.num(atRiskRows.length) + ' counties is under-priced or loss-making, because spread was set without any climate signal.',
        'Risk is concentrated: ' + top3 + ' carry the most under-priced exposure.',
        topHazard.hazard + ' is the single largest driver of expected loss (' + f.usd(topHazard.loss) + '/yr).'
      ];

      var actions = [
        { title: 'Stop the bleed', impact: f.usd(sum(lossMaking, 'loss')) + '/yr loss',
          detail: 'Reprice or exit ' + f.num(lossMaking.length) + ' loss-making counties (' + f.usd(sum(lossMaking, 'exposure')) + ') where expected climate loss already exceeds the margin earned.',
          fips: lossMaking.map(function (r) { return r.fips; }) },
        { title: 'Risk-based climate pricing', impact: 'covers ' + f.usd(sum(under, 'exposure')),
          detail: 'Add a climate surcharge across ' + f.num(under.length) + ' under-priced counties (' + f.usd(sum(under, 'exposure')) + ') so spread reflects expected loss.',
          fips: under.map(function (r) { return r.fips; }) },
        { title: 'Set concentration limits', impact: f.usd(sum(topStates.slice(0, 3).map(function (s) { return s; }), 'atRiskExp')) + ' at risk',
          detail: 'Cap new origination in ' + top3 + ' \u2014 your most climate-concentrated markets \u2014 to diversify the book.',
          fips: rows.filter(function (r) { return topStates.slice(0, 3).map(function (s) { return s.state; }).indexOf(r.state) >= 0 && FL.AT_RISK.indexOf(r.status) >= 0; }).map(function (r) { return r.fips; }) },
        { title: 'Transfer the peak peril', impact: f.usd(topHazard.loss) + '/yr',
          detail: 'Hedge ' + topHazard.hazard + ' concentration via reinsurance or a catastrophe bond instead of holding the tail on balance sheet.',
          fips: hazFips }
      ];

      var charts = {
        states: topStates.map(function (s) { return { label: s.name, value: s.atRiskExp }; }),
        hazards: byHazard.slice(0, 6).map(function (hzi) { return { label: hzi.hazard, value: hzi.loss }; }),
        status: FL.STATUS_ORDER.map(function (st) {
          return { label: st, value: sum(rows.filter(function (r) { return r.status === st; }), 'exposure'), color: rgb(FL.STATUS_COLOR[st]) };
        })
      };

      return { takeaways: takeaways, actions: actions, charts: charts,
        atRiskFips: atRiskRows.map(function (r) { return r.fips; }),
        totals: { exposure: exposure, loss: loss, margin: margin, erosion: ero, atRiskExp: atRiskExp, atRiskN: atRiskRows.length } };
    },

    // Render the Action-plan tab. onHighlight(fips, label) drives the map. rows scopes it to a selection.
    render: function (container, onHighlight, rows) {
      var f = FL.fmt, d = this.compute(rows);
      container.textContent = '';

      if (rows && rows.length && rows.length < FL.rows.length) {
        container.appendChild(el('div', { class: 'scope-note', text: 'Scoped to ' + f.num(rows.length) + ' selected counties \u00b7 ' + f.usd(d.totals.exposure) + ' exposure' }));
      }
      container.appendChild(el('h2', { text: 'Key takeaways' }));
      container.appendChild(el('ul', { class: 'takeaways' }, d.takeaways.map(function (t) { return el('li', { text: t }); })));

      container.appendChild(el('h2', { text: 'Under-priced exposure by state' }));
      container.appendChild(barChart(d.charts.states, f.usd));

      container.appendChild(el('h2', { text: 'Expected annual loss by hazard' }));
      container.appendChild(barChart(d.charts.hazards, f.usd));

      container.appendChild(el('h2', { text: 'Exposure by pricing status' }));
      container.appendChild(barChart(d.charts.status, f.usd, true));

      container.appendChild(el('h2', { text: 'Recommended actions' }));
      var list = el('div', { class: 'actions' });
      d.actions.forEach(function (a, i) {
        var card = el('div', { class: 'action', title: 'Show these counties on the map',
          onclick: function () {
            Array.prototype.forEach.call(list.children, function (c) { c.classList.remove('active'); });
            card.classList.add('active');
            if (onHighlight) { onHighlight(a.fips, a.title); }
          } }, [
          el('div', { class: 'a-head' }, [
            el('span', { class: 'a-num', text: String(i + 1) }),
            el('span', { class: 'a-ttl', text: a.title }),
            el('span', { class: 'a-impact', text: a.impact })
          ]),
          el('p', { class: 'a-detail', text: a.detail })
        ]);
        list.appendChild(card);
      });
      container.appendChild(list);
    }
  };

  // Simple horizontal bar chart (div-based; no external libs).
  function barChart(items, fmt, useColor) {
    var max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1]));
    var wrap = el('div', { class: 'chart' });
    items.forEach(function (it) {
      wrap.appendChild(el('div', { class: 'bar-row' }, [
        el('span', { class: 'bar-label', text: it.label }),
        el('span', { class: 'bar-track' }, [
          el('span', { class: 'bar-fill', style: 'width:' + Math.max(2, (it.value / max) * 100) + '%' + (useColor && it.color ? ';background:' + it.color : '') })
        ]),
        el('span', { class: 'bar-val', text: fmt(it.value) })
      ]));
    });
    return wrap;
  }
})();

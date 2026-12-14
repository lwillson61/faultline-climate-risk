// "Ask Tableau Agent" panel. The answers come from Tableau Agent itself (opened from the Tableau
// toolbar), which reads the same published FaultLine Climate Risk data source through the hidden
// worksheets on this dashboard. This panel only suggests questions, built from the live data and
// from the current map selection, and copies them for pasting into Agent.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};
  // Host-specific wording. `erosion` is the field name the agent knows the book-level ratio by.
  var CFG = Object.assign({
    name: 'Tableau Agent',
    sub: 'Live answers from the certified FaultLine Climate Risk data source',
    steps: [['Open ', 'Tableau Agent', ' from the toolbar above this dashboard.'],
      ['Copy a question below, or ask your own.', '', ''],
      ['Ask follow-ups: Agent keeps the conversation.', '', '']],
    erosion: 'Book Margin Erosion',
    fieldsTitle: 'Certified fields Agent uses',
    fields: ['Book Margin Erosion', 'Under-priced Exposure', 'At-Risk Counties', 'Margin Gap', 'Pricing Status', 'Top Hazard',
      'Exposure', 'Net Margin', 'Allocated Climate Loss', 'Hurricane Loss', 'Social Vulnerability'],
    note: 'Agent sees what you are allowed to see: the same permissions as this dashboard.'
  }, FL.AGENT_TEXT || {});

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
  function svg(path, cls) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', cls || 'ico');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path); s.appendChild(p);
    return s;
  }
  var SPARK = 'M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5l-2.2-6.3L3.5 10l6.3-1.7z M19 15l1 2.6 2.6 1-2.6 1L19 22l-1-2.4-2.6-1 2.6-1z';
  var COPY = 'M8 8h11v13H8z M5 3h11v3H7v11H5z';

  function listNames(items) {
    if (items.length <= 1) { return items.join(''); }
    return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
  }
  function countyName(r) { return r.county + ' County, ' + r.state; }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }
  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0' });
      ta.value = text; document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove(); if (ok) { resolve(); } else { reject(new Error('copy blocked')); }
    });
  }

  // Questions for the whole book, phrased with the data source's field names so Agent maps them.
  function bookQuestions() {
    var states = FL.byState().sort(function (a, b) { return b.atRiskExp - a.atRiskExp; });
    var top = states[0], haz = FL.byHazard()[0];
    if (top) { top.stateName = top.stateName || top.state; }
    var qs = [
      { q: 'What is the ' + CFG.erosion + ' by Pricing Status, and how much Exposure sits in each?', why: 'The headline: how much of the margin climate loss eats' },
      { q: 'Which 10 counties have the most negative Margin Gap?', why: 'Where the book loses money after climate loss' },
      { q: 'Which states have the most Under-priced Exposure?', why: 'Concentration by market' }
    ];
    if (top) {
      qs.push({ q: 'In ' + top.stateName + ', break down Allocated Climate Loss by Top Hazard.', why: top.stateName + ' carries the most under-priced exposure' });
    }
    if (haz) {
      qs.push({ q: 'How much Exposure is in counties where ' + haz.hazard + ' is the Top Hazard, and what is their ' + CFG.erosion + '?', why: haz.hazard + ' drives the most expected loss' });
    }
    qs.push({ q: 'Which Under-priced or Loss-making counties also have Very High Social Vulnerability?', why: 'Pricing action with a fairness lens' });
    return qs;
  }

  function selectionQuestions(rows) {
    if (!rows || !rows.length) { return []; }
    var sorted = rows.slice().sort(function (a, b) { return (b.exposure || 0) - (a.exposure || 0); });
    if (rows.length <= 4) {
      var names = listNames(sorted.map(countyName));
      return [
        { q: 'For ' + names + ', what are Exposure, Net Margin, Allocated Climate Loss and ' + CFG.erosion + '?', why: 'Your selection on the map' },
        { q: 'What is the Top Hazard in ' + names + ', and how do their Hurricane Loss and Inland Flooding Loss compare?', why: 'What drives the loss there' }
      ];
    }
    var byState = {};
    rows.forEach(function (r) { var s = byState[r.state] || (byState[r.state] = { name: r.stateName || r.state, n: 0, exp: 0 }); s.n += 1; s.exp += r.exposure || 0; });
    var st = Object.keys(byState).map(function (k) { return byState[k]; }).sort(function (a, b) { return b.exp - a.exp; }).slice(0, 3);
    var where = listNames(st.map(function (s) { return s.name; }));
    return [
      { q: 'For counties in ' + where + ', what is the ' + CFG.erosion + ' by Pricing Status?', why: rows.length + ' selected counties, mostly in ' + where },
      { q: 'Which Under-priced or Loss-making counties in ' + where + ' have the most Exposure?', why: 'Where to reprice first' },
      { q: 'In ' + where + ', which Top Hazard causes the most Allocated Climate Loss?', why: 'What to hedge' }
    ];
  }

  function questionCard(item, toast) {
    var btn = el('button', { class: 'q-copy', title: 'Copy question', 'aria-label': 'Copy question' }, [svg(COPY), el('span', { text: 'Copy' })]);
    var card = el('div', { class: 'q-card' }, [
      el('div', { class: 'q-body' }, [el('div', { class: 'q-text', text: item.q }), item.why ? el('div', { class: 'q-why', text: item.why }) : null]),
      btn
    ]);
    function go() {
      copyText(item.q).then(function () {
        card.classList.add('copied'); btn.lastChild.textContent = 'Copied';
        toast('Copied. Paste it into ' + CFG.name + '.');
        setTimeout(function () { card.classList.remove('copied'); btn.lastChild.textContent = 'Copy'; }, 1800);
      }, function () { toast('Copy is blocked here: select the question text and copy it.'); });
    }
    btn.addEventListener('click', function (e) { e.stopPropagation(); go(); });
    card.addEventListener('click', go);
    return card;
  }

  FL.Agent = {
    // rows: the current map selection (null = whole book)
    render: function (container, rows) {
      container.textContent = '';
      var toastEl = el('div', { class: 'toast' }), timer = null;
      function toast(msg) {
        toastEl.textContent = msg; toastEl.classList.add('show');
        clearTimeout(timer); timer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
      }

      container.appendChild(el('div', { class: 'agent-hero' }, [
        el('div', { class: 'agent-hero-top' }, [
          el('div', { class: 'agent-badge' }, [svg(SPARK, 'ico spark')]),
          el('div', {}, [el('div', { class: 'agent-title', text: 'Ask ' + CFG.name }),
            el('div', { class: 'agent-sub', text: CFG.sub })])
        ]),
        // each step is [before, bold, after]
        el('ol', { class: 'agent-steps' }, CFG.steps.map(function (st) {
          return el('li', {}, [st[0], st[1] ? el('b', { text: st[1] }) : null, st[2] || null]);
        }))
      ]));

      var scoped = rows && rows.length && rows.length < FL.rows.length;
      if (scoped) {
        var b = FL.bookOf(rows);
        container.appendChild(el('h2', {}, ['About your selection ',
          el('span', { class: 'h2-note', text: FL.fmt.num(b.counties) + ' counties \u00b7 ' + FL.fmt.usd(b.exposure) })]));
        var sel = el('div', { class: 'q-list' });
        selectionQuestions(rows).forEach(function (q) { sel.appendChild(questionCard(q, toast)); });
        container.appendChild(sel);
      }
      container.appendChild(el('h2', { text: scoped ? 'About the whole book' : 'Questions to try' }));
      var list = el('div', { class: 'q-list' });
      bookQuestions().forEach(function (q) { list.appendChild(questionCard(q, toast)); });
      container.appendChild(list);

      container.appendChild(el('h2', { text: CFG.fieldsTitle }));
      container.appendChild(el('div', { class: 'field-chips' }, CFG.fields.map(function (f) { return el('span', { class: 'field-chip', text: f }); })));
      container.appendChild(el('p', { class: 'agent-note', text: CFG.note }));
      container.appendChild(toastEl);
    }
  };
})();

// FaultLine AI analyst. ask(question) -> Promise of a structured answer that the UI renders
// and that drives the 3D map. The brain is swappable: the default 'local' brain is a compact
// NLU that parses free-form questions (states x hazards x pricing status x metric x intent)
// and answers from the live query result; a 'llm' brain (Tableau MCP + an LLM turning NL ->
// a query/highlight plan) can replace ask() behind the same contract.
(function () {
  'use strict';
  var FL = window.FL = window.FL || {};

  var STATES = {
    AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
    CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho',
    IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
    ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
    MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
    NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina',
    ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
    RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas',
    UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
    WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico'
  };
  var HAZARD_WORDS = [
    { re: /hurricane|cyclone|tropical/, hz: ['Hurricane'] },
    { re: /coastal/, hz: ['Coastal Flooding'] },
    { re: /flood|flooding|riverine|inland/, hz: ['Inland Flooding', 'Coastal Flooding'] },
    { re: /wildfire|fire/, hz: ['Wildfire'] },
    { re: /tornado|twister/, hz: ['Tornado'] },
    { re: /earthquake|seismic|quake/, hz: ['Earthquake'] },
    { re: /hail/, hz: ['Hail'] },
    { re: /heat ?wave|extreme heat/, hz: ['Heat Wave'] },
    { re: /winter|snow|ice storm|\bcold\b/, hz: ['Winter Weather', 'Ice Storm', 'Cold Wave'] },
    { re: /drought/, hz: ['Drought'] },
    { re: /landslide/, hz: ['Landslide'] }
  ];

  FL.SUGGESTIONS = [
    'Where is my book under-priced for climate risk?',
    'Show me hurricane exposure in Florida',
    'What should I do about my worst counties?',
    'Which counties lose money after climate loss?',
    'Where is my safest exposure?',
    'Reset the map'
  ];

  // ---- geometry helpers --------------------------------------------------------------------
  function center(rows) {
    if (!rows.length) { return null; }
    var lon = 0, lat = 0; rows.forEach(function (r) { lon += r.lon; lat += r.lat; });
    return { lon: lon / rows.length, lat: lat / rows.length };
  }
  function spanOf(rows, k) { var lo = Infinity, hi = -Infinity; rows.forEach(function (r) { lo = Math.min(lo, r[k]); hi = Math.max(hi, r[k]); }); return hi - lo; }
  function viewFor(rows, pitch) {
    var c = center(rows); if (!c) { return null; }
    var s = Math.max(spanOf(rows, 'lon'), spanOf(rows, 'lat') * 1.4, 0.6);
    return { longitude: c.lon, latitude: c.lat, zoom: Math.max(3.5, Math.min(6.6, 8.5 - Math.log2(s))), pitch: pitch == null ? 56 : pitch, bearing: -14 };
  }
  function sum(rows, k) { return rows.reduce(function (s, r) { return s + (r[k] || 0); }, 0); }
  function atRisk(rows) { return rows.filter(function (r) { return FL.AT_RISK.indexOf(r.status) >= 0; }); }
  function countyTable(rows, by) {
    var r = rows.slice().sort(by === 'erosion'
      ? function (a, b) { return (a.erosion || 0) - (b.erosion || 0); }
      : function (a, b) { return (a.gap || 0) - (b.gap || 0); }).slice(0, 6);
    return {
      cols: ['County', 'Exposure', 'Erosion', 'Status', 'Top hazard'],
      rows: r.map(function (x) { return [x.county + ', ' + x.state, FL.fmt.usd(x.exposure), FL.fmt.pct(x.erosion), x.status, x.hazard]; })
    };
  }
  function heightFor(metric) { return metric === 'exposure' ? 'exposure' : metric === 'loss' ? 'loss' : 'eal'; }

  // ---- NLU parse ---------------------------------------------------------------------------
  function parse(original) {
    var s = (original || '').toLowerCase();
    var e = { states: [], hazards: [], statuses: [], metric: null, intents: {} };

    Object.keys(STATES).forEach(function (ab) {
      var nm = STATES[ab].toLowerCase();
      if (s.indexOf(nm) >= 0 || new RegExp('\\b' + ab + '\\b').test(original)) {   // abbr is case-sensitive
        if (e.states.indexOf(ab) < 0) { e.states.push(ab); }
      }
    });
    HAZARD_WORDS.forEach(function (h) {
      if (h.re.test(s)) { h.hz.forEach(function (x) { if (e.hazards.indexOf(x) < 0) { e.hazards.push(x); } }); }
    });

    var st = {};
    if (/loss-?making|losing money|unprofitable|lose[s]? money|underwater/.test(s)) { st['Loss-making'] = 1; }
    if (/under-?priced|under ?price|mispriced|not covered|uncovered/.test(s)) { st['Under-priced'] = 1; }
    if (/\bthin\b|barely covered|razor/.test(s)) { st['Thin'] = 1; }
    if (/covered|healthy|well[- ]priced|well covered/.test(s)) { st['Covered'] = 1; }
    if (/at[- ]risk|exposed|risky|in trouble|problem|dangerous/.test(s)) { FL.AT_RISK.forEach(function (x) { st[x] = 1; }); }
    e.statuses = Object.keys(st);

    if (/exposure|\bbook\b|balance|portfolio|\bloan/.test(s)) { e.metric = 'exposure'; }
    else if (/\bloss|\beal\b|expected annual/.test(s)) { e.metric = 'loss'; }
    else if (/margin|erosion|profit/.test(s)) { e.metric = 'erosion'; }

    e.intents.reset = /reset|clear|show all|whole book|everything|overview|entire|full book|start over/.test(s);
    e.intents.action = /what (should|can|do|would|could) (i|we)|recommend|recommendation|take action|do about|mitigate|next step|action plan|how (do|should|can) (i|we)|advice|what to do/.test(s);
    e.intents.count = /how many|number of|count of/.test(s);
    e.intents.compare = /compare|versus|\bvs\b|difference between/.test(s);
    e.intents.safest = /safest|lowest risk|least risk|safe|healthiest|well[- ]covered/.test(s);
    e.intents.top = /worst|biggest|top|\bmost\b|highest|largest|riskiest/.test(s);
    e.intents.explore = /how bad|how exposed|how risky|tell me about|show me|where|which/.test(s);
    e.signal = e.states.length || e.hazards.length || e.statuses.length || e.metric ||
      e.intents.safest || e.intents.top || e.intents.explore || e.intents.count || e.intents.action;
    return e;
  }

  // ---- scope label -------------------------------------------------------------------------
  function isAtRiskSet(statuses) {
    return statuses.length === 2 && statuses.indexOf('Under-priced') >= 0 && statuses.indexOf('Loss-making') >= 0;
  }
  function hazardLabel(hz) {
    if (hz.length === 2 && hz.indexOf('Inland Flooding') >= 0 && hz.indexOf('Coastal Flooding') >= 0) { return 'Flooding'; }
    return hz.join(' & ');
  }
  function title(e, n) {
    if (e.intents.safest) { return 'Lowest-risk exposure' + (e.states.length ? ' in ' + e.states.map(function (a) { return STATES[a]; }).join(', ') : ''); }
    var parts = [];
    if (e.statuses.length) { parts.push(isAtRiskSet(e.statuses) ? 'Under-priced' : e.statuses.join(' / ')); }
    else if (e.intents.top) { parts.push('Highest-gap'); }
    if (e.hazards.length) { parts.push(hazardLabel(e.hazards).toLowerCase() + ' exposure'); }
    else if (parts.length) { parts.push('exposure'); }
    else { parts.push('Climate risk'); }
    if (e.states.length) { parts.push('in ' + e.states.map(function (a) { return STATES[a]; }).join(', ')); }
    var t = parts.join(' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  // ---- answer builders ---------------------------------------------------------------------
  function answerScope(e) {
    var rows = FL.rows.slice();
    var statuses = e.statuses.slice();
    if (e.intents.safest && !statuses.length) { statuses = ['Covered']; }
    if (e.states.length) { rows = rows.filter(function (r) { return e.states.indexOf(r.state) >= 0; }); }
    if (e.hazards.length) { rows = rows.filter(function (r) { return e.hazards.indexOf(r.hazard) >= 0; }); }
    if (statuses.length) { rows = rows.filter(function (r) { return statuses.indexOf(r.status) >= 0; }); }

    // "worst/top" with no other filter -> focus the worst slice so the map reads cleanly
    if (e.intents.top && !e.states.length && !e.hazards.length && !statuses.length) {
      rows = rows.sort(function (a, b) { return (a.gap || 0) - (b.gap || 0); }).slice(0, 25);
    }
    if (!rows.length) {
      return { title: 'No matching counties', paragraphs: ['Nothing in the book matches that. Try a state, a hazard (hurricane, wildfire, flood), or a pricing status.'], highlight: null, view: null };
    }

    var exp = sum(rows, 'exposure'), loss = sum(rows, 'loss'), margin = sum(rows, 'margin');
    var ero = margin ? loss / margin : 0, at = atRisk(rows), atExp = sum(at, 'exposure');
    var hz = {}; rows.forEach(function (r) { hz[r.hazard] = (hz[r.hazard] || 0) + (r.loss || 0); });
    var leadHz = Object.keys(hz).sort(function (a, b) { return hz[b] - hz[a]; })[0];

    var stats = e.intents.count
      ? [{ label: 'Counties', value: FL.fmt.num(rows.length) }, { label: 'Exposure', value: FL.fmt.usd(exp) }, { label: 'Climate loss / yr', value: FL.fmt.usd(loss), tone: 'bad' }]
      : [{ label: 'Exposure', value: FL.fmt.usd(exp) }, { label: 'Climate loss / yr', value: FL.fmt.usd(loss), tone: 'bad' }, { label: 'Margin eroded', value: FL.fmt.pct(ero), tone: ero > 0.25 ? 'bad' : null }];

    var paras = [];
    paras.push(FL.fmt.num(rows.length) + ' counties match. They hold ' + FL.fmt.usd(exp) + ' of exposure with ' +
      FL.fmt.usd(loss) + '/yr of expected climate loss, eroding ' + FL.fmt.pct(ero) + ' of the net margin earned there' +
      (leadHz ? '. The leading peril is ' + leadHz + '.' : '.'));
    if (!e.intents.safest && at.length) {
      paras.push(FL.fmt.usd(atExp) + ' across ' + FL.fmt.num(at.length) + ' of these counties is already under-priced or loss-making \u2014 the first place to reprice, cap, or reinsure.');
    } else if (e.intents.safest) {
      paras.push('These are the counties where your pricing comfortably covers expected climate loss \u2014 room to grow.');
    }

    return {
      title: title(e, rows.length),
      stats: stats,
      paragraphs: paras,
      table: countyTable(rows, e.intents.safest ? 'erosion' : 'gap'),
      highlight: rows.map(function (r) { return r.fips; }),
      view: viewFor(rows, 56),
      heightField: heightFor(e.metric)
    };
  }

  function answerCompare(states) {
    states = states.slice(0, 3);
    var all = [];
    var tableRows = states.map(function (ab) {
      var rows = FL.rows.filter(function (r) { return r.state === ab; });
      all = all.concat(rows);
      var exp = sum(rows, 'exposure'), loss = sum(rows, 'loss'), margin = sum(rows, 'margin');
      return [STATES[ab], FL.fmt.usd(exp), FL.fmt.usd(loss), FL.fmt.pct(margin ? loss / margin : 0), FL.fmt.usd(sum(atRisk(rows), 'exposure'))];
    });
    return {
      title: 'Comparing ' + states.map(function (a) { return STATES[a]; }).join(' vs '),
      paragraphs: ['Side-by-side climate exposure. Higher margin erosion means more of the money you make is consumed by expected climate loss.'],
      table: { cols: ['State', 'Exposure', 'Loss / yr', 'Margin eroded', 'Under-priced'], rows: tableRows },
      highlight: all.map(function (r) { return r.fips; }),
      view: viewFor(all, 50),
      heightField: 'eal'
    };
  }

  function answerActions(e) {
    var scoped = e.states.length ? FL.rows.filter(function (r) { return e.states.indexOf(r.state) >= 0; }) : FL.rows;
    var ins = FL.Insights && FL.Insights.compute ? FL.Insights.compute(scoped) : null;
    if (!ins) { return answerScope(e); }
    var scope = e.states.length ? ' (' + e.states.map(function (a) { return STATES[a]; }).join(', ') + ')' : '';
    return {
      title: 'Recommended actions' + scope,
      paragraphs: [ins.takeaways[0], ins.takeaways[1]].filter(Boolean),
      actions: ins.actions.map(function (a) { return { title: a.title, detail: a.detail, impact: a.impact }; }),
      highlight: ins.atRiskFips,
      view: ins.atRiskFips.length ? viewFor(FL.rows.filter(function (r) { return ins.atRiskFips.indexOf(r.fips) >= 0; }), 56) : null,
      heightField: 'eal'
    };
  }

  function answerReset() {
    return {
      title: 'Full book \u2014 all counties',
      paragraphs: ['Showing the entire book. Height is expected annual climate loss; color is how much of each loan\u2019s net margin that loss consumes.'],
      highlight: null, view: FL.Map.HOME, heightField: 'eal'
    };
  }
  function answerDefault() {
    return {
      title: 'Ask the climate-risk analyst',
      paragraphs: ['I read the book and light up the map. Ask about a state, a peril (hurricane, wildfire, flood), a pricing status (under-priced, loss-making, covered), or what to do about it \u2014 and combine them, e.g. \u201cunder-priced hurricane exposure in Florida\u201d.'],
      highlight: null, view: null
    };
  }

  function localAsk(q) {
    if (!q || !q.trim()) { return answerDefault(); }
    var e = parse(q);
    if (e.intents.reset) { return answerReset(); }
    if (e.intents.action) { return answerActions(e); }
    if (e.intents.compare && e.states.length >= 2) { return answerCompare(e.states); }
    if (!e.signal) {
      // last chance: a bare "under-priced / where" style question
      if (/under-?priced|at risk|where|exposed/.test(q.toLowerCase())) { e.statuses = FL.AT_RISK.slice(); return answerScope(e); }
      return answerDefault();
    }
    return answerScope(e);
  }

  FL.Analyst = {
    brain: 'local',
    ask: function (q) {
      try { return Promise.resolve(localAsk(q)); }
      catch (err) { return Promise.resolve(answerDefault()); }
    }
  };
})();

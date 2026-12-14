// Standalone web copy only: stands in for the Tableau Extensions API and answers FaultLine's one query from
// snapshot.js. The app requests fieldAlias == the snapshot's short keys, so each requested alias is echoed.
// On Tableau Public the native "The book" sheets drive this page through a URL action
// (?status=<Pricing Status>&hazard=<Hazard>, comma-separated for multi-select); they come back as the
// dashboard filters the app already reacts to (highlight + "Filtered from the book" banner).
(function () {
  'use strict';

  var FL = window.FL = window.FL || {};
  FL.TEXT = {
    agent: 'Action plan',
    eyebrow: 'Financial services \u00b7 Climate risk \u00b7 Tableau Public',
    loading: 'Loading the FaultLine snapshot \u2026',
    govSource: 'Standalone web copy of the FaultLine Tableau Data App, running on a snapshot of its data'
  };

  var rows = window.FAULTLINE_FIXTURE || [];
  function query(q) {
    return rows.map(function (r) {
      var out = {};
      q.fields.forEach(function (f) {
        var k = f.fieldAlias || f.fieldCaption;
        out[k] = r[k] === undefined ? null : r[k];
      });
      return out;
    });
  }
  var ds = {
    name: 'FaultLine Climate Risk',
    queryAsync: function (q) { return Promise.resolve({ data: query(q) }); }
  };

  var params = new URLSearchParams(location.search), filters = [];
  ['status', 'hazard'].forEach(function (k) {
    var vals = (params.get(k) || '').split(',').map(function (v) { return v.trim(); }).filter(Boolean);
    if (vals.length) {
      filters.push({ fieldName: k, filterType: 'categorical', isExcludeMode: false,
        appliedValues: vals.map(function (v) { return { value: v, formattedValue: v }; }) });
    }
  });
  var ws = {
    getFiltersAsync: function () { return Promise.resolve(filters); },
    addEventListener: function () { return function () {}; }
  };
  window.tableau = {
    TableauEventType: { FilterChanged: 'filter-changed' },
    extensions: {
      initializeAsync: function () { return Promise.resolve(); },
      worksheetContent: { worksheet: ws },
      workbook: { getAllDataSourcesAsync: function () { return Promise.resolve([ds]); } }
    }
  };
})();

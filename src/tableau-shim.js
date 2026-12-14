// Standalone web copy only: stands in for the Tableau Extensions API and answers FaultLine's one query from
// snapshot.js. The app requests fieldAlias == the snapshot's short keys, so each requested alias is echoed.
(function () {
  'use strict';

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
  var ws = {
    getFiltersAsync: function () { return Promise.resolve([]); },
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

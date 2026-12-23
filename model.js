/*
 * model.js - ontology model: data, reading and writing file text.
 *
 * Classic script (not an ES module). Runs in the browser and in Node.
 * Uses no browser objects and no graph library.
 *
 * In-memory doc (treated as an immutable value):
 *   { nodes: [{ name, description, connections: [{ to, label }] }] }
 * `label` is always a string in memory; '' means "no label".
 */
'use strict';

(function () {
  var BOM = '\uFEFF';

  function lineFromParseError(text, err) {
    var msg = String(err && err.message || '');
    var m = /line (\d+)/i.exec(msg);
    if (m) return Number(m[1]);
    m = /position (\d+)/i.exec(msg);
    if (m) {
      var pos = Math.min(Number(m[1]), text.length);
      return text.slice(0, pos).split('\n').length;
    }
    return undefined;
  }

  /*
   * parseOntology(text) -> { ok: true, doc, warnings, changed }
   *                      | { ok: false, error: { message, line? } }
   * Never throws for bad input. Field checks come in later tasks.
   */
  function parseOntology(text) {
    if (typeof text !== 'string') {
      return { ok: false, error: { message: 'The file content is not text.' } };
    }
    if (text.charAt(0) === BOM) text = text.slice(1);

    var data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      var error = { message: 'The file is not valid JSON: ' + String(err && err.message || err) };
      var line = lineFromParseError(text, err);
      if (line !== undefined) error.line = line;
      return { ok: false, error: error };
    }

    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: { message: 'The file must contain a JSON object with a "nodes" list.' } };
    }
    if (!Array.isArray(data.nodes)) {
      return { ok: false, error: { message: 'The file must have a "nodes" list.', field: 'nodes' } };
    }

    var nodes = data.nodes.map(function (n) {
      n = n || {};
      var conns = Array.isArray(n.connections) ? n.connections : [];
      return {
        name: n.name,
        description: n.description,
        connections: conns.map(function (c) {
          c = c || {};
          return {
            to: c.to,
            label: (c.label === undefined || c.label === null) ? '' : c.label
          };
        })
      };
    });

    return { ok: true, doc: { nodes: nodes }, warnings: [], changed: false };
  }

  function writeConnection(c) {
    var s = '{ "to": ' + JSON.stringify(c.to);
    if (c.label !== '' && c.label !== undefined && c.label !== null) {
      s += ', "label": ' + JSON.stringify(c.label);
    }
    return s + ' }';
  }

  /*
   * serializeOntology(doc) -> string
   * Assumes a valid doc. Writes the spec's canonical layout: two-space
   * indentation, fixed key order, LF line endings, one final newline.
   */
  function serializeOntology(doc) {
    var nodes = doc.nodes;
    if (nodes.length === 0) return '{\n  "nodes": []\n}\n';

    var lines = ['{', '  "nodes": ['];
    nodes.forEach(function (n, i) {
      lines.push('    {');
      lines.push('      "name": ' + JSON.stringify(n.name) + ',');
      lines.push('      "description": ' + JSON.stringify(n.description) + ',');
      var conns = n.connections;
      if (conns.length === 0) {
        lines.push('      "connections": []');
      } else if (conns.length === 1) {
        lines.push('      "connections": [' + writeConnection(conns[0]) + ']');
      } else {
        lines.push('      "connections": [');
        conns.forEach(function (c, j) {
          lines.push('        ' + writeConnection(c) + (j < conns.length - 1 ? ',' : ''));
        });
        lines.push('      ]');
      }
      lines.push('    }' + (i < nodes.length - 1 ? ',' : ''));
    });
    lines.push('  ]');
    lines.push('}');
    return lines.join('\n') + '\n';
  }

  var api = {
    parseOntology: parseOntology,
    serializeOntology: serializeOntology
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalThis.OntologyModel = api;
  }
})();

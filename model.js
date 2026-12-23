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
  var NAME_SHOWN_MAX = 40;

  /* ---------------------------------------------------------- helpers */

  // Key used to compare names: case and surrounding spaces ignored. '' means blank.
  function nameKey(name) {
    return String(name).trim().toLowerCase();
  }

  // Labels lose spaces at the start and end when read or entered.
  function cleanLabel(label) {
    return label.trim();
  }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  /* ------------------------------------------------- invalid JSON line */

  /*
   * findJsonErrorLine(text) -> 1-based line | undefined
   * Small JSON scanner, used only after JSON.parse has failed. Returns the
   * line of the first character it cannot accept; at an unexpected end of
   * input, the line of the last non-whitespace character. Lines are counted
   * by '\n', so CRLF files work too. Returns undefined if it finds no error.
   */
  function findJsonErrorLine(text) {
    var i = 0;
    var n = text.length;
    var FAIL = {};
    var failPos = 0;

    function fail(pos) { failPos = pos; throw FAIL; }
    function ws() {
      while (i < n) {
        var c = text.charAt(i);
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++; else break;
      }
    }
    function isDigit(c) { return c >= '0' && c <= '9'; }
    function digits() {
      if (!isDigit(text.charAt(i))) fail(i);
      while (isDigit(text.charAt(i))) i++;
    }
    function literal(word) {
      for (var k = 0; k < word.length; k++, i++) {
        if (text.charAt(i) !== word.charAt(k)) fail(i);
      }
    }
    function string() {
      i++; // opening quote
      for (;;) {
        if (i >= n) fail(n);
        var c = text.charAt(i);
        if (c === '"') { i++; return; }
        if (c === '\\') {
          i++;
          var e = text.charAt(i);
          if ('"\\/bfnrt'.indexOf(e) !== -1 && e !== '') { i++; continue; }
          if (e === 'u') {
            i++;
            for (var k = 0; k < 4; k++, i++) {
              if (!/[0-9a-fA-F]/.test(text.charAt(i))) fail(i);
            }
            continue;
          }
          fail(i);
        }
        if (c < ' ') fail(i);
        i++;
      }
    }
    function number() {
      if (text.charAt(i) === '-') i++;
      if (text.charAt(i) === '0') i++; else digits();
      if (text.charAt(i) === '.') { i++; digits(); }
      var c = text.charAt(i);
      if (c === 'e' || c === 'E') {
        i++;
        c = text.charAt(i);
        if (c === '+' || c === '-') i++;
        digits();
      }
    }
    function value() {
      ws();
      if (i >= n) fail(n);
      var c = text.charAt(i);
      if (c === '{') return object();
      if (c === '[') return array();
      if (c === '"') return string();
      if (c === '-' || isDigit(c)) return number();
      if (c === 't') return literal('true');
      if (c === 'f') return literal('false');
      if (c === 'n') return literal('null');
      fail(i);
    }
    function object() {
      i++;
      ws();
      if (text.charAt(i) === '}') { i++; return; }
      for (;;) {
        ws();
        if (i >= n) fail(n);
        if (text.charAt(i) !== '"') fail(i);
        string();
        ws();
        if (i >= n) fail(n);
        if (text.charAt(i) !== ':') fail(i);
        i++;
        value();
        ws();
        if (i >= n) fail(n);
        var c = text.charAt(i);
        if (c === ',') { i++; continue; }
        if (c === '}') { i++; return; }
        fail(i);
      }
    }
    function array() {
      i++;
      ws();
      if (text.charAt(i) === ']') { i++; return; }
      for (;;) {
        value();
        ws();
        if (i >= n) fail(n);
        var c = text.charAt(i);
        if (c === ',') { i++; continue; }
        if (c === ']') { i++; return; }
        fail(i);
      }
    }

    try {
      value();
      ws();
      if (i < n) fail(i);
      return undefined;
    } catch (e) {
      if (e !== FAIL) return undefined; // e.g. nesting too deep for the stack
    }
    var pos = failPos;
    if (pos >= n) {
      pos = n;
      while (pos > 0 && /[ \t\n\r]/.test(text.charAt(pos - 1))) pos--;
      if (pos > 0) pos--;
    }
    var line = 1;
    for (var k = 0; k < pos; k++) if (text.charCodeAt(k) === 10) line++;
    return line;
  }

  /* ----------------------------------------------------------- errors */

  function shownName(name) {
    var chars = Array.from(name);
    var s = chars.length > NAME_SHOWN_MAX ? chars.slice(0, NAME_SHOWN_MAX).join('') + '\u2026' : name;
    return ' ("' + s + '")';
  }

  function hasUsableName(node) {
    return isPlainObject(node) && has(node, 'name') && typeof node.name === 'string' && nameKey(node.name) !== '';
  }

  function nodeLabel(node, i) {
    return 'Node ' + (i + 1) + (hasUsableName(node) ? shownName(node.name) : '');
  }

  function connLabel(node, i, j) {
    return 'Connection ' + (j + 1) + ' of node ' + (i + 1) + (hasUsableName(node) ? shownName(node.name) : '');
  }

  // Builds an error, leaving out fields that do not apply.
  function makeError(code, message, extra) {
    var e = { code: code, message: message };
    if (extra) {
      for (var k in extra) {
        if (has(extra, k) && extra[k] !== undefined) e[k] = extra[k];
      }
    }
    return e;
  }

  function nodeError(code, field, node, i, message, more) {
    var extra = { nodeIndex: i, nodeName: hasUsableName(node) ? node.name : undefined, field: field };
    if (more) for (var k in more) if (has(more, k)) extra[k] = more[k];
    return makeError(code, message, extra);
  }

  /* ------------------------------------------------------- check pass */

  // Returns the first structural problem in the raw parsed value, or null.
  function checkStructure(data) {
    if (!isPlainObject(data)) {
      return makeError('not-ontology',
        'This file is not an ontology. It should be an object with a "nodes" list, like {"nodes": []}.');
    }
    if (!has(data, 'nodes')) {
      return makeError('missing-field',
        'This file has no "nodes" list, so it can\'t be opened. The file should look like {"nodes": [ ... ]}.',
        { field: 'nodes' });
    }
    if (!Array.isArray(data.nodes)) {
      return makeError('wrong-type',
        '"nodes" in this file is not a list. Write it in square brackets: "nodes": [ ... ].',
        { field: 'nodes' });
    }

    var seen = new Map(); // nameKey -> index of first node with that key
    var nodes = data.nodes;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var N = 'Node ' + (i + 1);

      if (!isPlainObject(node)) {
        return nodeError('wrong-type', 'nodes[]', node, i, N +
          ' is not written correctly. Each node should be in curly brackets { } with "name", "description" and "connections".');
      }
      if (!has(node, 'name')) {
        return nodeError('missing-field', 'name', node, i, N + ' has no "name". Add one, such as "name": "Dog".');
      }
      if (typeof node.name !== 'string') {
        return nodeError('wrong-type', 'name', node, i, N + ' has a "name" that is not text. Put the name in double quotes.');
      }
      var key = nameKey(node.name);
      if (key === '') {
        return nodeError('blank-name', 'name', node, i, N + ' has a blank "name". Give it a name.');
      }
      if (seen.has(key)) {
        var m = seen.get(key);
        return nodeError('duplicate-name', 'name', node, i,
          nodeLabel(node, i) + ' has the same name as node ' + (m + 1) + shownName(nodes[m].name) +
          '. Names must be different, ignoring capital letters and spaces at the start or end. Rename or remove one of them.',
          { otherNodeIndex: m });
      }
      seen.set(key, i);

      if (!has(node, 'description')) {
        return nodeError('missing-field', 'description', node, i,
          nodeLabel(node, i) + ' has no "description". Add "description": "" if it has none.');
      }
      if (typeof node.description !== 'string') {
        return nodeError('wrong-type', 'description', node, i,
          nodeLabel(node, i) + ' has a "description" that is not text. Put it in double quotes.');
      }
      if (!has(node, 'connections')) {
        return nodeError('missing-field', 'connections', node, i,
          nodeLabel(node, i) + ' has no "connections" list. Add "connections": [] if it has none.');
      }
      if (!Array.isArray(node.connections)) {
        return nodeError('wrong-type', 'connections', node, i,
          nodeLabel(node, i) + ' has "connections" that is not a list. Write it in square brackets, such as "connections": [].');
      }

      var conns = node.connections;
      for (var j = 0; j < conns.length; j++) {
        var c = conns[j];
        var at = { connectionIndex: j };
        if (!isPlainObject(c)) {
          return nodeError('wrong-type', 'connections[]', node, i, connLabel(node, i, j) +
            ' is not written correctly. Each connection should look like { "to": "Animal", "label": "is a" }.', at);
        }
        if (!has(c, 'to')) {
          return nodeError('missing-field', 'connections[].to', node, i, connLabel(node, i, j) +
            ' has no "to". Add the name of the node it points to.', at);
        }
        if (typeof c.to !== 'string') {
          return nodeError('wrong-type', 'connections[].to', node, i, connLabel(node, i, j) +
            ' has a "to" that is not text. Put the node name in double quotes.', at);
        }
        if (has(c, 'label') && typeof c.label !== 'string') {
          return nodeError('wrong-type', 'connections[].label', node, i, connLabel(node, i, j) +
            ' has a "label" that is not text. Put the label in double quotes, or remove "label" if the connection has none.', at);
        }
      }
    }
    return null;
  }

  /* ------------------------------------------------------- build pass */

  // Copies checked data into a doc. Names and `to` are kept exactly.
  function buildDoc(data) {
    var changed = false;
    var warnings = [];
    var nodes = data.nodes.map(function (n) {
      return {
        name: n.name,
        description: n.description,
        connections: n.connections.map(function (c) {
          var label = '';
          if (has(c, 'label')) {
            label = cleanLabel(c.label);
            if (label !== c.label) changed = true;
          }
          return { to: c.to, label: label };
        })
      };
    });
    return { doc: { nodes: nodes }, warnings: warnings, changed: changed };
  }

  /* ---------------------------------------------------- parseOntology */

  /*
   * parseOntology(text) -> { ok: true, doc, warnings, changed }
   *                      | { ok: false, error }
   * error: { code, message, line?, nodeIndex?, nodeName?, field?,
   *          connectionIndex?, otherNodeIndex? } (indexes count from 0).
   * Never throws for bad input. Stops at the first problem.
   */
  function parseOntology(text) {
    if (typeof text !== 'string') {
      return { ok: false, error: makeError('not-text', 'This file could not be read as text.') };
    }
    if (text.charAt(0) === BOM) text = text.slice(1);
    if (text.trim() === '') {
      return { ok: false, error: makeError('invalid-json', 'This file is empty, so it can\'t be opened.') };
    }

    var data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      var line = findJsonErrorLine(text);
      var msg = 'This file is not valid JSON, so it can\'t be opened.';
      if (line !== undefined) msg += ' The problem is on line ' + line + ' or just before it.';
      msg += ' Look for a missing or extra comma, quote mark or bracket.';
      return { ok: false, error: makeError('invalid-json', msg, { line: line }) };
    }

    var error = checkStructure(data);
    if (error) return { ok: false, error: error };

    var built = buildDoc(data);
    return { ok: true, doc: built.doc, warnings: built.warnings, changed: built.changed };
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
    serializeOntology: serializeOntology,
    nameKey: nameKey,
    cleanLabel: cleanLabel,
    _findJsonErrorLine: findJsonErrorLine // for tests only
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalThis.OntologyModel = api;
  }
})();

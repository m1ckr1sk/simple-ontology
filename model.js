/*
 * model.js - ontology model: data, reading and writing file text, and the
 * edit rules (each edit returns a new doc and never changes its input). It
 * also owns the undo history: every doc since the file opened, and which
 * step was last uploaded or downloaded.
 *
 * Classic script (not an ES module). Runs in the browser and in Node.
 * Uses no browser objects and no graph library.
 *
 * In-memory doc (treated as an immutable value):
 *   { nodes: [{ name, description, connections: [{ to, label }] }] }
 * `label` is always a string in memory; '' means "no label".
 * `to` holds the target's name. The file holds references ("#" plus the
 * URI-encoded name) and a fixed JSON-LD @context; see nameToRef/refToName.
 */
'use strict';

(function () {
  var BOM = '\uFEFF';
  var NAME_SHOWN_MAX = 40;

  // The standard @context, exactly as written in every file. This is the only
  // copy; STANDARD_CONTEXT is parsed from it so the two cannot differ.
  var CONTEXT_LINES = [
    '  "@context": {',
    '    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",',
    '    "so": "https://m1ckr1sk.github.io/simple-ontology/vocab#",',
    '    "nodes": "@graph",',
    '    "name": "rdfs:label",',
    '    "description": "rdfs:comment",',
    '    "connections": "so:connection",',
    '    "to": { "@id": "so:to", "@type": "@id" },',
    '    "label": "so:label"',
    '  },'
  ];
  var STANDARD_CONTEXT = JSON.parse('{' + CONTEXT_LINES.join('\n').replace(/,$/, '') + '}')['@context'];

  /* ---------------------------------------------------------- helpers */

  // Invisible formatting characters (Unicode default-ignorable code points)
  // are ignored in names, except those that change what is shown: the
  // zero-width non-joiner and joiner (U+200C, U+200D; emoji sequences such as
  // families, and joining in scripts such as Persian), variation selectors
  // (U+FE00-U+FE0F, U+E0100-U+E01EF; text or emoji style) and tag characters
  // (U+E0020-U+E007F; subdivision flags such as England and Scotland).
  var IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
  var KEPT_IGNORABLE = /^[\u200C\u200D\uFE00-\uFE0F\u{E0020}-\u{E007F}\u{E0100}-\u{E01EF}]$/u;

  var KEPT_IGNORABLES = /[\u200C\u200D\uFE00-\uFE0F\u{E0020}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

  function dropIgnorable(ch) {
    return KEPT_IGNORABLE.test(ch) ? ch : '';
  }

  // Key used to compare names: ignored invisible characters (above),
  // surrounding spaces, case (full case matching, so "ß", "ẞ" and "SS" match,
  // and final sigma matches sigma) and Unicode form (NFC) ignored. '' means
  // blank. Ignorables go first, so they cannot block NFC composition or hide
  // spaces from trim. Lower-casing comes before upper-casing because "ẞ"
  // (U+1E9E) has no upper-case change but lower-cases to "ß", which then
  // upper-cases to "SS". NFC runs again last because case mapping can give
  // decomposed text. Unpaired surrogates are not ignorable, so they stay in
  // the key and are caught by isEncodableName.
  // A name made only of spaces and invisible characters (including the kept
  // ones) is blank, so its key is ''. Every blank check uses this.
  function nameKey(name) {
    var key = String(name).replace(IGNORABLE, dropIgnorable).trim().normalize('NFC')
      .toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
    return key.replace(KEPT_IGNORABLES, '').trim() === '' ? '' : key;
  }

  // True if s is text that encodeURIComponent accepts (no unpaired surrogate).
  function isEncodableName(s) {
    if (typeof s !== 'string') return false;
    try {
      encodeURIComponent(s);
      return true;
    } catch (e) {
      return false;
    }
  }

  // A node's reference: "#" plus the URI-encoded name. The name must be encodable.
  function nameToRef(name) {
    return '#' + encodeURIComponent(name);
  }

  // The name in a reference, or null if it is not a reference or cannot be
  // decoded. "#" gives '' (a missing target, not a refusal).
  function refToName(ref) {
    if (typeof ref !== 'string' || ref.charAt(0) !== '#') return null;
    var name;
    try {
      name = decodeURIComponent(ref.slice(1));
    } catch (e) {
      return null;
    }
    return isEncodableName(name) ? name : null;
  }

  // Compares two parsed JSON values; object key order does not count.
  function sameJson(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
      return true;
    }
    var ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (var k = 0; k < ka.length; k++) {
      if (!has(b, ka[k]) || !sameJson(a[ka[k]], b[ka[k]])) return false;
    }
    return true;
  }

  // Key for the repeat rule: two connections from the same node are exact
  // repeats when their `to` and label are the same.
  function connKey(to, label) {
    return JSON.stringify([to, label]);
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

  // Text from a file, made safe to put in a message: bidi control characters
  // (which could reorder the message on screen) removed, then cut to
  // NAME_SHOWN_MAX code points with "\u2026" added when longer.
  function cutText(s) {
    var chars = Array.from(String(s).replace(/[\u202A-\u202E\u2066-\u2069]/g, ''));
    return chars.length > NAME_SHOWN_MAX ? chars.slice(0, NAME_SHOWN_MAX).join('') + '\u2026' : chars.join('');
  }

  function shownName(name) {
    return ' ("' + cutText(name) + '")';
  }

  function hasUsableName(node) {
    return isPlainObject(node) && has(node, 'name') && typeof node.name === 'string' &&
      isEncodableName(node.name) && nameKey(node.name) !== '';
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
        'This file is not an ontology in this tool\'s JSON-LD format. It should be an object with "@context" and a "nodes" list, like the example file animals.json.');
    }
    if (!has(data, '@context')) {
      return makeError('not-json-ld',
        'This file is not in this tool\'s JSON-LD format: it has no "@context". Files in the earlier plain-JSON format can\'t be opened.',
        { field: '@context' });
    }
    if (!isPlainObject(data['@context'])) {
      return makeError('wrong-type',
        'This file is not in this tool\'s JSON-LD format: its "@context" is not written in curly brackets { }.',
        { field: '@context' });
    }
    if (!has(data, 'nodes')) {
      return makeError('missing-field',
        'This file has no "nodes" list, so it can\'t be opened. After "@context", add "nodes": [ ... ].',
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
      if (!isEncodableName(node.name)) {
        return nodeError('unencodable-name', 'name', node, i, N + ' has a "name" containing a broken character' +
          ' (an unpaired surrogate), so it can\'t be made into a reference. Retype the name.');
      }
      if (seen.has(key)) {
        var m = seen.get(key);
        return nodeError('duplicate-name', 'name', node, i,
          nodeLabel(node, i) + ' has the same name as node ' + (m + 1) + shownName(nodes[m].name) +
          '. Names must be different, ignoring capital letters, spaces at the start or end, invisible characters, and how accented letters are stored. Rename or remove one of them.',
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
            ' is not written correctly. Each connection should look like { "to": "#Animal", "label": "is a" }.', at);
        }
        if (!has(c, 'to')) {
          return nodeError('missing-field', 'connections[].to', node, i, connLabel(node, i, j) +
            ' has no "to". Add a reference to the node it points to, such as "to": "#Animal".', at);
        }
        if (typeof c.to !== 'string') {
          return nodeError('wrong-type', 'connections[].to', node, i, connLabel(node, i, j) +
            ' has a "to" that is not text. Write the reference in double quotes, such as "#Animal".', at);
        }
        if (refToName(c.to) === null) {
          return nodeError('bad-reference', 'connections[].to', node, i, connLabel(node, i, j) + (c.to.charAt(0) !== '#'
            ? ' has a "to" that is not a reference. Write "#" followed by the node\'s name, such as "#Animal", with a space written as %20.'
            : ' has a "to" reference that can\'t be decoded into a node name. Check for a broken character, or a "%" that is not followed by two letters or digits (a space is written %20).'), at);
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

  var TOP_KEYS = new Set(['@context', 'nodes']);
  var NODE_KEYS = new Set(['@id', 'name', 'description', 'connections']);
  var CONN_KEYS = new Set(['to', 'label']);
  var UNKNOWN_SHOWN_MAX = 5;
  var LEVEL_SHOWN = new Map([['top', 'at the top level'], ['node', 'on nodes'], ['connection', 'on connections']]);

  // Records each key of obj not in known as { level, name }, once per level
  // and name, keeping the first-seen order. Never looks inside the values.
  // unknown: Map from level + '\u0000' + name to the field.
  function collectUnknown(obj, known, level, unknown) {
    Object.keys(obj).forEach(function (k) {
      var id = level + '\u0000' + k;
      if (!known.has(k) && !unknown.has(id)) unknown.set(id, { level: level, name: k });
    });
  }

  function unknownFieldsWarning(unknown) {
    var fields = Array.from(unknown.values());
    var n = fields.length;
    var shown = fields.slice(0, UNKNOWN_SHOWN_MAX).map(function (u) {
      return JSON.stringify(cutText(u.name)) + ' ' + LEVEL_SHOWN.get(u.level);
    });
    var list = shown.join(', ');
    if (n > UNKNOWN_SHOWN_MAX) list += ', and ' + (n - UNKNOWN_SHOWN_MAX) + ' more';
    return {
      code: 'unknown-fields',
      message: n === 1
        ? 'This file has 1 field this tool does not use: ' + list + '. Saving will remove it.'
        : 'This file has ' + n + ' fields this tool does not use: ' + list + '. Saving will remove them.',
      count: n,
      fields: fields
    };
  }

  // Copies checked data into a doc. Names are kept exactly; each `to` is
  // decoded to the name it refers to; labels are trimmed; exact repeats
  // (same source, target and trimmed label) are dropped, keeping the first.
  // Never refuses. Warnings: one per kind, { code, message, count }, plus
  // `fields` ([{ level, name }], level 'top', 'node' or 'connection') for
  // unknown-fields, in a fixed order. changed is true exactly
  // when there is a warning. Missing targets are not warnings: see
  // findMissingTargets.
  function buildDoc(data) {
    var warnings = [];
    var idsRewritten = 0;
    var refsRewritten = 0;
    var labelsTrimmed = 0;
    var repeatsRemoved = 0;
    var unknown = new Map(); // level + '\u0000' + name -> { level, name }, in first-seen order

    collectUnknown(data, TOP_KEYS, 'top', unknown);
    var nodes = data.nodes.map(function (n) {
      collectUnknown(n, NODE_KEYS, 'node', unknown);
      if (!has(n, '@id') || n['@id'] !== nameToRef(n.name)) idsRewritten++;
      var seen = new Set();
      var connections = [];
      n.connections.forEach(function (c) {
        collectUnknown(c, CONN_KEYS, 'connection', unknown);
        var to = refToName(c.to);
        var label = has(c, 'label') ? cleanLabel(c.label) : '';
        var key = connKey(to, label);
        if (seen.has(key)) {
          repeatsRemoved++;
          return;
        }
        seen.add(key);
        if (nameToRef(to) !== c.to) refsRewritten++;
        if (has(c, 'label') && label !== c.label) labelsTrimmed++;
        connections.push({ to: to, label: label });
      });
      return { name: n.name, description: n.description, connections: connections };
    });

    if (!sameJson(data['@context'], STANDARD_CONTEXT)) {
      warnings.push({
        code: 'context-replaced',
        message: 'This file\'s "@context" is not the standard one. The tool reads fields by their names only,' +
          ' and saving will replace the context with the standard one.',
        count: 1
      });
    }
    if (idsRewritten > 0) {
      warnings.push({
        code: 'id-rewritten',
        message: idsRewritten === 1
          ? '1 node has an "@id" that is missing or does not match its name. The tool uses the name, and saving will rewrite the "@id".'
          : idsRewritten + ' nodes have an "@id" that is missing or does not match their name. The tool uses the names, and saving will rewrite each "@id".',
        count: idsRewritten
      });
    }
    if (refsRewritten > 0) {
      warnings.push({
        code: 'reference-rewritten',
        message: (refsRewritten === 1
          ? '1 connection has a "to" reference that is not written the standard way'
          : refsRewritten + ' connections have a "to" reference that is not written the standard way') +
          ', such as "#Living thing" instead of "#Living%20thing". Saving will rewrite ' +
          (refsRewritten === 1 ? 'it.' : 'them.'),
        count: refsRewritten
      });
    }
    if (labelsTrimmed > 0) {
      warnings.push({
        code: 'labels-trimmed',
        message: labelsTrimmed === 1
          ? '1 label had spaces at the start or end, which have been removed.'
          : labelsTrimmed + ' labels had spaces at the start or end, which have been removed.',
        count: labelsTrimmed
      });
    }
    if (repeatsRemoved > 0) {
      warnings.push({
        code: 'repeats-removed',
        message: repeatsRemoved === 1
          ? '1 connection was an exact repeat of another (same nodes and label), so only one copy was kept.'
          : repeatsRemoved + ' connections were exact repeats of others (same nodes and label), so only one copy of each was kept.',
        count: repeatsRemoved
      });
    }
    if (unknown.size > 0) warnings.push(unknownFieldsWarning(unknown));
    return { doc: { nodes: nodes }, warnings: warnings, changed: warnings.length > 0 };
  }

  /* ---------------------------------------------------- missing targets */

  /*
   * findMissingTargets(doc) -> [{ nodeIndex, nodeName, connectionIndex, to,
   *                               label, canCreate }]
   * Every connection whose `to` is not exactly the name of a node, in node
   * order then connection order. canCreate is false when a node with that
   * name could not be added: a blank name (such as from "#" or "#%20"), a
   * name that clashes with an existing node ignoring case, spaces and NFC
   * form, or one that cannot be encoded. Never throws; linear time.
   */
  function findMissingTargets(doc) {
    var names = new Set();
    var keys = new Set();
    doc.nodes.forEach(function (n) {
      names.add(n.name);
      keys.add(nameKey(n.name));
    });
    var missing = [];
    doc.nodes.forEach(function (n, i) {
      n.connections.forEach(function (c, j) {
        if (names.has(c.to)) return;
        var key = isEncodableName(c.to) ? nameKey(c.to) : '';
        missing.push({
          nodeIndex: i,
          nodeName: n.name,
          connectionIndex: j,
          to: c.to,
          label: c.label,
          canCreate: key !== '' && !keys.has(key)
        });
      });
    });
    return missing;
  }

  // Saving waits until every connection to a missing node is settled.
  function canSave(doc) {
    return findMissingTargets(doc).length === 0;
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
    var s = '{ "to": ' + JSON.stringify(nameToRef(c.to));
    if (c.label !== '' && c.label !== undefined && c.label !== null) {
      s += ', "label": ' + JSON.stringify(c.label);
    }
    return s + ' }';
  }

  /*
   * serializeOntology(doc) -> string
   * Assumes a valid doc. Writes the spec's canonical layout: the standard
   * @context, two-space indentation, fixed key order, each node's @id worked
   * out from its name, LF line endings, one final newline.
   */
  function serializeOntology(doc) {
    var nodes = doc.nodes;
    if (nodes.length === 0) return ['{'].concat(CONTEXT_LINES, ['  "nodes": []', '}']).join('\n') + '\n';

    var lines = ['{'].concat(CONTEXT_LINES, ['  "nodes": [']);
    nodes.forEach(function (n, i) {
      lines.push('    {');
      lines.push('      "@id": ' + JSON.stringify(nameToRef(n.name)) + ',');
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

  /*
   * saveOntology(doc) -> { ok: true, text } | { ok: false, error }
   * The file text to download: text is exactly serializeOntology(doc).
   * Refused while any connection goes to a node that is not in the doc
   * (error.code 'missing-targets', error.count = how many such connections),
   * or if the text cannot be written ('write-failed'). Never throws and
   * never changes doc.
   */
  function saveOntology(doc) {
    try {
      var count = findMissingTargets(doc).length;
      if (count > 0) {
        return fail(makeError('missing-targets', count === 1
          ? '1 connection goes to a node that is not in the file.'
          : count + ' connections go to nodes that are not in the file.', { count: count }));
      }
      return { ok: true, text: serializeOntology(doc) };
    } catch (e) {
      return fail(makeError('write-failed', 'The file could not be written.'));
    }
  }

  /* ------------------------------------------------- edit rules: nodes */

  /*
   * Every edit takes a valid doc and returns { ok: true, doc, info } or
   * { ok: false, error }. It never throws and never changes its input:
   * unchanged nodes and connection objects are shared with the input, and a
   * change gives a new top-level doc. An edit that changes nothing returns the
   * same doc with info.changed false. Nodes are identified by their exact
   * stored name.
   */

  function fail(error) {
    return { ok: false, error: error };
  }

  // Line endings: '\r\n' and a lone '\r' become '\n'. Nothing else changes.
  function normaliseLines(s) {
    return s.replace(/\r\n?/g, '\n');
  }

  // A value from the caller, shown safely in a message.
  function quoted(name) {
    var s;
    try {
      s = cutText(name);
    } catch (e) {
      s = '';
    }
    return '"' + s + '"';
  }

  function descriptionNotText() {
    return makeError('wrong-type', 'The description must be text.', { field: 'description' });
  }

  function notFound(name) {
    return makeError('node-not-found',
      'There is no node called ' + quoted(name) + '. It may have been renamed or deleted.', { name: name });
  }

  function plural(n, one, many) {
    return n === 1 ? one : many;
  }

  function settleMessage(n, name) {
    return n + plural(n, ' connection that pointed to a missing node now points to ',
      ' connections that pointed to a missing node now point to ') + quoted(name) + '.';
  }

  function mergeMessage(n) {
    return n === 1
      ? '1 connection became an exact repeat of another and was removed.'
      : n + ' connections became exact repeats of others and were removed.';
  }

  /*
   * findNodeIndex(doc, name) -> index of the node named exactly `name`, or -1.
   */
  function findNodeIndex(doc, name) {
    var nodes = doc.nodes;
    for (var i = 0; i < nodes.length; i++) if (nodes[i].name === name) return i;
    return -1;
  }

  /*
   * checkNodeName(doc, name, ownName?) -> error | null
   * Does not trim. The node named exactly ownName (if given) is skipped in
   * the duplicate check, so a node may take its own name in another case or
   * spacing.
   */
  function checkNodeName(doc, name, ownName) {
    if (typeof name !== 'string') {
      return makeError('wrong-type', 'The name must be text.', { field: 'name' });
    }
    var key = nameKey(name);
    if (key === '') {
      return makeError('blank-name', 'Type a name. It can\'t be blank or only spaces.', { field: 'name' });
    }
    if (!isEncodableName(name)) {
      return makeError('unencodable-name', 'This name contains a broken character (an unpaired surrogate),' +
        ' so it can\'t be saved. Retype the name.', { field: 'name' });
    }
    var nodes = doc.nodes;
    for (var i = 0; i < nodes.length; i++) {
      var other = nodes[i].name;
      if (ownName !== undefined && other === ownName) continue;
      if (nameKey(other) === key) {
        return makeError('duplicate-name', 'There is already a node called ' + quoted(other) +
          '. Names must be different, ignoring capital letters, spaces at the start or end, invisible characters, and how accented letters are stored.',
          { field: 'name', otherName: other });
      }
    }
    return null;
  }

  // Number of connections anywhere whose `to` is exactly `name`.
  function countPointingTo(nodes, name) {
    var count = 0;
    nodes.forEach(function (n) {
      n.connections.forEach(function (c) { if (c.to === name) count++; });
    });
    return count;
  }

  // Appends { name, description, connections: [] } last. `name` is used
  // exactly as given (Task 5's "Create node" passes the untrimmed `to`).
  function insertNode(doc, name, description) {
    return { nodes: doc.nodes.concat([{ name: name, description: description, connections: [] }]) };
  }

  /*
   * renameRefs(nodes, oldName, newName) -> { nodes, updated, settled, merged }
   * Every connection with `to === oldName` gets `to: newName`, keeping its
   * label and place. In each list that changed, exact repeats (same `to` and
   * label) are then dropped, keeping the first. settled counts connections
   * whose `to` was already exactly newName.
   */
  function renameRefs(nodes, oldName, newName) {
    var updated = 0;
    var merged = 0;
    var settled = countPointingTo(nodes, newName);
    var out = nodes.map(function (n) {
      var rewritten = false;
      var conns = n.connections.map(function (c) {
        if (c.to !== oldName) return c;
        rewritten = true;
        updated++;
        return { to: newName, label: c.label };
      });
      if (!rewritten) return n;
      var seen = new Set();
      conns = conns.filter(function (c) {
        var key = connKey(c.to, c.label);
        if (seen.has(key)) {
          merged++;
          return false;
        }
        seen.add(key);
        return true;
      });
      return { name: n.name, description: n.description, connections: conns };
    });
    return { nodes: out, updated: updated, settled: settled, merged: merged };
  }

  /*
   * addNode(doc, name, description = '') -> { ok, doc, info } | { ok: false, error }
   * Trims the name, checks it, and appends the node last.
   * info: { changed: true, name, index, settled, message? }
   */
  function addNode(doc, name, description) {
    if (description === undefined) description = '';
    var trimmed = typeof name === 'string' ? name.trim() : name;
    var error = checkNodeName(doc, trimmed);
    if (error) return fail(error);
    if (typeof description !== 'string') {
      return fail(descriptionNotText());
    }
    var settled = countPointingTo(doc.nodes, trimmed);
    var info = { changed: true, name: trimmed, index: doc.nodes.length, settled: settled };
    if (settled > 0) info.message = settleMessage(settled, trimmed);
    return { ok: true, doc: insertNode(doc, trimmed, normaliseLines(description)), info: info };
  }

  /*
   * renameNode(doc, oldName, newName) -> { ok, doc, info } | { ok: false, error }
   * info: { changed, oldName, name, updated, settled, merged, message? }
   */
  function renameNode(doc, oldName, newName) {
    var index = findNodeIndex(doc, oldName);
    if (index === -1) return fail(notFound(oldName));
    // Exactly the stored name, or the same once trimmed: nothing to do. (A
    // node stored as " Dog " is not renamed by passing " Dog " back.)
    var trimmed = typeof newName === 'string' ? newName.trim() : newName;
    if (newName === oldName || trimmed === oldName) {
      return { ok: true, doc: doc, info: { changed: false, oldName: oldName, name: oldName, updated: 0, settled: 0, merged: 0 } };
    }
    var error = checkNodeName(doc, trimmed, oldName);
    if (error) return fail(error);

    var r = renameRefs(doc.nodes, oldName, trimmed);
    var nodes = r.nodes.slice();
    var n = nodes[index];
    nodes[index] = { name: trimmed, description: n.description, connections: n.connections };

    var info = { changed: true, oldName: oldName, name: trimmed, updated: r.updated, settled: r.settled, merged: r.merged };
    var parts = [];
    if (r.settled > 0) parts.push(settleMessage(r.settled, trimmed));
    if (r.merged > 0) parts.push(mergeMessage(r.merged));
    if (parts.length > 0) info.message = parts.join(' ');
    return { ok: true, doc: { nodes: nodes }, info: info };
  }

  /*
   * setDescription(doc, name, description) -> { ok, doc, info } | { ok: false, error }
   * Line endings become '\n'; nothing else changes. info: { changed, name }
   */
  function setDescription(doc, name, description) {
    var index = findNodeIndex(doc, name);
    if (index === -1) return fail(notFound(name));
    if (typeof description !== 'string') {
      return fail(descriptionNotText());
    }
    var n = doc.nodes[index];
    var text = normaliseLines(description);
    if (normaliseLines(n.description) === text) {
      return { ok: true, doc: doc, info: { changed: false, name: name } };
    }
    var nodes = doc.nodes.slice();
    nodes[index] = { name: n.name, description: text, connections: n.connections };
    return { ok: true, doc: { nodes: nodes }, info: { changed: true, name: name } };
  }

  /*
   * deleteNode(doc, name) -> { ok, doc, info } | { ok: false, error }
   * Removes the node, its own connections, and every connection to it.
   * removed counts the node's own connections (a self-loop once) plus those
   * in other nodes that point to it.
   * info: { changed: true, name, index, removed, message }
   */
  function deleteNode(doc, name) {
    var index = findNodeIndex(doc, name);
    if (index === -1) return fail(notFound(name));
    var removed = doc.nodes[index].connections.length;
    var nodes = [];
    doc.nodes.forEach(function (n, i) {
      if (i === index) return;
      var kept = n.connections.filter(function (c) { return c.to !== name; });
      if (kept.length === n.connections.length) {
        nodes.push(n);
      } else {
        removed += n.connections.length - kept.length;
        nodes.push({ name: n.name, description: n.description, connections: kept });
      }
    });
    var message = removed === 0
      ? 'Deleted ' + quoted(name) + '. It had no connections.'
      : 'Deleted ' + quoted(name) + ' and its ' + removed + plural(removed, ' connection.', ' connections.');
    return { ok: true, doc: { nodes: nodes }, info: { changed: true, name: name, index: index, removed: removed, message: message } };
  }

  /*
   * incomingConnections(doc, name) -> [{ from, to, label }]
   * Worked out from every node's connections, in node order then connection
   * order, self-loops included. An unknown name gives [].
   */
  function incomingConnections(doc, name) {
    var list = [];
    if (findNodeIndex(doc, name) === -1) return list;
    doc.nodes.forEach(function (n) {
      n.connections.forEach(function (c) {
        if (c.to === name) list.push({ from: n.name, to: c.to, label: c.label });
      });
    });
    return list;
  }

  /*
   * nodeDetails(doc, name) -> what the panel shows for the node named
   * exactly `name`, or null if there is no such node:
   *   { name, description,
   *     from: [{ to, label, missing }] - its connections, in order; missing
   *           is true when no node is named exactly `to`;
   *     to:   [{ from, label }] - connections to it, in node order then
   *           connection order (see incomingConnections) }
   * A self-loop appears in both lists. Labels are '' when blank. Takes
   * time in proportion to the size of doc, and never throws.
   */
  function nodeDetails(doc, name) {
    try {
      if (!doc || !Array.isArray(doc.nodes) || typeof name !== 'string') return null;
      var names = new Set();
      var node = null;
      doc.nodes.forEach(function (n) {
        if (!n || typeof n.name !== 'string') return;
        names.add(n.name);
        if (node === null && n.name === name) node = n;
      });
      if (node === null) return null;
      var from = (Array.isArray(node.connections) ? node.connections : []).filter(function (c) {
        return c && typeof c.to === 'string';
      }).map(function (c) {
        return { to: c.to, label: typeof c.label === 'string' ? c.label : '', missing: !names.has(c.to) };
      });
      var to = incomingConnections(doc, name).map(function (c) {
        return { from: c.from, label: typeof c.label === 'string' ? c.label : '' };
      });
      return {
        name: node.name,
        description: typeof node.description === 'string' ? node.description : '',
        from: from,
        to: to
      };
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------------------- edit rules: connections */

  /*
   * A connection is identified by a ref { from, to, label }: the exact stored
   * source name, target name and label. A missing or undefined label counts
   * as ''. Refs, not indexes, are used so a held ref stays valid across undo
   * and redo. No edit here adds a new missing target: a new or changed target
   * is always an existing node, or one created in the same step.
   */

  function connectionNotFound() {
    return makeError('connection-not-found',
      'That connection no longer exists. It may have been changed or deleted.');
  }

  // The ref's parts with the label made '', or null if the ref is not usable.
  function readRef(ref) {
    if (!isPlainObject(ref)) return null;
    var label = ref.label === undefined ? '' : ref.label;
    if (typeof ref.from !== 'string' || typeof ref.to !== 'string' || typeof label !== 'string') return null;
    return { from: ref.from, to: ref.to, label: label };
  }

  /*
   * findConnection(doc, ref) -> { nodeIndex, index } | null
   * The connection matching ref exactly (from, to and label). A missing or
   * undefined label counts as ''. null if the ref is not usable or stale.
   */
  function findConnection(doc, ref) {
    var r = readRef(ref);
    if (!r) return null;
    var nodeIndex = findNodeIndex(doc, r.from);
    if (nodeIndex === -1) return null;
    var conns = doc.nodes[nodeIndex].connections;
    for (var j = 0; j < conns.length; j++) {
      if (conns[j].to === r.to && conns[j].label === r.label) return { nodeIndex: nodeIndex, index: j };
    }
    return null;
  }

  // The stored name of the node that `text` refers to: an exact match first,
  // then the one node with the same nameKey (so "dog" finds "Dog"), else null.
  function resolveTarget(doc, text) {
    if (findNodeIndex(doc, text) !== -1) return text;
    var key = nameKey(text);
    if (key === '') return null;
    var nodes = doc.nodes;
    for (var i = 0; i < nodes.length; i++) if (nameKey(nodes[i].name) === key) return nodes[i].name;
    return null;
  }

  function repeatError(from, to, label, field) {
    return makeError('repeat-connection', quoted(from) + ' already has a connection to ' + quoted(to) +
      (label === '' ? ' with no label' : ' labelled ' + quoted(label)) +
      '. Connections between the same two nodes need different labels.',
      { field: field, from: from, to: to, label: label });
  }

  // True if `conns` holds a connection to `to` with `label`, other than the one at `skip`.
  function hasRepeat(conns, to, label, skip) {
    for (var j = 0; j < conns.length; j++) {
      if (j !== skip && conns[j].to === to && conns[j].label === label) return true;
    }
    return false;
  }

  function labelNotText() {
    return makeError('wrong-type', 'The label must be text.', { field: 'label' });
  }

  function replaceConnections(n, conns) {
    return { name: n.name, description: n.description, connections: conns };
  }

  /*
   * Reads a typed target and finds or creates its node.
   * -> { ok: false, error } | { ok: true, nodes, to, created?, settled? }
   * nodes is doc.nodes, or a new list with the created node last.
   * `current` (retarget only) is the connection's present `to`: when the
   * target resolves to it, `same` is true and nothing is created.
   */
  function targetFor(doc, target, options, current) {
    if (typeof target !== 'string') {
      return fail(makeError('wrong-type', 'The name of the node to connect to must be text.', { field: 'to' }));
    }
    var trimmed = target.trim();
    if (nameKey(trimmed) === '') {
      return fail(makeError('blank-name', 'Type the name of the node to connect to.', { field: 'to' }));
    }
    var resolved = resolveTarget(doc, target);
    if (resolved !== null) return { ok: true, nodes: doc.nodes, to: resolved, same: resolved === current };
    var create = options !== null && typeof options === 'object' && options.createTarget === true;
    if (!create) {
      // Blank names were refused above, so the only bar to creating is a broken character.
      var canCreate = isEncodableName(trimmed);
      return fail(makeError('target-not-found', 'There is no node called ' + quoted(trimmed) + '. ' + (canCreate
        ? 'Choose an existing node, or create a new node called ' + quoted(trimmed) + '.'
        : 'A node can\'t be created with this name because it contains a broken character. Choose an existing node.'),
        { field: 'to', name: trimmed, canCreate: canCreate }));
    }
    var error = checkNodeName(doc, trimmed);
    if (error) {
      error.field = 'to';
      return fail(error);
    }
    var settled = countPointingTo(doc.nodes, trimmed) - (current === trimmed ? 1 : 0);
    return { ok: true, nodes: insertNode(doc, trimmed, '').nodes, to: trimmed, created: trimmed, settled: settled };
  }

  function createdMessage(from, t) {
    var message = 'Created ' + quoted(t.created) + ' and connected ' + quoted(from) + ' to it.';
    if (t.settled > 0) message += ' ' + settleMessage(t.settled, t.created);
    return message;
  }

  /*
   * addConnection(doc, from, target, label = '', options = {})
   *   -> { ok, doc, info } | { ok: false, error }
   * Appends { to, label } last in `from`'s connections. The target is
   * trimmed and resolved (exact name, else the node with the same nameKey).
   * With options.createTarget true, an unknown target is created last, in the
   * same step. Self-loops are allowed.
   * info: { changed: true, connection: { from, to, label }, index,
   *         created? (the new node's name), settled?, message? }
   */
  function addConnection(doc, from, target, label, options) {
    var fromIndex = findNodeIndex(doc, from);
    if (fromIndex === -1) {
      var e = notFound(from);
      e.field = 'from';
      return fail(e);
    }
    if (label === undefined) label = '';
    if (typeof label !== 'string') return fail(labelNotText());
    label = cleanLabel(label);

    var t = targetFor(doc, target, options);
    if (!t.ok) return t;
    var source = doc.nodes[fromIndex];
    if (hasRepeat(source.connections, t.to, label, -1)) return fail(repeatError(from, t.to, label, 'label'));

    var nodes = t.nodes.slice();
    nodes[fromIndex] = replaceConnections(source, source.connections.concat([{ to: t.to, label: label }]));
    var info = { changed: true, connection: { from: from, to: t.to, label: label }, index: source.connections.length };
    if (t.created !== undefined) {
      info.created = t.created;
      info.settled = t.settled;
      info.message = createdMessage(from, t);
    }
    return { ok: true, doc: { nodes: nodes }, info: info };
  }

  /*
   * setConnectionLabel(doc, ref, label) -> { ok, doc, info } | { ok: false, error }
   * The label is trimmed; '' or spaces clear it. Keeps the connection's place.
   * info: { changed, previous, connection, index }
   */
  function setConnectionLabel(doc, ref, label) {
    var at = findConnection(doc, ref);
    if (!at) return fail(connectionNotFound());
    if (typeof label !== 'string') return fail(labelNotText());
    var previous = readRef(ref);
    var clean = cleanLabel(label);
    if (clean === previous.label) {
      return { ok: true, doc: doc, info: { changed: false, previous: previous, connection: previous, index: at.index } };
    }
    var source = doc.nodes[at.nodeIndex];
    if (hasRepeat(source.connections, previous.to, clean, at.index)) {
      return fail(repeatError(previous.from, previous.to, clean, 'label'));
    }
    var conns = source.connections.slice();
    conns[at.index] = { to: previous.to, label: clean };
    var nodes = doc.nodes.slice();
    nodes[at.nodeIndex] = replaceConnections(source, conns);
    return {
      ok: true,
      doc: { nodes: nodes },
      info: { changed: true, previous: previous, connection: { from: previous.from, to: previous.to, label: clean }, index: at.index }
    };
  }

  /*
   * setConnectionTarget(doc, ref, target, options = {})
   *   -> { ok, doc, info } | { ok: false, error }
   * The target is read as in addConnection, including options.createTarget.
   * Keeps the connection's place; a dangling connection is settled.
   * info: { changed, previous, connection, index, created?, settled?, message? }
   */
  function setConnectionTarget(doc, ref, target, options) {
    var at = findConnection(doc, ref);
    if (!at) return fail(connectionNotFound());
    var previous = readRef(ref);
    var t = targetFor(doc, target, options, previous.to);
    if (!t.ok) return t;
    if (t.same) {
      return { ok: true, doc: doc, info: { changed: false, previous: previous, connection: previous, index: at.index } };
    }
    var source = doc.nodes[at.nodeIndex];
    if (hasRepeat(source.connections, t.to, previous.label, at.index)) {
      return fail(repeatError(previous.from, t.to, previous.label, 'to'));
    }
    var conns = source.connections.slice();
    conns[at.index] = { to: t.to, label: previous.label };
    var nodes = t.nodes.slice();
    nodes[at.nodeIndex] = replaceConnections(source, conns);
    var info = {
      changed: true,
      previous: previous,
      connection: { from: previous.from, to: t.to, label: previous.label },
      index: at.index
    };
    if (t.created !== undefined) {
      info.created = t.created;
      info.settled = t.settled;
      info.message = createdMessage(previous.from, t);
    }
    return { ok: true, doc: { nodes: nodes }, info: info };
  }

  /*
   * reverseConnection(doc, ref) -> { ok, doc, info } | { ok: false, error }
   * Moves A -> B to B -> A, keeping the label, last in B's connections. A
   * self-loop is a no-op. info: { changed, previous, connection, index }
   * (index is the place in the new source's list).
   */
  function reverseConnection(doc, ref) {
    var at = findConnection(doc, ref);
    if (!at) return fail(connectionNotFound());
    var previous = readRef(ref);
    if (previous.from === previous.to) {
      return { ok: true, doc: doc, info: { changed: false, previous: previous, connection: previous, index: at.index } };
    }
    var toIndex = findNodeIndex(doc, previous.to);
    if (toIndex === -1) {
      return fail(makeError('target-missing', 'This connection can\'t be reversed because there is no node called ' +
        quoted(previous.to) + '. Create the node or remove the connection first.', { name: previous.to }));
    }
    var target = doc.nodes[toIndex];
    if (hasRepeat(target.connections, previous.from, previous.label, -1)) {
      return fail(repeatError(previous.to, previous.from, previous.label));
    }
    var source = doc.nodes[at.nodeIndex];
    var nodes = doc.nodes.slice();
    nodes[at.nodeIndex] = replaceConnections(source, source.connections.filter(function (c, j) { return j !== at.index; }));
    nodes[toIndex] = replaceConnections(target, target.connections.concat([{ to: previous.from, label: previous.label }]));
    return {
      ok: true,
      doc: { nodes: nodes },
      info: {
        changed: true,
        previous: previous,
        connection: { from: previous.to, to: previous.from, label: previous.label },
        index: target.connections.length
      }
    };
  }

  /*
   * deleteConnection(doc, ref) -> { ok, doc, info } | { ok: false, error }
   * Removes that connection only (also "Remove connection" for a missing
   * target). info: { changed: true, connection, index }
   */
  function deleteConnection(doc, ref) {
    var at = findConnection(doc, ref);
    if (!at) return fail(connectionNotFound());
    var source = doc.nodes[at.nodeIndex];
    var nodes = doc.nodes.slice();
    nodes[at.nodeIndex] = replaceConnections(source, source.connections.filter(function (c, j) { return j !== at.index; }));
    return { ok: true, doc: { nodes: nodes }, info: { changed: true, connection: readRef(ref), index: at.index } };
  }

  /*
   * createMissingTarget(doc, name) -> { ok, doc, info } | { ok: false, error }
   * "Create node" for a missing target: adds a node named exactly `name`
   * (the `to` text, not trimmed) last, settling every connection to it.
   * Succeeds exactly when findMissingTargets gives canCreate: true for it.
   * info: { changed: true, name, index, settled, message }
   */
  function createMissingTarget(doc, name) {
    if (typeof name !== 'string') {
      return fail(makeError('not-missing', 'The name of the missing node must be text.', { name: name }));
    }
    if (findNodeIndex(doc, name) !== -1 || countPointingTo(doc.nodes, name) === 0) {
      return fail(makeError('not-missing', 'Nothing needs settling for ' + quoted(name) +
        ': no connection points to a missing node with that name.', { name: name }));
    }
    var error = checkNodeName(doc, name);
    if (error) {
      if (error.code === 'duplicate-name') {
        return fail(makeError('cannot-create', 'A node called ' + quoted(name) +
          ' can\'t be created because there is already a node called ' + quoted(error.otherName) +
          '. Remove the connection, or rename ' + quoted(error.otherName) + ' to match it exactly.',
          { name: name, reason: 'duplicate', otherName: error.otherName }));
      }
      var blank = error.code === 'blank-name';
      return fail(makeError('cannot-create', 'A node can\'t be created for this connection because its target name ' +
        (blank ? 'is blank' : 'contains a broken character') + '. Remove the connection instead.',
        { name: name, reason: blank ? 'blank' : 'unencodable' }));
    }
    var settled = countPointingTo(doc.nodes, name);
    return {
      ok: true,
      doc: insertNode(doc, name, ''),
      info: {
        changed: true,
        name: name,
        index: doc.nodes.length,
        settled: settled,
        message: 'Created ' + quoted(name) + '. ' + settleMessage(settled, name)
      }
    };
  }

  /*
   * connectionLabels(doc) -> [label]
   * The non-blank labels used in the file, each once (exact text), in
   * first-seen order: node order, then connection order. For suggestions.
   */
  function connectionLabels(doc) {
    var seen = new Set();
    doc.nodes.forEach(function (n) {
      n.connections.forEach(function (c) { if (c.label !== '') seen.add(c.label); });
    });
    return Array.from(seen);
  }

  /* ----------------------------------------------------- undo history */

  /*
   * A history holds every doc since the file was opened or created, so each
   * edit can be undone as one step. Callers treat it as an opaque value and
   * read it only through the functions below. No function here changes a
   * history; each change returns a new one.
   *   { docs: [doc0, doc1, ...], steps: [null, { edit, info }, ...],
   *     at (index of the current doc), savedAt (-1 when no doc in the
   *     history matches the last upload or download) }
   * steps[i] is the edit that turned docs[i - 1] into docs[i], with the
   * edit's info unchanged (the page maps held names and refs with it).
   * "Unsaved" means at !== savedAt: it clears only when undo or redo returns
   * to the saved step, never by comparing content. There is no limit.
   */

  // The edits that can be applied through applyEdit, by name.
  var EDITS = {
    addNode: addNode,
    renameNode: renameNode,
    setDescription: setDescription,
    deleteNode: deleteNode,
    addConnection: addConnection,
    setConnectionLabel: setConnectionLabel,
    setConnectionTarget: setConnectionTarget,
    reverseConnection: reverseConnection,
    deleteConnection: deleteConnection,
    createMissingTarget: createMissingTarget
  };

  // Checks the shape and that the current doc (only) has a nodes array, so
  // startHistory(undefined) and similar give a history that is refused.
  function isHistory(h) {
    return isPlainObject(h) && Array.isArray(h.docs) && Array.isArray(h.steps) &&
      h.docs.length === h.steps.length && Number.isInteger(h.at) &&
      h.at >= 0 && h.at < h.docs.length && Number.isInteger(h.savedAt) &&
      isPlainObject(h.docs[h.at]) && Array.isArray(h.docs[h.at].nodes);
  }

  function makeHistory(docs, steps, at, savedAt) {
    return { docs: docs, steps: steps, at: at, savedAt: savedAt };
  }

  /*
   * startHistory(doc, unsaved = false) -> history
   * A new history with no steps. Pass unsaved true when the file was opened
   * with changes (parseOntology's `changed`), so it starts unsaved and stays
   * so until saved.
   */
  function startHistory(doc, unsaved) {
    return makeHistory([doc], [null], 0, unsaved === true ? -1 : 0);
  }

  // currentDoc(history) -> doc (null if history is not a usable history)
  function currentDoc(history) {
    return isHistory(history) ? history.docs[history.at] : null;
  }

  /*
   * applyEdit(history, edit, ...args) -> { ok: true, history, info }
   *                                    | { ok: false, error }
   * Runs the named edit on the current doc with the given args. A refused
   * edit returns the edit's own error. An edit that changes nothing returns
   * the same history. Otherwise any redo steps are dropped and the new doc
   * becomes the current step. The returned info is shared with the history:
   * treat it as read-only.
   */
  function applyEdit(history, edit) {
    if (!isHistory(history)) {
      return fail(makeError('not-history', 'The undo history is not usable.'));
    }
    if (typeof edit !== 'string' || !has(EDITS, edit)) {
      return fail(makeError('unknown-edit', typeof edit === 'string' ? 'There is no edit called ' + quoted(edit) + '.' : 'The edit name must be text.'));
    }
    var current = history.docs[history.at];
    var args = [current].concat(Array.prototype.slice.call(arguments, 2));
    var result = EDITS[edit].apply(null, args);
    if (!result.ok) return result;
    if (result.doc === current) return { ok: true, history: history, info: result.info };
    var at = history.at + 1;
    var docs = history.docs.slice(0, at);
    var steps = history.steps.slice(0, at);
    docs.push(result.doc);
    steps.push({ edit: edit, info: result.info });
    var savedAt = history.savedAt > history.at ? -1 : history.savedAt;
    return { ok: true, history: makeHistory(docs, steps, at, savedAt), info: result.info };
  }

  /*
   * undo(history) -> { history, step }
   * Goes back one step. step is the { edit, info } that was undone, or null
   * (and the same history) when there is nothing to undo. The step is shared
   * with the history: treat it as read-only.
   */
  function undo(history) {
    if (!canUndo(history)) return { history: history, step: null };
    return {
      history: makeHistory(history.docs, history.steps, history.at - 1, history.savedAt),
      step: history.steps[history.at]
    };
  }

  /*
   * redo(history) -> { history, step }
   * Goes forward one step. step is the { edit, info } that was reapplied, or
   * null (and the same history) when there is nothing to redo. The step is
   * shared with the history: treat it as read-only.
   */
  function redo(history) {
    if (!canRedo(history)) return { history: history, step: null };
    return {
      history: makeHistory(history.docs, history.steps, history.at + 1, history.savedAt),
      step: history.steps[history.at + 1]
    };
  }

  function canUndo(history) {
    return isHistory(history) && history.at > 0;
  }

  function canRedo(history) {
    return isHistory(history) && history.at < history.docs.length - 1;
  }

  // True when there are edits since the last open, upload or download.
  function isUnsaved(history) {
    return isHistory(history) && history.at !== history.savedAt;
  }

  // markSaved(history) -> history: call after a download has started
  // (after saveOntology succeeds). A cancelled browser save dialog can't be
  // detected, so the history counts as saved from then on.
  function markSaved(history) {
    if (!isHistory(history) || history.savedAt === history.at) return history;
    return makeHistory(history.docs, history.steps, history.at, history.at);
  }

  var api = {
    parseOntology: parseOntology,
    serializeOntology: serializeOntology,
    saveOntology: saveOntology,
    findMissingTargets: findMissingTargets,
    canSave: canSave,
    checkNodeName: checkNodeName,
    addNode: addNode,
    renameNode: renameNode,
    setDescription: setDescription,
    deleteNode: deleteNode,
    incomingConnections: incomingConnections,
    nodeDetails: nodeDetails,
    findNodeIndex: findNodeIndex,
    addConnection: addConnection,
    setConnectionLabel: setConnectionLabel,
    setConnectionTarget: setConnectionTarget,
    reverseConnection: reverseConnection,
    deleteConnection: deleteConnection,
    createMissingTarget: createMissingTarget,
    connectionLabels: connectionLabels,
    startHistory: startHistory,
    currentDoc: currentDoc,
    applyEdit: applyEdit,
    undo: undo,
    redo: redo,
    canUndo: canUndo,
    canRedo: canRedo,
    isUnsaved: isUnsaved,
    markSaved: markSaved,
    findConnection: findConnection,
    nameKey: nameKey,
    cleanLabel: cleanLabel,
    nameToRef: nameToRef,
    refToName: refToName,
    isEncodableName: isEncodableName,
    _findJsonErrorLine: findJsonErrorLine // for tests only
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalThis.OntologyModel = api;
  }
})();

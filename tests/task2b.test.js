'use strict';

// Task 2b tests: the JSON-LD file format. Run from the repo root with: node --test
// Covers: the spec example and the empty ontology written byte for byte with the
// standard @context; references ("#" + encodeURIComponent(name)) for @id and
// `to`; refusing files with no @context (AC 14), a wrongly typed @context, a
// `to` that is not a reference, and unencodable names; warnings for a
// non-standard context, @id or reference; nameKey with Unicode NFC.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const model = require(path.join(ROOT, 'model.js'));
const { parseOntology, serializeOntology, nameKey, nameToRef, refToName, isEncodableName, findMissingTargets } = model;
const { CONTEXT, CONTEXT_LINES, ref, withContext, asFile, ctxText } = require('./helpers.js');

const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
const EMPTY = '{\n' + CONTEXT_LINES + '  "nodes": []\n}\n';

// The Task 2 animals.json, in the earlier plain-JSON format.
const OLD_ANIMALS =
  '{\n' +
  '  "nodes": [\n' +
  '    {\n' +
  '      "name": "Living thing",\n' +
  '      "description": "Anything that is or was alive.",\n' +
  '      "connections": []\n' +
  '    },\n' +
  '    {\n' +
  '      "name": "Animal",\n' +
  '      "description": "A living thing that eats and moves.",\n' +
  '      "connections": [{ "to": "Living thing", "label": "is a" }]\n' +
  '    },\n' +
  '    {\n' +
  '      "name": "Dog",\n' +
  '      "description": "A domesticated animal.",\n' +
  '      "connections": [{ "to": "Animal", "label": "is a" }]\n' +
  '    },\n' +
  '    {\n' +
  '      "name": "Person",\n' +
  '      "description": "A human being.",\n' +
  '      "connections": [\n' +
  '        { "to": "Animal", "label": "is a" },\n' +
  '        { "to": "Dog", "label": "owns" }\n' +
  '      ]\n' +
  '    }\n' +
  '  ]\n' +
  '}\n';

const NOT_JSON_LD = 'This file is not in this tool\'s JSON-LD format: it has no "@context". ' +
  'Files in the earlier plain-JSON format can\'t be opened.';

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}

function accepted(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r;
}

function refused(text, code) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, false, 'expected a refusal');
  assert.ok(!('doc' in r) && !('warnings' in r) && !('changed' in r));
  if (code) assert.strictEqual(r.error.code, code, r.error.message);
  return r.error;
}

/* ------------------------------------------------------------- formats */

test('T2b: the spec example round-trips byte for byte, with no warnings', () => {
  const r = accepted(ANIMALS);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.strictEqual(serializeOntology(r.doc), ANIMALS);
  assert.deepStrictEqual(r.doc.nodes[1].connections, [{ to: 'Living thing', label: 'is a' }]);
});

test('T2b: the empty ontology is written with the standard context and round-trips', () => {
  assert.strictEqual(serializeOntology({ nodes: [] }), EMPTY);
  const r = accepted(EMPTY);
  assert.deepStrictEqual(r.doc, { nodes: [] });
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.strictEqual(serializeOntology(r.doc), EMPTY);
});

test('T2b: the writer output contains exactly the hand-typed context lines', () => {
  for (const doc of [{ nodes: [] }, { nodes: [node('A')] }, accepted(ANIMALS).doc]) {
    const out = serializeOntology(doc);
    assert.ok(out.startsWith('{\n' + CONTEXT_LINES + '  "nodes": ['), out.slice(0, 600));
    assert.deepStrictEqual(JSON.parse(out)['@context'], CONTEXT);
    assert.deepStrictEqual(Object.keys(JSON.parse(out)), ['@context', 'nodes']);
  }
});

test('T2b: each node is written with "@id" first, worked out from its name', () => {
  const doc = { nodes: [node('Living thing', { connections: [{ to: 'A b#c', label: 'x' }] }), node('A b#c')] };
  const out = serializeOntology(doc);
  assert.ok(out.includes('    {\n      "@id": "#Living%20thing",\n      "name": "Living thing",\n'), out);
  assert.ok(out.includes('      "connections": [{ "to": "#A%20b%23c", "label": "x" }]\n'), out);
  assert.ok(out.includes('      "@id": "#A%20b%23c",\n'), out);
  assert.deepStrictEqual(accepted(out).doc, doc);
});

/* ---------------------------------------------------------- references */

const TRICKY = [
  'Living thing', ' spaced ', 'a#b', '#', '%', '%20', '100%', 'a/b', 'a:b', 'what?', 'a&b=c', '\'()*!',
  '<script>alert(1)</script>', '🐕🦊 emoji', 'Café', 'Me\u0301lange', 'a+b', '~-_.', 'tab\there', 'line\nbreak'
];

test('T2b: nameToRef and refToName round-trip tricky names', () => {
  for (const name of TRICKY) {
    const r = nameToRef(name);
    assert.strictEqual(r, '#' + encodeURIComponent(name));
    assert.strictEqual(r.indexOf('#', 1), -1, 'no second # in ' + r);
    assert.strictEqual(refToName(r), name, JSON.stringify(name));
    assert.strictEqual(isEncodableName(name), true);
  }
  assert.strictEqual(nameToRef('Living thing'), '#Living%20thing');
  assert.strictEqual(nameToRef('\'()*!'), '#\'()*!');
});

test('T2b: tricky names round-trip through a saved file', () => {
  const doc = { nodes: TRICKY.map((n, i) => node(n, { connections: [{ to: TRICKY[(i + 1) % TRICKY.length], label: 'next' }] })) };
  const text = serializeOntology(doc);
  const r = accepted(text);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.doc, doc);
  assert.strictEqual(serializeOntology(r.doc), text);
});

test('T2b: refToName returns null for anything that is not a decodable reference', () => {
  for (const bad of ['', 'Animal', ' #A', '#%', '#%zz', '#%C3', '#%ED%A0%80', '#\uD800', 'A#B', '%23A']) {
    assert.strictEqual(refToName(bad), null, JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 5, ['#A'], { to: '#A' }]) assert.strictEqual(refToName(bad), null);
  assert.strictEqual(refToName('#'), '');
  assert.strictEqual(refToName('#Living thing'), 'Living thing');
  assert.strictEqual(refToName('#Nowhere'), 'Nowhere');
});

test('T2b: isEncodableName is false for unpaired surrogates and non-text', () => {
  for (const bad of ['\uD800', 'a\uDC00', 'x\uD83D', '\uDE00\uD83D', 5, null, undefined, ['a']]) {
    assert.strictEqual(isEncodableName(bad), false, JSON.stringify(bad));
  }
  assert.strictEqual(isEncodableName('\uD83D\uDE00'), true);
  assert.strictEqual(isEncodableName(''), true);
});

/* ------------------------------------------------- old and broken files */

test('T2b: AC 14 - the old plain-JSON animals.json is refused; a doc parsed earlier is unchanged', () => {
  const first = accepted(ANIMALS);
  const snapshot = JSON.parse(JSON.stringify(first.doc));
  const e = refused(OLD_ANIMALS, 'not-json-ld');
  assert.strictEqual(e.message, NOT_JSON_LD);
  assert.deepStrictEqual(e, { code: 'not-json-ld', message: NOT_JSON_LD, field: '@context' });
  assert.deepStrictEqual(first.doc, snapshot);
  assert.strictEqual(serializeOntology(first.doc), ANIMALS);
});

test('T2b: a file with no "@context" gets not-json-ld before any node problem', () => {
  const texts = [
    '{}', '{"nodes": []}', '{"nodes": 5}', '{"Nodes": []}', '{"@Context": {}, "nodes": []}',
    JSON.stringify({ nodes: [null, { name: 5 }, { name: '' }] }),
    JSON.stringify({ nodes: [node('Dog'), node('dog')] }),
    JSON.stringify({ nodes: [node('A', { connections: [{ to: 'Nowhere' }] })] }),
    '{"__proto__": {"@context": {}}, "nodes": []}',
    '\uFEFF' + OLD_ANIMALS,
    OLD_ANIMALS.replace(/\n/g, '\r\n')
  ];
  for (const t of texts) {
    const e = refused(t, 'not-json-ld');
    assert.strictEqual(e.message, NOT_JSON_LD, t);
  }
});

test('T2b: an "@context" that is not an object is refused as wrong-type', () => {
  for (const v of ['null', '"https://m1ckr1sk.github.io/simple-ontology/context.json"', '[]', '[{}]', '5', 'true', 'false']) {
    const e = refused('{"@context": ' + v + ', "nodes": []}', 'wrong-type');
    assert.deepStrictEqual(e, {
      code: 'wrong-type',
      message: 'This file is not in this tool\'s JSON-LD format: its "@context" is not written in curly brackets { }.',
      field: '@context'
    });
  }
  // The context check comes before the nodes check.
  refused('{"@context": null}', 'wrong-type');
  refused('{"@context": "x", "nodes": 5}', 'wrong-type');
});

test('T2b: the top-level and nodes messages describe the JSON-LD format', () => {
  assert.strictEqual(refused('[]', 'not-ontology').message,
    'This file is not an ontology in this tool\'s JSON-LD format. It should be an object with "@context" and a "nodes" list, like the example file animals.json.');
  assert.strictEqual(refused(ctxText('{}'), 'missing-field').message,
    'This file has no "nodes" list, so it can\'t be opened. After "@context", add "nodes": [ ... ].');
});

test('T2b: a "to" that is not a reference is refused, naming node and connection, without file text', () => {
  const SECRET = 'TOPSECRET';
  for (const to of ['Animal', 'TOPSECRET', ' #A', 'A#TOPSECRET', '', 'https://example.org/#A']) {
    const text = JSON.stringify(withContext([
      { '@id': '#A', name: 'A', description: '', connections: [] },
      { '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '#A' }, { to, label: 'x' }] }
    ]));
    const e = refused(text, 'bad-reference');
    assert.deepStrictEqual(e, {
      code: 'bad-reference',
      message: 'Connection 2 of node 2 ("Dog") has a "to" that is not a reference. Write "#" followed by the node\'s name, such as "#Animal", with a space written as %20.',
      nodeIndex: 1, nodeName: 'Dog', field: 'connections[].to', connectionIndex: 1
    }, JSON.stringify(to));
    assert.ok(!e.message.includes(SECRET));
  }
});

test('T2b: a "to" reference that cannot be decoded is refused with the decode message', () => {
  for (const to of ['#%', '#%zz', '#%C3', '#%ED%A0%80', '#\uD800', '#TOPSECRET%', '#a%2']) {
    const text = JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: [{ to }] }]));
    const e = refused(text, 'bad-reference');
    assert.deepStrictEqual(e, {
      code: 'bad-reference',
      message: 'Connection 1 of node 1 ("Dog") has a "to" reference that can\'t be decoded into a node name. Check for a broken character, or a "%" that is not followed by two letters or digits (a space is written %20).',
      nodeIndex: 0, nodeName: 'Dog', field: 'connections[].to', connectionIndex: 0
    }, JSON.stringify(to));
    assert.ok(!e.message.includes('TOPSECRET'));
  }
});

test('T2b: the "to" checks keep their order: missing, not text, bad reference, then label', () => {
  const f = (c) => JSON.stringify(asFile([node('Dog', { connections: [c] })]));
  assert.strictEqual(refused(f({ label: 5 }), 'missing-field').field, 'connections[].to');
  assert.strictEqual(refused(f({ to: 5, label: 5 }), 'wrong-type').field, 'connections[].to');
  const raw = JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: 'Dog', label: 5 }] }]));
  assert.strictEqual(refused(raw, 'bad-reference').field, 'connections[].to');
  // Earlier connection first.
  const two = JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '#Dog', label: 5 }, { to: 'x' }] }]));
  assert.strictEqual(refused(two, 'wrong-type').field, 'connections[].label');
});

test('T2b: the reworded connection and "to" messages show references', () => {
  const f = (c) => JSON.stringify(asFile([node('Dog', { connections: [c] })]));
  assert.strictEqual(refused(f(5), 'wrong-type').message,
    'Connection 1 of node 1 ("Dog") is not written correctly. Each connection should look like { "to": "#Animal", "label": "is a" }.');
  assert.strictEqual(refused(f({ label: 'x' }), 'missing-field').message,
    'Connection 1 of node 1 ("Dog") has no "to". Add a reference to the node it points to, such as "to": "#Animal".');
  assert.strictEqual(refused(f({ to: 5 }), 'wrong-type').message,
    'Connection 1 of node 1 ("Dog") has a "to" that is not text. Write the reference in double quotes, such as "#Animal".');
});

test('T2b: a name with an unpaired surrogate is refused, with no nodeName, before the duplicate check', () => {
  for (const bad of ['\uD800', 'Dog\uD83D', '\uDC00Cat']) {
    const text = JSON.stringify(withContext([node('A'), node('B'), node(bad)]));
    const e = refused(text, 'unencodable-name');
    assert.deepStrictEqual(e, {
      code: 'unencodable-name',
      message: 'Node 3 has a "name" containing a broken character (an unpaired surrogate), so it can\'t be made into a reference. Retype the name.',
      nodeIndex: 2, field: 'name'
    });
  }
  // A later node with the same key as an earlier unencodable one: the earlier one is reported first.
  const dupe = JSON.stringify(withContext([node('x\uD800'), node('X\uD800')]));
  assert.strictEqual(refused(dupe, 'unencodable-name').nodeIndex, 0);
  // The same unencodable name twice after an encodable one: node 2 is reported as
  // unencodable, never as a duplicate of node 3.
  const dupe2 = JSON.stringify(withContext([node('Dog'), node('Dog\uD800'), node('dog\uD800')]));
  assert.strictEqual(refused(dupe2, 'unencodable-name').nodeIndex, 1);
  // A blank name is still reported as blank.
  assert.strictEqual(refused(JSON.stringify(withContext([node('  ')])), 'blank-name').nodeIndex, 0);
});

test('T2b: an unencodable name never appears in a later message or nodeName', () => {
  // JSON escapes keep the lone surrogate through JSON.parse.
  const text = '{"@context":' + JSON.stringify(CONTEXT) + ',"nodes":[{"name":"Dog\\ud800","description":5,"connections":[]}]}';
  const e = refused(text, 'unencodable-name');
  assert.ok(!('nodeName' in e));
  assert.ok(!/[\uD800-\uDFFF]/.test(e.message));
});

/* ----------------------------------------------------------- warnings */

function warningsOf(text) {
  const r = accepted(text);
  for (const w of r.warnings) {
    assert.deepStrictEqual(Object.keys(w),
      w.code === 'unknown-fields' ? ['code', 'message', 'count', 'fields'] : ['code', 'message', 'count']);
    assert.strictEqual(typeof w.message, 'string');
    assert.ok(Number.isInteger(w.count) && w.count > 0);
  }
  return r;
}

function withCtx(ctx, nodes) {
  return JSON.stringify({ '@context': ctx, nodes: asFile(nodes).nodes });
}

const CONTEXT_MESSAGE = 'This file\'s "@context" is not the standard one. The tool reads fields by their names only, ' +
  'and saving will replace the context with the standard one.';

test('T2b: a different "@context" gives one context-replaced warning and is saved as standard', () => {
  const { label, ...missingTerm } = CONTEXT;
  const variants = [
    Object.assign({}, CONTEXT, { extra: 'http://example.org/extra' }),
    Object.assign({}, CONTEXT, { so: 'https://example.org/vocab#' }),
    missingTerm,
    Object.assign({}, CONTEXT, { to: { '@id': 'so:to' } }),
    Object.assign({}, CONTEXT, { to: { '@id': 'so:to', '@type': '@id', '@container': '@set' } }),
    Object.assign({}, CONTEXT, { name: ['rdfs:label'] }),
    Object.assign({}, CONTEXT, { nodes: null }),
    {}
  ];
  const nodes = [node('Dog', { connections: [{ to: 'Dog', label: 'is a' }] })];
  for (const ctx of variants) {
    const r = warningsOf(withCtx(ctx, nodes));
    assert.deepStrictEqual(r.warnings, [{ code: 'context-replaced', message: CONTEXT_MESSAGE, count: 1 }], JSON.stringify(ctx));
    assert.strictEqual(r.changed, true);
    const out = serializeOntology(r.doc);
    assert.deepStrictEqual(JSON.parse(out)['@context'], CONTEXT);
    assert.ok(out.startsWith('{\n' + CONTEXT_LINES));
  }
});

test('T2b: the same context with reordered keys or different spacing gives no warning', () => {
  const reordered = {};
  for (const k of Object.keys(CONTEXT).reverse()) reordered[k] = CONTEXT[k];
  reordered.to = { '@type': '@id', '@id': 'so:to' };
  const nodes = [node('Dog', { connections: [{ to: 'Dog' }] })];
  for (const text of [
    withCtx(reordered, nodes),
    JSON.stringify(asFile(nodes), null, 4),
    JSON.stringify(asFile(nodes)),
    JSON.stringify(asFile(nodes), null, '\t').replace(/\n/g, '\r\n')
  ]) {
    const r = warningsOf(text);
    assert.deepStrictEqual(r.warnings, []);
    assert.strictEqual(r.changed, false);
  }
});

test('T2b: a context holding "__proto__" or inherited-looking keys is compared safely', () => {
  const base = JSON.stringify(CONTEXT).slice(0, -1);
  const nodes = ',"nodes":[]}';
  for (const extra of ['"__proto__":{}', '"constructor":"x"', '"toString":"x"']) {
    const r = warningsOf('{"@context":' + base + ',' + extra + '}' + nodes);
    assert.deepStrictEqual(r.warnings.map((w) => w.code), ['context-replaced']);
  }
  // A context with a key missing compared against one with an own "__proto__" of the same count.
  const { rdfs, ...rest } = CONTEXT;
  const swapped = '{"@context":{"__proto__":' + JSON.stringify(rdfs) + ',' + JSON.stringify(rest).slice(1) + nodes;
  assert.deepStrictEqual(warningsOf(swapped).warnings.map((w) => w.code), ['context-replaced']);
});

test('T2b: a missing or wrong "@id" gives id-rewritten with the right count', () => {
  const plain = (name, id) => {
    const n = { name, description: '', connections: [] };
    return id === undefined ? n : Object.assign({ '@id': id }, n);
  };
  const cases = [
    [[plain('Living thing')], 1],
    [[plain('Living thing', '#Animal')], 1],
    [[plain('Living thing', 5)], 1],
    [[plain('Living thing', null)], 1],
    [[plain('Living thing', '#living%20thing')], 1],
    [[plain('Living thing', '#Living thing')], 1],
    [[plain('Living thing', 'Living thing')], 1],
    [[plain('Living thing', '#Living%20thing'), plain('A'), plain('B', ['#B']), plain('C', '#C')], 2]
  ];
  for (const [nodes, count] of cases) {
    const r = warningsOf(JSON.stringify(withContext(nodes)));
    const message = count === 1
      ? '1 node has an "@id" that is missing or does not match its name. The tool uses the name, and saving will rewrite the "@id".'
      : count + ' nodes have an "@id" that is missing or does not match their name. The tool uses the names, and saving will rewrite each "@id".';
    assert.deepStrictEqual(r.warnings, [{ code: 'id-rewritten', message, count }], JSON.stringify(nodes));
    assert.strictEqual(r.changed, true);
    const out = JSON.parse(serializeOntology(r.doc));
    for (const n of out.nodes) assert.strictEqual(n['@id'], ref(n.name));
  }
});

test('T2b: a "to" not written the standard way gives reference-rewritten, the decoded name and the standard form', () => {
  const nodes = [
    { '@id': '#Living%20thing', name: 'Living thing', description: '', connections: [] },
    { '@id': '#Animal', name: 'Animal', description: '', connections: [
      { to: '#Living thing', label: 'is a' },
      { to: '#%41nimal', label: 'self' },
      { to: '#Living%20thing', label: 'ok' }
    ] }
  ];
  const r = warningsOf(JSON.stringify(withContext(nodes)));
  assert.deepStrictEqual(r.warnings, [{
    code: 'reference-rewritten',
    message: '2 connections have a "to" reference that is not written the standard way, such as "#Living thing" instead of "#Living%20thing". Saving will rewrite them.',
    count: 2
  }]);
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(r.doc.nodes[1].connections.map((c) => c.to), ['Living thing', 'Animal', 'Living thing']);
  const out = serializeOntology(r.doc);
  assert.ok(out.includes('{ "to": "#Living%20thing", "label": "is a" },\n        { "to": "#Animal", "label": "self" },'), out);

  const one = JSON.parse(JSON.stringify(nodes));
  one[1].connections = [{ to: '#Living thing' }];
  const r1 = warningsOf(JSON.stringify(withContext(one)));
  assert.deepStrictEqual(r1.warnings, [{
    code: 'reference-rewritten',
    message: '1 connection has a "to" reference that is not written the standard way, such as "#Living thing" instead of "#Living%20thing". Saving will rewrite it.',
    count: 1
  }]);
});

test('T2b: a reference to a name with no node passes through (Task 3 lists it)', () => {
  const r = warningsOf(JSON.stringify(asFile([node('Dog', { connections: [{ to: 'Nowhere' }, { to: '' }] })])));
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'Nowhere', label: '' }, { to: '', label: '' }]);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(findMissingTargets(r.doc), [
    { nodeIndex: 0, nodeName: 'Dog', connectionIndex: 0, to: 'Nowhere', label: '', canCreate: true },
    { nodeIndex: 0, nodeName: 'Dog', connectionIndex: 1, to: '', label: '', canCreate: false }
  ]);
});

test('T2b: warnings come in the fixed order, one per kind; no file text in them', () => {
  const SECRET = 'TOPSECRET';
  const text = JSON.stringify({
    '@context': Object.assign({}, CONTEXT, { [SECRET]: SECRET }),
    nodes: [
      { name: 'A ' + SECRET, description: '', connections: [{ to: '#A ' + SECRET }, { to: '#B' }] },
      { '@id': '#' + SECRET, name: 'B', description: '', connections: [{ to: '#A ' + SECRET, label: ' x ' }] }
    ]
  });
  const r = warningsOf(text);
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]),
    [['context-replaced', 1], ['id-rewritten', 2], ['reference-rewritten', 2], ['labels-trimmed', 1]]);
  assert.strictEqual(r.changed, true);
  for (const w of r.warnings) assert.ok(!w.message.includes(SECRET), w.message);
  // Saving gives the standard file, which then opens with no warnings.
  const out = serializeOntology(r.doc);
  const again = warningsOf(out);
  assert.deepStrictEqual(again.warnings, []);
  assert.strictEqual(again.changed, false);
  assert.strictEqual(serializeOntology(again.doc), out);
});

test('T2b/T3: label trimming alone sets changed with a labels-trimmed warning', () => {
  const r = warningsOf(JSON.stringify(asFile([node('Dog', { connections: [{ to: 'Dog', label: ' is a ' }] })])));
  assert.deepStrictEqual(r.warnings, [{
    code: 'labels-trimmed',
    message: '1 label had spaces at the start or end, which have been removed.',
    count: 1
  }]);
  assert.strictEqual(r.changed, true);
});

test('T2b: the doc holds names only - no @context, @id or references', () => {
  const r = accepted(ANIMALS);
  assert.deepStrictEqual(Object.keys(r.doc), ['nodes']);
  for (const n of r.doc.nodes) {
    assert.deepStrictEqual(Object.keys(n), ['name', 'description', 'connections']);
    for (const c of n.connections) assert.ok(!c.to.startsWith('#'), c.to);
  }
});

/* ------------------------------------------------------------ nameKey */

test('T2b: nameKey treats composed and decomposed accents the same', () => {
  assert.strictEqual(nameKey('Caf\u00e9'), nameKey('Cafe\u0301'));
  assert.strictEqual(nameKey(' CAFE\u0301 '), nameKey('caf\u00e9'));
  assert.strictEqual(nameKey('\u212B'), nameKey('\u00e5')); // Angstrom sign vs a-ring
  assert.notStrictEqual(nameKey('Cafe'), nameKey('Caf\u00e9'));
  // Names are still saved exactly as typed.
  const doc = { nodes: [node('Cafe\u0301')] };
  const out = serializeOntology(doc);
  assert.ok(out.includes('"name": "Cafe\u0301"'));
  assert.deepStrictEqual(accepted(out).doc, doc);
});

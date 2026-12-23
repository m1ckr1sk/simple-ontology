'use strict';

// Task 3: file checks that open a file with warnings - missing targets,
// exact repeats, unknown fields and trimmed labels.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { parseOntology, serializeOntology, findMissingTargets, canSave } = require(path.join(ROOT, 'model.js'));
const { CONTEXT, withContext, asFile, ctxText } = require('./helpers.js');

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}

function accepted(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.strictEqual(r.changed, r.warnings.length > 0);
  return r;
}

// Opens nodes written with names in `to` (turned into standard references).
function open(nodes) {
  return accepted(JSON.stringify(asFile(nodes)));
}

function warning(r, code) {
  return r.warnings.find((w) => w.code === code);
}

/* ---------------------------------------------------- missing targets */

test('T3: a missing target is listed with its source, target and label, and blocks saving', () => {
  const r = open([
    node('Dog', { connections: [{ to: 'Dog', label: 'chases' }] }),
    node('Cat', { connections: [{ to: 'Dog', label: 'fears' }, { to: 'Mouse', label: 'eats' }] })
  ]);
  assert.deepStrictEqual(findMissingTargets(r.doc), [
    { nodeIndex: 1, nodeName: 'Cat', connectionIndex: 1, to: 'Mouse', label: 'eats', canCreate: true }
  ]);
  assert.strictEqual(canSave(r.doc), false);
});

test('T3: a copy without the missing connection can be saved; the original is still blocked', () => {
  const r = open([node('Cat', { connections: [{ to: 'Mouse', label: 'eats' }, { to: 'Cat' }] })]);
  const before = JSON.stringify(r.doc);
  const fixed = { nodes: r.doc.nodes.map((n) => Object.assign({}, n, { connections: n.connections.filter((c) => c.to !== 'Mouse') })) };
  assert.strictEqual(canSave(fixed), true);
  assert.deepStrictEqual(findMissingTargets(fixed), []);
  assert.strictEqual(canSave(r.doc), false);
  assert.strictEqual(JSON.stringify(r.doc), before);
});

test('T3: a file with no missing targets can be saved, including an empty one', () => {
  assert.strictEqual(canSave(open([]).doc), true);
  assert.strictEqual(canSave(open([node('A', { connections: [{ to: 'A' }] })]).doc), true);
});

test('T3: a "to" differing from a node only by case, spaces or NFC form is missing and cannot be created', () => {
  const r = open([
    node('Dog'),
    node('Caf\u00e9'),
    node('X', { connections: [{ to: 'dog' }, { to: ' Dog' }, { to: 'Dog ' }, { to: 'Cafe\u0301' }, { to: 'DOG', label: 'x' }] })
  ]);
  const m = findMissingTargets(r.doc);
  assert.deepStrictEqual(m.map((x) => [x.connectionIndex, x.to, x.canCreate]), [
    [0, 'dog', false], [1, ' Dog', false], [2, 'Dog ', false], [3, 'Cafe\u0301', false], [4, 'DOG', false]
  ]);
  assert.strictEqual(m[4].label, 'x');
  assert.strictEqual(canSave(r.doc), false);
});

test('T3: "#" and "#%20" are listed with a blank-name target that cannot be created; "#Nowhere" can', () => {
  const r = accepted(JSON.stringify(withContext([
    { '@id': '#A', name: 'A', description: '', connections: [{ to: '#' }, { to: '#%20', label: 'l' }, { to: '#Nowhere' }] }
  ])));
  assert.deepStrictEqual(findMissingTargets(r.doc), [
    { nodeIndex: 0, nodeName: 'A', connectionIndex: 0, to: '', label: '', canCreate: false },
    { nodeIndex: 0, nodeName: 'A', connectionIndex: 1, to: ' ', label: 'l', canCreate: false },
    { nodeIndex: 0, nodeName: 'A', connectionIndex: 2, to: 'Nowhere', label: '', canCreate: true }
  ]);
});

test('T3: missing targets do not set changed and add no warning', () => {
  const r = open([node('A', { connections: [{ to: 'B' }, { to: 'C', label: 'x' }] })]);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.strictEqual(findMissingTargets(r.doc).length, 2);
});

test('T3: nodes named __proto__, constructor or toString give no false matches', () => {
  const r = open([
    node('__proto__', { connections: [{ to: '__proto__' }, { to: 'hasOwnProperty' }] }),
    node('constructor', { connections: [{ to: 'toString' }, { to: 'valueOf' }] }),
    node('toString', { connections: [{ to: 'constructor' }, { to: '__defineGetter__' }] })
  ]);
  assert.deepStrictEqual(findMissingTargets(r.doc).map((x) => [x.nodeIndex, x.to, x.canCreate]), [
    [0, 'hasOwnProperty', true], [1, 'valueOf', true], [2, '__defineGetter__', true]
  ]);
  // And a doc with no such nodes does not match their names.
  const r2 = open([node('A', { connections: [{ to: '__proto__' }, { to: 'constructor' }, { to: 'toString' }] })]);
  assert.deepStrictEqual(findMissingTargets(r2.doc).map((x) => [x.to, x.canCreate]),
    [['__proto__', true], ['constructor', true], ['toString', true]]);
});

test('T3: two connections to the same missing name are both listed', () => {
  const r = open([
    node('A', { connections: [{ to: 'Gone', label: 'x' }, { to: 'Gone', label: 'y' }] }),
    node('B', { connections: [{ to: 'Gone', label: 'x' }] })
  ]);
  assert.deepStrictEqual(findMissingTargets(r.doc).map((x) => [x.nodeIndex, x.connectionIndex, x.label]),
    [[0, 0, 'x'], [0, 1, 'y'], [1, 0, 'x']]);
});

test('T3: findMissingTargets is quick on a large doc', () => {
  const nodes = [];
  for (let i = 0; i < 20000; i++) nodes.push({ name: 'n' + i, description: '', connections: [{ to: 'n' + ((i + 1) % 20000), label: '' }, { to: 'm' + i, label: '' }] });
  const t = Date.now();
  const m = findMissingTargets({ nodes });
  assert.strictEqual(m.length, 20000);
  assert.ok(Date.now() - t < 2000);
});

/* ------------------------------------------------------------ repeats */

test('T3: exact repeats are removed, keeping the first copy and the order, and counted', () => {
  const r = open([
    node('A', { connections: [
      { to: 'B', label: 'x' }, { to: 'A', label: 'y' }, { to: 'B', label: 'x' },
      { to: 'B', label: 'z' }, { to: 'A', label: 'y' }, { to: 'B', label: 'x' }
    ] }),
    node('B')
  ]);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [
    { to: 'B', label: 'x' }, { to: 'A', label: 'y' }, { to: 'B', label: 'z' }
  ]);
  assert.deepStrictEqual(r.warnings, [{
    code: 'repeats-removed',
    message: '3 connections were exact repeats of others (same nodes and label), so only one copy of each was kept.',
    count: 3
  }]);
  assert.strictEqual(r.changed, true);
});

test('T3: labels are trimmed before repeats are looked for; "" equals no label; references are decoded first', () => {
  const r1 = open([node('A', { connections: [{ to: 'A', label: 'is a' }, { to: 'A', label: 'is a ' }] })]);
  assert.deepStrictEqual(r1.doc.nodes[0].connections, [{ to: 'A', label: 'is a' }]);
  // The trimmed copy was removed, so only kept connections count as trimmed.
  assert.deepStrictEqual(r1.warnings.map((w) => [w.code, w.count]), [['repeats-removed', 1]]);

  const r2 = open([node('A', { connections: [{ to: 'A' }, { to: 'A', label: '' }] })]);
  assert.deepStrictEqual(r2.doc.nodes[0].connections, [{ to: 'A', label: '' }]);
  assert.deepStrictEqual(r2.warnings.map((w) => [w.code, w.count]), [['repeats-removed', 1]]);

  const r3 = accepted(JSON.stringify(withContext([
    { '@id': '#A%20b', name: 'A b', description: '', connections: [{ to: '#A%20b' }, { to: '#A b' }] }
  ])));
  assert.deepStrictEqual(r3.doc.nodes[0].connections, [{ to: 'A b', label: '' }]);
  // The non-standard reference was the removed copy, so nothing is rewritten.
  assert.deepStrictEqual(r3.warnings.map((w) => [w.code, w.count]), [['repeats-removed', 1]]);

  // When the first copy is the odd one, it is kept and counted.
  const r4 = accepted(JSON.stringify(withContext([
    { '@id': '#A%20b', name: 'A b', description: '', connections: [{ to: '#A b', label: ' x' }, { to: '#A%20b', label: 'x' }] }
  ])));
  assert.deepStrictEqual(r4.warnings.map((w) => [w.code, w.count]),
    [['reference-rewritten', 1], ['labels-trimmed', 1], ['repeats-removed', 1]]);
});

test('T3: the same target with different labels keeps both', () => {
  const r = open([node('A', { connections: [{ to: 'B', label: 'likes' }, { to: 'B', label: 'Likes' }, { to: 'B' }] }), node('B')]);
  assert.strictEqual(r.doc.nodes[0].connections.length, 3);
  assert.deepStrictEqual(r.warnings, []);
});

test('T3: the same label and target from different sources keeps both', () => {
  const r = open([
    node('A', { connections: [{ to: 'C', label: 'is a' }] }),
    node('B', { connections: [{ to: 'C', label: 'is a' }] }),
    node('C')
  ]);
  assert.strictEqual(r.doc.nodes[0].connections.length, 1);
  assert.strictEqual(r.doc.nodes[1].connections.length, 1);
  assert.deepStrictEqual(r.warnings, []);
});

test('T3: a self-loop opens with no warning, and so do two self-loops with different labels', () => {
  const r = open([node('Person', { connections: [{ to: 'Person', label: 'knows' }] })]);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  const r2 = open([node('Person', { connections: [{ to: 'Person', label: 'knows' }, { to: 'Person', label: 'likes' }] })]);
  assert.deepStrictEqual(r2.warnings, []);
  assert.strictEqual(r2.doc.nodes[0].connections.length, 2);
});

test('T3: a repeated connection to a missing target is listed once', () => {
  const r = open([node('A', { connections: [{ to: 'Gone', label: 'x' }, { to: 'Gone', label: 'x ' }] })]);
  assert.deepStrictEqual(findMissingTargets(r.doc), [
    { nodeIndex: 0, nodeName: 'A', connectionIndex: 0, to: 'Gone', label: 'x', canCreate: true }
  ]);
  assert.deepStrictEqual(r.warnings.map((w) => w.code), ['repeats-removed']);
});

/* ------------------------------------------------------ unknown fields */

// The entries of an unknown-fields warning's `fields` list.
const fTop = (name) => ({ level: 'top', name });
const fNode = (name) => ({ level: 'node', name });
const fConn = (name) => ({ level: 'connection', name });

function unknownOf(text) {
  const r = accepted(text);
  const w = warning(r, 'unknown-fields');
  assert.ok(w, 'expected an unknown-fields warning');
  assert.deepStrictEqual(Object.keys(w), ['code', 'message', 'count', 'fields']);
  assert.strictEqual(w.count, w.fields.length);
  for (const f of w.fields) {
    assert.deepStrictEqual(Object.keys(f), ['level', 'name']);
    assert.ok(['top', 'node', 'connection'].includes(f.level), f.level);
  }
  assert.strictEqual(new Set(w.fields.map((f) => f.level + '\u0000' + f.name)).size, w.fields.length);
  assert.strictEqual(r.changed, true);
  return { r, w };
}

test('T3: unknown fields at every level are named', () => {
  const { w } = unknownOf(JSON.stringify(Object.assign(withContext([
    { '@id': '#A', name: 'A', description: '', colour: 'red', connections: [{ to: '#A', label: 'x', weight: 2 }] }
  ]), { version: 1 })));
  assert.deepStrictEqual(w.fields, [fTop('version'), fNode('colour'), fConn('weight')]);
  assert.strictEqual(w.message,
    'This file has 3 fields this tool does not use: "version" at the top level, "colour" on nodes, "weight" on connections. Saving will remove them.');
});

test('T3: JSON-LD keywords out of place are named; top-level @context and a node @id are not', () => {
  const { w } = unknownOf(JSON.stringify({
    '@context': CONTEXT,
    '@type': 'owl:Ontology',
    '@graph': [],
    '@id': 'https://example.org/x',
    nodes: [
      { '@id': '#A', '@type': 'C', '@context': {}, '@reverse': {}, name: 'A', description: '',
        connections: [{ '@id': '_:c', '@type': 'L', '@value': 1, to: '#A' }] },
      { '@id': 42, name: 'B', description: '', connections: [] }
    ]
  }));
  assert.deepStrictEqual(w.fields, [
    fTop('@type'), fTop('@graph'), fTop('@id'),
    fNode('@type'), fNode('@context'), fNode('@reverse'),
    fConn('@id'), fConn('@type'), fConn('@value')
  ]);
  for (const f of w.fields) {
    assert.notDeepStrictEqual(f, fTop('@context'));
    assert.notDeepStrictEqual(f, fNode('@id'));
  }
});

test('T3: keys inside a non-standard @context, or inside unknown values, are not named', () => {
  const { r, w } = unknownOf(JSON.stringify({
    '@context': Object.assign({}, CONTEXT, { colour: 'ex:colour', '@vocab': 'ex:' }),
    extra: { inner: 1, '@type': 'x' },
    nodes: [{ '@id': '#A', name: 'A', description: '', more: { deep: 1 }, connections: [] }]
  }));
  assert.deepStrictEqual(w.fields, [fTop('extra'), fNode('more')]);
  assert.deepStrictEqual(r.warnings.map((x) => x.code), ['context-replaced', 'unknown-fields']);
});

test('T3: __proto__, constructor and toString keys are named safely', () => {
  const text = ctxText('{"__proto__":{"a":1},"constructor":1,"toString":2,"nodes":[' +
    '{"@id":"#A","name":"A","description":"","__proto__":{"name":"x"},"constructor":{},"connections":[' +
    '{"to":"#A","__proto__":{"label":"y"},"toString":null}]}]}');
  const { r, w } = unknownOf(text);
  assert.deepStrictEqual(w.fields, [
    fTop('__proto__'), fTop('constructor'), fTop('toString'),
    fNode('__proto__'), fNode('constructor'),
    fConn('__proto__'), fConn('toString')
  ]);
  assert.deepStrictEqual(r.doc, { nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: '' }] }] });
  assert.strictEqual(({}).polluted, undefined);
});

test('T3: unknown fields are distinct by level and name, counted once, in first-seen order', () => {
  const { w } = unknownOf(JSON.stringify(Object.assign(withContext([
    { '@id': '#A', name: 'A', description: '', b: 1, connections: [{ to: '#A', w: 1 }, { to: '#A', label: 'x', w: 2, v: 3 }] },
    { '@id': '#B', a: 1, name: 'B', description: '', b: 2, connections: [{ to: '#A', u: 1, w: 1 }] }
  ]), { z: 1 })));
  assert.deepStrictEqual(w.fields, [
    fTop('z'), fNode('b'), fConn('w'), fConn('v'),
    fNode('a'), fConn('u')
  ]);
  assert.strictEqual(w.count, 6);
  // The same name at different levels is two fields.
  const { w: w2 } = unknownOf(JSON.stringify(Object.assign(withContext([
    { '@id': '#A', name: 'A', description: '', x: 1, connections: [{ to: '#A', x: 1 }] }
  ]), { x: 1 })));
  assert.deepStrictEqual(w2.fields, [fTop('x'), fNode('x'), fConn('x')]);
});

test('T3: field names in the message are cut, escaped and stripped of bidi characters; "and M more" past 5', () => {
  const long = 'k'.repeat(50);
  const { w } = unknownOf(JSON.stringify(Object.assign(withContext([
    { '@id': '#A', name: 'A', description: '', [long]: 1, connections: [] }
  ]), { 'say "hi"\nnow': 1, 'a\u202Eb\u2066c\u2069d\u202Ae': 1 })));
  assert.deepStrictEqual(w.fields, [fTop('say "hi"\nnow'), fTop('a\u202Eb\u2066c\u2069d\u202Ae'), fNode(long)]);
  assert.strictEqual(w.message,
    'This file has 3 fields this tool does not use: "say \\"hi\\"\\nnow" at the top level, "abcde" at the top level, "' +
    'k'.repeat(40) + '\u2026" on nodes. Saving will remove them.');
  assert.ok(!/[\n\u202A-\u202E\u2066-\u2069]/.test(w.message));

  const top = {};
  for (let i = 1; i <= 8; i++) top['f' + i] = i;
  const { w: w8 } = unknownOf(JSON.stringify(Object.assign(withContext([]), top)));
  assert.strictEqual(w8.count, 8);
  assert.strictEqual(w8.fields.length, 8);
  assert.strictEqual(w8.message,
    'This file has 8 fields this tool does not use: "f1" at the top level, "f2" at the top level, "f3" at the top level, ' +
    '"f4" at the top level, "f5" at the top level, and 3 more. Saving will remove them.');

  const five = {};
  for (let i = 1; i <= 5; i++) five['f' + i] = i;
  const { w: w5 } = unknownOf(JSON.stringify(Object.assign(withContext([]), five)));
  assert.ok(!w5.message.includes('more'), w5.message);
});

test('T3: node names and description text never appear in a warning message', () => {
  const SECRET = 'TOPSECRET';
  const r = accepted(JSON.stringify(Object.assign(withContext([
    { '@id': '#x', name: SECRET + 'name', description: SECRET + ' description', extra: SECRET,
      connections: [{ to: '#' + SECRET + 'name', label: ' ' + SECRET + ' ' }, { to: '#' + SECRET + 'name', label: SECRET }, { to: '#' + SECRET }] }
  ]), { other: SECRET })));
  assert.deepStrictEqual(r.warnings.map((w) => w.code), ['id-rewritten', 'labels-trimmed', 'repeats-removed', 'unknown-fields']);
  for (const w of r.warnings) assert.ok(!w.message.includes(SECRET), w.message);
});

test('T3: unknown fields are absent from the saved output (AC 3, model half)', () => {
  const { r } = unknownOf(JSON.stringify(Object.assign(withContext([
    { '@id': '#A', name: 'A', description: '', colour: 'COLOURVALUE', '@type': 'TYPEVALUE',
      connections: [{ to: '#A', label: 'x', weight: 'WEIGHTVALUE' }] }
  ]), { version: 'VERSIONVALUE' })));
  const out = serializeOntology(r.doc);
  for (const word of ['colour', 'COLOURVALUE', 'TYPEVALUE', 'weight', 'WEIGHTVALUE', 'version', 'VERSIONVALUE']) {
    assert.ok(!out.includes(word), word);
  }
  const j = JSON.parse(out);
  assert.deepStrictEqual(Object.keys(j), ['@context', 'nodes']);
  assert.deepStrictEqual(Object.keys(j.nodes[0]), ['@id', 'name', 'description', 'connections']);
  assert.deepStrictEqual(Object.keys(j.nodes[0].connections[0]), ['to', 'label']);
});

/* ------------------------------------------------------ trimmed labels */

test('T3: trimmed labels are counted; "" and a missing label are not, "  " is', () => {
  const r = open([node('A', { connections: [
    { to: 'A', label: ' a' }, { to: 'A', label: 'b ' }, { to: 'A', label: '  ' },
    { to: 'A', label: 'c' }, { to: 'B', label: '' }, { to: 'B' }
  ] }), node('B')]);
  assert.deepStrictEqual(r.doc.nodes[0].connections.map((c) => c.label), ['a', 'b', '', 'c', '']);
  // The last connection repeats "" -> B, so it is removed rather than counted.
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['labels-trimmed', 3], ['repeats-removed', 1]]);

  const none = open([node('A', { connections: [{ to: 'A', label: '' }, { to: 'B' }] }), node('B')]);
  assert.deepStrictEqual(none.warnings, []);
  assert.strictEqual(none.changed, false);
});

/* --------------------------------------------------- order and wording */

test('T3: all six warnings in one file come in the fixed order', () => {
  const r = accepted(JSON.stringify({
    '@context': Object.assign({}, CONTEXT, { extra: 'ex:' }),
    nodes: [
      { name: 'A b', description: '', colour: 1,
        connections: [{ to: '#A b' }, { to: '#A%20b', label: ' x ' }, { to: '#A%20b', label: 'x' }] }
    ]
  }));
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [
    ['context-replaced', 1], ['id-rewritten', 1], ['reference-rewritten', 1],
    ['labels-trimmed', 1], ['repeats-removed', 1], ['unknown-fields', 1]
  ]);
  assert.strictEqual(r.changed, true);
});

test('T3: singular and plural messages are exact', () => {
  const one = open([node('A', { colour: 1, connections: [{ to: 'A', label: ' x' }, { to: 'A', label: 'x' }] })]);
  assert.deepStrictEqual(one.warnings, [
    { code: 'labels-trimmed', message: '1 label had spaces at the start or end, which have been removed.', count: 1 },
    { code: 'repeats-removed', message: '1 connection was an exact repeat of another (same nodes and label), so only one copy was kept.', count: 1 },
    { code: 'unknown-fields', message: 'This file has 1 field this tool does not use: "colour" on nodes. Saving will remove it.', count: 1, fields: [fNode('colour')] }
  ]);
  const many = open([node('A', { colour: 1, size: 2, connections: [
    { to: 'A', label: ' x' }, { to: 'A', label: 'y ' }, { to: 'A', label: 'x' }, { to: 'A', label: 'y' }
  ] })]);
  assert.deepStrictEqual(many.warnings, [
    { code: 'labels-trimmed', message: '2 labels had spaces at the start or end, which have been removed.', count: 2 },
    { code: 'repeats-removed', message: '2 connections were exact repeats of others (same nodes and label), so only one copy of each was kept.', count: 2 },
    { code: 'unknown-fields', message: 'This file has 2 fields this tool does not use: "colour" on nodes, "size" on nodes. Saving will remove them.', count: 2, fields: [fNode('colour'), fNode('size')] }
  ]);
});

const MESSY_FILES = [
  JSON.stringify(asFile([])),
  JSON.stringify(asFile([node('A', { connections: [{ to: 'A', label: 'x' }] })])),
  JSON.stringify(asFile([node('A', { connections: [{ to: 'A', label: ' x' }] })])),
  JSON.stringify(asFile([node('A', { connections: [{ to: 'A' }, { to: 'A' }] })])),
  JSON.stringify(asFile([node('A', { connections: [{ to: 'Gone' }] })])),
  JSON.stringify(Object.assign(asFile([node('A')]), { v: 1 })),
  JSON.stringify({ '@context': Object.assign({}, CONTEXT, { x: 'y' }), nodes: [] }),
  JSON.stringify(withContext([{ name: 'A', description: '', connections: [] }])),
  JSON.stringify(withContext([{ '@id': '#A b', name: 'A b', description: '', connections: [{ to: '#A b' }, { to: '#A%20b' }, { to: '#A%20b', label: '  ' }] }])),
  JSON.stringify({
    '@context': Object.assign({}, CONTEXT, { extra: 'ex:' }), '@type': 'x',
    nodes: [{ name: 'A b', description: '', colour: 1, connections: [{ to: '#A b', w: 1 }, { to: '#A%20b', label: ' x ' }, { to: '#A%20b', label: 'x' }, { to: '#' }] }]
  })
];

test('T3: saving and reopening gives no warnings and the same text', () => {
  for (const text of MESSY_FILES) {
    const r = accepted(text);
    const out = serializeOntology(r.doc);
    const again = accepted(out);
    assert.deepStrictEqual(again.warnings, [], text);
    assert.strictEqual(again.changed, false);
    assert.deepStrictEqual(again.doc, r.doc);
    assert.strictEqual(serializeOntology(again.doc), out);
  }
});

test('T3: changed is true exactly when there is a warning', () => {
  for (const text of MESSY_FILES) {
    const r = accepted(text);
    assert.strictEqual(r.changed, r.warnings.length > 0, text);
  }
});

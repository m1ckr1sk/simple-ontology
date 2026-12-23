'use strict';

// Task 3 tester: tries to break the open-time warnings (repeats, trimmed
// labels, unknown fields) and findMissingTargets / canSave.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { parseOntology, serializeOntology, findMissingTargets, canSave } = require(path.join(ROOT, 'model.js'));
const { CONTEXT, withContext, asFile, ctxText, randomDocs, ref } = require('./helpers.js');

const ORDER = ['context-replaced', 'id-rewritten', 'reference-rewritten', 'labels-trimmed', 'repeats-removed', 'unknown-fields'];

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}

// Sets keys as own enumerable properties, so "__proto__" is a real key.
function withKeys(obj, pairs) {
  for (const [k, v] of pairs) Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
  return obj;
}

function accepted(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.strictEqual(r.changed, r.warnings.length > 0, 'changed must equal warnings.length > 0');
  const codes = r.warnings.map((w) => w.code);
  assert.deepStrictEqual(codes, ORDER.filter((c) => codes.includes(c)), 'fixed order, one per kind');
  for (const w of r.warnings) {
    assert.ok(Number.isInteger(w.count) && w.count > 0, w.code);
    if (w.code === 'unknown-fields') assert.strictEqual(w.count, w.fields.length);
  }
  return r;
}

function open(nodes) { return accepted(JSON.stringify(asFile(nodes))); }
function raw(nodes, top) { return accepted(JSON.stringify(Object.assign(withContext(nodes), top || {}))); }
function warn(r, code) { return r.warnings.find((w) => w.code === code); }
function rawNode(name, conns, extra) {
  return Object.assign({ '@id': ref(name), name, description: '', connections: conns }, extra);
}

// Saving then reopening must give no warnings and the same doc.
function assertStable(doc, why) {
  const out = serializeOntology(doc);
  const again = parseOntology(out);
  assert.strictEqual(again.ok, true, why);
  assert.deepStrictEqual(again.warnings, [], why);
  assert.strictEqual(again.changed, false, why);
  assert.deepStrictEqual(again.doc, doc, why);
  assert.strictEqual(serializeOntology(again.doc), out, why);
}

/* ------------------------------------------------------------ repeats */

test('tester: references encoded differently but meaning the same name are repeats', () => {
  const r = raw([
    rawNode('Living thing', []),
    rawNode('A', [
      { to: '#Living%20thing', label: 'is a' },
      { to: '#Living thing', label: 'is a' },
      { to: '#%4Civing%20thing', label: 'is a' },
      { to: '#Living%20thing', label: ' is a ' }
    ]),
    rawNode('Caf\u00e9', [
      { to: '#Caf%C3%A9', label: 'x' },
      { to: '#Caf%c3%a9', label: 'x' },
      { to: '#Caf\u00e9', label: 'x' }
    ])
  ]);
  assert.deepStrictEqual(r.doc.nodes[1].connections, [{ to: 'Living thing', label: 'is a' }]);
  assert.deepStrictEqual(r.doc.nodes[2].connections, [{ to: 'Caf\u00e9', label: 'x' }]);
  assert.strictEqual(warn(r, 'repeats-removed').count, 5);
  // Only kept connections count for rewritten references and trimmed labels.
  assert.strictEqual(warn(r, 'reference-rewritten'), undefined);
  assert.strictEqual(warn(r, 'labels-trimmed'), undefined);
  assertStable(r.doc);
});

test('tester: when the first copy is the odd one, it is the one counted as rewritten/trimmed', () => {
  const r = raw([rawNode('Living thing', [
    { to: '#Living thing', label: '  is a' },
    { to: '#Living%20thing', label: 'is a' }
  ])]);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'Living thing', label: 'is a' }]);
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]),
    [['reference-rewritten', 1], ['labels-trimmed', 1], ['repeats-removed', 1]]);
});

test('tester: NFC and NFD references are different targets, not repeats', () => {
  const r = raw([rawNode('Caf\u00e9', [{ to: ref('Caf\u00e9') }, { to: ref('Cafe\u0301') }])]);
  assert.strictEqual(r.doc.nodes[0].connections.length, 2);
  assert.deepStrictEqual(r.warnings, []);
});

test('tester: labels differing only by case, inner spaces or NFC form are not repeats', () => {
  const r = open([node('A', { connections: [
    { to: 'A', label: 'is a' }, { to: 'A', label: 'Is A' }, { to: 'A', label: 'IS A' },
    { to: 'A', label: 'is  a' }, { to: 'A', label: 'caf\u00e9' }, { to: 'A', label: 'cafe\u0301' }
  ] })]);
  assert.strictEqual(r.doc.nodes[0].connections.length, 6);
  assert.deepStrictEqual(r.warnings, []);
});

test('tester: trimmed labels make repeats; "", missing and space-only are all the same blank label', () => {
  const r = open([node('A', { connections: [
    { to: 'A' }, { to: 'A', label: '' }, { to: 'A', label: '   ' }, { to: 'A', label: '\t\n' },
    { to: 'A', label: 'x' }, { to: 'A', label: ' x' }, { to: 'A', label: 'x\u3000' }
  ] })]);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'A', label: '' }, { to: 'A', label: 'x' }]);
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['repeats-removed', 5]]);
});

test('tester: a repeated self-loop keeps one copy; a single self-loop has no warning', () => {
  const one = open([node('Person', { connections: [{ to: 'Person', label: 'knows' }] })]);
  assert.deepStrictEqual(one.warnings, []);
  assert.strictEqual(one.changed, false);
  const r = open([node('Person', { connections: [
    { to: 'Person', label: 'knows' }, { to: 'Person', label: 'knows' }, { to: 'Person', label: 'knows ' }
  ] })]);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'Person', label: 'knows' }]);
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['repeats-removed', 2]]);
  assert.ok(warn(r, 'repeats-removed').message.startsWith('2 connections were exact repeats'));
});

test('tester: a loop A->B->A in both directions is not a repeat', () => {
  const r = open([
    node('A', { connections: [{ to: 'B', label: 'x' }] }),
    node('B', { connections: [{ to: 'A', label: 'x' }] })
  ]);
  assert.deepStrictEqual(r.warnings, []);
});

test('tester: a repeat to a missing target is removed and the target listed once', () => {
  const r = open([node('A', { connections: [
    { to: 'Gone', label: 'x' }, { to: 'Gone', label: 'x ' }, { to: 'Gone' }, { to: 'Gone', label: '' }
  ] })]);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'Gone', label: 'x' }, { to: 'Gone', label: '' }]);
  assert.strictEqual(warn(r, 'repeats-removed').count, 2);
  assert.deepStrictEqual(findMissingTargets(r.doc).map((m) => [m.connectionIndex, m.label]), [[0, 'x'], [1, '']]);
});

test('tester: large repeat counts are exact and fast', () => {
  const conns = [];
  for (let i = 0; i < 20000; i++) conns.push({ to: 'A', label: i % 2 ? 'x' : ' x ' });
  const t = Date.now();
  const r = open([node('A', { connections: conns })]);
  assert.ok(Date.now() - t < 2000);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'A', label: 'x' }]);
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['labels-trimmed', 1], ['repeats-removed', 19999]]);
  assert.strictEqual(warn(r, 'repeats-removed').message,
    '19999 connections were exact repeats of others (same nodes and label), so only one copy of each was kept.');
});

/* ------------------------------------------------------- unknown fields */

function unknownOf(text) {
  const r = accepted(text);
  const w = warn(r, 'unknown-fields');
  assert.ok(w, 'expected an unknown-fields warning');
  assert.deepStrictEqual(Object.keys(w), ['code', 'message', 'count', 'fields']);
  return { r, w };
}

test('tester: awkward keys at every level are named, and the doc is unaffected', () => {
  const longKey = 'L'.repeat(100000);
  const keys = ['__proto__', 'constructor', 'hasOwnProperty', '', longKey, 'q"uote\'s', 'line\nbreak\r\n', 'bi\u202Edi\u2067x', '@', '<script>alert(1)</script>'];
  const pairs = keys.map((k, i) => [k, i]);
  const conn = withKeys({ to: '#A', label: 'l' }, pairs);
  const n = withKeys({ '@id': '#A', name: 'A', description: '', connections: [conn] }, pairs);
  const top = withKeys({ '@context': CONTEXT, nodes: [n] }, pairs);
  const text = JSON.stringify(top);
  assert.ok(text.includes('"__proto__":0'), 'fixture must contain a real __proto__ key');
  const { r, w } = unknownOf(text);
  const expected = [].concat(
    keys.map((k) => ({ level: 'top', name: k })),
    keys.map((k) => ({ level: 'node', name: k })),
    keys.map((k) => ({ level: 'connection', name: k }))
  );
  assert.deepStrictEqual(w.fields, expected);
  assert.strictEqual(w.count, 30);
  assert.deepStrictEqual(r.doc, { nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: 'l' }] }] });
  assert.strictEqual(Object.getPrototypeOf(r.doc), Object.prototype);
  assert.strictEqual(({}).polluted, undefined);
  // Message: first five named, escaped, cut and stripped; the rest counted.
  assert.strictEqual(w.message,
    'This file has 30 fields this tool does not use: "__proto__" at the top level, "constructor" at the top level, ' +
    '"hasOwnProperty" at the top level, "" at the top level, "' + 'L'.repeat(40) + '\u2026" at the top level, and 25 more. ' +
    'Saving will remove them.');
  assert.ok(w.message.length < 400);
  assertStable(r.doc);
  const out = serializeOntology(r.doc);
  for (const k of ['__proto__', 'constructor', 'hasOwnProperty', 'quote', 'break', '<script>', '"@"', 'LLLL']) {
    assert.ok(!out.includes(k), k);
  }
});

test('tester: quote, line break, bidi and <script> keys are escaped in the message', () => {
  const { w } = unknownOf(JSON.stringify(Object.assign(withContext([]), {
    'q"uote': 1, 'line\nbreak': 2, 'bi\u202Edi\u2067x\u2069': 3, '@': 4, '<script>alert(1)</script>': 5
  })));
  assert.strictEqual(w.message,
    'This file has 5 fields this tool does not use: "q\\"uote" at the top level, "line\\nbreak" at the top level, ' +
    '"bidix" at the top level, "@" at the top level, "<script>alert(1)</script>" at the top level. Saving will remove them.');
  assert.ok(!/[\n\r\u202A-\u202E\u2066-\u2069]/.test(w.message));
});

test('tester: a long key is cut at 40 code points, not UTF-16 units', () => {
  const key = '\u{1F415}'.repeat(45);
  const { w } = unknownOf(JSON.stringify(Object.assign(withContext([]), { [key]: 1 })));
  assert.strictEqual(w.message,
    'This file has 1 field this tool does not use: "' + '\u{1F415}'.repeat(40) + '\u2026" at the top level. Saving will remove it.');
  assert.deepStrictEqual(w.fields, [{ level: 'top', name: key }]);
});

test('tester: unknown values nested very deeply are not walked', () => {
  const depth = 5000;
  const deep = '{"a":'.repeat(depth) + '{"@type":1,"name":"x"}' + '}'.repeat(depth);
  const deepArr = '['.repeat(depth) + '{"weight":1}' + ']'.repeat(depth);
  const text = ctxText('{"extra":' + deep + ',"nodes":[{"@id":"#A","name":"A","description":"","colour":' + deepArr +
    ',"connections":[{"to":"#A","weight":' + deep + '}]}]}');
  const t = Date.now();
  const { r, w } = unknownOf(text);
  assert.ok(Date.now() - t < 2000);
  assert.deepStrictEqual(w.fields, [
    { level: 'top', name: 'extra' }, { level: 'node', name: 'colour' }, { level: 'connection', name: 'weight' }
  ]);
  assert.deepStrictEqual(r.doc, { nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: '' }] }] });
});

test('tester: exactly 5 fields lists all five; 6 lists five and "and 1 more"', () => {
  const mk = (n) => {
    const extra = {};
    for (let i = 1; i <= n; i++) extra['f' + i] = i;
    return JSON.stringify(withContext([rawNode('A', [], extra)]));
  };
  const { w: w5 } = unknownOf(mk(5));
  assert.strictEqual(w5.message, 'This file has 5 fields this tool does not use: "f1" on nodes, "f2" on nodes, "f3" on nodes, ' +
    '"f4" on nodes, "f5" on nodes. Saving will remove them.');
  const { w: w6 } = unknownOf(mk(6));
  assert.strictEqual(w6.message, 'This file has 6 fields this tool does not use: "f1" on nodes, "f2" on nodes, "f3" on nodes, ' +
    '"f4" on nodes, "f5" on nodes, and 1 more. Saving will remove them.');
  assert.deepStrictEqual(w6.fields, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'].map((name) => ({ level: 'node', name })));
  const { w: w1 } = unknownOf(JSON.stringify(withContext([rawNode('A', [{ to: '#A', weight: 1 }])])));
  assert.strictEqual(w1.message, 'This file has 1 field this tool does not use: "weight" on connections. Saving will remove it.');
});

test('tester: the same unknown field on 500 nodes and 1,000 connections is listed once', () => {
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push(rawNode('N' + i, [{ to: ref('N' + ((i + 1) % 500)), weight: i }, { to: ref('N' + ((i * 7 + 3) % 500)), label: 'p', weight: 0 }], { colour: 'red', x: i, y: i }));
  }
  const { w } = unknownOf(JSON.stringify(withContext(nodes)));
  assert.deepStrictEqual(w.fields, [
    { level: 'node', name: 'colour' }, { level: 'node', name: 'x' }, { level: 'node', name: 'y' }, { level: 'connection', name: 'weight' }
  ]);
  assert.strictEqual(w.count, 4);
});

test('tester: field paths from different levels never merge (a top-level key spelled like a node path)', () => {
  // A top-level key literally named "nodes[].colour" and a node key "colour"
  // are two different fields; both must be named and counted.
  const r = raw([rawNode('A', [{ to: '#A', weight: 1 }], { colour: 'red', 'connections[].weight': 2 })],
    { 'nodes[].colour': 1 });
  const w = warn(r, 'unknown-fields');
  assert.ok(w);
  assert.strictEqual(w.count, 4, 'fields: ' + JSON.stringify(w.fields) + ' message: ' + w.message);
  assert.ok(w.message.includes('"colour" on nodes'), w.message);
  assert.ok(w.message.includes('"weight" on connections'), w.message);
  assert.deepStrictEqual(w.fields, [
    { level: 'top', name: 'nodes[].colour' }, { level: 'node', name: 'colour' },
    { level: 'node', name: 'connections[].weight' }, { level: 'connection', name: 'weight' }
  ]);
});

test('tester: "@id" on a node is known, but "@id" at the top level or on a connection is not; "@context" on a node is not', () => {
  const r = raw([rawNode('A', [{ '@id': '_:c', to: '#A' }], { '@context': {} })], { '@id': 'x', '@type': 'y' });
  assert.deepStrictEqual(warn(r, 'unknown-fields').fields, [
    { level: 'top', name: '@id' }, { level: 'top', name: '@type' },
    { level: 'node', name: '@context' }, { level: 'connection', name: '@id' }
  ]);
});

test('tester: field names inside a non-standard @context and the context itself are never named', () => {
  const r = raw([rawNode('A', [])]);
  assert.deepStrictEqual(r.warnings, []);
  const r2 = accepted(JSON.stringify({ '@context': { colour: 'x', '@type': 'y' }, nodes: [] }));
  assert.deepStrictEqual(r2.warnings.map((w) => w.code), ['context-replaced']);
});

/* --------------------------------------------------- missing targets */

test('tester: targets differing by case, spaces or NFC, a blank "#", and many to one missing name', () => {
  const conns = [{ to: '#bob' }, { to: '#%20Bob' }, { to: '#Bob%20' }, { to: '#Ren%C3%A9e', label: 'nfd?' }, { to: '#', label: 'blank' }, { to: '#%09' }];
  for (let i = 0; i < 300; i++) conns.push({ to: '#Ghost', label: 'l' + i });
  const r = raw([rawNode('Bob', []), rawNode('Rene\u0301e', []), rawNode('X', conns)]);
  const m = findMissingTargets(r.doc);
  assert.strictEqual(m.length, 306);
  assert.deepStrictEqual(m.slice(0, 6).map((x) => [x.connectionIndex, x.to, x.label, x.canCreate]), [
    [0, 'bob', '', false], [1, ' Bob', '', false], [2, 'Bob ', '', false],
    [3, 'Ren\u00e9e', 'nfd?', false], [4, '', 'blank', false], [5, '\t', '', false]
  ]);
  for (let i = 0; i < 300; i++) {
    assert.deepStrictEqual(m[6 + i], { nodeIndex: 2, nodeName: 'X', connectionIndex: 6 + i, to: 'Ghost', label: 'l' + i, canCreate: true });
  }
  assert.strictEqual(canSave(r.doc), false);
  assert.deepStrictEqual(r.warnings, []);
});

test('tester: a doc built in code with an unencodable or odd "to" never throws, and cannot be created', () => {
  const doc = { nodes: [{ name: 'A', description: '', connections: [
    { to: '\uD800', label: '' }, { to: 'x\uDC00y', label: 'l' }, { to: '\u00a0', label: '' }, { to: 'a', label: '' }
  ] }] };
  let m;
  assert.doesNotThrow(() => { m = findMissingTargets(doc); });
  assert.deepStrictEqual(m.map((x) => [x.to, x.canCreate]), [['\uD800', false], ['x\uDC00y', false], ['\u00a0', false], ['a', false]]);
  assert.doesNotThrow(() => canSave(doc));
  assert.strictEqual(canSave(doc), false);
});

test('tester: nodes named __proto__, constructor, toString are real targets; similar missing names can be created', () => {
  const r = open([
    node('__proto__', { connections: [{ to: 'constructor' }, { to: 'toString' }, { to: '__PROTO__' }, { to: 'hasOwnProperty' }] }),
    node('constructor', { connections: [{ to: '__proto__' }] }),
    node('toString')
  ]);
  assert.deepStrictEqual(findMissingTargets(r.doc).map((x) => [x.to, x.canCreate]), [['__PROTO__', false], ['hasOwnProperty', true]]);
  assertStable(r.doc);
});

test('tester: findMissingTargets does not change the doc and gives fresh results', () => {
  const r = open([node('A', { connections: [{ to: 'B', label: 'x' }] })]);
  const before = JSON.stringify(r.doc);
  const m1 = findMissingTargets(r.doc);
  m1[0].to = 'changed';
  assert.strictEqual(JSON.stringify(r.doc), before);
  assert.strictEqual(findMissingTargets(r.doc)[0].to, 'B');
});

/* ------------------------------------------------------- AC 7, model half */

test('tester AC 7: a missing target opens, is listed, blocks saving; removing it or adding the node unblocks a copy only', () => {
  const text = JSON.stringify(asFile([
    node('Dog', { connections: [{ to: 'Animal', label: 'is a' }] }),
    node('Person', { connections: [{ to: 'Dog', label: 'owns' }] })
  ]));
  const r = accepted(text);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(findMissingTargets(r.doc),
    [{ nodeIndex: 0, nodeName: 'Dog', connectionIndex: 0, to: 'Animal', label: 'is a', canCreate: true }]);
  assert.strictEqual(canSave(r.doc), false);
  const snapshot = JSON.stringify(r.doc);

  const removed = { nodes: r.doc.nodes.map((n, i) => i === 0 ? Object.assign({}, n, { connections: [] }) : n) };
  assert.strictEqual(canSave(removed), true);

  const added = { nodes: r.doc.nodes.concat([{ name: 'Animal', description: '', connections: [] }]) };
  assert.strictEqual(canSave(added), true);
  assertStable(added);

  // Adding a node whose name differs only by case does not settle it.
  const wrongCase = { nodes: r.doc.nodes.concat([{ name: 'animal', description: '', connections: [] }]) };
  assert.strictEqual(canSave(wrongCase), false);

  assert.strictEqual(canSave(r.doc), false);
  assert.strictEqual(JSON.stringify(r.doc), snapshot);
});

/* --------------------------------------------------------- invariants */

// Writes a doc as file data with faults: extra fields, repeats, padded labels
// and non-standard references. Returns the JSON text.
function faulty(doc, seed) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const nodes = doc.nodes.map((n) => {
    const out = { '@id': ref(n.name), name: n.name, description: n.description, connections: [] };
    for (const c of n.connections) {
      const conn = { to: rnd() < 0.3 ? odd(c.to) : ref(c.to) };
      if (c.label !== '' || rnd() < 0.3) conn.label = rnd() < 0.3 ? '  ' + c.label + ' ' : c.label;
      if (rnd() < 0.2) conn.weight = 1;
      out.connections.push(conn);
      if (rnd() < 0.2) out.connections.push({ to: ref(c.to), label: c.label + (rnd() < 0.5 ? ' ' : '') });
    }
    if (rnd() < 0.2) out.colour = { deep: { deeper: [1, 2] } };
    if (rnd() < 0.1) out['@type'] = 'x';
    return out;
  });
  const top = { '@context': CONTEXT, nodes };
  if (rnd() < 0.2) top.version = 2;
  return JSON.stringify(top);
}

// A non-standard but valid reference to the same name.
function odd(name) {
  return '#' + Array.from(name).map((ch) => {
    const enc = encodeURIComponent(ch);
    return enc === ch && /[A-Za-z0-9]/.test(ch) ? '%' + ch.charCodeAt(0).toString(16) : (enc !== ch ? enc.toLowerCase() : ch);
  }).join('');
}

test('tester: changed === warnings.length > 0, and save-then-reopen is clean, over seeded random docs with faults', () => {
  const docs = randomDocs();
  let withWarnings = 0;
  let without = 0;
  docs.forEach((doc, k) => {
    const clean = accepted(serializeOntology(doc));
    assert.deepStrictEqual(clean.warnings, [], 'doc ' + k);
    assert.deepStrictEqual(clean.doc, doc, 'doc ' + k);

    const r = accepted(faulty(doc, k + 1));
    if (r.warnings.length) withWarnings++; else without++;
    // Faults never lose or add a distinct connection.
    assert.deepStrictEqual(r.doc, doc, 'doc ' + k);
    assertStable(r.doc, 'doc ' + k);
  });
  assert.ok(withWarnings > 20 && without > 5, withWarnings + ' / ' + without);
});

test('tester AC 3: unknown fields never appear in saved output (random docs)', () => {
  randomDocs().forEach((doc, k) => {
    const r = accepted(faulty(doc, 1000 + k));
    const j = JSON.parse(serializeOntology(r.doc));
    assert.deepStrictEqual(Object.keys(j), ['@context', 'nodes']);
    assert.deepStrictEqual(j['@context'], CONTEXT);
    for (const n of j.nodes) {
      assert.deepStrictEqual(Object.keys(n), ['@id', 'name', 'description', 'connections']);
      for (const c of n.connections) {
        assert.ok(['to', 'label'].includes(Object.keys(c)[0]) && Object.keys(c).every((x) => x === 'to' || x === 'label'));
      }
    }
  });
});

test('tester: serializeOntology does not refuse a doc with missing targets, and parse does not report them', () => {
  const doc = { nodes: [{ name: 'A', description: '', connections: [{ to: 'Gone', label: 'x' }] }] };
  let out;
  assert.doesNotThrow(() => { out = serializeOntology(doc); });
  const r = accepted(out);
  assert.deepStrictEqual(Object.keys(r).sort(), ['changed', 'doc', 'ok', 'warnings']);
  assert.deepStrictEqual(r.doc, doc);
});

/* -------------------------------------------------------------- speed */

test('tester: warnings and findMissingTargets are quick on 500 nodes and 1,000 connections with every fault', () => {
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push({
      '@id': i % 5 ? ref('Node ' + i) : '#wrong',
      name: 'Node ' + i, description: 'D'.repeat(200), colour: i,
      connections: [
        { to: '#Node ' + ((i + 1) % 500), label: ' is a ', w: 1 },
        { to: ref(i % 10 ? 'Node ' + ((i * 7) % 500) : 'Missing ' + i), label: 'part of' },
        { to: '#Node ' + ((i + 1) % 500), label: 'is a' }
      ]
    });
  }
  const text = JSON.stringify({ '@context': Object.assign({}, CONTEXT, { x: 1 }), extra: 1, nodes });
  const t = process.hrtime.bigint();
  const r = accepted(text);
  const m = findMissingTargets(r.doc);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 500, ms + ' ms');
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [
    ['context-replaced', 1], ['id-rewritten', 100], ['reference-rewritten', 500], ['labels-trimmed', 500],
    ['repeats-removed', 500], ['unknown-fields', 3]
  ]);
  assert.strictEqual(m.length, 50);
  assert.strictEqual(r.doc.nodes.reduce((a, n) => a + n.connections.length, 0), 1000);
});

/* ------------------------------------ fix round 1: fields as { level, name } */

test('tester r1: the same name at all three levels is listed once per level, and the message names each', () => {
  const r = raw([
    rawNode('A', [{ to: '#A', x: 1 }, { to: '#A', label: 'l', x: 2 }], { x: 1 }),
    rawNode('B', [{ to: '#A', x: 3 }], { x: 2 })
  ], { x: 0 });
  const w = warn(r, 'unknown-fields');
  assert.deepStrictEqual(w.fields, [
    { level: 'top', name: 'x' }, { level: 'node', name: 'x' }, { level: 'connection', name: 'x' }
  ]);
  assert.strictEqual(w.count, 3);
  assert.strictEqual(w.message, 'This file has 3 fields this tool does not use: "x" at the top level, "x" on nodes, ' +
    '"x" on connections. Saving will remove them.');
});

test('tester r1: every fields entry is a plain object with exactly level and name; names are raw, not cut or stripped', () => {
  const longKey = 'k'.repeat(60);
  const bidi = 'a\u202Eb';
  const text = ctxText('{"__proto__":1,"' + longKey + '":1,"nodes":[{"@id":"#A","name":"A","description":"",' +
    '"__proto__":{"level":"top"},"a\\u0000b":1,"' + bidi + '":1,"connections":[{"to":"#A","__proto__":null,"constructor":1}]}]}');
  const { w } = unknownOf(text);
  assert.deepStrictEqual(w.fields, [
    { level: 'top', name: '__proto__' }, { level: 'top', name: longKey },
    { level: 'node', name: '__proto__' }, { level: 'node', name: 'a\u0000b' }, { level: 'node', name: bidi },
    { level: 'connection', name: '__proto__' }, { level: 'connection', name: 'constructor' }
  ]);
  for (const f of w.fields) {
    assert.strictEqual(Object.getPrototypeOf(f), Object.prototype);
    assert.deepStrictEqual(Object.keys(f), ['level', 'name']);
    assert.ok(['top', 'node', 'connection'].includes(f.level));
    assert.strictEqual(typeof f.name, 'string');
  }
  // The NUL inside a name does not let a key at one level pose as another.
  assert.strictEqual(w.count, 7);
  // The warning survives a JSON round trip unchanged (no prototype tricks).
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w)), w);
  assert.strictEqual(({}).level, undefined);
});

test('tester r1: names that look like the internal key separator stay apart', () => {
  // collectUnknown keys by level + "\u0000" + name; a top-level name that
  // spells "node\u0000x" must not merge with a node-level "x".
  const text = ctxText('{"node\\u0000x":1,"connection\\u0000y":1,"nodes":[{"@id":"#A","name":"A","description":"","x":1,' +
    '"connections":[{"to":"#A","y":1}]}]}');
  const { w } = unknownOf(text);
  assert.deepStrictEqual(w.fields, [
    { level: 'top', name: 'node\u0000x' }, { level: 'top', name: 'connection\u0000y' },
    { level: 'node', name: 'x' }, { level: 'connection', name: 'y' }
  ]);
});

test('tester r1: each parse gives its own fields array; changing one does not affect the next', () => {
  const text = JSON.stringify(Object.assign(withContext([rawNode('A', [], { colour: 1 })]), { v: 1 }));
  const a = warn(accepted(text), 'unknown-fields');
  a.fields[0].name = 'changed';
  a.fields.push({ level: 'top', name: 'extra' });
  const b = warn(accepted(text), 'unknown-fields');
  assert.deepStrictEqual(b.fields, [{ level: 'top', name: 'v' }, { level: 'node', name: 'colour' }]);
  assert.strictEqual(b.count, 2);
});

'use strict';

// Model tests. Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { parseOntology, serializeOntology, nameKey, cleanLabel, _findJsonErrorLine } = require('../model.js');
const { CONTEXT, CONTEXT_LINES, withContext, asFile, ctxText } = require('./helpers.js');

const ROOT = path.join(__dirname, '..');
const ANIMALS = path.join(ROOT, 'animals.json');

function load(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r.doc;
}

function roundTrip(text) {
  return serializeOntology(load(text));
}

test('model runs in Node with no browser objects', () => {
  assert.strictEqual(typeof window, 'undefined');
  assert.strictEqual(typeof document, 'undefined');
  assert.strictEqual(typeof parseOntology, 'function');
  assert.strictEqual(typeof serializeOntology, 'function');
});

test('animals.json matches the example in the spec', () => {
  const spec = fs.readFileSync(path.join(ROOT, 'simple-ontology-specification.md'), 'utf8')
    .replace(/\r\n/g, '\n');
  const m = /```json\n([\s\S]*?)```/.exec(spec);
  assert.ok(m, 'spec has a json example');
  assert.ok(fs.readFileSync(ANIMALS).equals(Buffer.from(m[1], 'utf8')));
});

test('animals.json round trip is byte-identical (AC 2, model half)', () => {
  const input = fs.readFileSync(ANIMALS);
  const output = Buffer.from(roundTrip(input.toString('utf8')), 'utf8');
  assert.ok(output.equals(input), 'output bytes differ from animals.json');
});

test('animals.json has LF endings, one final newline and no BOM', () => {
  const buf = fs.readFileSync(ANIMALS);
  assert.ok(!buf.includes(0x0d), 'contains CR');
  assert.notDeepStrictEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.strictEqual(buf[buf.length - 1], 0x0a);
  assert.notStrictEqual(buf[buf.length - 2], 0x0a);
});

test('node and connection order are kept', () => {
  const doc = load(fs.readFileSync(ANIMALS, 'utf8'));
  assert.deepStrictEqual(doc.nodes.map(n => n.name), ['Living thing', 'Animal', 'Dog', 'Person']);
  assert.deepStrictEqual(doc.nodes[3].connections, [
    { to: 'Animal', label: 'is a' },
    { to: 'Dog', label: 'owns' }
  ]);

  const reordered = {
    nodes: [
      { name: 'Z', description: '', connections: [
        { to: 'B', label: '2' }, { to: 'A', label: '1' }, { to: 'Z', label: '0' }
      ] },
      { name: 'B', description: '', connections: [] },
      { name: 'A', description: '', connections: [] }
    ]
  };
  const back = load(serializeOntology(reordered));
  assert.deepStrictEqual(back, reordered);
});

test('"label": "" reads as no label and is written without label', () => {
  const text = ctxText('{"nodes":[{"@id":"#A","name":"A","description":"","connections":[{"to":"#A","label":""}]}]}');
  const doc = load(text);
  assert.strictEqual(doc.nodes[0].connections[0].label, '');
  const out = serializeOntology(doc);
  // The context defines the term "label"; the nodes part must not use it.
  assert.ok(out.startsWith('{\n' + CONTEXT_LINES), out);
  assert.ok(!out.slice(CONTEXT_LINES.length + 2).includes('label'), out);
  assert.ok(out.includes('"connections": [{ "to": "#A" }]'), out);
});

test('missing label reads as empty string', () => {
  const doc = load(ctxText('{"nodes":[{"@id":"#A","name":"A","description":"","connections":[{"to":"#A"}]}]}'));
  assert.strictEqual(doc.nodes[0].connections[0].label, '');
});

const tricky = {
  nodes: [
    { name: 'Empty', description: '', connections: [] },
    { name: 'Multi', description: 'Line one\nLine two\n\nLine four', connections: [{ to: 'Empty', label: 'is a' }] },
    { name: 'Café ünïcödé 日本語 🐕', description: 'Emoji 🦊🧬 and accents é', connections: [
      { to: 'Multi', label: 'größer als' },
      { to: 'Empty', label: '' }
    ] },
    { name: 'Quote "and" back\\slash', description: 'Tab\there "q" \\ / </script>', connections: [
      { to: 'Quote "and" back\\slash', label: 'knows' },
      { to: 'Café ünïcödé 日本語 🐕', label: 'say "hi"' },
      { to: 'Empty', label: '' }
    ] }
  ]
};

test('write, read, write gives the same text for tricky content', () => {
  const first = serializeOntology(tricky);
  const second = serializeOntology(load(first));
  assert.strictEqual(second, first);
  assert.deepStrictEqual(load(first), tricky);
});

test('non-ASCII characters are written as-is, not escaped', () => {
  const out = serializeOntology(tricky);
  assert.ok(out.includes('Café ünïcödé 日本語 🐕'));
  assert.ok(!/\\u[0-9a-fA-F]{4}/.test(out));
});

test('JSON.parse of the output deep-equals the expected plain object', () => {
  const expected = asFile([
      { name: 'Empty', description: '', connections: [] },
      { name: 'Multi', description: 'Line one\nLine two\n\nLine four', connections: [{ to: 'Empty', label: 'is a' }] },
      { name: 'Café ünïcödé 日本語 🐕', description: 'Emoji 🦊🧬 and accents é', connections: [
        { to: 'Multi', label: 'größer als' },
        { to: 'Empty' }
      ] },
      { name: 'Quote "and" back\\slash', description: 'Tab\there "q" \\ / </script>', connections: [
        { to: 'Quote "and" back\\slash', label: 'knows' },
        { to: 'Café ünïcödé 日本語 🐕', label: 'say "hi"' },
        { to: 'Empty' }
      ] }
  ]);
  assert.strictEqual(expected.nodes[3]['@id'], '#Quote%20%22and%22%20back%5Cslash');
  assert.strictEqual(expected.nodes[2].connections[0].to, '#Multi');
  assert.deepStrictEqual(JSON.parse(serializeOntology(tricky)), expected);
});

test('output has no CR, exactly one final LF and no BOM', () => {
  for (const doc of [tricky, { nodes: [] }, load(fs.readFileSync(ANIMALS, 'utf8'))]) {
    const out = serializeOntology(doc);
    assert.ok(!out.includes('\r'));
    assert.ok(out.endsWith('\n'));
    assert.ok(!out.endsWith('\n\n'));
    assert.notStrictEqual(out.charCodeAt(0), 0xfeff);
  }
});

test('connection layout: none, one inline, two or more on their own lines', () => {
  const out = serializeOntology(tricky);
  assert.ok(out.includes('      "connections": []\n'));
  assert.ok(out.includes('      "connections": [{ "to": "#Empty", "label": "is a" }]\n'));
  assert.ok(out.includes(
    '      "connections": [\n' +
    '        { "to": "#Multi", "label": "größer als" },\n' +
    '        { "to": "#Empty" }\n' +
    '      ]\n'));
});

test('empty ontology output is exact', () => {
  const empty = '{\n' + CONTEXT_LINES + '  "nodes": []\n}\n';
  assert.strictEqual(serializeOntology({ nodes: [] }), empty);
  assert.strictEqual(roundTrip(ctxText('{"nodes":[]}')), empty);
});

test('a leading BOM is stripped when reading', () => {
  const text = fs.readFileSync(ANIMALS, 'utf8');
  assert.strictEqual(roundTrip('\uFEFF' + text), text);
});

test('non-canonical files keep their content but not their exact bytes', () => {
  const messy = ctxText('{"nodes":[{"connections":[{"label":"is a","to":"#B"}],"description":"d","name":"A","@id":"#A"},' +
    '{"name":"B","@id":"#B","description":"","connections":[]}]}\r\n');
  const out = roundTrip(messy);
  assert.notStrictEqual(out, messy);
  assert.deepStrictEqual(JSON.parse(out), JSON.parse(messy));
  // Re-writing the canonical output is stable.
  assert.strictEqual(roundTrip(out), out);
});

test('invalid JSON returns ok: false and does not throw', () => {
  const bad = ['', '{', '{"nodes": [}', 'not json', '{\n  "nodes": [\n    {,\n  ]\n}'];
  for (const text of bad) {
    let r;
    assert.doesNotThrow(() => { r = parseOntology(text); });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(typeof r.error.message, 'string');
    assert.ok(r.error.message.length > 0);
  }
});

test('top level not an object, or nodes not a list, returns ok: false', () => {
  for (const text of ['[]', 'null', '42', '"x"', '{}', ctxText('{}'), ctxText('{"nodes": {}}'), ctxText('{"nodes": null}')]) {
    let r;
    assert.doesNotThrow(() => { r = parseOntology(text); });
    assert.strictEqual(r.ok, false, text);
  }
  assert.strictEqual(parseOntology(undefined).ok, false);
});

test('successful parse result has the agreed shape', () => {
  const r = parseOntology(fs.readFileSync(ANIMALS, 'utf8'));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
});

// ---------------------------------------------------------------- Task 2: refusals

// Builds file text from a list of nodes (any values), for refusal tests.
// Adds the context, each node's @id and references in `to` (see helpers.js).
function fileWith(nodes) {
  return JSON.stringify(asFile(nodes));
}

function refuse(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, false, 'expected a refusal');
  assert.strictEqual(r.doc, undefined, 'a refusal returns no doc');
  assert.strictEqual(typeof r.error.message, 'string');
  return r.error;
}

// Checks the error fields; any field not given must be absent.
function assertError(e, expected) {
  for (const k of ['code', 'line', 'nodeIndex', 'nodeName', 'field', 'connectionIndex', 'otherNodeIndex']) {
    if (k in expected) assert.strictEqual(e[k], expected[k], k);
    else assert.ok(!(k in e), k + ' should be absent, got ' + JSON.stringify(e[k]));
  }
}

const ok = (name, extra) => Object.assign({ name, description: '', connections: [] }, extra);

test('T2: input that is not text is refused', () => {
  for (const v of [undefined, null, 42, {}, Buffer.from('{}')]) {
    const e = refuse(v);
    assertError(e, { code: 'not-text' });
    assert.strictEqual(e.message, 'This file could not be read as text.');
  }
});

test('T2: empty or whitespace-only text is refused as empty', () => {
  for (const t of ['', '   \n\t\r\n', '\uFEFF', '\uFEFF  \n']) {
    const e = refuse(t);
    assertError(e, { code: 'invalid-json' });
    assert.strictEqual(e.message, 'This file is empty, so it can\'t be opened.');
  }
});

test('T2: invalid JSON is refused with its line, in our own words', () => {
  const text = '{\n  "nodes": [\n    { "name": "Secret word", },\n  ]\n}\n';
  const e = refuse(text);
  assertError(e, { code: 'invalid-json', line: 3 });
  assert.match(e.message, /not valid JSON/);
  assert.match(e.message, /line 3 or just before it/);
  assert.ok(!e.message.includes('Secret'), 'no file text in the message');
  assert.ok(!/position|Unexpected token/i.test(e.message), 'no parser wording');
});

test('T2: top level that is not an object is refused as not an ontology', () => {
  for (const t of ['[]', 'null', '42', '"x"', 'true']) {
    const e = refuse(t);
    assertError(e, { code: 'not-ontology' });
    assert.match(e.message, /not an ontology/);
  }
});

test('T2: missing nodes list is refused', () => {
  const e = refuse(ctxText('{"node": []}'));
  assertError(e, { code: 'missing-field', field: 'nodes' });
  assert.match(e.message, /no "nodes" list/);
});

test('T2: nodes that is not a list is refused (null counts as wrong type)', () => {
  for (const t of ['{"nodes": {}}', '{"nodes": null}', '{"nodes": "a"}']) {
    const e = refuse(ctxText(t));
    assertError(e, { code: 'wrong-type', field: 'nodes' });
    assert.match(e.message, /"nodes" in this file is not a list/);
  }
});

test('T2: a node that is not an object is refused', () => {
  for (const bad of [null, 'Dog', 3, []]) {
    const e = refuse(fileWith([ok('A'), ok('B'), bad]));
    assertError(e, { code: 'wrong-type', field: 'nodes[]', nodeIndex: 2 });
    assert.match(e.message, /^Node 3 is not written correctly/);
  }
});

test('T2: a missing name is refused', () => {
  const e = refuse(fileWith([ok('A'), ok('B'), { description: '', connections: [] }]));
  assertError(e, { code: 'missing-field', field: 'name', nodeIndex: 2 });
  assert.match(e.message, /^Node 3 has no "name"/);
});

test('T2: a name that is not text is refused (null counts as wrong type)', () => {
  for (const bad of [null, 7, true, ['Dog'], { a: 1 }]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok(bad)]));
    assertError(e, { code: 'wrong-type', field: 'name', nodeIndex: 2 });
    assert.match(e.message, /^Node 3 has a "name" that is not text/);
  }
});

test('T2: a blank name is refused', () => {
  for (const bad of ['', '   ', ' \t\n ', '\u00a0\u00a0']) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok(bad)]));
    assertError(e, { code: 'blank-name', field: 'name', nodeIndex: 2 });
    assert.match(e.message, /^Node 3 has a blank "name"/);
  }
});

test('T2: duplicate names are refused, ignoring case and surrounding spaces (AC 6, model side)', () => {
  for (const [first, later] of [['Dog', 'Dog'], ['Dog', ' dog '], ['Dog', 'DOG'], ['Dog', '\tdOg\n']]) {
    const e = refuse(fileWith([ok('A'), ok(first), ok('B'), ok(later)]));
    assertError(e, { code: 'duplicate-name', field: 'name', nodeIndex: 3, nodeName: later, otherNodeIndex: 1 });
    assert.ok(e.message.startsWith('Node 4 ("' + later + '") has the same name as node 2 ("' + first + '")'), e.message);
  }
});

test('T2: a duplicate points at the first earlier node with that name', () => {
  const e = refuse(fileWith([ok('dog'), ok('Cat'), ok('Dog ')]));
  assertError(e, { code: 'duplicate-name', field: 'name', nodeIndex: 2, nodeName: 'Dog ', otherNodeIndex: 0 });
});

test('T2: "__proto__", "constructor" and similar names are not flagged as duplicates', () => {
  const r = parseOntology(fileWith([ok('__proto__'), ok('constructor'), ok('toString'), ok('hasOwnProperty')]));
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepStrictEqual(r.doc.nodes.map(n => n.name), ['__proto__', 'constructor', 'toString', 'hasOwnProperty']);
  const e = refuse(fileWith([ok('__proto__'), ok('__PROTO__ ')]));
  assertError(e, { code: 'duplicate-name', field: 'name', nodeIndex: 1, nodeName: '__PROTO__ ', otherNodeIndex: 0 });
});

test('T2: a missing description is refused', () => {
  const e = refuse(fileWith([ok('A'), ok('B'), { name: 'Dog', connections: [] }]));
  assertError(e, { code: 'missing-field', field: 'description', nodeIndex: 2, nodeName: 'Dog' });
  assert.match(e.message, /^Node 3 \("Dog"\) has no "description"/);
});

test('T2: a description that is not text is refused (null counts as wrong type)', () => {
  for (const bad of [null, 1, [], {}]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { description: bad })]));
    assertError(e, { code: 'wrong-type', field: 'description', nodeIndex: 2, nodeName: 'Dog' });
    assert.match(e.message, /^Node 3 \("Dog"\) has a "description" that is not text/);
  }
});

test('T2: missing connections is refused', () => {
  const e = refuse(fileWith([ok('A'), ok('B'), { name: 'Dog', description: '' }]));
  assertError(e, { code: 'missing-field', field: 'connections', nodeIndex: 2, nodeName: 'Dog' });
  assert.match(e.message, /^Node 3 \("Dog"\) has no "connections" list/);
});

test('T2: connections that is not a list is refused (null counts as wrong type)', () => {
  for (const bad of [null, {}, 'Animal', 0]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { connections: bad })]));
    assertError(e, { code: 'wrong-type', field: 'connections', nodeIndex: 2, nodeName: 'Dog' });
    assert.match(e.message, /^Node 3 \("Dog"\) has "connections" that is not a list/);
  }
});

test('T2: a connection that is not an object is refused', () => {
  for (const bad of [null, 'Animal', [], 5]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { connections: [{ to: 'A' }, bad] })]));
    assertError(e, { code: 'wrong-type', field: 'connections[]', nodeIndex: 2, nodeName: 'Dog', connectionIndex: 1 });
    assert.match(e.message, /^Connection 2 of node 3 \("Dog"\) is not written correctly/);
  }
});

test('T2: a connection with no "to" is refused', () => {
  const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { connections: [{ to: 'A' }, { label: 'is a' }] })]));
  assertError(e, { code: 'missing-field', field: 'connections[].to', nodeIndex: 2, nodeName: 'Dog', connectionIndex: 1 });
  assert.match(e.message, /^Connection 2 of node 3 \("Dog"\) has no "to"/);
});

test('T2: a "to" that is not text is refused (null counts as wrong type)', () => {
  for (const bad of [null, 1, ['A'], {}]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { connections: [{ to: 'A' }, { to: bad }] })]));
    assertError(e, { code: 'wrong-type', field: 'connections[].to', nodeIndex: 2, nodeName: 'Dog', connectionIndex: 1 });
    assert.match(e.message, /^Connection 2 of node 3 \("Dog"\) has a "to" that is not text/);
  }
});

test('T2: a "to" of "#" is not refused (Task 3 lists it as a missing target); "" is not a reference', () => {
  const r = parseOntology(fileWith([ok('Dog', { connections: [{ to: '' }] })])); // asFile writes "#"
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: '', label: '' }]);
  const e = refuse(JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '' }] }])));
  assertError(e, { code: 'bad-reference', field: 'connections[].to', nodeIndex: 0, nodeName: 'Dog', connectionIndex: 0 });
});

test('T2: a label that is present but not text is refused, including null', () => {
  for (const bad of [null, 1, false, [], {}]) {
    const e = refuse(fileWith([ok('A'), ok('B'), ok('Dog', { connections: [{ to: 'A' }, { to: 'B', label: bad }] })]));
    assertError(e, { code: 'wrong-type', field: 'connections[].label', nodeIndex: 2, nodeName: 'Dog', connectionIndex: 1 });
    assert.match(e.message, /^Connection 2 of node 3 \("Dog"\) has a "label" that is not text/);
  }
});

test('T2: only the first problem is reported, in file order', () => {
  const e = refuse(fileWith([ok('A', { description: 1 }), { connections: 'x' }, ok('A')]));
  assertError(e, { code: 'wrong-type', field: 'description', nodeIndex: 0, nodeName: 'A' });
  // Within a node, the name is checked before a duplicate, which is checked before the description.
  const e2 = refuse(fileWith([ok('A'), { name: 'a', description: 1, connections: 1 }]));
  assertError(e2, { code: 'duplicate-name', field: 'name', nodeIndex: 1, nodeName: 'a', otherNodeIndex: 0 });
});

test('T2: a 10,000-character name is cut to 40 characters in the message, but kept in nodeName', () => {
  const long = 'x'.repeat(10000);
  const e = refuse(fileWith([ok(long, { description: 5 })]));
  assert.strictEqual(e.nodeName, long);
  assert.ok(e.message.includes('("' + 'x'.repeat(40) + '\u2026")'), e.message.slice(0, 120));
  assert.ok(e.message.length < 200, 'message is short');
});

test('T2: emoji are not split when a name is cut', () => {
  const name = '🐕'.repeat(50);
  const e = refuse(fileWith([ok(name, { description: 5 })]));
  assert.ok(e.message.includes('("' + '🐕'.repeat(40) + '\u2026")'), e.message);
  const short = '🐕'.repeat(40);
  const e2 = refuse(fileWith([ok(short, { description: 5 })]));
  assert.ok(e2.message.includes('("' + short + '")'), e2.message);
});

test('T2: a name that is not text is never shown in a message', () => {
  // A missing or blank name is refused before any message would show it; a non-text name is never shown.
  const e = refuse(fileWith([ok(['Dog'])]));
  assert.ok(!e.message.includes('Dog'));
  assert.ok(!('nodeName' in e));
});

test('T2: after a refusal, a doc already loaded is unchanged (AC 8, model side)', () => {
  const doc = load(fs.readFileSync(ANIMALS, 'utf8'));
  const before = JSON.stringify(doc);
  for (const t of ['{', fileWith([ok('Dog'), ok('dog')]), fileWith([{ name: 'x' }])]) refuse(t);
  assert.strictEqual(JSON.stringify(doc), before);
});

// ---------------------------------------------------------------- Task 2: build pass

test('T2/T3: labels are trimmed on read with a labels-trimmed warning; names and to are not trimmed', () => {
  const r = parseOntology(fileWith([
    ok(' Dog ', { connections: [{ to: ' Dog ', label: '  is a ' }, { to: 'Cat ', label: '   ' }] }),
    ok('Cat ')
  ]));
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(r.warnings, [{
    code: 'labels-trimmed',
    message: '2 labels had spaces at the start or end, which have been removed.',
    count: 2
  }]);
  assert.deepStrictEqual(r.doc.nodes[0], {
    name: ' Dog ', description: '', connections: [{ to: ' Dog ', label: 'is a' }, { to: 'Cat ', label: '' }]
  });
});

test('T2: "label": "" and a missing label are not a change', () => {
  const r = parseOntology(fileWith([ok('A', { connections: [{ to: 'A', label: '' }, { to: 'B' }, { to: 'A', label: 'x' }] }), ok('B')]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.warnings, []);
});

test('T2: the doc holds only data-model fields', () => {
  const r = parseOntology(fileWith([ok('A', { extra: 1, connections: [{ to: 'A', label: 'x', weight: 2 }] })]));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.doc, { nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: 'x' }] }] });
  assert.ok(!('@context' in r.doc) && !('@id' in r.doc.nodes[0]));
});

// ---------------------------------------------------------------- Task 2: helpers

test('T2: nameKey ignores case and surrounding spaces; blank gives ""', () => {
  assert.strictEqual(nameKey('Dog'), 'dog');
  assert.strictEqual(nameKey('  DoG \t'), 'dog');
  assert.strictEqual(nameKey('Living thing'), 'living thing');
  assert.strictEqual(nameKey(' \t '), '');
  assert.strictEqual(nameKey(''), '');
  assert.strictEqual(nameKey('\u00a0\u00a0\u00a0'), '');
  assert.strictEqual(nameKey('__proto__'), '__proto__');
});

test('T2: cleanLabel trims spaces at the start and end only', () => {
  assert.strictEqual(cleanLabel('  is a  '), 'is a');
  assert.strictEqual(cleanLabel(' \t '), '');
  assert.strictEqual(cleanLabel('\u00a0'), '');
  assert.strictEqual(cleanLabel('part  of'), 'part  of');
  assert.strictEqual(cleanLabel(''), '');
});

// ---------------------------------------------------------------- Task 2: invalid JSON line

const brokenJson = [
  ['trailing comma', '{\n  "nodes": [\n    1,\n  ]\n}\n', 4],
  ['trailing comma in object', '{\n  "nodes": [],\n}\n', 3],
  ['single quotes', "{\n  'nodes': []\n}\n", 2],
  ['missing comma', '{\n  "nodes": [\n    {"a": 1}\n    {"b": 2}\n  ]\n}\n', 4],
  ['unclosed string across a line', '{\n  "nodes": [\n    "abc\n  ]\n}\n', 3],
  ['unclosed string at the end', '{\n  "nodes": [\n    "abc', 3],
  ['unclosed bracket', '{\n  "nodes": [\n    {"name": "A", "description": "", "connections": []}\n\n\n', 3],
  ['text after the end', '{"nodes": []}\n\nextra\n', 3],
  ['second value after the end', '{"nodes": []}\n{"nodes": []}', 2],
  ['raw control character in a string', '{\n  "nodes": [\n    "a\tb"\n  ]\n}', 3],
  ['bad escape', '{\n  "nodes": [\n\n    "a\\qb"\n  ]\n}', 4],
  ['bad unicode escape', '{\n  "a": "\\u12G4"\n}', 2],
  ['leading zero', '{\n  "a": 01\n}', 2],
  ['NaN', '{\n  "a": [\n    NaN\n  ]\n}', 3],
  ['missing colon', '{\n  "a"\n  1\n}', 3],
  ['bare word', 'nodes', 1],
  ['misspelt literal', '{\n  "a": nul\n}', 2],
  ['number with no digits after the point', '{\n  "a": 1.\n}', 2],
  ['CRLF file with trailing comma', '{\r\n  "nodes": [\r\n    1,\r\n  ]\r\n}\r\n', 4],
  ['CRLF file with missing comma', '{\r\n  "a": 1\r\n  "b": 2\r\n}\r\n', 3]
];

test('T2: the scanner finds the line of many kinds of broken JSON', () => {
  for (const [what, text, line] of brokenJson) {
    assert.throws(() => JSON.parse(text), undefined, what + ' should be invalid JSON');
    assert.strictEqual(_findJsonErrorLine(text), line, what);
    const e = refuse(text);
    assertError(e, { code: 'invalid-json', line });
    assert.ok(e.message.includes('line ' + line + ' or just before it'), what + ': ' + e.message);
  }
});

test('T2: the scanner finds no error in valid JSON', () => {
  const valid = [
    fs.readFileSync(ANIMALS, 'utf8'),
    serializeOntology(tricky),
    '{"nodes": []}', '[]', '0', '-0.5e+10', '"a\\u00e9\\n\\"\\\\\\/"', 'true', 'false', 'null',
    ' { "a" : [ 1 , 2.5 , -3E2 , { } , [ ] , "x" ] } ',
    '{\r\n  "nodes": []\r\n}\r\n'
  ];
  for (const text of valid) {
    assert.doesNotThrow(() => JSON.parse(text));
    assert.strictEqual(_findJsonErrorLine(text), undefined, text.slice(0, 40));
  }
});

test('T2: very deep nesting does not crash the scanner', () => {
  const text = '['.repeat(200000);
  let r;
  assert.doesNotThrow(() => { r = parseOntology(text); });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.code, 'invalid-json');
});

'use strict';

// Tester's Task 2 tests. Run from the repo root with: node --test
// Covers: file checks that refuse a file. Invalid JSON with a line where
// possible (AC 8, model half), missing / wrongly typed fields naming node and
// field, blank names, duplicate names ignoring case and surrounding spaces
// (AC 6, model side), and nothing changing after a refusal (AC 8).
// Also fuzzes the hand-written JSON scanner against JSON.parse.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const model = require(path.join(ROOT, 'model.js'));
const { parseOntology, serializeOntology, nameKey, cleanLabel, _findJsonErrorLine: scan } = model;
const { CONTEXT, withContext, asFile, ctxText } = require('./helpers.js');

const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
const CODES = ['not-text', 'invalid-json', 'not-ontology', 'not-json-ld', 'missing-field', 'wrong-type', 'blank-name',
  'unencodable-name', 'duplicate-name', 'bad-reference'];
const ALLOWED_KEYS = ['code', 'message', 'line', 'nodeIndex', 'nodeName', 'field', 'connectionIndex', 'otherNodeIndex'];

/* ------------------------------------------------------------ helpers */

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}
// File text in the JSON-LD format: context, each node's @id, `to` as references (see helpers.js).
function file(nodes) { return JSON.stringify(asFile(nodes), null, 2); }

// Checks the shape every refusal must have, and returns the error.
function refused(text, code) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, false, 'expected refusal for: ' + String(text).slice(0, 200));
  assert.ok(!('doc' in r), 'refusal must not include a doc');
  assert.ok(!('warnings' in r) && !('changed' in r), 'refusal must not include warnings/changed');
  const e = r.error;
  assert.ok(e && typeof e.message === 'string' && e.message.length > 0, 'error must have a message');
  assert.ok(CODES.includes(e.code), 'unknown code ' + e.code);
  for (const k of Object.keys(e)) {
    assert.ok(ALLOWED_KEYS.includes(k), 'unexpected error key ' + k);
    assert.notStrictEqual(e[k], undefined, 'fields that do not apply must be left out: ' + k);
  }
  if (code) assert.strictEqual(e.code, code, 'code; message was: ' + e.message);
  return e;
}

function accepted(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r;
}

function lineCount(text) { return text.split('\n').length; }

// V8 reports "(line L column C)" for many errors. Returns {pos, line} or null.
function v8Where(text) {
  try { JSON.parse(text); return null; } catch (e) {
    const m = /at position (\d+) \(line (\d+) column \d+\)/.exec(e.message);
    return m ? { pos: Number(m[1]), line: Number(m[2]) } : null;
  }
}

function parses(text) { try { JSON.parse(text); return true; } catch (e) { return false; } }

/* ------------------------------------------------- exports and purity */

test('T2: exports parseOntology, nameKey, cleanLabel and _findJsonErrorLine', () => {
  for (const f of ['parseOntology', 'serializeOntology', 'nameKey', 'cleanLabel', '_findJsonErrorLine']) {
    assert.strictEqual(typeof model[f], 'function', f);
  }
  assert.strictEqual(nameKey('  DoG\t'), 'dog');
  assert.strictEqual(nameKey('\u00A0Dog\u00A0'), 'dog');
  assert.strictEqual(cleanLabel('  is a  '), 'is a');
});

test('T2: parseOntology never throws, whatever it is given', () => {
  const inputs = [undefined, null, 42, {}, [], true, Symbol('x'), () => 1, Buffer.from('{"nodes":[]}'),
    '', ' ', '\uFEFF', 'null', '[]', '"text"', '42', 'true', '{', '}', '\u0000'];
  for (const x of inputs) {
    let r;
    assert.doesNotThrow(() => { r = parseOntology(x); }, String(typeof x));
    assert.strictEqual(r.ok, false, 'should refuse ' + String(typeof x === 'symbol' ? 'symbol' : x));
  }
});

test('T2: not text is refused with code not-text', () => {
  for (const x of [undefined, null, 42, {}, Buffer.from('{"nodes":[]}')]) {
    const r = parseOntology(x);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.code, 'not-text');
    assert.ok(!('doc' in r));
  }
});

/* ------------------------------------------------------- invalid JSON */

test('T2: empty, whitespace-only and BOM-only files are refused as invalid-json', () => {
  for (const t of ['', '   ', '\n\n', '\r\n', '\uFEFF', '\uFEFF  \n']) {
    const e = refused(t, 'invalid-json');
    assert.match(e.message, /empty/i);
  }
});

test('T2: invalid JSON is refused with a line and our own words (AC 8, model half)', () => {
  const cases = [
    // [text, expected line]
    ['{\n  "nodes": [\n    { "name": "A" "description": "" }\n  ]\n}\n', 3], // missing comma
    ['{\n  "nodes": [\n    { "name": "A", },\n  ]\n}\n', 3],                  // trailing comma
    ['{\n  "nodes": [\n    { name: "A" }\n  ]\n}\n', 3],                        // unquoted key
    ['{\n  "nodes": [\n    { \'name\': "A" }\n  ]\n}\n', 3],                    // single quotes
    ['{\n  "nodes": [\n    {}\n  ]\n', 4],                                       // missing final brace
    ['{\n  "nodes": [\n    {}\n  ]\n\n\n\n', 4],                                 // end of input after blank lines
    ['{\n  "nodes": [\n    { "name": "A\n" }\n  ]\n}\n', 3],                    // raw newline in string
    ['{\n  "nodes": []\n}\n}\n', 4],                                             // extra closing brace
    ['{\n  "nodes": []\n}\n// comment\n', 4],                                   // comment
    ['{\n  "nodes": [1, 2,\n  3,]\n}', 3],
    ['{\n  "nodes": [\n    { "name": "\\x41" }\n  ]\n}', 3],                    // bad escape
    ['{\n  "nodes": [\n    { "name": "\\u12G4" }\n  ]\n}', 3],                  // bad unicode escape
    ['{\n  "nodes": [ NaN ]\n}', 2],
    ['{\n  "nodes": [ 01 ]\n}', 2],
    ['{\n  "nodes": [ -]\n}', 2],
    ['{\n  "nodes": [ 1. ]\n}', 2],
    ['{\n  "nodes": [ tru ]\n}', 2],
    ['{\n  "nodes": "abc', 2],
  ];
  for (const [t, line] of cases) {
    const e = refused(t, 'invalid-json');
    assert.strictEqual(e.line, line, 'line for:\n' + t);
    assert.ok(e.message.includes('line ' + line), 'message should give the line: ' + e.message);
    assert.ok(!('nodeIndex' in e) && !('field' in e) && !('nodeName' in e));
    // No parser text: V8 messages contain "JSON at position" / "Unexpected token" / a quote of the input.
    assert.doesNotMatch(e.message, /position|Unexpected token|SyntaxError|" is not valid JSON/);
  }
});

test('T2: invalid JSON in CRLF files gives the same line as LF', () => {
  const lf = '{\n  "nodes": [\n    { "name": "A" "description": "" }\n  ]\n}\n';
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.strictEqual(refused(crlf, 'invalid-json').line, 3);
  const lfEnd = '{\n  "nodes": [\n    {}\n  ]\n\n';
  assert.strictEqual(refused(lfEnd.replace(/\n/g, '\r\n'), 'invalid-json').line, 4);
  // Old-Mac CR-only files: lines are counted by \n only (documented), so line 1.
  assert.strictEqual(refused(lf.replace(/\n/g, '\r'), 'invalid-json').line, 1);
});

test('T2: a BOM followed by bad JSON is refused with the right line; BOM + valid opens', () => {
  const e = refused('\uFEFF{\n  "nodes": [\n    { "name": "A",, }\n  ]\n}\n', 'invalid-json');
  assert.strictEqual(e.line, 3);
  assert.doesNotMatch(e.message, /\uFEFF/);
  accepted('\uFEFF' + ANIMALS);
  // A second BOM is not whitespace in JSON.
  assert.strictEqual(refused('\uFEFF\uFEFF{"nodes":[]}', 'invalid-json').line, 1);
});

test('T2: invalid JSON message never contains file text (secrets)', () => {
  const secret = 'S3CR3T-pa55w0rd-xyz';
  const texts = [
    '{"nodes": [{"name": "' + secret + '" "description": ""}]}',
    '{"nodes": [{"name": "A", "description": "' + secret + '}]}',
    '{"' + secret + '": }',
    secret,
    '{"nodes": [' + secret + ']}',
    '<script>alert(1)</script>',
  ];
  for (const t of texts) {
    const e = refused(t, 'invalid-json');
    assert.ok(!e.message.includes(secret), e.message);
    assert.ok(!e.message.includes('<script>'), e.message);
    assert.ok(!e.message.includes('S3CR3T'), e.message);
  }
});

/* -------------------------------------------- scanner fuzz vs JSON.parse */

const BASES = [
  ANIMALS,
  ANIMALS.replace(/\n/g, '\r\n'),
  JSON.stringify(JSON.parse(ANIMALS)),
  '{"nodes":[{"name":"A \\"q\\" \\\\ \\/ \\b\\f\\n\\r\\t \\u00e9 \\uD83D\\uDE00","description":"x\\ny","connections":[{"to":"A","label":"self"}]}]}',
  '{\n  "nodes": [],\n  "n": [-0, 0.5, -1.25e+10, 3E-2, 1e5, true, false, null, {}, [], [[]], {"a":{}}]\n}\n',
  '{"nodes":[{"name":"Café 🐕","description":"","connections":[]}]}',
];
const ALPHABET = '{}[]":,\\ \n\r\t0123456789-+.eEtrufalsn/bu"\u00e9\u2028\u0001\u0000\uFEFFx\'';

function mutate(text, rnd) {
  const k = 1 + Math.floor(rnd() * 3);
  for (let m = 0; m < k; m++) {
    const n = text.length;
    const p = Math.floor(rnd() * (n + 1));
    const op = Math.floor(rnd() * 5);
    const ch = ALPHABET[Math.floor(rnd() * ALPHABET.length)];
    if (op === 0 && n > 0) text = text.slice(0, p) + text.slice(p + 1);            // delete
    else if (op === 1) text = text.slice(0, p) + ch + text.slice(p);               // insert
    else if (op === 2 && p < n - 1) text = text.slice(0, p) + text[p + 1] + text[p] + text.slice(p + 2); // swap
    else if (op === 3 && n > 0) text = text.slice(0, p) + ch + text.slice(p + 1);  // replace
    else if (op === 4) text = text.slice(0, p);                                    // truncate
  }
  return text;
}

// Greedy shrink: keep deleting characters while the predicate still holds.
function shrink(text, bad) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < text.length; i++) {
      const t = text.slice(0, i) + text.slice(i + 1);
      if (bad(t)) { text = t; changed = true; i--; }
    }
  }
  return text;
}

test('T2: scanner fuzz - returns undefined exactly when JSON.parse succeeds, else a line in range', () => {
  const rnd = mulberry32(20261223);
  const problems = [];
  const bad = (t) => {
    const ok = parses(t);
    const line = scan(t);
    if (ok) return line !== undefined;
    return !(Number.isInteger(line) && line >= 1 && line <= lineCount(t));
  };
  let valid = 0, broken = 0;
  for (let iter = 0; iter < 30000; iter++) {
    const base = BASES[iter % BASES.length];
    const t = rnd() < 0.05 ? base : mutate(base, rnd);
    if (parses(t)) valid++; else broken++;
    if (bad(t)) problems.push(t);
  }
  assert.ok(valid > 100 && broken > 10000, `valid ${valid}, broken ${broken}`);
  if (problems.length) {
    const shortest = problems.map((p) => shrink(p, bad)).sort((a, b) => a.length - b.length)[0];
    assert.fail(`${problems.length} mismatches; shortest: ${JSON.stringify(shortest)} ` +
      `JSON.parse ok=${parses(shortest)} scanner=${scan(shortest)}`);
  }
});

test('T2: scanner fuzz - line matches V8 where V8 gives a position before the end of input', () => {
  const rnd = mulberry32(42);
  const problems = [];
  const bad = (t) => {
    const w = v8Where(t);
    if (!w || w.pos >= t.length) return false;
    // Lone CR: V8 counts it as a line break, the scanner (by design) does not. Reported separately.
    if (/\r(?!\n)/.test(t)) return false;
    // A bad \u escape: V8 points at the backslash/u, the scanner at the bad hex digit.
    // Both are on the same line unless a newline is inside, which is a control char anyway.
    return scan(t) !== w.line;
  };
  let compared = 0;
  for (let iter = 0; iter < 30000; iter++) {
    const base = BASES[iter % BASES.length];
    const t = mutate(base, rnd);
    const w = v8Where(t);
    if (w && w.pos < t.length && !/\r(?!\n)/.test(t)) compared++;
    if (bad(t)) problems.push(t);
  }
  assert.ok(compared > 1000, 'compared ' + compared);
  if (problems.length) {
    const shortest = problems.map((p) => shrink(p, bad)).sort((a, b) => a.length - b.length)[0];
    assert.fail(`${problems.length} line mismatches; shortest: ${JSON.stringify(shortest)} ` +
      `V8 line=${v8Where(shortest).line} scanner=${scan(shortest)}`);
  }
});

test('T2: scanner - unexpected end of input gives the line of the last non-whitespace character', () => {
  assert.strictEqual(scan('{\n"nodes": [\n\n\n'), 2);
  assert.strictEqual(scan('{\r\n"nodes": [\r\n\r\n\t \r\n'), 2);
  assert.strictEqual(scan('"abc\n'), 1); // raw newline in string fails on line 1 (control char)
  assert.strictEqual(scan('['), 1);
  assert.strictEqual(scan('   '), 1);
  assert.strictEqual(scan(''), 1);
});

test('T2: scanner - deep nesting', () => {
  const deepValid = '['.repeat(5000) + ']'.repeat(5000);
  assert.strictEqual(parses(deepValid), true);
  assert.strictEqual(scan(deepValid), undefined);
  // Design: past the scanner's stack limit (about 4,800 levels on Node 24) the line is
  // left out; that is covered by the next test. 1,000 levels must still give a line.
  const deepBroken = '{"nodes":\n' + '['.repeat(1000) + ']'.repeat(999);
  const e = refused(deepBroken, 'invalid-json');
  assert.strictEqual(e.line, 2);
});

test('T2: very deep broken JSON is still refused cleanly (line may be absent)', () => {
  const t = '{"nodes":\n' + '['.repeat(200000);
  let r;
  assert.doesNotThrow(() => { r = parseOntology(t); });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.code, 'invalid-json');
  assert.ok(!r.error.message.includes('[['));
});

/* ------------------------------------------------- top level and nodes */

test('T2: a file that is null, [], "text", 42, true or {} without nodes is refused', () => {
  for (const t of ['null', '[]', '"text"', '42', 'true', '[{"nodes":[]}]']) {
    const e = refused(t, 'not-ontology');
    assert.ok(!('nodeIndex' in e) && !('line' in e));
  }
  for (const t of ['{}', '{"Nodes": []}', '{"node": []}', '{"__proto__": {"nodes": []}}']) {
    const e = refused(ctxText(t), 'missing-field');
    assert.strictEqual(e.field, 'nodes');
    assert.match(e.message, /"nodes"/);
  }
});

test('T2: a "nodes" that is not a list is refused (null, number, text, object)', () => {
  for (const v of ['null', '1', '"a"', '{}', '{"0": {"name":"A","description":"","connections":[]}}', 'true']) {
    const e = refused(ctxText('{"nodes": ' + v + '}'), 'wrong-type');
    assert.strictEqual(e.field, 'nodes');
    assert.match(e.message, /"nodes"/);
  }
});

test('T2: a node that is an array, string, number or null is refused, naming its position', () => {
  for (const v of ['[]', '["A","",[]]', '"Dog"', '1', 'null', 'true']) {
    const t = ctxText('{"nodes": [{"@id":"#A","name":"A","description":"","connections":[]}, ' + v + ']}');
    const e = refused(t, 'wrong-type');
    assert.strictEqual(e.nodeIndex, 1);
    assert.strictEqual(e.field, 'nodes[]');
    assert.ok(!('nodeName' in e));
    assert.match(e.message, /Node 2\b/);
    assert.ok(!e.message.includes('Dog'));
  }
});

test('T2: an empty nodes list opens', () => {
  const r = accepted(ctxText('{"nodes": []}'));
  assert.deepStrictEqual(r.doc, { nodes: [] });
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
});

/* ------------------------------------------- each field: missing / types */

const WRONG = { null: null, number: 7, array: ['x'], object: { a: 'x' }, boolean: false };

test('T2: missing or wrongly typed "name" is refused naming node and field', () => {
  const e1 = refused(file([node('A'), { description: '', connections: [] }]), 'missing-field');
  assert.deepStrictEqual([e1.nodeIndex, e1.field], [1, 'name']);
  assert.ok(!('nodeName' in e1));
  assert.match(e1.message, /Node 2\b/);
  assert.match(e1.message, /"name"/);
  for (const [kind, v] of Object.entries(WRONG)) {
    const e = refused(file([node('A'), node('B'), { name: v, description: '', connections: [] }]), 'wrong-type');
    assert.deepStrictEqual([e.nodeIndex, e.field], [2, 'name'], kind);
    assert.ok(!('nodeName' in e), kind);
    assert.match(e.message, /Node 3\b/, kind);
    assert.match(e.message, /"name"/, kind);
  }
});

test('T2: missing or wrongly typed "description" is refused naming node (position and name) and field', () => {
  const e1 = refused(file([node('A'), { name: 'Dog', connections: [] }]), 'missing-field');
  assert.deepStrictEqual([e1.nodeIndex, e1.nodeName, e1.field], [1, 'Dog', 'description']);
  assert.match(e1.message, /Node 2\b/);
  assert.match(e1.message, /"Dog"/);
  assert.match(e1.message, /"description"/);
  for (const [kind, v] of Object.entries(WRONG)) {
    const e = refused(file([node('Dog', { description: v })]), 'wrong-type');
    assert.deepStrictEqual([e.nodeIndex, e.nodeName, e.field], [0, 'Dog', 'description'], kind);
    assert.match(e.message, /Node 1\b.*"Dog"/, kind);
    assert.match(e.message, /"description"/, kind);
  }
});

test('T2: missing or wrongly typed "connections" is refused naming node and field', () => {
  const e1 = refused(file([{ name: 'Dog', description: '' }]), 'missing-field');
  assert.deepStrictEqual([e1.nodeIndex, e1.nodeName, e1.field], [0, 'Dog', 'connections']);
  assert.match(e1.message, /Node 1\b.*"Dog"/);
  assert.match(e1.message, /"connections"/);
  for (const [kind, v] of Object.entries(Object.assign({ text: 'Animal' }, WRONG))) {
    if (kind === 'array') continue;
    const e = refused(file([node('Dog', { connections: v })]), 'wrong-type');
    assert.deepStrictEqual([e.nodeIndex, e.nodeName, e.field], [0, 'Dog', 'connections'], kind);
    assert.match(e.message, /"connections"/, kind);
  }
});

test('T2: a connection entry that is not an object is refused with connectionIndex', () => {
  for (const v of ['Animal', null, 3, ['Animal'], true]) {
    const e = refused(file([node('A'), node('Dog', { connections: [{ to: 'A' }, v] })]), 'wrong-type');
    assert.deepStrictEqual([e.nodeIndex, e.nodeName, e.field, e.connectionIndex], [1, 'Dog', 'connections[]', 1]);
    assert.match(e.message, /Connection 2 of node 2\b.*"Dog"/);
  }
});

test('T2: missing or wrongly typed "connections[].to" is refused naming node and field', () => {
  const e1 = refused(file([node('Dog', { connections: [{ label: 'is a' }] })]), 'missing-field');
  assert.deepStrictEqual([e1.nodeIndex, e1.nodeName, e1.field, e1.connectionIndex], [0, 'Dog', 'connections[].to', 0]);
  assert.match(e1.message, /"to"/);
  assert.match(e1.message, /"Dog"/);
  for (const [kind, v] of Object.entries(WRONG)) {
    const e = refused(file([node('Dog', { connections: [{ to: 'Dog' }, { to: v, label: 'x' }] })]), 'wrong-type');
    assert.deepStrictEqual([e.field, e.connectionIndex], ['connections[].to', 1], kind);
    assert.match(e.message, /Connection 2 of node 1\b/, kind);
  }
});

test('T2: an empty "to" is not refused (becomes a Task 3 missing target)', () => {
  const r = accepted(JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '#' }] }])));
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: '', label: '' }]);
});

test('T2: a label present but not text, including null, is refused', () => {
  for (const [kind, v] of Object.entries(WRONG)) {
    const e = refused(file([node('A'), node('Dog', { connections: [{ to: 'A', label: v }] })]), 'wrong-type');
    assert.deepStrictEqual([e.nodeIndex, e.nodeName, e.field, e.connectionIndex], [1, 'Dog', 'connections[].label', 0], kind);
    assert.match(e.message, /"label"/, kind);
    assert.match(e.message, /Connection 1 of node 2\b.*"Dog"/, kind);
  }
});

test('T2: a missing label, "" and a spaces-only label all mean no label', () => {
  const r = accepted(file([node('Dog', { connections: [{ to: 'Dog' }, { to: 'Cat', label: '' }, { to: 'Fox', label: '  \t ' }] }), node('Cat'), node('Fox')]));
  assert.deepStrictEqual(r.doc.nodes[0].connections.map((c) => c.label), ['', '', '']);
  assert.strictEqual(r.changed, true);
  const r2 = accepted(file([node('Dog', { connections: [{ to: 'Dog' }, { to: 'Cat', label: '' }] }), node('Cat')]));
  assert.strictEqual(r2.changed, false);
  const r3 = accepted(file([node('Dog', { connections: [{ to: 'Dog', label: ' is a ' }] })]));
  assert.strictEqual(r3.doc.nodes[0].connections[0].label, 'is a');
  assert.strictEqual(r3.changed, true);
});

test('T2: inherited properties do not count as present (toString, constructor, __proto__)', () => {
  // A node with only a "__proto__" key holding the fields must still be missing "name".
  const e = refused(ctxText('{"nodes":[{"__proto__":{"name":"A","description":"","connections":[]}}]}'), 'missing-field');
  assert.strictEqual(e.field, 'name');
  // Connection with __proto__ label holder: no own "to".
  const e2 = refused(ctxText('{"nodes":[{"@id":"#A","name":"A","description":"","connections":[{"__proto__":{"to":"#A"}}]}]}'), 'missing-field');
  assert.strictEqual(e2.field, 'connections[].to');
});

/* ----------------------------------------------------------- order */

test('T2: only the first problem is reported, in the agreed order', () => {
  // Node 1 missing description, node 2 missing name: node 1 reported.
  let e = refused(file([{ name: 'A', connections: [] }, { description: '' }]));
  assert.deepStrictEqual([e.nodeIndex, e.field], [0, 'description']);
  // Within a node: name before description before connections.
  e = refused(file([{ connections: 5 }]));
  assert.strictEqual(e.field, 'name');
  e = refused(file([{ name: 'A', connections: 5 }]));
  assert.strictEqual(e.field, 'description');
  // Duplicate is checked before description of the later node.
  e = refused(file([node('A'), { name: 'a' }]));
  assert.strictEqual(e.code, 'duplicate-name');
  // Connection entry, then to, then label; earlier connection first.
  e = refused(file([node('A', { connections: [{ to: 'A', label: 1 }, 5] })]));
  assert.deepStrictEqual([e.field, e.connectionIndex], ['connections[].label', 0]);
  e = refused(file([node('A', { connections: [{ label: 1 }] })]));
  assert.strictEqual(e.field, 'connections[].to');
  // Node problems come before connection problems of the same node? No: per node
  // the connections are checked before the next node.
  e = refused(file([node('A', { connections: [{ to: 1 }] }), { description: '' }]));
  assert.deepStrictEqual([e.nodeIndex, e.field], [0, 'connections[].to']);
});

/* ---------------------------------------------------------- blank names */

test('T2: blank names are refused (empty, spaces, tabs, newlines, non-breaking spaces)', () => {
  for (const n of ['', ' ', '   ', '\t', '\n', '\r\n', '\u00A0', ' \u00A0\t ', '\u3000', '\uFEFF']) {
    const e = refused(file([node('A'), node(n)]), 'blank-name');
    assert.deepStrictEqual([e.nodeIndex, e.field], [1, 'name'], JSON.stringify(n));
    assert.ok(!('nodeName' in e));
    assert.match(e.message, /Node 2\b/);
    assert.match(e.message, /blank/);
  }
});

/* ------------------------------------------------------ duplicate names */

test('T2: duplicate names are refused ignoring case and surrounding spaces (AC 6, model side)', () => {
  const pairs = [
    ['Dog', 'Dog'], ['Dog', 'dog'], ['Dog', ' dog '], ['Dog', 'DOG'], ['Dog', '\tdog\t'],
    ['Dog', '\u00A0Dog'], ['Dog', 'dog\n'], [' Dog', 'Dog '], ['Living thing', 'LIVING THING  '],
    ['Ärger', 'ärger'], ['__proto__', '__PROTO__'], ['constructor', 'Constructor'], ['toString', ' tostring'],
  ];
  for (const [a, b] of pairs) {
    const e = refused(file([node('X'), node(a), node('Y'), node(b)]), 'duplicate-name');
    assert.deepStrictEqual([e.nodeIndex, e.otherNodeIndex, e.field, e.nodeName], [3, 1, 'name', b], a + ' / ' + b);
    assert.match(e.message, /Node 4\b/);
    assert.match(e.message, /node 2\b/);
  }
});

test('T2: duplicate is reported on the later node with the first earlier match', () => {
  const e = refused(file([node('dog'), node('Cat'), node('DOG'), node(' Dog ')]), 'duplicate-name');
  assert.deepStrictEqual([e.nodeIndex, e.otherNodeIndex], [2, 0]);
});

test('T2: names differing inside (not only at the ends) are not duplicates', () => {
  accepted(file([node('Dog'), node('D og'), node('Dogs'), node('Do g'), node('dog house')]));
});

test('T2b: the same name stored as composed or decomposed accents is a duplicate (NFC)', () => {
  const e = refused(file([node('Caf\u00e9'), node('Cafe\u0301')]), 'duplicate-name');
  assert.deepStrictEqual([e.nodeIndex, e.otherNodeIndex, e.nodeName], [1, 0, 'Cafe\u0301']);
  assert.match(e.message, /how accented letters are stored/);
});

test('T2: __proto__, constructor, toString and hasOwnProperty work as names', () => {
  const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype'];
  const nodes = names.map((n, i) => node(n, { connections: [{ to: names[(i + 1) % names.length], label: n }] }));
  const r = accepted(file(nodes));
  assert.deepStrictEqual(r.doc.nodes.map((n) => n.name), names);
  assert.strictEqual(Object.getPrototypeOf(r.doc.nodes[0]), Object.prototype);
  assert.strictEqual(r.doc.nodes[0].name, '__proto__');
  // Round trip.
  const out = serializeOntology(r.doc);
  assert.deepStrictEqual(accepted(out).doc, r.doc);
});

/* ------------------------------------------------- long names / script */

test('T2: long names are cut to 40 characters with an ellipsis in messages; nodeName is exact', () => {
  const long = 'L'.repeat(39) + 'MNOPQRSTUVWXYZ'.repeat(100);
  const e = refused(file([node(long, { description: 5 })]), 'wrong-type');
  assert.strictEqual(e.nodeName, long);
  assert.ok(e.message.includes('"' + 'L'.repeat(39) + 'M\u2026"'), e.message);
  assert.ok(!e.message.includes('MN'), 'message shows more than 40 characters');
  assert.ok(e.message.length < 300);
  // Exactly 40: no ellipsis.
  const forty = 'x'.repeat(40);
  const e2 = refused(file([node(forty, { description: 5 })]), 'wrong-type');
  assert.ok(e2.message.includes('"' + forty + '"'));
  assert.ok(!e2.message.includes('\u2026'));
  // 41: ellipsis.
  const e3 = refused(file([node(forty + 'y', { description: 5 })]), 'wrong-type');
  assert.ok(e3.message.includes('"' + forty + '\u2026"'));
  // Emoji are not split in half.
  const emoji = '\u{1F415}'.repeat(50);
  const e4 = refused(file([node(emoji, { description: 5 })]), 'wrong-type');
  assert.ok(e4.message.includes('"' + '\u{1F415}'.repeat(40) + '\u2026"'));
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(e4.message), 'lone surrogate in message');
});

test('T2: a very long name with a duplicate gives a short message', () => {
  const long = 'a'.repeat(100000);
  const e = refused(file([node(long), node(long.toUpperCase() + ' ')]), 'duplicate-name');
  assert.ok(e.message.length < 400, 'message length ' + e.message.length);
});

test('T2: a <script> name is accepted as data and stays plain text in messages', () => {
  const s = '<script>alert(1)</script>';
  const r = accepted(file([node(s, { connections: [{ to: s, label: '<b>x</b>' }] })]));
  assert.strictEqual(r.doc.nodes[0].name, s);
  const e = refused(file([node(s, { description: null })]), 'wrong-type');
  assert.strictEqual(e.nodeName, s);
  // The model returns plain text; the page must insert it as text (checked in later UI tasks).
  assert.ok(e.message.includes('"' + s + '"'));
});

/* ----------------------------------------------- no file text in messages */

test('T2: messages contain no file text apart from the shortened node name(s)', () => {
  const SECRET = 'TOPSECRET-1234';
  const files = [
    // [nodes, expected code]
    [[node('A', { description: SECRET, connections: 5 })], 'wrong-type'],
    [[node('A', { description: SECRET, connections: [{ to: SECRET, label: 7 }] })], 'wrong-type'],
    [[node('A', { description: SECRET, connections: [{ label: SECRET }] })], 'missing-field'],
    [[node('A', { description: SECRET }), node('a', { description: SECRET })], 'duplicate-name'],
    [[{ name: 5, description: SECRET, connections: [] }], 'wrong-type'],
    [[{ name: ['secret ' + SECRET], description: '', connections: [] }], 'wrong-type'],
    [[{ name: { s: SECRET }, description: '', connections: [] }], 'wrong-type'],
    [[{ description: SECRET, connections: [] }], 'missing-field'],
    [[{ name: '  ', description: SECRET, connections: [] }], 'blank-name'],
    [[SECRET], 'wrong-type'],
    [[node('A', { description: SECRET, connections: [SECRET] })], 'wrong-type'],
    [[node('A', { description: SECRET, connections: [{ to: { x: SECRET } }] })], 'wrong-type'],
    [[node('A', { description: SECRET, [SECRET]: 1, connections: [{ to: 'A', label: null, [SECRET]: 1 }] })], 'wrong-type'],
  ];
  for (const [nodes, code] of files) {
    const e = refused(file(nodes), code);
    assert.ok(!e.message.includes(SECRET), code + ': ' + e.message);
    assert.ok(!e.message.includes('1234'), code + ': ' + e.message);
  }
  // Top level with extra fields holding secrets.
  for (const t of [JSON.stringify({ [SECRET]: 1 }), JSON.stringify({ nodes: SECRET }), JSON.stringify([SECRET]), JSON.stringify(SECRET),
    JSON.stringify({ '@context': CONTEXT, [SECRET]: 1 }), JSON.stringify(withContext(SECRET)), JSON.stringify({ '@context': SECRET, nodes: [] })]) {
    const e = refused(t);
    assert.ok(!e.message.includes(SECRET), e.message);
  }
});

/* ------------------------------------------- refusal changes nothing (AC 8) */

test('T2: after any refusal, a doc parsed earlier is untouched (AC 8)', () => {
  const first = accepted(ANIMALS);
  const snapshot = JSON.parse(JSON.stringify(first.doc));
  const before = serializeOntology(first.doc);
  const bad = [
    '', '{', 'null', '{}', ctxText('{}'), ctxText('{"nodes": 1}'),
    file([node('Dog'), node('dog')]),
    file([node('Dog', { description: null })]),
    file([node('Dog', { connections: [{ to: 'Dog', label: null }] })]),
    ANIMALS.replace('"Dog"', '"Animal"'),
    ANIMALS.replace('"name": "Dog"', '"name": " "'),
    ANIMALS.slice(0, ANIMALS.length - 5),
  ];
  for (const t of bad) {
    const r = parseOntology(t);
    assert.strictEqual(r.ok, false);
    assert.ok(!('doc' in r));
    assert.deepStrictEqual(first.doc, snapshot);
    assert.strictEqual(serializeOntology(first.doc), before);
  }
  // Parsing the same text again yields an equal but separate doc (purity).
  const second = accepted(ANIMALS);
  assert.deepStrictEqual(second.doc, first.doc);
  assert.notStrictEqual(second.doc, first.doc);
  assert.notStrictEqual(second.doc.nodes[0], first.doc.nodes[0]);
});

test('T2: parseOntology is pure - same input, same result, no shared state between calls', () => {
  const dup = file([node('Dog'), node(' dog ')]);
  const a = parseOntology(dup);
  parseOntology(ANIMALS);
  const b = parseOntology(dup);
  assert.deepStrictEqual(a, b);
  // A refusal after an earlier duplicate-free file does not leak "seen" names.
  accepted(file([node('Dog')]));
  accepted(file([node('dog')]));
});

test('T2: seeded random valid files open, and a single injected fault is refused at that node', () => {
  const rnd = mulberry32(7);
  const faults = [
    ['missing-field', 'name', (n) => { delete n.name; }],
    ['wrong-type', 'name', (n) => { n.name = null; }],
    ['blank-name', 'name', (n) => { n.name = ' \t '; }],
    ['missing-field', 'description', (n) => { delete n.description; }],
    ['wrong-type', 'description', (n) => { n.description = []; }],
    ['missing-field', 'connections', (n) => { delete n.connections; }],
    ['wrong-type', 'connections', (n) => { n.connections = {}; }],
    ['missing-field', 'connections[].to', (n) => { n.connections = [{ label: 'x' }]; }],
    ['wrong-type', 'connections[].to', (n) => { n.connections = [{ to: 1 }]; }],
    ['wrong-type', 'connections[].label', (n) => { n.connections = [{ to: 'N0', label: null }]; }],
  ];
  for (let iter = 0; iter < 300; iter++) {
    const count = 1 + Math.floor(rnd() * 8);
    const nodes = [];
    for (let i = 0; i < count; i++) {
      const conns = [];
      const k = Math.floor(rnd() * 3);
      for (let j = 0; j < k; j++) {
        const c = { to: 'N' + Math.floor(rnd() * count) };
        if (rnd() < 0.5) c.label = 'rel' + Math.floor(rnd() * 3);
        conns.push(c);
      }
      nodes.push(node('N' + i, { description: 'd' + i, connections: conns }));
    }
    const ok = accepted(file(nodes));
    assert.strictEqual(ok.doc.nodes.length, count);
    const at = Math.floor(rnd() * count);
    const [code, field, apply] = faults[Math.floor(rnd() * faults.length)];
    const broken = JSON.parse(JSON.stringify(nodes));
    apply(broken[at]);
    const e = refused(file(broken), code);
    assert.deepStrictEqual([e.nodeIndex, e.field], [at, field]);
  }
});

'use strict';

// Model tests. Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { parseOntology, serializeOntology } = require('../model.js');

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
  const text = '{"nodes":[{"name":"A","description":"","connections":[{"to":"A","label":""}]}]}';
  const doc = load(text);
  assert.strictEqual(doc.nodes[0].connections[0].label, '');
  const out = serializeOntology(doc);
  assert.ok(!out.includes('label'), out);
  assert.ok(out.includes('"connections": [{ "to": "A" }]'), out);
});

test('missing label reads as empty string', () => {
  const doc = load('{"nodes":[{"name":"A","description":"","connections":[{"to":"A"}]}]}');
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
  const expected = {
    nodes: [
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
    ]
  };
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
  assert.ok(out.includes('      "connections": [{ "to": "Empty", "label": "is a" }]\n'));
  assert.ok(out.includes(
    '      "connections": [\n' +
    '        { "to": "Multi", "label": "größer als" },\n' +
    '        { "to": "Empty" }\n' +
    '      ]\n'));
});

test('empty ontology output is exact', () => {
  assert.strictEqual(serializeOntology({ nodes: [] }), '{\n  "nodes": []\n}\n');
  assert.strictEqual(roundTrip('{"nodes":[]}'), '{\n  "nodes": []\n}\n');
});

test('a leading BOM is stripped when reading', () => {
  const text = fs.readFileSync(ANIMALS, 'utf8');
  assert.strictEqual(roundTrip('\uFEFF' + text), text);
});

test('non-canonical files keep their content but not their exact bytes', () => {
  const messy = '{"nodes":[{"connections":[{"label":"is a","to":"B"}],"description":"d","name":"A"},' +
    '{"name":"B","description":"","connections":[]}]}\r\n';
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
  for (const text of ['[]', 'null', '42', '"x"', '{}', '{"nodes": {}}', '{"nodes": null}']) {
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

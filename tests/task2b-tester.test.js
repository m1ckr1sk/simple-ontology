'use strict';

// Tester's Task 2b tests: trying to break the JSON-LD file format.
// Run from the repo root with: node --test
//
// Covers: reference encoding round trips for hard names; non-standard but valid
// references; malformed references; @context variants; odd node @id values;
// odd files with JSON-LD keywords in unexpected places; `to` that differs from a
// node only by case or Unicode form; AC 2, AC 3 (output half), AC 13 and AC 14.
//
// AC 13 uses tests/lib/jsonld.min.js with a document loader that refuses and
// counts every request, and an independent triple checker written here. The
// checker in jsonld.test.js is also loaded from its source and fed broken
// triples, to prove it fails when a triple is missing or extra.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

if (typeof self === 'undefined') globalThis.self = globalThis;
let fetchCalls = 0;
globalThis.fetch = function () { fetchCalls++; throw new Error('fetch is not allowed in tests'); };
const jsonld = require(path.join(__dirname, 'lib', 'jsonld.min.js'));

const ROOT = path.join(__dirname, '..');
const model = require(path.join(ROOT, 'model.js'));
const { parseOntology, serializeOntology, nameToRef } = model;
const { CONTEXT, CONTEXT_LINES, ref, withContext, asFile } = require('./helpers.js');

const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
const NOT_JSON_LD = 'This file is not in this tool\'s JSON-LD format: it has no "@context". ' +
  'Files in the earlier plain-JSON format can\'t be opened.';
const DECODE_MSG = 'has a "to" reference that can\'t be decoded into a node name.';
const NOT_REF_MSG = 'has a "to" that is not a reference.';

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}
function accepted(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : JSON.stringify(r.error));
  return r;
}
function refused(text, code) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, false, 'expected a refusal');
  if (code) assert.strictEqual(r.error.code, code, r.error.message);
  return r.error;
}
// One node "Dog" with the given raw connections (to written as given).
function dogWith(conns, extraNodes) {
  return JSON.stringify(withContext([{ '@id': '#Dog', name: 'Dog', description: '', connections: conns }].concat(extraNodes || [])));
}

/* ---------------------------------------------- hard names that must round-trip */

const PRINTABLE_ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

const HARD_NAMES_RAW = [
  PRINTABLE_ASCII,
  ...Array.from(PRINTABLE_ASCII.slice(1)), // every printable ASCII character alone (space alone is blank)
  'x x', ' lead', 'trail ', '  both  ',
  '%', '%%', '%2', '%20', '%zz', '#', '##', '#Dog', '+', 'a+b', 'a b+c',
  'a\u00a0b', '\u00a0nbsp at start', 'nbsp at end\u00a0',
  '\u0301', // a lone combining mark
  'Cafe\u0301', 'Caf\u00e9 au lait',
  '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}', // family emoji with ZWJ
  '\u{1F1EC}\u{1F1E7}', // flag
  '\u05E9\u05DC\u05D5\u05DD \u05E2\u05D5\u05DC\u05DD', // Hebrew
  '\u0645\u0631\u062D\u0628\u0627 abc', // Arabic and Latin mixed
  '\u202Eevil\u202C', // right-to-left override
  '\u200Bzero width', '\uFEFFbom inside', 'tab\tnew\nline\r', '\u0000nul',
  'a\u2028b\u2029c', '\uFFFF', '\u{10FFFF}',
  '<script>alert("x")</script>', '"><img src=x onerror=alert(1)>',
  '__proto__', 'constructor', '@id', '@type', '_:b0', 'http://example.org/a#b', 'urn:x:y', '../..', '.', '..',
  'L'.repeat(10000),
  '\u{1F415}'.repeat(3000) + '%#+ ' // long and heavy to encode
];
// Drop entries that clash as names (such as 'A' and 'a', or '#' listed twice), keeping the first.
const HARD_NAMES = HARD_NAMES_RAW.filter((n, i) => HARD_NAMES_RAW.findIndex((m) => model.nameKey(m) === model.nameKey(n)) === i);

test('tester: hard names are all accepted as distinct and unique (fixture sanity)', () => {
  assert.ok(HARD_NAMES.length > 100, String(HARD_NAMES.length));
  for (const c of PRINTABLE_ASCII.slice(1)) assert.ok(HARD_NAMES.some((n) => n.toLowerCase() === c.toLowerCase()), c);
  for (const n of HARD_NAMES) assert.ok(model.isEncodableName(n), JSON.stringify(n));
});

test('tester: every hard name gives @id "#" + encodeURIComponent(name) and decodes back exactly', () => {
  for (const name of HARD_NAMES) {
    const r = nameToRef(name);
    assert.strictEqual(r, '#' + encodeURIComponent(name));
    assert.strictEqual(model.refToName(r), name, JSON.stringify(name).slice(0, 60));
    // Only one "#", and nothing that would need escaping in an IRI.
    assert.ok(/^#[A-Za-z0-9\-_.!~*'()%]*$/.test(r), r.slice(0, 60));
  }
});

test('tester: a file of hard names, each connected to the next and to itself, round-trips byte for byte (AC 2)', () => {
  const doc = {
    nodes: HARD_NAMES.map((name, i) => node(name, {
      description: 'desc ' + i,
      connections: [
        { to: HARD_NAMES[(i + 1) % HARD_NAMES.length], label: 'next' },
        { to: name, label: '' },
        { to: name, label: 'self' }
      ]
    }))
  };
  const text = serializeOntology(doc);
  const r = accepted(text);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.doc, doc);
  assert.strictEqual(serializeOntology(r.doc), text);
  // Every @id and every `to` in the file is the standard reference.
  const parsed = JSON.parse(text);
  parsed.nodes.forEach((n, i) => {
    assert.strictEqual(n['@id'], ref(HARD_NAMES[i]));
    assert.strictEqual(n.name, HARD_NAMES[i]);
    assert.deepStrictEqual(n.connections.map((c) => c.to),
      [ref(HARD_NAMES[(i + 1) % HARD_NAMES.length]), ref(HARD_NAMES[i]), ref(HARD_NAMES[i])]);
  });
});

test('tester: <script> in a name is never written raw inside a reference', () => {
  const out = serializeOntology({ nodes: [node('<script>x</script>', { connections: [{ to: '<script>x</script>', label: '' }] })] });
  const j = JSON.parse(out);
  assert.strictEqual(j.nodes[0].name, '<script>x</script>');
  assert.strictEqual(j.nodes[0]['@id'], '#%3Cscript%3Ex%3C%2Fscript%3E');
  assert.strictEqual(j.nodes[0].connections[0].to, '#%3Cscript%3Ex%3C%2Fscript%3E');
});

/* ------------------------------------- non-standard but valid references */

test('tester: valid but non-standard references open, decode exactly, warn once with a count, and are rewritten', () => {
  // [to as found in the file, name it must decode to]
  const cases = [
    ['#a%2fb', 'a/b'],           // lowercase hex
    ['#a/b', 'a/b'],             // raw "/" (standard is %2F)
    ['#%41nimal', 'Animal'],     // unnecessary escape
    ['#%27', '\''],              // unnecessary escape of a character left raw by encodeURIComponent
    ['#%7E', '~'],
    ['#a b', 'a b'],             // raw space
    ['#a+b', 'a+b'],             // raw "+" stays "+", it is not a space
    ['#Caf\u00e9', 'Caf\u00e9'], // raw non-ASCII
    ['#caf%c3%a9', 'caf\u00e9'], // lowercase UTF-8 escapes
    ['#\u{1F415}', '\u{1F415}'], // raw emoji
    ['#a:b', 'a:b'],
    ['#a?b', 'a?b'],
    ['#A#B', 'A#B']              // raw second "#": decodes, so it opens (spec: refused only if it cannot be decoded)
  ];
  for (const [to, name] of cases) {
    const r = accepted(dogWith([{ to, label: 'x' }]));
    assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: name, label: 'x' }], to);
    assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['reference-rewritten', 1]], to);
    assert.strictEqual(r.changed, true, to);
    const out = JSON.parse(serializeOntology(r.doc));
    assert.strictEqual(out.nodes[0].connections[0].to, ref(name), to);
  }
  // All of them in one file: one warning with the full count.
  const r = accepted(dogWith(cases.map(([to], i) => ({ to, label: 'l' + i }))));
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['reference-rewritten', cases.length]]);
});

test('tester: standard references with characters encodeURIComponent leaves raw give no warning', () => {
  for (const name of ['\'()*!~-_.', 'A-Z_a.z', '!']) {
    const r = accepted(dogWith([{ to: ref(name) }]));
    assert.deepStrictEqual(r.warnings, [], name);
    assert.strictEqual(r.changed, false);
  }
});

test('tester: malformed % sequences and broken UTF-8 are refused as bad-reference, quoting no file text', () => {
  const bad = [
    '#%', '#%2', '#%G0', '#%%', '#%%20', '#100%', '#a%2', '#%-1',
    '#%C0%AF',       // overlong "/"
    '#%FF',          // never valid in UTF-8
    '#%80',          // lone continuation byte
    '#%E2%82',       // truncated 3-byte sequence
    '#%F4%90%80%80', // above U+10FFFF
    '#%ED%B0%80',    // encoded low surrogate
    '#%ED%A0%BD%ED%B8%80', // encoded surrogate pair (CESU-8)
    '#SECRETWORD%'
  ];
  for (const to of bad) {
    const e = refused(dogWith([{ to: '#Dog' }, { to }]), 'bad-reference');
    assert.strictEqual(e.field, 'connections[].to');
    assert.strictEqual(e.nodeIndex, 0);
    assert.strictEqual(e.connectionIndex, 1);
    assert.strictEqual(e.nodeName, 'Dog');
    assert.ok(e.message.startsWith('Connection 2 of node 1 ("Dog") ' + DECODE_MSG), e.message);
    assert.ok(!e.message.includes('SECRETWORD'), to + ': ' + e.message);
    if (to.length > 3) assert.ok(!e.message.includes(to.slice(1)), to + ': ' + e.message);
  }
});

test('tester: a "to" that does not start with "#" is refused, including look-alikes', () => {
  for (const to of ['Dog', '%23Dog', ' #Dog', '\t#Dog', '\uFF03Dog', '\uFEFF#Dog', 'https://example.org/f.json#Dog',
    '_:b0', '@id', './#Dog', 'x#', '']) {
    const e = refused(dogWith([{ to }]), 'bad-reference');
    assert.ok(e.message.includes(NOT_REF_MSG), JSON.stringify(to) + ': ' + e.message);
    assert.strictEqual(e.connectionIndex, 0);
  }
});

/* ------------------------------------------------ references versus names */

test('tester: a "to" differing from a node only by case, spaces or Unicode form is kept exactly, not matched', () => {
  const others = [
    { '@id': '#Caf%C3%A9', name: 'Caf\u00e9', description: '', connections: [] }
  ];
  const conns = [
    { to: '#dog', label: 'a' },             // case
    { to: '#DOG', label: 'b' },
    { to: '#%20Dog', label: 'c' },          // leading space
    { to: '#Dog%20', label: 'd' },
    { to: '#Cafe%CC%81', label: 'e' },      // decomposed form of the composed node name
    { to: '#CAF%C3%89', label: 'f' }
  ];
  const text = dogWith(conns, others);
  const r = accepted(text);
  assert.deepStrictEqual(r.doc.nodes[0].connections.map((c) => c.to),
    ['dog', 'DOG', ' Dog', 'Dog ', 'Cafe\u0301', 'CAF\u00c9']);
  // These are standard references, so nothing is reported as rewritten...
  assert.deepStrictEqual(r.warnings, []);
  // ...and saving writes the same references, not the matching node's.
  const out = JSON.parse(serializeOntology(r.doc));
  assert.deepStrictEqual(out.nodes[0].connections.map((c) => c.to), conns.map((c) => c.to));
});

/* ------------------------------------------------------------- @context */

const CTX_MSG = 'context-replaced';

test('tester: context variants that differ as values warn once and save the standard context', () => {
  const variants = {
    extraTerm: Object.assign({}, CONTEXT, { colour: 'so:colour' }),
    version: Object.assign({}, CONTEXT, { '@version': 1.1 }),
    base: Object.assign({}, CONTEXT, { '@base': 'https://example.org/' }),
    vocab: Object.assign({}, CONTEXT, { '@vocab': 'https://example.org/' }),
    nestedType: Object.assign({}, CONTEXT, { to: { '@id': 'so:to', '@type': '@vocab' } }),
    nestedExtra: Object.assign({}, CONTEXT, { to: { '@id': 'so:to', '@type': '@id', '@reverse': false } }),
    expandedIri: Object.assign({}, CONTEXT, { name: 'http://www.w3.org/2000/01/rdf-schema#label' }),
    trailingSpace: Object.assign({}, CONTEXT, { label: 'so:label ' }),
    keyCase: (() => { const { name, ...rest } = CONTEXT; return Object.assign(rest, { Name: name }); })(),
    httpVocab: Object.assign({}, CONTEXT, { so: 'http://m1ckr1sk.github.io/simple-ontology/vocab#' }),
    toAsString: Object.assign({}, CONTEXT, { to: 'so:to' }),
    nullTerm: Object.assign({}, CONTEXT, { label: null }),
    empty: {}
  };
  const nodes = asFile([node('Dog', { connections: [{ to: 'Dog', label: 'is a' }] })]).nodes;
  for (const [k, ctx] of Object.entries(variants)) {
    const r = accepted(JSON.stringify({ '@context': ctx, nodes }));
    assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [[CTX_MSG, 1]], k);
    assert.strictEqual(r.changed, true, k);
    const out = serializeOntology(r.doc);
    assert.ok(out.startsWith('{\n' + CONTEXT_LINES), k);
    const again = accepted(out);
    assert.deepStrictEqual(again.warnings, [], k);
    assert.strictEqual(serializeOntology(again.doc), out, k);
  }
});

test('tester: an @context that is an array (even holding the standard context) or a URL is refused as wrong-type', () => {
  for (const ctx of [[CONTEXT], [], 'https://m1ckr1sk.github.io/simple-ontology/context.jsonld', '', 0, null]) {
    const e = refused(JSON.stringify({ '@context': ctx, nodes: asFile([node('A')]).nodes }), 'wrong-type');
    assert.strictEqual(e.field, '@context');
  }
});

test('tester: duplicate keys in the context are read as JSON.parse reads them (last wins)', () => {
  // The last "rdfs" is the standard value, so the parsed context is standard.
  const ctx = '{"rdfs":"http://wrong.example/","' + JSON.stringify(CONTEXT).slice(2);
  const r = accepted('{"@context":' + ctx + ',"nodes":[]}');
  assert.deepStrictEqual(r.warnings, []);
  // The other way round: the last value is wrong, so it warns.
  const ctx2 = JSON.stringify(CONTEXT).slice(0, -1) + ',"rdfs":"http://wrong.example/"}';
  assert.deepStrictEqual(accepted('{"@context":' + ctx2 + ',"nodes":[]}').warnings.map((w) => w.code), [CTX_MSG]);
});

test('tester: a different context does not hide node refusals', () => {
  const ctx = Object.assign({}, CONTEXT, { extra: 'x' });
  const e = refused(JSON.stringify({ '@context': ctx, nodes: asFile([node('Dog'), node(' dog ')]).nodes }), 'duplicate-name');
  assert.strictEqual(e.nodeIndex, 1);
});

/* ----------------------------------------------------------- node @id */

test('tester: odd node @id values open, using the name, with one id-rewritten warning and the right count', () => {
  const ids = [{ '@id': '#A' }, {}, null, 5, 0, true, false, ['#A'], '', '#', '#a', '#A ', ' #A',
    'https://example.org/file.json#A', '#%41', '#\uD800', '_:A'];
  for (const id of ids) {
    const text = JSON.stringify(withContext([Object.assign({ '@id': id }, node('A'))]));
    const r = accepted(text);
    assert.deepStrictEqual(r.doc, { nodes: [node('A')] }, JSON.stringify(id));
    assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['id-rewritten', 1]], JSON.stringify(id));
    assert.strictEqual(r.changed, true);
    assert.strictEqual(JSON.parse(serializeOntology(r.doc)).nodes[0]['@id'], '#A');
  }
  // Count across many nodes: 17 wrong, 3 right.
  const nodes = ids.map((id, i) => Object.assign({ '@id': id }, node('N' + i)))
    .concat([0, 1, 2].map((i) => Object.assign({ '@id': ref('ok ' + i) }, node('ok ' + i))));
  const r = accepted(JSON.stringify(withContext(nodes)));
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['id-rewritten', ids.length]]);
});

test('tester: an @id naming another node does not change which node a reference points to', () => {
  // Dog's @id claims to be "#Cat"; the name wins, and "#Cat" still decodes to "Cat".
  const text = JSON.stringify(withContext([
    { '@id': '#Cat', name: 'Dog', description: '', connections: [] },
    { '@id': '#Cat', name: 'Cat', description: '', connections: [{ to: '#Cat' }] }
  ]));
  const r = accepted(text);
  assert.deepStrictEqual(r.doc.nodes.map((n) => n.name), ['Dog', 'Cat']);
  assert.strictEqual(r.doc.nodes[1].connections[0].to, 'Cat');
  assert.deepStrictEqual(r.warnings.map((w) => [w.code, w.count]), [['id-rewritten', 1]]);
});

/* ------------------------------------------------------------ odd files */

test('tester: a file with @context but no "nodes" (including one using "@graph") is refused as missing nodes', () => {
  for (const extra of [{}, { '@graph': [] }, { '@graph': asFile([node('A')]).nodes }, { Nodes: [] }]) {
    const e = refused(JSON.stringify(Object.assign({ '@context': CONTEXT }, extra)), 'missing-field');
    assert.strictEqual(e.field, 'nodes');
  }
});

test('tester: JSON-LD keywords in odd places do not crash, are named in a warning and are absent from the saved file', () => {
  const text = JSON.stringify({
    '@context': CONTEXT,
    '@id': 'https://example.org/onto',
    '@type': 'owl:Ontology',
    '@graph': [{ '@id': '#X' }],
    nodes: [
      { '@id': '#A', '@type': 'rdfs:Class', '@context': { name: 'x' }, '@reverse': {}, name: 'A', description: '',
        connections: [{ '@id': '_:c1', '@type': 'so:Link', to: '#A', label: 'self', '@value': 1 }] },
      { '@id': '#B', name: 'B', description: '', '@included': [], connections: [] }
    ]
  });
  let r;
  assert.doesNotThrow(() => { r = parseOntology(text); });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.doc, { nodes: [
    { name: 'A', description: '', connections: [{ to: 'A', label: 'self' }] },
    { name: 'B', description: '', connections: [] }
  ] });
  const out = serializeOntology(r.doc);
  assertOnlyFormatKeys(JSON.parse(out));
  for (const word of ['@type', '@graph', '@reverse', '@included', '@value', '_:c1', 'owl:', 'rdfs:Class']) {
    // "@type" and "@graph" appear once each, in the standard context.
    const count = out.split(word).length - 1;
    assert.strictEqual(count, word === '@type' || word === '@graph' ? 1 : 0, word);
  }
  // Task 3: the keywords are named in one unknown-fields warning.
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(r.warnings.map((w) => w.code), ['unknown-fields']);
  const w = r.warnings[0];
  assert.strictEqual(w.count, 10);
  assert.strictEqual(new Set(w.fields.map((f) => f.level + '\u0000' + f.name)).size, 10);
  assert.strictEqual(w.fields.length, 10);
  assert.ok(w.message.endsWith('and 5 more. Saving will remove them.'), w.message);
});

/* --------------------------------------------------- AC 3: output keys only */

function assertOnlyFormatKeys(j) {
  assert.deepStrictEqual(Object.keys(j), ['@context', 'nodes']);
  assert.deepStrictEqual(j['@context'], CONTEXT);
  for (const n of j.nodes) {
    assert.deepStrictEqual(Object.keys(n), ['@id', 'name', 'description', 'connections']);
    assert.strictEqual(n['@id'], ref(n.name));
    for (const c of n.connections) {
      const keys = Object.keys(c);
      assert.ok(JSON.stringify(keys) === '["to"]' || JSON.stringify(keys) === '["to","label"]', JSON.stringify(keys));
      assert.strictEqual(typeof c.to, 'string');
      if ('label' in c) assert.ok(typeof c.label === 'string' && c.label !== '');
    }
  }
}

test('tester: AC 3 output half - only the standard @context, node @ids and data-model fields are written', () => {
  // In memory, a doc carrying layout data as if nodes had been dragged.
  const doc = {
    positions: { A: { x: 1, y: 2 } },
    '@context': { evil: 'x' },
    nodes: [
      { name: 'A', description: 'a', x: 10, y: 20, pinned: true, '@id': '#WRONG', '@type': 'T',
        connections: [{ to: 'B', label: 'is a', id: 'e1', '@id': '_:x' }, { to: 'A', label: '' }] },
      { name: 'B', description: '', connections: [], position: { x: 0, y: 0 } }
    ]
  };
  const out = serializeOntology(doc);
  const j = JSON.parse(out);
  assertOnlyFormatKeys(j);
  assert.strictEqual(j.nodes[0]['@id'], '#A');
  for (const word of ['positions', 'pinned', 'position', '"x"', '"y"', '#WRONG', 'evil', '"e1"', '_:x']) {
    assert.ok(!out.includes(word), word);
  }
  // Every saved file from the other tests' inputs has the same shape.
  for (const text of [ANIMALS, serializeOntology({ nodes: [] })]) assertOnlyFormatKeys(JSON.parse(serializeOntology(accepted(text).doc)));
});

/* ---------------------------------------------------------------- AC 14 */

test('tester: AC 14 - plain-JSON files in many shapes are refused as not-json-ld, with the exact message', () => {
  const texts = [
    JSON.stringify({ nodes: [node('A', { '@context': CONTEXT })] }), // @context only inside a node
    JSON.stringify({ '@Context': CONTEXT, nodes: [] }),
    JSON.stringify({ '@context ': CONTEXT, nodes: [] }),
    JSON.stringify({ ' @context': CONTEXT, nodes: [] }),
    JSON.stringify({ context: CONTEXT, nodes: [] }),
    JSON.stringify({ nodes: [node('<script>alert(1)</script>')] }),
    JSON.stringify({ nodes: [node('A', { connections: [{ to: 'A' }, { to: 'A' }] })] }),
    JSON.stringify({ nodes: [node('\uD800')] }),
    JSON.stringify({ nodes: [{ '@id': '#A', name: 'A', description: '', connections: [{ to: '#%' }] }] })
  ];
  for (const t of texts) {
    const e = refused(t, 'not-json-ld');
    assert.deepStrictEqual(e, { code: 'not-json-ld', message: NOT_JSON_LD, field: '@context' }, t);
  }
});

test('tester: AC 14 - after an old-format refusal a model loaded earlier still writes the same bytes', () => {
  const first = accepted(ANIMALS);
  const before = JSON.stringify(first.doc);
  const old = JSON.stringify({ nodes: first.doc.nodes });
  refused(old, 'not-json-ld');
  assert.strictEqual(JSON.stringify(first.doc), before);
  assert.strictEqual(serializeOntology(first.doc), ANIMALS);
});

/* ---------------------------------------------------------------- AC 13 */

const BASE = 'https://example.org/dir/onto.json';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SO = 'https://m1ckr1sk.github.io/simple-ontology/vocab#';
const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';

const loaderCalls = [];
const documentLoader = async (url) => { loaderCalls.push(url); throw new Error('fetch refused: ' + url); };

async function toRDF(text) {
  loaderCalls.length = 0;
  const before = fetchCalls;
  const quads = await jsonld.toRDF(JSON.parse(text), { base: BASE, documentLoader, safe: true });
  assert.strictEqual(loaderCalls.length, 0, 'loader called: ' + loaderCalls.join(', '));
  assert.strictEqual(fetchCalls, before, 'fetch called');
  return quads;
}

// Independent checker: builds the exact set of N-Quads-like strings the doc
// should give (with blank nodes replaced by their content) and compares as
// multisets, so any missing, extra or changed triple fails.
function expectedTriples(doc) {
  const out = [];
  for (const n of doc.nodes) {
    const s = BASE + nameToRef(n.name);
    out.push(JSON.stringify([s, RDFS + 'label', 'L', n.name]));
    out.push(JSON.stringify([s, RDFS + 'comment', 'L', n.description]));
    for (const c of n.connections) {
      out.push(JSON.stringify([s, SO + 'connection', 'B', BASE + nameToRef(c.to), c.label === '' ? null : c.label]));
    }
  }
  return out.sort();
}
function actualTriples(quads) {
  const blanks = new Map();
  for (const q of quads) {
    assert.strictEqual(q.graph.termType, 'DefaultGraph');
    if (q.subject.termType === 'BlankNode') {
      if (!blanks.has(q.subject.value)) blanks.set(q.subject.value, []);
      blanks.get(q.subject.value).push(q);
    }
  }
  const out = [];
  const usedBlanks = new Set();
  for (const q of quads) {
    if (q.subject.termType === 'BlankNode') continue;
    assert.strictEqual(q.subject.termType, 'NamedNode');
    if (q.object.termType === 'Literal') {
      assert.strictEqual(q.object.datatype.value, XSD_STRING);
      assert.ok(!q.object.language);
      out.push(JSON.stringify([q.subject.value, q.predicate.value, 'L', q.object.value]));
    } else if (q.object.termType === 'BlankNode') {
      const inner = blanks.get(q.object.value) || [];
      assert.ok(!usedBlanks.has(q.object.value), 'blank node shared');
      usedBlanks.add(q.object.value);
      const tos = inner.filter((t) => t.predicate.value === SO + 'to');
      const labels = inner.filter((t) => t.predicate.value === SO + 'label');
      assert.strictEqual(tos.length + labels.length, inner.length, 'unexpected triple on a connection');
      assert.strictEqual(tos.length, 1, 'one so:to per connection');
      assert.ok(labels.length <= 1);
      assert.strictEqual(tos[0].object.termType, 'NamedNode', 'so:to is a link, not text');
      if (labels.length) assert.strictEqual(labels[0].object.termType, 'Literal');
      out.push(JSON.stringify([q.subject.value, q.predicate.value, 'B', tos[0].object.value,
        labels.length ? labels[0].object.value : null]));
    } else {
      out.push(JSON.stringify([q.subject.value, q.predicate.value, 'N', q.object.value]));
    }
  }
  for (const b of blanks.keys()) assert.ok(usedBlanks.has(b), 'orphan blank node ' + b);
  return out.sort();
}
function assertTriplesMatch(quads, doc, what) {
  assert.deepStrictEqual(actualTriples(quads), expectedTriples(doc), what);
}

test('tester AC13: the loader is really in use - a remote context calls it once and the read fails', async () => {
  loaderCalls.length = 0;
  await assert.rejects(jsonld.toRDF({ '@context': 'https://example.org/remote.jsonld', name: 'x' },
    { base: BASE, documentLoader, safe: true }));
  assert.deepStrictEqual(loaderCalls, ['https://example.org/remote.jsonld']);
  assert.strictEqual(fetchCalls, 0);
});

test('tester AC13: animals.json and the empty file read with zero loader calls and give exactly the expected triples', async () => {
  const doc = accepted(ANIMALS).doc;
  const quads = await toRDF(ANIMALS);
  assertTriplesMatch(quads, doc, 'animals');
  assert.strictEqual(quads.length, 20);
  assert.deepStrictEqual(await toRDF(serializeOntology({ nodes: [] })), []);
});

test('tester AC13: a file of heavily encoded names gives the right IRIs, labels and links', async () => {
  const doc = {
    nodes: HARD_NAMES.map((name, i) => node(name, {
      description: i % 4 ? 'about ' + name.slice(0, 50) : '',
      connections: [
        { to: HARD_NAMES[(i + 1) % HARD_NAMES.length], label: 'next' },
        { to: name, label: '' },
        { to: name, label: '@id' }
      ]
    }))
  };
  const text = serializeOntology(doc);
  const quads = await toRDF(text);
  assertTriplesMatch(quads, doc, 'hard names');
  // The IRIs are exactly base + the written @id: the processor does not re-encode them.
  const subjects = new Set(quads.filter((q) => q.subject.termType === 'NamedNode').map((q) => q.subject.value));
  assert.strictEqual(subjects.size, HARD_NAMES.length);
  for (const name of HARD_NAMES) assert.ok(subjects.has(BASE + '#' + encodeURIComponent(name)), name.slice(0, 40));
});

test('tester AC13: a file that opened with warnings is valid JSON-LD once saved', async () => {
  const messy = JSON.stringify({
    '@context': { name: 'rdfs:label' },
    nodes: [
      { name: 'Living thing', description: '', connections: [] },
      { '@id': 5, name: 'A b', description: 'x', connections: [{ to: '#Living thing', label: ' is a ' }, { to: '#A b' }] }
    ]
  });
  const r = accepted(messy);
  const out = serializeOntology(r.doc);
  assertTriplesMatch(await toRDF(out), r.doc, 'messy');
});

test('tester AC13: the independent checker fails when any triple is missing, extra or changed', async () => {
  const doc = accepted(ANIMALS).doc;
  const quads = await toRDF(ANIMALS);
  assertTriplesMatch(quads, doc, 'control');
  for (const broken of brokenQuadSets(quads)) {
    assert.throws(() => assertTriplesMatch(broken.quads, doc, broken.what), assert.AssertionError, broken.what);
  }
});

// The checker in jsonld.test.js, loaded from its source so it can be fed broken triples.
function loadDeveloperChecker() {
  const src = fs.readFileSync(path.join(__dirname, 'jsonld.test.js'), 'utf8');
  const start = src.indexOf('function literal(');
  const end = src.indexOf('function load(');
  assert.ok(start > 0 && end > start, 'jsonld.test.js no longer has literal() and assertTriples() where expected');
  const body = src.slice(start, end) + '\nreturn assertTriples;';
  // eslint-disable-next-line no-new-func
  return new Function('assert', 'nameToRef', 'BASE', 'RDFS', 'SO', 'XSD_STRING', body)(
    assert, nameToRef, 'https://example.org/animals.json', RDFS, SO, XSD_STRING);
}

function brokenQuadSets(quads) {
  const sets = [];
  const clone = (q) => JSON.parse(JSON.stringify(q));
  for (let i = 0; i < quads.length; i++) {
    sets.push({ what: 'missing quad ' + i, quads: quads.filter((_, k) => k !== i) });
    sets.push({ what: 'duplicated quad ' + i, quads: quads.concat([clone(quads[i])]) });
    const changed = quads.map(clone);
    if (changed[i].object.termType === 'Literal') changed[i].object.value += '!';
    else changed[i].object.value += 'x';
    sets.push({ what: 'changed object of quad ' + i, quads: changed });
  }
  const sample = quads[0];
  sets.push({ what: 'extra unrelated triple', quads: quads.concat([{
    subject: { termType: 'NamedNode', value: sample.subject.value },
    predicate: { termType: 'NamedNode', value: 'http://example.org/p' },
    object: { termType: 'Literal', value: 'x', datatype: { termType: 'NamedNode', value: XSD_STRING } },
    graph: { termType: 'DefaultGraph', value: '' }
  }]) });
  sets.push({ what: 'orphan blank node triple', quads: quads.concat([{
    subject: { termType: 'BlankNode', value: '_:zz' },
    predicate: { termType: 'NamedNode', value: SO + 'to' },
    object: { termType: 'NamedNode', value: sample.subject.value },
    graph: { termType: 'DefaultGraph', value: '' }
  }]) });
  const asText = quads.map(clone);
  const toQuad = asText.find((q) => q.predicate.value === SO + 'to');
  toQuad.object = { termType: 'Literal', value: toQuad.object.value, datatype: { termType: 'NamedNode', value: XSD_STRING } };
  sets.push({ what: 'so:to as text instead of a link', quads: asText });
  return sets;
}

test('tester AC13: the developer\'s checker in jsonld.test.js fails when any triple is missing, extra or changed', async () => {
  const assertTriples = loadDeveloperChecker();
  const base = 'https://example.org/animals.json';
  const doc = accepted(ANIMALS).doc;
  const quads = await jsonld.toRDF(JSON.parse(ANIMALS), { base, documentLoader, safe: true });
  assert.doesNotThrow(() => assertTriples(quads, doc, 'control'));
  for (const broken of brokenQuadSets(quads)) {
    assert.throws(() => assertTriples(broken.quads, doc, broken.what), assert.AssertionError, broken.what);
  }
});

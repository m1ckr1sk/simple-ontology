'use strict';

// Tester's Task 1 tests. Run from the repo root with: node --test
// Covers: files exist, example file, byte-identical round trip of files in the
// saved format (AC 2, model half), order kept, only data-model fields written
// (AC 3, output half), model runs in Node without browser objects.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const MODEL_PATH = path.join(ROOT, 'model.js');
const { parseOntology, serializeOntology } = require(MODEL_PATH);
const { CONTEXT, CONTEXT_LINES, asFile, ctxText, randomDocs } = require('./helpers.js');

function load(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r.doc;
}

// Asserts that a file already in the saved format comes back byte for byte.
function assertRoundTrip(text, msg) {
  const out = serializeOntology(load(text));
  assert.ok(Buffer.from(out, 'utf8').equals(Buffer.from(text, 'utf8')),
    (msg || 'round trip differs') + '\n--- expected ---\n' + text + '\n--- actual ---\n' + out);
}

// ---------------------------------------------------------------- files

test('T1: required files exist', () => {
  for (const f of ['index.html', 'style.css', 'model.js', 'app.js', 'animals.json', '.gitattributes']) {
    assert.ok(fs.statSync(path.join(ROOT, f)).isFile(), f + ' missing');
  }
});

test('T1: animals.json equals the spec example byte for byte (independent check)', () => {
  // Written out by hand from the spec rather than extracted, so a wrong regex
  // in the other test cannot hide a difference.
  const expected =
    '{\n' +
    '  "@context": {\n' +
    '    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",\n' +
    '    "so": "https://m1ckr1sk.github.io/simple-ontology/vocab#",\n' +
    '    "nodes": "@graph",\n' +
    '    "name": "rdfs:label",\n' +
    '    "description": "rdfs:comment",\n' +
    '    "connections": "so:connection",\n' +
    '    "to": { "@id": "so:to", "@type": "@id" },\n' +
    '    "label": "so:label"\n' +
    '  },\n' +
    '  "nodes": [\n' +
    '    {\n' +
    '      "@id": "#Living%20thing",\n' +
    '      "name": "Living thing",\n' +
    '      "description": "Anything that is or was alive.",\n' +
    '      "connections": []\n' +
    '    },\n' +
    '    {\n' +
    '      "@id": "#Animal",\n' +
    '      "name": "Animal",\n' +
    '      "description": "A living thing that eats and moves.",\n' +
    '      "connections": [{ "to": "#Living%20thing", "label": "is a" }]\n' +
    '    },\n' +
    '    {\n' +
    '      "@id": "#Dog",\n' +
    '      "name": "Dog",\n' +
    '      "description": "A domesticated animal.",\n' +
    '      "connections": [{ "to": "#Animal", "label": "is a" }]\n' +
    '    },\n' +
    '    {\n' +
    '      "@id": "#Person",\n' +
    '      "name": "Person",\n' +
    '      "description": "A human being.",\n' +
    '      "connections": [\n' +
    '        { "to": "#Animal", "label": "is a" },\n' +
    '        { "to": "#Dog", "label": "owns" }\n' +
    '      ]\n' +
    '    }\n' +
    '  ]\n' +
    '}\n';
  assert.ok(fs.readFileSync(path.join(ROOT, 'animals.json')).equals(Buffer.from(expected, 'utf8')));
  assertRoundTrip(expected);
});

test('T1: index.html references only local files', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)\s*=\s*"([^"]*)"/gi)].map(m => m[1]);
  assert.ok(refs.length > 0);
  for (const r of refs) {
    assert.ok(!/^(https?:)?\/\//i.test(r), 'outside reference: ' + r);
  }
  assert.ok(refs.includes('model.js') && refs.includes('app.js') && refs.includes('style.css'), refs.join(','));
  // model.js must load before app.js
  assert.ok(html.indexOf('model.js') < html.indexOf('app.js'));
});

// ---------------------------------------------------------------- Node only

test('T1: model.js runs in a bare VM context with no browser or Node globals', () => {
  // No window, document, module, require or process: the browser branch is taken.
  const code = fs.readFileSync(MODEL_PATH, 'utf8');
  const sandbox = { JSON, Math, String, Number, Array, Object, RegExp, Error, SyntaxError };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'model.js' });
  // globalThis inside the context is the context itself.
  const api = vm.runInContext('globalThis.OntologyModel', sandbox);
  assert.ok(api, 'OntologyModel not exported in browser branch');
  const text = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
  const r = api.parseOntology(text);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(api.serializeOntology(r.doc), text);
});

// ---------------------------------------------------------------- round trip

test('AC2: saved-format file with 0, 1 and many connections round-trips byte for byte', () => {
  const text =
    '{\n' + CONTEXT_LINES +
    '  "nodes": [\n' +
    '    {\n' +
    '      "@id": "#None",\n' +
    '      "name": "None",\n' +
    '      "description": "",\n' +
    '      "connections": []\n' +
    '    },\n' +
    '    {\n' +
    '      "@id": "#One",\n' +
    '      "name": "One",\n' +
    '      "description": "x",\n' +
    '      "connections": [{ "to": "#None" }]\n' +
    '    },\n' +
    '    {\n' +
    '      "@id": "#Many",\n' +
    '      "name": "Many",\n' +
    '      "description": "y",\n' +
    '      "connections": [\n' +
    '        { "to": "#None", "label": "a" },\n' +
    '        { "to": "#One" },\n' +
    '        { "to": "#Many", "label": "self" },\n' +
    '        { "to": "#None", "label": "b" }\n' +
    '      ]\n' +
    '    }\n' +
    '  ]\n' +
    '}\n';
  assertRoundTrip(text);
});

test('AC2: single unlabelled connection and single labelled self-loop', () => {
  const text =
    '{\n' + CONTEXT_LINES + '  "nodes": [\n    {\n      "@id": "#Person",\n      "name": "Person",\n      "description": "A human being.",\n' +
    '      "connections": [{ "to": "#Person", "label": "knows" }]\n    }\n  ]\n}\n';
  assertRoundTrip(text);
  const doc = load(text);
  assert.deepStrictEqual(doc.nodes[0].connections, [{ to: 'Person', label: 'knows' }]);
});

test('AC2: several connections between the same pair with different labels are all kept, in order', () => {
  const doc = {
    nodes: [
      { name: 'A', description: '', connections: [
        { to: 'B', label: 'likes' }, { to: 'B', label: 'knows' }, { to: 'B', label: '' }, { to: 'B', label: 'Knows' }
      ] },
      { name: 'B', description: '', connections: [{ to: 'A', label: 'likes' }] }
    ]
  };
  const text = serializeOntology(doc);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);
});

test('AC2: the empty ontology round-trips byte for byte', () => {
  assertRoundTrip('{\n' + CONTEXT_LINES + '  "nodes": []\n}\n');
});

test('AC2: descriptions with special characters round-trip byte for byte', () => {
  const descriptions = [
    'Line one\nLine two\n\n\nLine five\n',
    '\nleading and trailing newline\n',
    'Tabs\tin\tthe\tmiddle',
    'Quotes "double" and \'single\'',
    'Back\\slash \\\\ double \\n not a newline',
    '</script><script>alert(1)</script>',
    '<!-- comment --> & &amp; <b>bold</b>',
    'Emoji 🐕🦊🧬👩‍👩‍👧 flags 🇬🇧 and skin tone 👍🏽',
    'Non-ASCII: café naïve Straße 日本語 한국어 עברית العربية Ελληνικά',
    'Line separator \u2028 and paragraph separator \u2029',
    'Controls \u0001 \u0008 \u000c \u001f and DEL \u007f',
    'NBSP\u00a0and zero width\u200bspace',
    '   surrounding spaces   ',
    'Forward / slash',
    ''
  ];
  const doc = {
    nodes: descriptions.map((d, i) => ({ name: 'N' + i, description: d, connections: [] }))
  };
  const text = serializeOntology(doc);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);
  // Output is valid JSON with the same strings.
  assert.deepStrictEqual(JSON.parse(text).nodes.map(n => n.description), descriptions);
  // Every value stays on its own line: line breaks are escaped, not raw.
  // '{', 10 context lines, '"nodes": [', 6 lines per node, ']', '}'.
  assert.strictEqual(text.split('\n').length - 1, 14 + descriptions.length * 6);
});

test('AC2 / AC12: a name containing <script> round-trips unchanged', () => {
  const name = '<script>alert("x")</script>';
  const doc = {
    nodes: [
      { name, description: 'd', connections: [{ to: name, label: '<img src=x onerror=alert(1)>' }] },
      { name: 'B', description: '', connections: [{ to: name, label: '' }] }
    ]
  };
  const text = serializeOntology(doc);
  assert.ok(text.includes('"name": "<script>alert(\\"x\\")</script>"'), text);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);
});

test('AC2: very long names, descriptions and labels round-trip', () => {
  const longName = 'N'.repeat(10000) + ' ' + '名'.repeat(5000);
  const doc = {
    nodes: [
      { name: longName, description: 'D'.repeat(200000), connections: [{ to: longName, label: 'L'.repeat(5000) }] }
    ]
  };
  const text = serializeOntology(doc);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);
});

test('AC2: surrounding spaces in names and to are written and read exactly as given (to matched exactly)', () => {
  // Names that clash ignoring case and spaces are refused on read (Task 2), so
  // the read check uses names that do not clash.
  const doc = {
    nodes: [
      { name: 'Dog', description: '', connections: [{ to: ' Cat ', label: 'x' }] },
      { name: ' Cat ', description: '', connections: [{ to: 'Dog', label: '' }] }
    ]
  };
  const text = serializeOntology(doc);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);

  // The writer alone does not alter names that differ only in case or spaces.
  const clashing = {
    nodes: [
      { name: 'Dog', description: '', connections: [{ to: ' Dog ', label: 'x' }] },
      { name: ' Dog ', description: '', connections: [{ to: 'Dog', label: '' }] }
    ]
  };
  assert.deepStrictEqual(JSON.parse(serializeOntology(clashing)), {
    '@context': CONTEXT,
    nodes: [
      { '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '#%20Dog%20', label: 'x' }] },
      { '@id': '#%20Dog%20', name: ' Dog ', description: '', connections: [{ to: '#Dog' }] }
    ]
  });
});

test('AC2: a 500-node, 1000-connection file in saved format round-trips byte for byte', () => {
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push({
      name: 'Node ' + i,
      description: 'Description ' + i + '\nsecond line',
      connections: [
        { to: 'Node ' + ((i + 1) % 500), label: 'is a' },
        { to: 'Node ' + ((i * 7) % 500), label: i % 3 ? 'part of' : '' }
      ]
    });
  }
  const doc = { nodes };
  const text = serializeOntology(doc);
  assertRoundTrip(text);
  assert.deepStrictEqual(load(text), doc);
});

test('AC2: random documents write, read and write to identical text (seeded)', () => {
  // The generator lives in helpers.js so the JSON-LD test can use the same docs.
  const docs = randomDocs();
  assert.strictEqual(docs.length, 200);
  for (let k = 0; k < docs.length; k++) {
    const doc = docs[k];
    const text = serializeOntology(doc);
    assert.doesNotThrow(() => JSON.parse(text), 'invalid JSON written for case ' + k);
    assertRoundTrip(text, 'case ' + k);
    assert.deepStrictEqual(load(text), doc, 'case ' + k);
  }
});

test('serializeOntology does not change the doc it is given', () => {
  const doc = {
    nodes: [{ name: 'A', description: 'd', connections: [{ to: 'A', label: '' }, { to: 'A', label: 'x' }] }]
  };
  const copy = JSON.parse(JSON.stringify(doc));
  serializeOntology(doc);
  assert.deepStrictEqual(doc, copy);
});

// ---------------------------------------------------------------- order

test('T1: node and connection order are kept, including non-alphabetical order', () => {
  const text =
    '{\n' + CONTEXT_LINES + '  "nodes": [\n' +
    '    {\n      "@id": "#zebra",\n      "name": "zebra",\n      "description": "",\n      "connections": [\n' +
    '        { "to": "#apple", "label": "z" },\n' +
    '        { "to": "#Mango", "label": "a" },\n' +
    '        { "to": "#zebra" },\n' +
    '        { "to": "#apple", "label": "b" }\n' +
    '      ]\n    },\n' +
    '    {\n      "@id": "#apple",\n      "name": "apple",\n      "description": "",\n      "connections": []\n    },\n' +
    '    {\n      "@id": "#Mango",\n      "name": "Mango",\n      "description": "",\n      "connections": []\n    }\n' +
    '  ]\n}\n';
  const doc = load(text);
  assert.deepStrictEqual(doc.nodes.map(n => n.name), ['zebra', 'apple', 'Mango']);
  assert.deepStrictEqual(doc.nodes[0].connections.map(c => c.to + '/' + c.label),
    ['apple/z', 'Mango/a', 'zebra/', 'apple/b']);
  assertRoundTrip(text);
});

// ---------------------------------------------------------------- AC 3 (output half)

test('AC3: extra fields at every level are absent from the saved output', () => {
  const input = JSON.stringify({
    '@context': CONTEXT,
    version: 2,
    positions: { Dog: { x: 1, y: 2 } },
    nodes: [
      { name: 'Dog', description: 'd', connections: [{ to: '#Dog', label: 'k', weight: 3, id: 'e1' }],
        x: 10, y: 20, colour: 'red', type: 'class', tags: ['a'] },
      { position: { x: 0, y: 0 }, connections: [], description: '', name: 'Cat', locked: true }
    ],
    edges: []
  });
  const doc = load(input);
  // In-memory doc holds only model fields.
  assert.deepStrictEqual(Object.keys(doc), ['nodes']);
  for (const n of doc.nodes) {
    assert.deepStrictEqual(Object.keys(n).sort(), ['connections', 'description', 'name']);
    for (const c of n.connections) assert.deepStrictEqual(Object.keys(c).sort(), ['label', 'to']);
  }
  const out = serializeOntology(doc);
  // '"type"', not 'type': the standard context contains "@type".
  for (const word of ['version', 'positions', 'weight', '"id"', '"x"', '"y"', 'colour', '"type"', 'tags', 'position', 'locked', 'edges']) {
    assert.ok(!out.includes(word), word + ' found in output:\n' + out);
  }
  assert.deepStrictEqual(JSON.parse(out), {
    '@context': CONTEXT,
    nodes: [
      { '@id': '#Dog', name: 'Dog', description: 'd', connections: [{ to: '#Dog', label: 'k' }] },
      { '@id': '#Cat', name: 'Cat', description: '', connections: [] }
    ]
  });
});

test('AC3: a doc with extra in-memory properties (e.g. layout data) still saves only model fields', () => {
  // Guards against the page attaching positions to nodes in later tasks.
  const doc = {
    nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: 'x', id: 7 }], position: { x: 1, y: 2 }, pinned: true }],
    layout: 'Hierarchy'
  };
  const out = serializeOntology(doc);
  assert.deepStrictEqual(JSON.parse(out), asFile([{ name: 'A', description: '', connections: [{ to: 'A', label: 'x' }] }]));
});

test('parse result doc does not share objects with a second parse', () => {
  const text = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
  const a = load(text);
  const b = load(text);
  a.nodes[0].name = 'changed';
  a.nodes[1].connections[0].label = 'changed';
  assert.strictEqual(b.nodes[0].name, 'Living thing');
  assert.strictEqual(b.nodes[1].connections[0].label, 'is a');
});

// ---------------------------------------------------------------- refusals Task 1 owns

test('T1: invalid JSON, wrong top level and missing nodes are refused without throwing', () => {
  const cases = ['', '   ', '\uFEFF', '{"nodes": []} trailing', "{'nodes': []}", '{"nodes": [],}',
    'true', '[{"nodes": []}]', ctxText('{"Nodes": []}'), ctxText('{"nodes": "[]"}'), ctxText('{"nodes": 0}')];
  for (const text of cases) {
    let r;
    assert.doesNotThrow(() => { r = parseOntology(text); }, JSON.stringify(text));
    assert.strictEqual(r.ok, false, JSON.stringify(text));
    assert.ok(typeof r.error.message === 'string' && r.error.message.length > 0);
  }
  for (const v of [null, 42, {}, Buffer.from('{"nodes":[]}')]) {
    assert.strictEqual(parseOntology(v).ok, false);
  }
});

test('T1: invalid JSON reports the right line where possible', () => {
  // Line reporting is fully Task 2 (AC 8); recorded here because Task 1 already returns it.
  const text = '{\n  "nodes": [\n    {\n      "name": "A",\n      "description": "",\n      "connections": [],\n    }\n  ]\n}\n';
  const r = parseOntology(text);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.line, 7, JSON.stringify(r.error));
});

'use strict';

// AC 13: the example file, and files the model writes, are valid JSON-LD.
// Run from the repo root with: node --test
//
// Uses jsonld.js, a test-only library that is never loaded by the page:
//   tests/lib/jsonld.min.js  - jsonld.js 9.0.0 (BSD-3-Clause, see tests/lib/LICENSE)
//   Source: https://registry.npmjs.org/jsonld/-/jsonld-9.0.0.tgz (package/dist/jsonld.min.js)
//   Tarball checked against npm's integrity
//     sha512-pjMIdkXfC1T2wrX9B9i2uXhGdyCmgec3qgMht+TDj+S0qX3bjWMQUfL7NeqEhuRTi8G5ESzmL9uGlST7nzSEWg==
//   SHA-256 of the copied jsonld.min.js:
//     380e91a398c55b86e88ba7aef93f7512e0a9540c7065e6e84190e0aa43bbf8ea
//
// Nothing may be fetched: fetch throws, XMLHttpRequest is left undefined, and
// the document loader records any URL it is asked for and refuses it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, 'lib', 'jsonld.min.js');
const LIB_SHA256 = '380e91a398c55b86e88ba7aef93f7512e0a9540c7065e6e84190e0aa43bbf8ea';

// The UMD bundle expects a browser-like `self`; set it in this file only.
if (typeof self === 'undefined') globalThis.self = globalThis;
globalThis.fetch = function () { throw new Error('fetch is not allowed in tests'); };
const jsonld = require(LIB);

const ROOT = path.join(__dirname, '..');
const { parseOntology, serializeOntology, nameToRef } = require(path.join(ROOT, 'model.js'));
const { randomDocs } = require('./helpers.js');

const BASE = 'https://example.org/animals.json';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SO = 'https://m1ckr1sk.github.io/simple-ontology/vocab#';
const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';

const fetched = [];
const documentLoader = async (url) => { fetched.push(url); throw new Error('fetch refused: ' + url); };

async function toRDF(text) {
  fetched.length = 0;
  const quads = await jsonld.toRDF(JSON.parse(text), { base: BASE, documentLoader, safe: true });
  assert.strictEqual(fetched.length, 0, 'fetched: ' + fetched.join(', '));
  return quads;
}

function literal(term, value) {
  return term.termType === 'Literal' && term.value === value && term.datatype.value === XSD_STRING &&
    !term.language;
}

// Checks the triples from a saved file against the doc it was written from:
// rdfs:label and rdfs:comment for each node, one blank node per connection with
// so:to and (when labelled) so:label, and nothing else.
function assertTriples(quads, doc, what) {
  for (const q of quads) assert.strictEqual(q.graph.termType, 'DefaultGraph', what);
  const iri = (name) => BASE + nameToRef(name);
  const used = new Set();
  const take = (pred) => {
    const i = quads.findIndex((q, k) => !used.has(k) && pred(q));
    assert.ok(i >= 0, what + ': triple not found');
    used.add(i);
    return quads[i];
  };

  // Blank-node triples, grouped by blank node.
  const blank = new Map();
  quads.forEach((q, k) => {
    if (q.subject.termType === 'BlankNode') {
      if (!blank.has(q.subject.value)) blank.set(q.subject.value, []);
      blank.get(q.subject.value).push(k);
    }
  });

  for (const n of doc.nodes) {
    const S = iri(n.name);
    take((q) => q.subject.termType === 'NamedNode' && q.subject.value === S &&
      q.predicate.value === RDFS + 'label' && literal(q.object, n.name));
    take((q) => q.subject.termType === 'NamedNode' && q.subject.value === S &&
      q.predicate.value === RDFS + 'comment' && literal(q.object, n.description));

    const expected = n.connections.map((c) => [iri(c.to), c.label === '' ? null : c.label]);
    const actual = [];
    quads.forEach((q, k) => {
      if (used.has(k) || q.subject.termType !== 'NamedNode' || q.subject.value !== S ||
        q.predicate.value !== SO + 'connection') return;
      assert.strictEqual(q.object.termType, 'BlankNode', what);
      used.add(k);
      const ks = blank.get(q.object.value) || [];
      blank.delete(q.object.value);
      let to = null;
      let label = null;
      let toCount = 0;
      let labelCount = 0;
      for (const b of ks) {
        const t = quads[b];
        used.add(b);
        if (t.predicate.value === SO + 'to') {
          toCount++;
          assert.strictEqual(t.object.termType, 'NamedNode', what + ': so:to is a link');
          to = t.object.value;
        } else if (t.predicate.value === SO + 'label') {
          labelCount++;
          assert.ok(literal(t.object, t.object.value), what);
          label = t.object.value;
        } else {
          assert.fail(what + ': unexpected triple on a connection: ' + t.predicate.value);
        }
      }
      assert.strictEqual(toCount, 1, what);
      assert.ok(labelCount <= 1, what);
      actual.push([to, label]);
    });
    const key = (p) => JSON.stringify(p);
    assert.deepStrictEqual(actual.map(key).sort(), expected.map(key).sort(), what + ': connections of ' + n.name);
  }
  const extra = quads.filter((q, k) => !used.has(k));
  assert.deepStrictEqual(extra, [], what + ': no other triples');
}

function load(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r.doc;
}

/* ---------------------------------------------------------------- tests */

test('AC13: jsonld.js is the recorded 9.0.0 bundle and loads without network access', () => {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(LIB)).digest('hex');
  assert.strictEqual(sha, LIB_SHA256);
  assert.strictEqual(typeof jsonld.toRDF, 'function');
  assert.strictEqual(typeof XMLHttpRequest, 'undefined');
});

test('AC13: animals.json gives the expected triples, fetching nothing', async () => {
  const text = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
  const quads = await toRDF(text);
  assertTriples(quads, load(text), 'animals.json');
  // Spot checks written out by hand.
  const has = (s, p, o) => quads.some((q) => q.subject.value === s && q.predicate.value === p && q.object.value === o);
  assert.ok(has(BASE + '#Living%20thing', RDFS + 'label', 'Living thing'));
  assert.ok(has(BASE + '#Dog', RDFS + 'comment', 'A domesticated animal.'));
  const conn = quads.find((q) => q.subject.value === BASE + '#Animal' && q.predicate.value === SO + 'connection');
  assert.ok(has(conn.object.value, SO + 'to', BASE + '#Living%20thing'));
  assert.ok(has(conn.object.value, SO + 'label', 'is a'));
  assert.strictEqual(quads.length, 4 * 2 + 4 * 3);
});

test('AC13: the triple check itself fails when the triples do not match the doc', async () => {
  const text = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
  const quads = await toRDF(text);
  const wrongs = [
    (d) => { d.nodes[3].connections[1].label = 'walks'; },
    (d) => { d.nodes[3].connections[1].label = ''; },
    (d) => { d.nodes[3].connections.pop(); },
    (d) => { d.nodes[2].connections[0].to = 'Person'; },
    (d) => { d.nodes[0].description = ''; },
    (d) => { d.nodes[0].name = 'Living Thing'; },
    (d) => { d.nodes.pop(); }
  ];
  for (const wrong of wrongs) {
    const doc = load(text);
    wrong(doc);
    assert.throws(() => assertTriples(quads, doc, 'wrong'), assert.AssertionError, String(wrong));
  }
});

test('AC13: the empty ontology gives no triples', async () => {
  assert.deepStrictEqual(await toRDF(serializeOntology({ nodes: [] })), []);
});

test('AC13: a doc with tricky names, empty descriptions, loops and unlabelled connections', async () => {
  const names = ['Living thing', ' spaced ', 'a#b', '%', '100%20', 'a/b?c=d&e', 'x:y', '\'()*!~', '<script>alert(1)</script>',
    '🐕🦊', 'Café', 'Me\u0301lange', '"quoted" \\ back', 'line\nbreak', '@id', '_:b0', 'http://example.org/x'];
  const doc = {
    nodes: names.map((name, i) => ({
      name,
      description: i % 3 === 0 ? '' : 'Description of ' + name,
      connections: [
        { to: names[(i + 1) % names.length], label: 'next' },
        { to: name, label: '' },
        { to: names[(i + 1) % names.length], label: i % 2 ? '@type' : 'is a' }
      ]
    }))
  };
  const text = serializeOntology(doc);
  assert.deepStrictEqual(load(text), doc);
  assertTriples(await toRDF(text), doc, 'tricky');
});

test('AC13: a 500-node, 1,000-connection file', async () => {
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
  const quads = await toRDF(text);
  assertTriples(quads, doc, '500 nodes');
});

test('AC13: the 200 seeded random docs from the Task 1 tests', async () => {
  const docs = randomDocs();
  assert.strictEqual(docs.length, 200);
  for (let k = 0; k < docs.length; k++) {
    const text = serializeOntology(docs[k]);
    assertTriples(await toRDF(text), load(text), 'random doc ' + k);
  }
});

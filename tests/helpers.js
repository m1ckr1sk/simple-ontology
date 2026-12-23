'use strict';

// Shared test helpers. Not a *.test.js file, so `node --test` does not run it.
// CONTEXT and CONTEXT_LINES are typed by hand from the spec's example, not
// imported from model.js, so a wrong context in the model is caught.

const CONTEXT = {
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  so: 'https://m1ckr1sk.github.io/simple-ontology/vocab#',
  nodes: '@graph',
  name: 'rdfs:label',
  description: 'rdfs:comment',
  connections: 'so:connection',
  to: { '@id': 'so:to', '@type': '@id' },
  label: 'so:label'
};

// The context lines exactly as the spec's example writes them, ending with the comma.
const CONTEXT_LINES =
  '  "@context": {\n' +
  '    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",\n' +
  '    "so": "https://m1ckr1sk.github.io/simple-ontology/vocab#",\n' +
  '    "nodes": "@graph",\n' +
  '    "name": "rdfs:label",\n' +
  '    "description": "rdfs:comment",\n' +
  '    "connections": "so:connection",\n' +
  '    "to": { "@id": "so:to", "@type": "@id" },\n' +
  '    "label": "so:label"\n' +
  '  },\n';

// A node's reference, as the spec's "Web addresses" describes it.
function ref(name) { return '#' + encodeURIComponent(name); }

function encodable(s) {
  if (typeof s !== 'string') return false;
  try { encodeURIComponent(s); return true; } catch (e) { return false; }
}

// { '@context': CONTEXT, nodes } with the nodes left exactly as given.
function withContext(nodes) {
  return { '@context': CONTEXT, nodes };
}

// Like withContext, but in the saved form: '@id' first on each node whose name
// is encodable text, and every text `to` turned into a reference. Other values
// (wrong types, missing fields) are left untouched.
function asFile(nodes) {
  if (!Array.isArray(nodes)) return withContext(nodes);
  return withContext(nodes.map((n) => {
    if (n === null || typeof n !== 'object' || Array.isArray(n)) return n;
    const out = {};
    if (Object.prototype.hasOwnProperty.call(n, 'name') && encodable(n.name)) out['@id'] = ref(n.name);
    for (const k of Object.keys(n)) {
      if (k === 'connections' && Array.isArray(n.connections)) {
        out.connections = n.connections.map((c) => {
          if (c === null || typeof c !== 'object' || Array.isArray(c)) return c;
          const cc = {};
          for (const ck of Object.keys(c)) cc[ck] = (ck === 'to' && typeof c.to === 'string') ? ref(c.to) : c[ck];
          return cc;
        });
      } else {
        out[k] = n[k];
      }
    }
    return out;
  }));
}

// Puts the standard context into the raw text of a top-level JSON object,
// working on the string so that keys such as "__proto__" survive.
// ctxText('{}') -> '{"@context":{...}}'; ctxText('{"nodes":[]}') -> '{"@context":{...},"nodes":[]}'
function ctxText(t) {
  const i = t.indexOf('{');
  if (i < 0) throw new Error('ctxText needs an object: ' + t);
  const rest = t.slice(i + 1);
  const ctx = '"@context":' + JSON.stringify(CONTEXT);
  return t.slice(0, i + 1) + ctx + (/^\s*\}/.test(rest) ? '' : ',') + rest;
}

// The 200 seeded random docs from the Task 1 round-trip test.
function randomDocs() {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const alphabet = ['a', 'Z', ' ', '"', '\\', '/', '\n', '\t', '\r', '<', '>', '&', 'é', '日', '🐕', '\u2028', '\u0000', '{', '}', ',', ':', '[', ']'];
  const str = (max) => { let s = ''; const n = Math.floor(rnd() * max); for (let i = 0; i < n; i++) s += alphabet[Math.floor(rnd() * alphabet.length)]; return s; };
  const docs = [];
  for (let k = 0; k < 200; k++) {
    const count = Math.floor(rnd() * 5);
    const names = [];
    for (let i = 0; i < count; i++) names.push('n' + i + str(6));
    docs.push({
      nodes: names.map(name => ({
        name,
        description: str(20),
        connections: Array.from({ length: Math.floor(rnd() * 4) }, () => ({
          to: names[Math.floor(rnd() * names.length)],
          label: rnd() < 0.3 ? '' : str(8).trim() // labels are trimmed on read
        }))
      }))
    });
  }
  // Exact repeats (same source, target and label) are removed on read, so
  // drop them here, after generating, so the random sequence is unchanged.
  for (const doc of docs) {
    for (const n of doc.nodes) {
      const seen = new Set();
      n.connections = n.connections.filter((c) => {
        const key = JSON.stringify([c.to, c.label]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
  }
  return docs;
}

module.exports = { CONTEXT, CONTEXT_LINES, ref, withContext, asFile, ctxText, randomDocs };

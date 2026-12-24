'use strict';

// Tester's Task 12 tests: edge cases of the Network layout helpers and
// the layout messages. Browser behaviour is checked separately with the
// real page in Chrome and Edge.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile } = require('./helpers.js');

function n(name, connections) {
  return { name, description: '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
function doc(nodes) { return { nodes }; }
function parsed(nodes) {
  const r = Model.parseOntology(JSON.stringify(asFile(nodes)));
  assert.ok(r.ok !== false && r.doc, 'parses: ' + JSON.stringify(r.error));
  return r.doc;
}
const ANIMALS = Model.parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8')).doc;
const texts = list => list.map(c => c.text);
const labels = list => list.map(c => c.label);

// ====================================================== initialLayout

test('T12 tester: initialLayout - "is a" only to missing nodes opens in Network', () => {
  assert.strictEqual(app.initialLayout(doc([n('A', [['Ghost', 'is a']]), n('B', [['Phantom', 'is a']])])), 'network');
  // Case of the target matters: "a" is missing when only "A" exists.
  assert.strictEqual(app.initialLayout(doc([n('A'), n('B', [['a', 'is a']])])), 'network');
  // Through the real parser too (the file keeps the connection to a missing node).
  assert.strictEqual(app.initialLayout(parsed([n('A', [['Ghost', 'is a']]), n('B', [['A', 'owns']])])), 'network');
  // One drawn "is a" among many to missing nodes is enough.
  assert.strictEqual(app.initialLayout(doc([n('A', [['Ghost', 'is a'], ['B', 'is a']]), n('B')])), 'hierarchy');
});

test('T12 tester: initialLayout - look-alikes of "is a" do not count', () => {
  for (const label of ['Is a', 'IS A', 'is  a', 'is\u00a0a', 'is a\u200b', 'is_a', 'isa', 'is an', '\u0456s a']) {
    assert.strictEqual(app.initialLayout(doc([n('A', [['B', label]]), n('B')])), 'network', JSON.stringify(label));
  }
  // The parser trims spaces at the ends, so " is a " from a file becomes "is a".
  assert.strictEqual(app.initialLayout(parsed([n('A', [['B', ' is a ']]), n('B')])), 'hierarchy');
});

test('T12 tester: initialLayout - loops, unlabelled, odd names and empty docs', () => {
  assert.strictEqual(app.initialLayout(doc([n('A', [['A', 'is a']])])), 'hierarchy', 'self-loop is drawn');
  assert.strictEqual(app.initialLayout(doc([n('A', [['B']]), n('B', [['A', '']])])), 'network');
  assert.strictEqual(app.initialLayout(doc([n('__proto__', [['constructor', 'is a']]), n('constructor')])), 'hierarchy');
  assert.strictEqual(app.initialLayout(doc([n('<script>alert(1)</script>', [['B', 'is a']]), n('B')])), 'hierarchy');
  assert.strictEqual(app.initialLayout({ nodes: [] }), 'network');
  assert.strictEqual(app.initialLayout(undefined), 'network');
  assert.strictEqual(app.initialLayout({}), 'network');
  assert.strictEqual(app.initialLayout(ANIMALS), 'hierarchy');
});

test('T12 tester: drawnLabelCounts - repeats once, missing targets and odd labels', () => {
  const c = app.drawnLabelCounts(doc([
    n('A', [['B', 'is a'], ['B', 'is a'], ['B', '__proto__'], ['B', 'constructor'], ['Ghost', 'owns'], ['A', 'owns']]),
    n('B', [['A', 'is a']])
  ]));
  assert.strictEqual(c.get('is a'), 2, 'A->B once (repeat), B->A once');
  assert.strictEqual(c.get('__proto__'), 1);
  assert.strictEqual(c.get('constructor'), 1);
  assert.strictEqual(c.get('owns'), 1, 'loop counts, Ghost does not');
  assert.strictEqual(app.rankCount(doc([n('A', [['Ghost', 'owns']])]), 'owns'), 0);
  assert.strictEqual(app.rankCount(doc([]), 'is a'), 0);
});

// ====================================================== rankLabelChoices

test('T12 tester: rankLabelChoices - "is a" first even when others sort before it', () => {
  const d = doc([n('A', [['B', 'a'], ['B', 'Is a'], ['B', '0'], ['B', 'aaa'], ['B', '!']]), n('B')]);
  const list = app.rankLabelChoices(d, 'is a');
  assert.strictEqual(list[0].label, 'is a');
  assert.strictEqual(list[0].text, 'is a (0)');
  assert.strictEqual(list[0].count, 0);
  assert.strictEqual(list.length, 6);
  assert.deepStrictEqual(new Set(labels(list)), new Set(['is a', 'a', 'Is a', '0', 'aaa', '!']));
  assert.strictEqual(list.filter(c => c.label === 'is a').length, 1);
});

test('T12 tester: rankLabelChoices - order does not depend on file order', () => {
  const ls = ['zebra', 'Apple', 'apple', 'Banana', 'b', 'cafe\u0301', 'caf\u00e9', '10', '9', '\u00c5', 'A'];
  const make = order => doc([n('A', order.map(l => ['B', l])), n('B')]);
  const one = labels(app.rankLabelChoices(make(ls), 'is a'));
  const two = labels(app.rankLabelChoices(make(ls.slice().reverse()), 'is a'));
  assert.deepStrictEqual(one, two);
  // Map and doc give the same list.
  assert.deepStrictEqual(app.rankLabelChoices(app.drawnLabelCounts(make(ls)), 'is a'), app.rankLabelChoices(make(ls), 'is a'));
});

test('T12 tester: rankLabelChoices - blank labels never listed; current blank/is a/undefined not added', () => {
  const d = doc([n('A', [['B'], ['B', '']]), n('B')]);
  assert.deepStrictEqual(texts(app.rankLabelChoices(d, 'is a')), ['is a (0)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices(d, '')), ['is a (0)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices(d, undefined)), ['is a (0)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices(d, null)), ['is a (0)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices(doc([]), 'is a')), ['is a (0)']);
});

test('T12 tester: rankLabelChoices - a chosen label that is gone is listed at (0), in sorted place', () => {
  const d = doc([n('A', [['B', 'apple'], ['B', 'zebra'], ['Ghost', 'owns']]), n('B')]);
  const list = app.rankLabelChoices(d, 'owns');
  assert.deepStrictEqual(texts(list), ['is a (0)', 'apple (1)', 'owns (0)', 'zebra (1)']);
  assert.strictEqual(list[2].count, 0);
  // Not listed when it is not the current one.
  assert.deepStrictEqual(texts(app.rankLabelChoices(d, 'is a')), ['is a (0)', 'apple (1)', 'zebra (1)']);
});

test('T12 tester: rankLabelChoices - cut at 40 graphemes, exact labels kept, same start gets (2)', () => {
  const forty = 'x'.repeat(40);
  const l41a = forty + 'A';
  const l41b = forty + 'B';
  const d = doc([n('A', [['B', forty], ['B', l41a], ['B', l41b]]), n('B')]);
  const list = app.rankLabelChoices(d, 'is a');
  assert.deepStrictEqual(labels(list).slice(1), [forty, l41a, l41b]);
  assert.strictEqual(list[1].text, forty + ' (1)', 'exactly 40: no ellipsis');
  assert.strictEqual(list[2].text, forty + '\u2026 (1)');
  assert.strictEqual(list[3].text, forty + '\u2026 (2) (1)');
  // Graphemes, not code units: 41 family emoji / combining letters.
  const fam = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const emoji = fam.repeat(41);
  const comb = 'e\u0301'.repeat(41);
  const l2 = app.rankLabelChoices(doc([n('A', [['B', emoji], ['B', comb]]), n('B')]), 'is a');
  const byLabel = new Map(l2.map(c => [c.label, c.text]));
  assert.strictEqual(byLabel.get(emoji), fam.repeat(40) + '\u2026 (1)');
  assert.strictEqual(byLabel.get(comb), 'e\u0301'.repeat(40) + '\u2026 (1)');
});

test('T12 tester: rankLabelChoices - look-alikes get (2), (3); "is a" look-alike after "is a"', () => {
  const d = doc([n('A', [['B', 'is a'], ['B', 'is a\u200b'], ['B', 'caf\u00e9'], ['B', 'cafe\u0301'], ['B', 'caf\u00e9\u200b']]), n('B')]);
  const list = app.rankLabelChoices(d, 'is a');
  assert.strictEqual(list[0].text, 'is a (1)');
  const t = texts(list);
  assert.ok(t.includes('is a\u200b (2) (1)'), JSON.stringify(t));
  const cafes = t.filter(x => x.startsWith('caf'));
  assert.strictEqual(cafes.length, 3);
  assert.deepStrictEqual(new Set(cafes.map(x => x.replace(/^caf(\u00e9|e\u0301)\u200b?/, ''))), new Set([' (1)', ' (2) (1)', ' (3) (1)']));
  // All texts are different, so the list can be told apart.
  assert.strictEqual(new Set(t.map(x => x.normalize('NFC').replace(/\u200b/g, ''))).size, t.length);
});

test('T12 tester: rankLabelChoices - markup and control characters shown as text, counts with separators', () => {
  const edges = [];
  for (let i = 0; i < 1200; i++) edges.push(['T' + i, '<script>alert(1)</script>']);
  const nodes = [n('A', edges.concat([['T0', 'a\u0007b'], ['T0', '\u202Eevil']]))];
  for (let i = 0; i < 1200; i++) nodes.push(n('T' + i));
  const list = app.rankLabelChoices(doc(nodes), 'is a');
  const s = list.find(c => c.label === '<script>alert(1)</script>');
  assert.strictEqual(s.text, '<script>alert(1)</script> (1,200)');
  assert.strictEqual(s.count, 1200);
  assert.strictEqual(list.find(c => c.label === 'a\u0007b').text, 'a\uFFFDb (1)');
  assert.ok(!list.find(c => c.label === '\u202Eevil').text.includes('\u202E'), 'bidi control removed');
});

// ====================================================== layoutEdges

const E = (s, t, label) => ({ data: { id: 'e' + JSON.stringify([s, t, label || '']), source: 'n' + s, target: 'n' + t } });

test('T12 tester: layoutEdges - loops dropped, one per pair either way, first kept', () => {
  const list = [E('A', 'A', 'self'), E('B', 'A', 'x'), E('A', 'B', 'y'), E('A', 'B', 'z'), E('A', 'C'), E('C', 'A', 'q'), E('B', 'B')];
  const out = app.layoutEdges(list);
  assert.deepStrictEqual(out, [list[1], list[4]]);
  assert.strictEqual(out[0], list[1], 'same objects, not copies');
  assert.deepStrictEqual(app.layoutEdges([E('A', 'A'), E('A', 'A', 'x')]), []);
  assert.deepStrictEqual(app.layoutEdges([]), []);
  assert.deepStrictEqual(app.layoutEdges(null), []);
  assert.deepStrictEqual(app.layoutEdges(undefined), []);
  assert.deepStrictEqual(app.layoutEdges([null, {}, { data: null }, E('A', 'B')]).length, 1);
});

test('T12 tester: layoutEdges - names that differ by case are different nodes; star of 100 keeps 100', () => {
  assert.strictEqual(app.layoutEdges([E('a', 'B'), E('A', 'B'), E('A', 'b')]).length, 3);
  const star = [];
  for (let i = 0; i < 100; i++) { star.push(E('Hub', 'L' + i, 'has')); star.push(E('L' + i, 'Hub', 'in')); }
  assert.strictEqual(app.layoutEdges(star).length, 100);
});

test('T12 tester: layoutEdges - on docToElements output of a real doc', () => {
  const d = parsed([n('A', [['B', 'is a'], ['B', 'owns'], ['A', 'self'], ['Ghost', 'x']]), n('B', [['A', 'back']]), n('C')]);
  const els = app.docToElements(d, null, s => s.length * 7, s => s.length * 6);
  const out = app.layoutEdges(els.edges);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0], els.edges[0]);
  assert.ok(els.edges.every(e => e.data.rank === false), 'Network ranks nothing');
});

// ====================================================== withSeededRandom

test('T12 tester: withSeededRandom - Math.random put back after a throw, nested and replaced', () => {
  const original = Math.random;
  assert.throws(() => app.withSeededRandom(1, () => { Math.random(); throw new Error('boom'); }), /boom/);
  assert.strictEqual(Math.random, original);
  // Even if fn replaces Math.random itself.
  app.withSeededRandom(1, () => { Math.random = () => 0.5; });
  assert.strictEqual(Math.random, original);
  // Nested: the inner one restores the outer seeded one, then the outer restores the original.
  let outerAfter;
  app.withSeededRandom(1, () => {
    const outer = Math.random;
    app.withSeededRandom(2, () => { assert.notStrictEqual(Math.random, outer); });
    outerAfter = Math.random === outer;
  });
  assert.ok(outerAfter);
  assert.strictEqual(Math.random, original);
  // A throw in a nested one restores both levels.
  assert.throws(() => app.withSeededRandom(1, () => app.withSeededRandom(2, () => { throw new TypeError('x'); })), TypeError);
  assert.strictEqual(Math.random, original);
});

test('T12 tester: withSeededRandom - repeatable sequence in [0, 1), seeds differ, odd seeds coerced', () => {
  const take = (seed, k) => app.withSeededRandom(seed, () => Array.from({ length: k }, () => Math.random()));
  const a = take(app.NETWORK_SEED, 2000);
  assert.deepStrictEqual(a, take(app.NETWORK_SEED, 2000));
  assert.ok(a.every(x => x >= 0 && x < 1));
  assert.ok(new Set(a).size > 1990, 'not stuck');
  const mean = a.reduce((s, x) => s + x, 0) / a.length;
  assert.ok(mean > 0.45 && mean < 0.55, 'roughly uniform: ' + mean);
  assert.notDeepStrictEqual(take(1, 10), take(2, 10));
  assert.ok(take(0, 10).every(x => x >= 0 && x < 1), 'seed 0 works');
  assert.deepStrictEqual(take(-1, 5), take(4294967295, 5), 'coerced to uint32');
  assert.strictEqual(app.withSeededRandom(5, () => 'value'), 'value');
});

// ====================================================== separateNodes

function overlaps(list, gap) {
  const bad = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const ox = (a.w + b.w) / 2 + gap - Math.abs(a.x - b.x);
      const oy = (a.h + b.h) / 2 + gap - Math.abs(a.y - b.y);
      if (ox > 1e-6 && oy > 1e-6) bad.push([a.id, b.id]);
    }
  }
  return bad;
}
function pile(k, w, h, spread, seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  return Array.from({ length: k }, (_, i) => ({ id: 'n' + i, x: spread ? rnd() * spread : 0, y: spread ? rnd() * spread : 0, w: typeof w === 'function' ? w(i) : w, h }));
}

test('T12 tester: separateNodes - empty, single, null, bad gap', () => {
  assert.deepStrictEqual(app.separateNodes([], 16), []);
  assert.deepStrictEqual(app.separateNodes(null, 16), []);
  assert.deepStrictEqual(app.separateNodes(undefined), []);
  const one = [{ id: 'a', x: 1, y: 2, w: 3, h: 4 }];
  const out = app.separateNodes(one, 16);
  assert.deepStrictEqual(out, one);
  assert.notStrictEqual(out[0], one[0], 'a copy');
  // Negative or missing gap counts as 0: touching boxes stay.
  const touching = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', x: 10, y: 0, w: 10, h: 10 }];
  assert.deepStrictEqual(app.separateNodes(touching, -5), touching);
  assert.deepStrictEqual(app.separateNodes(touching), touching);
});

test('T12 tester: separateNodes - boxes exactly gap apart are left alone', () => {
  const list = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) list.push({ id: i + ',' + j, x: i * 116, y: j * 56, w: 100, h: 40 });
  assert.deepStrictEqual(app.separateNodes(list, 16), list);
});

test('T12 tester: separateNodes - all nodes at one point: finishes quickly, deterministic, input untouched', () => {
  for (const k of [2, 3, 10, 100, 500]) {
    const input = pile(k, 120, 40, 0);
    const frozen = JSON.stringify(input);
    const t0 = Date.now();
    const out = app.separateNodes(input, 16);
    const ms = Date.now() - t0;
    assert.strictEqual(JSON.stringify(input), frozen, 'input untouched');
    assert.strictEqual(out.length, k);
    assert.deepStrictEqual(out.map(o => o.id), input.map(o => o.id), 'same order and ids');
    assert.ok(out.every(o => Number.isFinite(o.x) && Number.isFinite(o.y)), 'finite');
    assert.deepStrictEqual(app.separateNodes(pile(k, 120, 40, 0), 16), out, 'deterministic');
    assert.ok(ms < 3000, k + ' nodes took ' + ms + ' ms');
  }
});

// The function promises "no two boxes are closer than gap px".
test('T12 tester: separateNodes - piles of 150 to 500 same-size nodes end with no overlaps', () => {
  const left = [];
  for (const [k, spread] of [[150, 0], [200, 0], [500, 0], [200, 10], [500, 100], [500, 300]]) {
    const out = app.separateNodes(pile(k, 120, 40, spread, 7), 16);
    const bad = overlaps(out, 16).length;
    if (bad) left.push(k + ' nodes in ' + spread + 'px: ' + bad + ' overlapping pairs');
  }
  assert.deepStrictEqual(left, []);
});

test('T12 tester: separateNodes - mixed sizes in a small area (real-ish label boxes)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const input = pile(500, i => 40 + ((i * 37) % 130), 30 + (seed * 11) % 70, 300, seed);
    const out = app.separateNodes(input, 16);
    assert.deepStrictEqual(overlaps(out, 16), [], 'seed ' + seed);
    assert.deepStrictEqual(app.separateNodes(input, 16), out, 'deterministic');
  }
});

test('T12 tester: separateNodes - a line of nodes on top of each other and a very wide box', () => {
  const line = Array.from({ length: 50 }, (_, i) => ({ id: 'l' + i, x: i, y: 0, w: 160, h: 100 }));
  assert.deepStrictEqual(overlaps(app.separateNodes(line, 16), 16), []);
  const wide = [{ id: 'w', x: 0, y: 0, w: 5000, h: 20 }].concat(Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, x: i * 10, y: 0, w: 20, h: 20 })));
  assert.deepStrictEqual(overlaps(app.separateNodes(wide, 16), 16), []);
});

test('T12 tester: separateNodes - fix round 1 guarantee: hard cases end with no overlaps, deterministic, finite', () => {
  const cases = [
    pile(500, 400, 200, 0),                                   // big boxes, one point
    pile(500, i => (i % 2 ? 900 : 20), 30, 50, 3),            // very uneven widths
    pile(300, 1, 1, 0),                                       // tiny boxes
    Array.from({ length: 200 }, (_, i) => ({ id: 'c' + i, x: 0, y: i * 0.001, w: 2000, h: 1 })) // very wide, stacked
  ];
  for (const input of cases) {
    const out = app.separateNodes(input, 16);
    assert.deepStrictEqual(overlaps(out, 16), [], input.length + ' nodes');
    assert.ok(out.every(o => Number.isFinite(o.x) && Number.isFinite(o.y)));
    assert.deepStrictEqual(app.separateNodes(input, 16), out);
  }
});

test('T12 tester: labelGap kept under its old name hierarchyNodeSep', () => {
  assert.strictEqual(typeof app.labelGap, 'function');
  if ('hierarchyNodeSep' in app) assert.strictEqual(app.hierarchyNodeSep, app.labelGap);
});

// ====================================================== graphKey

const els = (nodes, edges) => ({ nodes: nodes.map(id => ({ data: { id } })), edges: edges.map(id => ({ data: { id } })) });

test('T12 tester: graphKey - Network ignores the ranking label; Hierarchy does not', () => {
  const e = els(['nA', 'nB'], ['e1']);
  assert.strictEqual(app.graphKey(e, 'network', 'is a'), app.graphKey(e, 'network', 'owns'));
  assert.strictEqual(app.graphKey(e, 'network', 'is a'), app.graphKey(e, 'network', undefined));
  assert.notStrictEqual(app.graphKey(e, 'hierarchy', 'is a'), app.graphKey(e, 'hierarchy', 'Is a'));
  assert.notStrictEqual(app.graphKey(e, 'hierarchy', 'is a'), app.graphKey(e, 'network', 'is a'));
});

test('T12 tester: graphKey - ids are not joined ambiguously; order counts', () => {
  assert.notStrictEqual(app.graphKey(els(['na,nb'], []), 'network'), app.graphKey(els(['na', 'nb'], []), 'network'));
  assert.notStrictEqual(app.graphKey(els(['na'], ['x']), 'network'), app.graphKey(els(['na', 'x'], []), 'network'));
  assert.notStrictEqual(app.graphKey(els(['na', 'nb'], []), 'network'), app.graphKey(els(['nb', 'na'], []), 'network'));
  assert.notStrictEqual(app.graphKey(els(['n"]'], []), 'network'), app.graphKey(els(['n'], []), 'network'));
  // Same doc drawn twice gives the same key.
  const m = s => s.length * 7;
  assert.strictEqual(
    app.graphKey(app.docToElements(ANIMALS, 'is a', m, m), 'hierarchy', 'is a'),
    app.graphKey(app.docToElements(ANIMALS, 'is a', m, m), 'hierarchy', 'is a'));
});

// ====================================================== messages

test('T12 tester: messages - exact text, long and markup labels', () => {
  assert.strictEqual(app.arrangedMessage('network', 'owns', 0), 'Arranged as a network.');
  assert.strictEqual(app.arrangedMessage('hierarchy', 'is a', 3), 'Arranged as a hierarchy, ranked by "is a".');
  assert.strictEqual(app.arrangedMessage('hierarchy', 'is a', 0),
    'Arranged as a hierarchy, ranked by "is a". No connections have that label, so all nodes are in one row. Choose another label in Rank by.');
  assert.strictEqual(app.rankedMessage('owns', 1), 'Ranked by "owns".');
  assert.strictEqual(app.rankedMessage('owns', 0),
    'Ranked by "owns". No connections have that label, so all nodes are in one row. Choose another label in Rank by.');
  assert.strictEqual(app.rankedMessage('<script>alert(1)</script>', 2), 'Ranked by "<script>alert(1)</script>".');
  assert.strictEqual(app.rankedMessage('y'.repeat(60), 2), 'Ranked by "' + 'y'.repeat(40) + '\u2026".');
  assert.strictEqual(app.rankGoneSentence('owns'), 'No connections are labelled "owns" now, so Hierarchy has nothing to rank by.');
});

test('T12 tester: networkOpenedSentence - near "is a" labels named; missing ones not', () => {
  const base = 'Shown as a network, as it has no "is a" connections.';
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['B', 'Is a']]), n('B')])),
    base + ' Labels must match exactly, so "Is a" doesn\'t count. To rank by it, choose Hierarchy, then Rank by.');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['B', 'is  a']]), n('B')])),
    base + ' Labels must match exactly, so "is  a" doesn\'t count. To rank by it, choose Hierarchy, then Rank by.');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'Is a']]), n('B')])), base, 'not drawn: not mentioned');
  // Fix round 1: when every "is a" connection goes to a missing node, the sentence says so.
  const one = 'Its "is a" connection goes to a missing node, so it is shown as a network.';
  const many = 'Its "is a" connections go to missing nodes, so it is shown as a network.';
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a']]), n('B')])), one);
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a']]), n('B', [['Phantom', 'is a']])])), many);
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a']]), n('B', [['Ghost', 'is a']])])), many, 'two connections to one missing name');
  assert.strictEqual(app.networkOpenedSentence(parsed([n('A', [['Ghost', 'is a'], ['B', 'owns']]), n('B')])), one, 'with other drawn labels');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a'], ['B', 'Is a']]), n('B')])),
    one + ' Labels must match exactly, so "Is a" doesn\'t count. To rank by it, choose Hierarchy, then Rank by.');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['<script>x</script>', 'is a']]), n('B')])), one, 'markup missing name not echoed');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [[' A ', 'is a']]), n('B')])), one, '" A " is not "A"');
  assert.strictEqual(app.networkOpenedSentence(doc([])), '');
  assert.strictEqual(app.openedMessage('web.json', doc([n('A', [['Ghost', 'is a']])]), 1, false, 'network'),
    'Opened web.json: 1 node, 1 connection. ' + one + ' 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "' +
    app.problemsHeading(1).replace(/ \(.*$/, '') + '" before downloading.');
  // A file whose "is a" connections all go to existing nodes keeps the old sentence path (opens in Hierarchy, no sentence needed).
  assert.strictEqual(app.initialLayout(doc([n('A', [['B', 'is a']]), n('B')])), 'hierarchy');
});

// ====================================================== keys on radios, selects and text boxes (fix round 1)

function ke(target, key, mods) {
  const m = mods || {};
  return { key, code: key.length === 1 && /[a-z]/i.test(key) ? 'Key' + key.toUpperCase() : '', keyCode: key.toUpperCase().charCodeAt(0),
    ctrlKey: !!m.ctrl, metaKey: !!m.meta, shiftKey: !!m.shift, altKey: !!m.alt, isComposing: false, target };
}
const T = {
  radio: { tagName: 'INPUT', type: 'radio' }, checkbox: { tagName: 'INPUT', type: 'checkbox' }, button: { tagName: 'BUTTON' },
  file: { tagName: 'INPUT', type: 'file' }, text: { tagName: 'INPUT', type: 'text' }, search: { tagName: 'INPUT', type: 'search' },
  untyped: { tagName: 'INPUT' }, textarea: { tagName: 'TEXTAREA' }, editable: { tagName: 'DIV', isContentEditable: true },
  select: { tagName: 'SELECT' }, body: { tagName: 'BODY' }
};

test('T12 tester: undoShortcut - works on radios, buttons and selects; not in text entry', () => {
  for (const k of ['radio', 'checkbox', 'button', 'file', 'select', 'body']) {
    assert.strictEqual(app.undoShortcut(ke(T[k], 'z', { ctrl: true })), 'undo', k);
    assert.strictEqual(app.undoShortcut(ke(T[k], 'Z', { ctrl: true, shift: true })), 'redo', k);
    assert.strictEqual(app.undoShortcut(ke(T[k], 'z', { meta: true })), 'undo', k + ' Cmd');
  }
  for (const k of ['text', 'search', 'untyped', 'textarea', 'editable']) {
    assert.strictEqual(app.undoShortcut(ke(T[k], 'z', { ctrl: true })), null, k);
    assert.strictEqual(app.undoShortcut(ke(T[k], 'Z', { ctrl: true, shift: true })), null, k);
  }
  assert.strictEqual(app.undoShortcut(ke(T.radio, 'z', { ctrl: true, alt: true })), null, 'AltGr');
  assert.strictEqual(app.undoShortcut(ke(T.radio, 'z')), null, 'plain z');
  assert.strictEqual(app.undoShortcut(ke(null, 'z', { ctrl: true })), 'undo', 'no target');
});

test('T12 tester: zoomKey - works on radios and buttons; not in text entry or a select', () => {
  for (const k of ['radio', 'checkbox', 'button', 'body']) {
    assert.strictEqual(app.zoomKey(ke(T[k], '+', { shift: true })), 'in', k);
    assert.strictEqual(app.zoomKey(ke(T[k], '=')), 'in', k);
    assert.strictEqual(app.zoomKey(ke(T[k], '-')), 'out', k);
    assert.strictEqual(app.zoomKey(ke(T[k], '0')), 'fit', k);
  }
  for (const k of ['text', 'search', 'untyped', 'textarea', 'editable', 'select']) {
    for (const key of ['+', '-', '0', '=']) assert.strictEqual(app.zoomKey(ke(T[k], key)), null, k + ' ' + key);
  }
  assert.strictEqual(app.zoomKey(ke(T.radio, '0', { ctrl: true })), null, 'Ctrl+0 is the browser\'s');
});

test('T12 tester: a target whose properties throw is treated as text entry (keys ignored), never throws', () => {
  const evil = { get tagName() { throw new Error('x'); } };
  assert.doesNotThrow(() => app.undoShortcut(ke(evil, 'z', { ctrl: true })));
  assert.strictEqual(app.undoShortcut(ke(evil, 'z', { ctrl: true })), null);
  assert.strictEqual(app.zoomKey(ke(evil, '+')), null);
});

test('T12 tester: graphLabel - both layouts, odd ranking labels', () => {
  assert.strictEqual(app.graphLabel('animals.json', ANIMALS, 'hierarchy', 'is a'),
    'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('animals.json', ANIMALS, 'network', 'owns'),
    'Graph of animals.json, arranged as a network: 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('animals.json', ANIMALS, 'hierarchy', '<b>x</b>'),
    'Graph of animals.json, arranged as a hierarchy ranked by "<b>x</b>": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('x.json', { nodes: [] }, 'network', 'is a'), 'Graph of x.json: no nodes yet.');
});

test('T12 tester: spec carries the changed "Repeatable layout" line', () => {
  const spec = fs.readFileSync(path.join(ROOT, 'simple-ontology-specification.md'), 'utf8');
  assert.ok(spec.includes('**Repeatable layout.** Network uses a fixed seed for the layout\'s start, so the same file always gives the same arrangement.'));
});

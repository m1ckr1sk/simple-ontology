'use strict';

// Task 12 tests: the Network layout and switching between layouts. The
// pure helpers (initialLayout, drawnLabelCounts, rankLabelChoices,
// layoutEdges, withSeededRandom, graphKey, separateNodes, the messages and
// graphLabel), the layout options, the markup and styles, and app.js run
// against a stand-in DOM and a stand-in Cytoscape whose layouts record
// what they were given and whether Math.random was seeded while they ran.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_PATH = path.join(ROOT, 'app.js');
const MODEL_PATH = path.join(ROOT, 'model.js');
const app = require(APP_PATH);
const Model = require(MODEL_PATH);
const { asFile } = require('./helpers.js');

const APP_SRC = fs.readFileSync(APP_PATH, 'utf8');
const MODEL_SRC = fs.readFileSync(MODEL_PATH, 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
function fileText(nodes) {
  return JSON.stringify(asFile(nodes), null, 2);
}
function doc(nodes) {
  return { nodes: nodes.map(x => ({ name: x.name, description: x.description, connections: x.connections })) };
}
const animalsDoc = () => Model.parseOntology(ANIMALS).doc;

// No "is a": opens in Network.
const WEB = [n('Grass'), n('Rabbit', [['Grass', 'eats']]), n('Fox', [['Rabbit', 'eats'], ['Den', 'lives in'], ['Rabbit', 'chases']]),
  n('Den'), n('Owl', [['Owl', 'self']]), n('Mouse', [['Grass', 'eats']])];
const WEB_TEXT = fileText(WEB);
const NET = ' Shown as a network, as it has no "is a" connections.';
// Ghost is missing; "owns" is only drawn once Ghost is created.
const GHOST_TEXT = fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]);

// ================================================================ initialLayout, counts

test('T12: initialLayout - Hierarchy exactly when a drawn connection is labelled "is a"', () => {
  assert.strictEqual(app.initialLayout(animalsDoc()), 'hierarchy');
  assert.strictEqual(app.initialLayout(doc(WEB)), 'network');
  assert.strictEqual(app.initialLayout({ nodes: [] }), 'network', 'New');
  assert.strictEqual(app.initialLayout(null), 'network');
  assert.strictEqual(app.initialLayout(doc([n('A', [['Ghost', 'is a']])])), 'network', 'only to a missing node: not drawn');
  assert.strictEqual(app.initialLayout(doc([n('A', [['B', 'Is a']]), n('B')])), 'network', 'case counts');
  assert.strictEqual(app.initialLayout(doc([n('A', [['B', 'is a ']]), n('B')])), 'network', 'spaces count');
  assert.strictEqual(app.initialLayout(doc([n('A', [['A', 'is a']])])), 'hierarchy', 'a loop is drawn');
});

test('T12: drawnLabelCounts - exact labels on drawn connections, blank as ""', () => {
  const c = app.drawnLabelCounts(doc([n('A', [['B', 'is a'], ['B', 'owns'], ['B'], ['Ghost', 'is a'], ['A', 'is a']]), n('B', [['A', 'Owns']])]));
  assert.deepStrictEqual([...c.entries()], [['is a', 2], ['owns', 1], ['', 1], ['Owns', 1]]);
  assert.strictEqual(app.rankCount(animalsDoc(), 'is a'), 3);
  assert.strictEqual(app.rankCount(animalsDoc(), 'owns'), 1);
  assert.strictEqual(app.rankCount(animalsDoc(), 'Owns'), 0);
});

// ================================================================ rankLabelChoices

const texts = list => list.map(c => c.text);
const labels = list => list.map(c => c.label);

test('T12: rankLabelChoices - "is a" first (even at 0), the rest sorted, counts in the text', () => {
  assert.deepStrictEqual(texts(app.rankLabelChoices(animalsDoc(), 'is a')), ['is a (3)', 'owns (1)']);
  const d = doc([n('A', [['B', 'b'], ['B', 'Z'], ['B', 'a'], ['B', 'A'], ['B'], ['B', 'é']]), n('B', [['A', 'a']])]);
  const list = app.rankLabelChoices(d, 'is a');
  const collator = new Intl.Collator(undefined, { sensitivity: 'variant' });
  const rest = ['b', 'Z', 'a', 'A', 'é'].sort((x, y) => collator.compare(x, y) || (x < y ? -1 : x > y ? 1 : 0));
  assert.deepStrictEqual(labels(list), ['is a'].concat(rest));
  assert.strictEqual(list[0].text, 'is a (0)');
  assert.strictEqual(list.find(c => c.label === 'a').text, 'a (2)');
  assert.ok(!labels(list).includes(''), 'a blank label is never listed');
  assert.deepStrictEqual(list.map(c => typeof c.count), list.map(() => 'number'));
  // A Map of counts works as well as a doc.
  assert.deepStrictEqual(app.rankLabelChoices(app.drawnLabelCounts(d), 'is a'), list);
});

test('T12: rankLabelChoices - the chosen label is listed at (0) when no drawn connection has it', () => {
  assert.deepStrictEqual(texts(app.rankLabelChoices(animalsDoc(), 'chases')), ['is a (3)', 'chases (0)', 'owns (1)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices({ nodes: [] }, 'is a')), ['is a (0)']);
  assert.deepStrictEqual(texts(app.rankLabelChoices({ nodes: [] }, '')), ['is a (0)'], 'blank never listed');
  assert.deepStrictEqual(texts(app.rankLabelChoices({ nodes: [] }, undefined)), ['is a (0)']);
});

test('T12: rankLabelChoices - text is cleaned and cut at 40; look-alikes get (2), (3); labels stay exact', () => {
  const long = 'x'.repeat(10) + ' ' + 'y'.repeat(40);
  const d = doc([n('A', [['B', 'ab'], ['B', 'a\u200Bb'], ['B', 'a\u200Cb'], ['B', 'bi\u202Edi'], ['B', 'tab\there'], ['B', long], ['B', '<b>x</b>']]), n('B')]);
  const list = app.rankLabelChoices(d, 'is a');
  const byLabel = new Map(list.map(c => [c.label, c.text]));
  assert.strictEqual(byLabel.get('bi\u202Edi'), 'bidi (1)', 'bidi controls removed');
  assert.strictEqual(byLabel.get('tab\there'), 'tab\uFFFDhere (1)', 'control characters shown as U+FFFD');
  assert.strictEqual(byLabel.get(long), 'x'.repeat(10) + ' ' + 'y'.repeat(29) + '\u2026 (1)', '40 characters then "…"');
  assert.strictEqual(byLabel.get('<b>x</b>'), '<b>x</b> (1)', 'shown as text');
  const lookAlikes = list.filter(c => c.label.replace(/[\u200B\u200C]/g, '') === 'ab');
  assert.strictEqual(lookAlikes.length, 3);
  assert.deepStrictEqual(lookAlikes.map(c => c.text.replace(/[\u200B\u200C]/g, '')).sort(), ['ab (1)', 'ab (2) (1)', 'ab (3) (1)']);
  // Two labels with the same first 40 characters look the same too.
  const d2 = doc([n('A', [['B', 'q'.repeat(41)], ['B', 'q'.repeat(42)]]), n('B')]);
  assert.deepStrictEqual(texts(app.rankLabelChoices(d2, 'is a')).slice(1), ['q'.repeat(40) + '\u2026 (1)', 'q'.repeat(40) + '\u2026 (2) (1)']);
  // Accents encoded two ways.
  const d3 = doc([n('A', [['B', 'caf\u00E9'], ['B', 'cafe\u0301']]), n('B')]);
  assert.match(texts(app.rankLabelChoices(d3, 'is a'))[2], / \(2\) \(1\)$/);
});

// ================================================================ layoutEdges, seeded random, graphKey

const E = (s, t, label) => ({ data: { id: 'e' + JSON.stringify([s, t, label]), source: 'n' + s, target: 'n' + t, label } });

test('T12: layoutEdges - first edge per pair of different nodes, either way round, in order', () => {
  const edges = [E('A', 'B', 'x'), E('A', 'A', 'self'), E('B', 'A', 'y'), E('A', 'B', 'z'), E('B', 'C', 'x'), E('C', 'C', 'loop')];
  assert.deepStrictEqual(app.layoutEdges(edges).map(e => e.data.label), ['x', 'x']);
  assert.strictEqual(app.layoutEdges(edges)[0], edges[0], 'the definitions themselves');
  assert.deepStrictEqual(app.layoutEdges([]), []);
  assert.deepStrictEqual(app.layoutEdges(null), []);
  // Ids that contain the separator's neighbours still pair correctly.
  assert.strictEqual(app.layoutEdges([E('a', 'b c', 'x'), E('a b', 'c', 'x')]).length, 2);
});

test('T12: withSeededRandom - the same seed gives the same numbers, and Math.random is put back', () => {
  const original = Math.random;
  const draw = () => Array.from({ length: 5 }, () => Math.random());
  const a = app.withSeededRandom(7, draw);
  const b = app.withSeededRandom(7, draw);
  const c = app.withSeededRandom(8, draw);
  assert.deepStrictEqual(a, b);
  assert.notDeepStrictEqual(a, c);
  for (const x of a.concat(c)) assert.ok(x >= 0 && x < 1, String(x));
  assert.strictEqual(Math.random, original, 'put back after a return');
  assert.throws(() => app.withSeededRandom(7, () => { throw new Error('boom'); }), /boom/);
  assert.strictEqual(Math.random, original, 'put back after a throw');
  assert.strictEqual(app.withSeededRandom(1, () => 42), 42);
  assert.strictEqual(typeof app.NETWORK_SEED, 'number');
});

test('T12: graphKey - layout, ranking label in Hierarchy only, node and edge ids', () => {
  const els = app.docToElements(animalsDoc(), 'is a');
  const h = app.graphKey(els, 'hierarchy', 'is a');
  assert.notStrictEqual(h, app.graphKey(els, 'hierarchy', 'owns'));
  assert.notStrictEqual(h, app.graphKey(els, 'network', 'is a'));
  assert.strictEqual(app.graphKey(els, 'network', 'is a'), app.graphKey(els, 'network', 'owns'), 'Network ignores the ranking label');
  assert.deepStrictEqual(JSON.parse(h), ['hierarchy', 'is a', els.nodes.map(x => x.data.id), els.edges.map(x => x.data.id)]);
  // In Network nothing is ranked.
  assert.ok(app.docToElements(animalsDoc(), null).edges.every(e => e.data.rank === false));
});

// ================================================================ separateNodes

function overlapCount(list, gap) {
  let k = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap - 1e-9 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap - 1e-9) k++;
    }
  }
  return k;
}

test('T12: separateNodes - pushes overlapping boxes apart, leaves the rest, never changes its input', () => {
  const input = [
    { id: 'a', x: 0, y: 0, w: 100, h: 40 }, { id: 'b', x: 10, y: 5, w: 100, h: 40 }, { id: 'c', x: 0, y: 0, w: 60, h: 34 },
    { id: 'far', x: 1000, y: 1000, w: 60, h: 34 }
  ];
  const copy = JSON.parse(JSON.stringify(input));
  const out = app.separateNodes(input, 16);
  assert.deepStrictEqual(input, copy, 'input unchanged');
  assert.deepStrictEqual(out.map(x => x.id), ['a', 'b', 'c', 'far']);
  assert.strictEqual(overlapCount(out, 16), 0);
  assert.deepStrictEqual(out[3], copy[3], 'a node clear of the others stays put');
  assert.deepStrictEqual(app.separateNodes(input, 16), out, 'deterministic');
  // Nothing to do.
  const apart = [{ id: 'a', x: 0, y: 0, w: 60, h: 34 }, { id: 'b', x: 200, y: 0, w: 60, h: 34 }];
  assert.deepStrictEqual(app.separateNodes(apart, 16), apart);
  assert.deepStrictEqual(app.separateNodes([], 16), []);
  assert.deepStrictEqual(app.separateNodes([{ id: 'a', x: 1, y: 2, w: 3, h: 4 }], 16), [{ id: 'a', x: 1, y: 2, w: 3, h: 4 }]);
  assert.deepStrictEqual(app.separateNodes(null, 16), []);
});

test('T12: separateNodes - 500 nodes piled up are separated quickly', () => {
  let seed = 3;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const nodes = Array.from({ length: 500 }, (_, i) => ({ id: 'n' + i, x: rnd() * 2500, y: rnd() * 1500, w: 60 + Math.floor(rnd() * 124), h: 34 + 18 * Math.floor(rnd() * 3) }));
  assert.ok(overlapCount(nodes, 0) > 50, 'the test starts with many overlaps');
  const t0 = performance.now();
  const out = app.separateNodes(nodes, app.NETWORK_NODE_GAP);
  const ms = performance.now() - t0;
  assert.strictEqual(overlapCount(out, 0), 0, 'no boxes overlap');
  assert.ok(ms < 1500, 'took ' + ms.toFixed(0) + ' ms');
});

// ================================================================ messages and labels

test('T12: arranging messages', () => {
  assert.strictEqual(app.arrangedMessage('network', 'is a', 0), 'Arranged as a network.');
  assert.strictEqual(app.arrangedMessage('hierarchy', 'is a', 3), 'Arranged as a hierarchy, ranked by "is a".');
  assert.strictEqual(app.arrangedMessage('hierarchy', 'is a', 0),
    'Arranged as a hierarchy, ranked by "is a". No connections have that label, so all nodes are in one row. Choose another label in Rank by.');
  assert.strictEqual(app.rankedMessage('owns', 1), 'Ranked by "owns".');
  assert.strictEqual(app.rankedMessage('owns', 0),
    'Ranked by "owns". No connections have that label, so all nodes are in one row. Choose another label in Rank by.');
  assert.strictEqual(app.rankedMessage('a\u202Eb' + 'c'.repeat(50), 2), 'Ranked by "ab' + 'c'.repeat(38) + '\u2026".', 'quoted like a name');
  assert.strictEqual(app.arrangeFailedMessage({ layout: 'network' }), 'Couldn\'t arrange the graph as a network. The previous arrangement is still shown.');
  assert.strictEqual(app.arrangeFailedMessage({ layout: 'hierarchy' }), 'Couldn\'t arrange the graph as a hierarchy. The previous arrangement is still shown.');
  assert.strictEqual(app.arrangeFailedMessage({ layout: 'network' }, true), 'Couldn\'t arrange the graph as a network.');
  assert.strictEqual(app.arrangeFailedMessage({ rankLabel: 'owns', previous: 'is a' }), 'Couldn\'t rank the graph by "owns". It is still ranked by "is a".');
  assert.strictEqual(app.arrangeFailedMessage({ rankLabel: 'owns', previous: 'is a' }, true), 'Couldn\'t rank the graph by "owns".');
  assert.strictEqual(app.rankGoneSentence('owns'), 'No connections are labelled "owns" now, so Hierarchy has nothing to rank by.');
  assert.match(app.NETWORK_MISSING, /^The Network layout library in lib\/ could not be loaded/);
});

test('T12: openedMessage and networkOpenedSentence - why a file opened in Network', () => {
  assert.strictEqual(app.networkOpenedSentence(doc(WEB)), NET.trim());
  assert.strictEqual(app.networkOpenedSentence({ nodes: [] }), '', 'nothing to say about an empty file');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['B', ' Is  A ']]), n('B')])),
    NET.trim() + ' Labels must match exactly, so " Is  A " doesn\'t count. To rank by it, choose Hierarchy, then Rank by.');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'Is a']])])), NET.trim(), 'only drawn labels count');
  assert.strictEqual(app.openedMessage('web.json', doc(WEB), 0, false, 'network'), 'Opened web.json: 6 nodes, 6 connections.' + NET);
  assert.strictEqual(app.openedMessage('web.json', doc(WEB), 1, true, 'network'),
    'Opened web.json: 6 nodes, 6 connections.' + NET + ' ' + app.openedMessage('x', { nodes: [] }, 1, true).replace(/^Opened x: 0 nodes, 0 connections\. /, ''));
  assert.strictEqual(app.openedMessage('animals.json', animalsDoc(), 0, false, 'hierarchy'), 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(app.openedMessage('animals.json', animalsDoc(), 0, false), 'Opened animals.json: 4 nodes, 4 connections.');
});

test('T12 fix: networkOpenedSentence - "is a" connections that all go to missing nodes', () => {
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a']]), n('B')])),
    'Its "is a" connection goes to a missing node, so it is shown as a network.');
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a'], ['Other', 'is a']]), n('B', [['Ghost', 'is a']])])),
    'Its "is a" connections go to missing nodes, so it is shown as a network.');
  // A near label drawn as well is still named.
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'is a'], ['B', 'Is a']]), n('B')])),
    'Its "is a" connection goes to a missing node, so it is shown as a network.' +
    ' Labels must match exactly, so "Is a" doesn\'t count. To rank by it, choose Hierarchy, then Rank by.');
  // Only exactly "is a" counts; other labels to missing nodes keep the usual sentence.
  assert.strictEqual(app.networkOpenedSentence(doc([n('A', [['Ghost', 'Is a'], ['Ghost', 'owns']]), n('B')])), NET.trim());
  assert.strictEqual(app.openedMessage('web.json', doc([n('A', [['Ghost', 'is a']])]), 1, false, 'network'),
    'Opened web.json: 1 node, 1 connection. Its "is a" connection goes to a missing node, so it is shown as a network.' +
    ' 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "' +
    app.problemsHeading(1).replace(/ \(.*$/, '') + '" before downloading.');
});

test('T12 fix: undo, redo and zoom keys work with a radio button or checkbox focused, not in text boxes', () => {
  const key = (k, extra) => Object.assign({ key: k, code: '', target: { tagName: 'BODY' }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, extra || {});
  for (const type of ['radio', 'checkbox', 'RADIO', 'button', 'file', 'range', 'color']) {
    const target = { tagName: 'INPUT', type };
    assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', ctrlKey: true, target })), 'undo', type);
    assert.strictEqual(app.undoShortcut(key('Z', { code: 'KeyZ', ctrlKey: true, shiftKey: true, target })), 'redo', type);
    assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', metaKey: true, target })), 'undo', type);
    assert.strictEqual(app.zoomKey(key('0', { target })), 'fit', type);
    assert.strictEqual(app.zoomKey(key('+', { target })), 'in', type);
    assert.strictEqual(app.zoomKey(key('-', { target })), 'out', type);
  }
  for (const type of ['text', 'search', 'email', 'number', 'url', '', undefined]) {
    const target = { tagName: 'INPUT', type };
    assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', ctrlKey: true, target })), null, String(type));
    assert.strictEqual(app.zoomKey(key('0', { target })), null, String(type));
  }
  // A SELECT keeps typed keys (they pick options) but not Ctrl+Z, which it doesn't use.
  assert.strictEqual(app.zoomKey(key('0', { target: { tagName: 'SELECT' } })), null);
  assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', ctrlKey: true, target: { tagName: 'SELECT' } })), 'undo');
  assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', ctrlKey: true, target: { tagName: 'TEXTAREA' } })), null);
  assert.strictEqual(app.undoShortcut(key('z', { code: 'KeyZ', ctrlKey: true, target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.strictEqual(app.zoomKey(key('0', { target: { tagName: 'DIV', isContentEditable: true } })), null);
});

test('T12 fix: separateNodes - dense piles end with no overlaps, deterministically', () => {
  let s = 11;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (const [k, spread] of [[150, 0], [500, 0], [500, 300]]) {
    const pile = Array.from({ length: k }, (_, i) => ({ id: 'p' + i, x: rnd() * spread, y: rnd() * spread, w: 120, h: 40 }));
    const input = pile;
    const out = app.separateNodes(input, 16);
    assert.strictEqual(overlapCount(out, 16), 0, k + ' in ' + spread + 'px');
    assert.ok(out.every(o => Number.isFinite(o.x) && Number.isFinite(o.y)));
    assert.deepStrictEqual(app.separateNodes(input, 16), out, 'deterministic');
  }
});

test('T12: graphLabel names the layout, and the ranking label in Hierarchy', () => {
  assert.strictEqual(app.graphLabel('animals.json', animalsDoc(), 'hierarchy', 'is a'),
    'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('animals.json', animalsDoc(), 'hierarchy', 'owns'),
    'Graph of animals.json, arranged as a hierarchy ranked by "owns": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('web.json', doc(WEB), 'network', 'owns'), 'Graph of web.json, arranged as a network: 6 nodes, 6 connections.');
  assert.strictEqual(app.graphLabel('ontology.json', { nodes: [] }, 'network', 'is a'), 'Graph of ontology.json: no nodes yet.');
});

// ================================================================ options, markup, styles

test('T12: NETWORK_LAYOUT - fcose, spectral start (seeded by the page), not animated or fitted', () => {
  const L = app.NETWORK_LAYOUT;
  assert.strictEqual(L.name, 'fcose');
  assert.strictEqual(L.randomize, true);
  assert.strictEqual(L.quality, 'default');
  assert.strictEqual(L.animate, false);
  assert.strictEqual(L.fit, false);
  assert.strictEqual(L.nodeDimensionsIncludeLabels, false);
  assert.strictEqual(typeof L.nodeRepulsion, 'number');
  assert.strictEqual(typeof L.edgeElasticity, 'number');
  assert.ok(!('stop' in L) && !('idealEdgeLength' in L), 'set per graph by the page');
  assert.ok(Object.isFrozen(L) === false);
});

test('T12: index.html loads the Network libraries in order, deferred, before model.js', () => {
  const scripts = [...HTML.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)];
  assert.deepStrictEqual(scripts.map(m => m[1]), ['lib/cytoscape.min.js', 'lib/cytoscape-dagre.min.js', 'lib/layout-base.js',
    'lib/cose-base.js', 'lib/cytoscape-fcose.js', 'model.js', 'app.js']);
  for (const m of scripts) assert.match(m[0], /\bdefer\b/);
  for (const f of ['layout-base.js', 'cose-base.js', 'cytoscape-fcose.js', 'LICENSE-layout-base', 'LICENSE-cose-base', 'LICENSE-cytoscape-fcose']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'lib', f)), f);
  }
  // fcose registers itself with a global cytoscape as it loads.
  assert.match(fs.readFileSync(path.join(ROOT, 'lib', 'cytoscape-fcose.js'), 'utf8'), /if \(typeof cytoscape !== 'undefined'\) \{\s*\/\/[^\n]*\n\s*register\(cytoscape\);/);
});

test('T12: markup - the layout group follows the file group, with two radios and Rank by', () => {
  const header = HTML.match(/<header\b[\s\S]*?<\/header>/)[0];
  assert.ok(header.indexOf('id="group-file"') < header.indexOf('id="group-layout"'));
  assert.ok(header.indexOf('id="group-layout"') < header.indexOf('id="file-status"'));
  const group = header.match(/<div class="toolbar-group" id="group-layout" hidden>[\s\S]*?<\/span>\s*<\/div>/);
  assert.ok(group, 'group, hidden at start');
  const g = group[0];
  assert.match(g, /<fieldset id="layout-choice">\s*<legend class="visually-hidden">Layout<\/legend>/);
  const radios = [...g.matchAll(/<label class="layout-option" title="([^"]+)"><input type="radio" name="layout" value="(\w+)" id="([\w-]+)"( checked)?><span>(\w+)<\/span><\/label>/g)];
  assert.deepStrictEqual(radios.map(r => [r[1], r[2], r[3], r[5]]), [
    ['General concepts at the top, specific ones below', 'hierarchy', 'layout-hierarchy', 'Hierarchy'],
    ['Connected nodes sit close together', 'network', 'layout-network', 'Network']
  ]);
  assert.match(g, /<span id="rank-by" title="Connections with this label decide which nodes go higher\. Other connections are still drawn\." hidden><label for="rank-label">Rank by<\/label><select id="rank-label"><\/select><\/span>/);
});

test('T12: style.css - radios hidden but focusable, chosen part filled with a tick, focus ring, forced colours, select size', () => {
  assert.match(CSS, /#group-layout\[hidden\],\s*#rank-by\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(CSS, /#layout-choice\s*\{[^}]*display:\s*flex;[^}]*min-inline-size:\s*0;[^}]*border:\s*0;[^}]*padding:\s*0;[^}]*margin:\s*0;/);
  const input = CSS.match(/\.layout-option input\s*\{([^}]*)\}/)[1];
  assert.match(input, /position:\s*absolute;/);
  assert.match(input, /opacity:\s*0;/);
  assert.doesNotMatch(input, /display:\s*none|visibility:\s*hidden/);
  assert.match(CSS, /\.layout-option span\s*\{[^}]*min-height:\s*2\.75rem;[^}]*border:\s*1px solid var\(--button-border\);/);
  assert.match(CSS, /\.layout-option span::before\s*\{[^}]*content:\s*"\\2713";[^}]*visibility:\s*hidden;/);
  assert.match(CSS, /\.layout-option input:checked \+ span\s*\{[^}]*background:\s*var\(--text\);[^}]*color:\s*#fff;[^}]*font-weight:\s*bold;/);
  assert.match(CSS, /\.layout-option input:checked \+ span::before\s*\{\s*visibility:\s*visible;/);
  assert.match(CSS, /\.layout-option input:not\(:checked\) \+ span:hover\s*\{\s*background:\s*var\(--hover\);/);
  assert.match(CSS, /\.layout-option input:focus-visible \+ span\s*\{[^}]*outline:\s*3px solid var\(--focus\);[^}]*outline-offset:\s*2px;/);
  assert.match(CSS, /@media \(forced-colors: active\)\s*\{\s*\.layout-option input:checked \+ span\s*\{[^}]*border-width:\s*3px;/);
  assert.match(CSS, /\.layout-option:first-of-type span\s*\{\s*border-radius:\s*4px 0 0 4px;/);
  assert.match(CSS, /\.layout-option:last-of-type span\s*\{[^}]*border-radius:\s*0 4px 4px 0;[^}]*margin-left:\s*-1px;/);
  assert.match(CSS, /#rank-label\s*\{[^}]*font-size:\s*1rem;[^}]*min-height:\s*2\.75rem;[^}]*min-width:\s*0;[^}]*max-width:\s*16rem;/);
  // A plain length on wide screens (a percentage made the file name wrap at 1280 px); narrow screens may shrink it.
  assert.match(CSS, /@media \(max-width: 47\.999rem\)[\s\S]*#rank-label\s*\{\s*max-width:\s*min\(16rem, 100%\);\s*\}/);
  // A long name or label in a message wraps rather than being cut off.
  assert.match(CSS, /#messages\s*\{[^}]*overflow-wrap:\s*anywhere;/);
  assert.match(CSS, /#group-layout\s*\{\s*min-width:\s*0;\s*max-width:\s*100%;/);
});

test('T12: arranging writes the message line only through showMessage and builds options with textContent', () => {
  for (const name of ['applyArrangeControls', 'renderLayoutControls', 'onArrangeControl', 'separateDrawnNodes']) {
    const start = APP_SRC.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const body = APP_SRC.slice(start, APP_SRC.indexOf('\n  }\n', start));
    assert.doesNotMatch(body, /innerHTML|el\.messages\.textContent|insertAdjacentHTML/, name);
  }
});

// ================================================================ stand-in page

function makeDom() {
  const docListeners = {};
  const document = {
    title: '', activeElement: null, documentElement: null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  function node(tag) {
    const listeners = {};
    const attrs = {};
    const e = {
      tagName: tag ? tag.toUpperCase() : '#text', nodeType: tag ? 1 : 3, children: [], parentNode: null,
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, scrollTop: 0, style: {},
      type: '', checked: false, selectedIndex: -1, clicks: 0, scrolledIntoView: 0, writes: 0, rebuilds: 0,
      _text: '',
      get textContent() { return this.nodeType === 3 ? this._text : this.children.map(c => c.textContent).join(''); },
      set textContent(v) { e.writes++; if (this.nodeType === 3) { this._text = String(v); return; } this.children.forEach(c => { c.parentNode = null; }); this.children = []; if (v !== '') this.appendChild(textNode(String(v))); },
      get firstChild() { return this.children[0] || null; },
      get options() { return this.children; },
      appendChild(c) {
        if (c.isFragment) { e.rebuilds++; c.children.slice().forEach(x => e.appendChild(x)); c.children = []; return c; }
        if (c.parentNode) c.parentNode.removeChild(c);
        this.children.push(c); c.parentNode = e; return c;
      },
      removeChild(c) {
        this.children.splice(this.children.indexOf(c), 1); c.parentNode = null;
        if (document.activeElement && (document.activeElement === c || c.contains(document.activeElement))) document.activeElement = document.body;
        return c;
      },
      contains(x) { for (let p = x; p; p = p.parentNode) if (p === e) return true; return false; },
      setAttribute(k2, v) { attrs[k2] = String(v); },
      removeAttribute(k2) { delete attrs[k2]; },
      getAttribute(k2) { return k2 in attrs ? attrs[k2] : null; },
      focus() { document.activeElement = e; },
      scrollIntoView() { e.scrolledIntoView++; },
      setSelectionRange() {},
      click() { e.clicks++; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type, ev) { for (const fn of listeners[type] || []) fn(ev || { type, target: e, preventDefault() {} }); },
      attrs, listeners
    };
    Object.defineProperty(e, 'innerHTML', { set() { throw new Error('innerHTML must not be used'); }, get() { return undefined; } });
    return e;
  }
  function textNode(t) { const x = node(null); x._text = t; return x; }
  const body = node('body');
  body.classList = { add() {}, remove() {} };
  document.body = body;
  document.activeElement = body;
  const byId = {};
  document.getElementById = id => byId[id] || null;
  document.createElement = tag => {
    if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: Array.from(String(s)).length * 8 }) }) };
    return node(tag);
  };
  document.createTextNode = t => textNode(t);
  document.createDocumentFragment = () => { const f = node('#fragment'); f.isFragment = true; return f; };
  const ids = ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'download-note', 'file-status', 'file-name', 'messages',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-empty', 'status-line', 'zoom-note', 'view-controls', 'btn-zoom-out', 'btn-zoom-in', 'btn-fit',
    'panel', 'problems', 'problems-heading', 'problems-intro', 'problems-list', 'panel-empty', 'drop-overlay', 'workspace',
    'group-layout', 'layout-hierarchy', 'layout-network', 'rank-by', 'rank-label'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul', 'zoom-note': 'span',
    'layout-hierarchy': 'input', 'layout-network': 'input', 'rank-by': 'span', 'rank-label': 'select' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  for (const id of ['problems-heading', 'problems-intro', 'problems-list']) byId.problems.appendChild(byId[id]);
  byId.panel.appendChild(byId.problems);
  byId.panel.appendChild(byId['panel-empty']);
  for (const id of ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']) byId['view-controls'].appendChild(byId[id]);
  for (const id of ['layout-hierarchy', 'layout-network', 'rank-by']) byId['group-layout'].appendChild(byId[id]);
  byId['rank-by'].appendChild(byId['rank-label']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'group-layout', 'file-name', 'view-controls', 'panel']) body.appendChild(byId[id]);
  byId['layout-hierarchy'].type = 'radio';
  byId['layout-network'].type = 'radio';
  byId['layout-network'].checked = true;
  byId['group-layout'].hidden = true;
  byId['rank-by'].hidden = true;
  byId['view-controls'].hidden = true;
  byId.problems.hidden = true;
  byId['download-note'].hidden = true;
  byId['open-notice'].hidden = true;
  byId['drop-overlay'].hidden = true;
  byId['file-name'].value = 'ontology.json';
  return { document, els: byId, docListeners };
}

/*
 * Stand-in for Cytoscape. Each layout is recorded in log.layouts as
 * { name, opts, nodes, edges, seeded, draw } (seeded: Math.random was not
 * the real one while it ran; draw: the first number it gave). Running a
 * layout puts the nodes in a row 300px apart, then calls stop, then throws
 * if log.failDraw > 0 (once per count). fit() sets the zoom to log.fitZoom.
 */
function fakeCytoscape(log, realRandom) {
  return function cytoscape(opts) {
    const inst = { opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 }, min: 1e-50, max: opts.maxZoom || 1e50, fits: 0, viewports: [], pos: new Map() };
    log.instances.push(inst);
    const emit = type => { for (const fn of (inst.handlers[type] || []).slice()) fn({ type }); };
    inst.emit = emit;
    const clamp = z => Math.min(inst.max, Math.max(inst.min, z));
    const wrap = e => ({
      id: () => e.data.id,
      data: k2 => e.data[k2],
      position: p => {
        if (p) { inst.pos.set(e.data.id, { x: p.x, y: p.y }); return undefined; }
        return inst.pos.get(e.data.id) || { x: 0, y: 0 };
      }
    });
    const coll = (arr, kind) => ({
      arr, length: arr.length,
      union(o) { return coll(arr.concat(o.arr)); },
      map(fn) { return arr.map(e => fn(wrap(e))); },
      remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); inst.nodes = inst.nodes.filter(e => !arr.includes(e)); },
      addClass() { return this; },
      removeClass() { return this; },
      layout(o) {
        return {
          run() {
            const rec = { name: o.name, opts: o, nodes: arr.filter(e => e.data.source === undefined).map(e => e.data.id), edges: arr.filter(e => e.data.source !== undefined).map(e => e.data.id), seeded: Math.random !== realRandom, draw: Math.random() };
            log.layouts.push(rec);
            arr.filter(e => e.data.source === undefined).forEach((e, i) => inst.pos.set(e.data.id, { x: i * 300, y: 0 }));
            if (o.stop) o.stop();
            if (log.failDraw > 0) { log.failDraw--; throw new Error('injected draw failure'); }
          }
        };
      }
    });
    const cy = {
      batch(fn) { fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (e.data.source !== undefined ? inst.edges : inst.nodes).push(Object.assign({}, e)); },
      nodes() { return coll(inst.nodes, 'nodes'); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges, 'edges'); },
      collection(defs) {
        return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(Object.assign({}, d)); } };
      },
      on(types, fn) { for (const t of types.split(' ')) (inst.handlers[t] = inst.handlers[t] || []).push(fn); },
      fit() { inst.fits++; inst.zoom = clamp(log.fitZoom); inst.pan = { x: 11 * inst.fits, y: 22 }; emit('zoom'); },
      zoom(v) { if (v === undefined) return inst.zoom; inst.zoom = clamp(typeof v === 'number' ? v : v.level); emit('zoom'); return cy; },
      center() {},
      minZoom(v) { if (v === undefined) return inst.min; if (v <= inst.max) inst.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return inst.max; if (v >= inst.min) inst.max = v; return cy; },
      pan() { return { x: inst.pan.x, y: inst.pan.y }; },
      panBy(d) { inst.pan = { x: inst.pan.x + d.x, y: inst.pan.y + d.y }; },
      viewport(v) { inst.viewports.push(JSON.parse(JSON.stringify(v))); if (v.zoom < inst.min || v.zoom > inst.max) return cy; inst.zoom = v.zoom; inst.pan = { x: v.pan.x, y: v.pan.y }; emit('zoom'); return cy; },
      width() { return 800; },
      height() { return 600; },
      resize() { emit('resize'); },
      destroy() { inst.destroyed = true; inst.handlers = {}; }
    };
    return cy;
  };
}

function bootPage(bootOptions) {
  const opts = bootOptions || {};
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const log = { instances: [], layouts: [], fitZoom: 1, failDraw: 0 };
  const realRandom = Math.random;
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol,
    document,
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    navigator: { platform: 'Win32' },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.cytoscape = fakeCytoscape(log, realRandom);
  if (!opts.noNetwork) ctx.cytoscapeFcose = function () {};
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });

  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      if (due.length === 0) return;
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  function choose(name, text) {
    const f = { name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) };
    els['file-input'].files = [f];
    els['file-input'].fire('change');
  }
  async function open(name, text) { choose(name, text); await settle(); }
  function key(k2, extra) {
    const e = Object.assign({
      type: 'keydown', key: k2, code: '', target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  // The user picks a layout (the browser checks the radio, then fires change).
  function pickLayout(layout) {
    els['layout-hierarchy'].checked = layout === 'hierarchy';
    els['layout-network'].checked = layout === 'network';
    els['layout-' + layout].fire('change');
  }
  // The user picks the Rank by option whose text starts with prefix.
  function pickRank(prefix) {
    const i = els['rank-label'].children.findIndex(o => o.textContent.startsWith(prefix));
    assert.ok(i >= 0, 'no option ' + prefix);
    els['rank-label'].selectedIndex = i;
    els['rank-label'].fire('change');
  }
  const cyNow = () => log.instances[log.instances.length - 1];
  const msg = () => els.messages.textContent;
  const options = () => els['rank-label'].children.map(o => o.textContent);
  const chosen = () => els['rank-label'].children[els['rank-label'].selectedIndex].textContent;
  const layout = () => (els['layout-network'].checked ? 'network' : 'hierarchy') + (els['layout-hierarchy'].checked === els['layout-network'].checked ? '?' : '');
  return { els, document, log, settle, choose, open, key, pickLayout, pickRank, cyNow, msg, options, chosen, layout, timers, realRandom };
}

// ================================================================ page: opening

test('T12 page: animals.json opens in Hierarchy - dagre, ranking edges, controls, label', async () => {
  const p = bootPage();
  assert.strictEqual(p.els['group-layout'].hidden, true, 'hidden while there are no nodes');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.msg(), 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(p.layout(), 'hierarchy');
  assert.strictEqual(p.els['group-layout'].hidden, false);
  assert.strictEqual(p.els['rank-by'].hidden, false);
  assert.deepStrictEqual(p.options(), ['is a (3)', 'owns (1)']);
  assert.strictEqual(p.chosen(), 'is a (3)');
  assert.deepStrictEqual(p.els['rank-label'].children.map(o => o.value), ['0', '1'], 'values are positions, not labels');
  const L = p.log.layouts.at(-1);
  assert.strictEqual(L.name, 'dagre');
  assert.strictEqual(L.seeded, false, 'Hierarchy has no randomness to seed');
  assert.deepStrictEqual(L.edges, ['e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]']);
  assert.strictEqual(p.cyNow().edges.length, 4, 'every connection drawn');
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
});

test('T12 page: a file with no "is a" opens in Network - fcose, seeded, one edge per pair, every edge drawn', async () => {
  const p = bootPage();
  await p.open('web.json', WEB_TEXT);
  assert.strictEqual(p.msg(), 'Opened web.json: 6 nodes, 6 connections.' + NET);
  assert.strictEqual(p.layout(), 'network');
  assert.strictEqual(p.els['rank-by'].hidden, true);
  const L = p.log.layouts.at(-1);
  assert.strictEqual(L.name, 'fcose');
  assert.strictEqual(L.seeded, true, 'Math.random seeded during the layout');
  assert.strictEqual(Math.random, p.realRandom, 'and put back');
  assert.strictEqual(L.opts.randomize, true);
  assert.strictEqual(L.opts.animate, false);
  assert.strictEqual(L.opts.fit, false);
  assert.strictEqual(typeof L.opts.idealEdgeLength, 'number');
  assert.ok(L.opts.idealEdgeLength >= 40);
  assert.deepStrictEqual(L.nodes, ['nGrass', 'nRabbit', 'nFox', 'nDen', 'nOwl', 'nMouse']);
  assert.deepStrictEqual(L.edges, ['e["Rabbit","Grass","eats"]', 'e["Fox","Rabbit","eats"]', 'e["Fox","Den","lives in"]', 'e["Mouse","Grass","eats"]'],
    'no loop, no second Fox-Rabbit edge');
  assert.strictEqual(p.cyNow().edges.length, 6, 'every connection drawn after the layout');
  assert.ok(p.cyNow().edges.every(e => e.data.rank === false), 'nothing ranked in Network');
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of web.json, arranged as a network: 6 nodes, 6 connections.');
});

test('T12 page: the same file gets the same Network start every time (seeded)', async () => {
  const p = bootPage();
  await p.open('web.json', WEB_TEXT);
  const first = p.log.layouts.at(-1);
  await p.open('animals.json', ANIMALS);
  await p.open('web.json', WEB_TEXT);
  const again = p.log.layouts.at(-1);
  assert.strictEqual(again.draw, first.draw, 'the same random numbers');
  assert.deepStrictEqual([again.nodes, again.edges, again.opts.idealEdgeLength], [first.nodes, first.edges, first.opts.idealEdgeLength]);
});

test('T12 page: in Network, overlapping nodes are separated before the edges are routed', async () => {
  const p = bootPage();
  // The stand-in layout puts nodes 300px apart: a 2,000px-wide name overlaps its neighbour.
  await p.open('wide.json', fileText([n('W'.repeat(40)), n('B', [['W'.repeat(40), 'x']])]));
  const pos = p.cyNow().pos;
  const a = pos.get('n' + 'W'.repeat(40));
  const b = pos.get('nB');
  const wa = p.cyNow().nodes[0].data.w;
  const wb = p.cyNow().nodes[1].data.w;
  assert.ok(Math.abs(a.x - b.x) >= (wa + wb) / 2 + app.NETWORK_NODE_GAP - 1e-9 || Math.abs(a.y - b.y) > 0, JSON.stringify([a, b, wa, wb]));
});

test('T12 page: opening resets the ranking label to "is a"; New gives Network', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.pickRank('owns');
  await p.settle();
  assert.strictEqual(p.chosen(), 'owns (1)');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.chosen(), 'is a (3)');
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.layout(), 'network');
  assert.strictEqual(p.els['group-layout'].hidden, true);
  assert.strictEqual(p.msg(), 'Started a new, empty ontology called ontology.json.');
});

test('T12 page: a refused file leaves the layout and ranking label alone', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.pickRank('owns');
  await p.settle();
  await p.open('bad.json', '{ nope');
  assert.strictEqual(p.layout(), 'hierarchy');
  assert.strictEqual(p.chosen(), 'owns (1)');
});

test('T12 page: if drawing an opened file fails, the previous layout comes back with the previous file', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.pickLayout('network');
  await p.settle();
  p.log.failDraw = 1;
  await p.open('other.json', fileText([n('X'), n('Y', [['X', 'is a']])]));
  assert.match(p.msg(), /^Couldn't open other\.json\. Something went wrong while drawing the graph\./);
  assert.strictEqual(p.layout(), 'network');
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a network: 4 nodes, 4 connections.');
  assert.strictEqual(p.log.layouts.at(-1).name, 'fcose', 'redrawn as it was');
});

// ================================================================ page: switching

test('T12 page: switching the layout redraws in a new instance, refits, and is not an edit', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const before = p.log.instances.length;
  // The user moves the view; switching starts fitted again.
  p.cyNow().zoom = 2;
  p.cyNow().emit('scrollzoom');
  p.pickLayout('network');
  assert.strictEqual(p.log.instances.length, before, 'applied a moment later, not in the change event');
  await p.settle();
  assert.strictEqual(p.log.instances.length, before + 1);
  assert.strictEqual(p.log.instances[before - 1].destroyed, true);
  assert.strictEqual(p.log.layouts.at(-1).name, 'fcose');
  assert.strictEqual(p.cyNow().fits, 1);
  assert.deepStrictEqual(p.cyNow().viewports, [], 'the moved view is not put back');
  assert.strictEqual(p.msg(), 'Arranged as a network.');
  assert.strictEqual(p.els['rank-by'].hidden, true);
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a network: 4 nodes, 4 connections.');
  // Not an edit: nothing to undo.
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  p.pickLayout('hierarchy');
  await p.settle();
  assert.strictEqual(p.msg(), 'Arranged as a hierarchy, ranked by "is a".');
  assert.strictEqual(p.log.layouts.at(-1).name, 'dagre');
  assert.strictEqual(p.els['rank-by'].hidden, false);
});

test('T12 page: switching after an edit keeps that edit undoable as one step, and the unsaved state', async () => {
  const p = bootPage();
  await p.open('ghost.json', GHOST_TEXT);
  const create = p.els['problems-list'];
  // "Create node" for Ghost: the first button in the list.
  const find = (e, tag) => { if (e.tagName === tag) return e; for (const c of e.children || []) { const r = find(c, tag); if (r) return r; } return null; };
  find(create, 'BUTTON').fire('click');
  await p.settle();
  assert.match(p.msg(), /^Created node "Ghost"/);
  p.pickLayout('network');
  await p.settle();
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.match(p.msg(), /^Undid creating node "Ghost"\./);
  assert.strictEqual(p.layout(), 'network', 'undo does not touch the layout');
  assert.strictEqual(p.log.layouts.at(-1).name, 'fcose');
});

test('T12 page: Rank by redraws with the new ranking edges, other edges still drawn; (0) message', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.pickRank('owns');
  await p.settle();
  assert.strictEqual(p.msg(), 'Ranked by "owns".');
  const L = p.log.layouts.at(-1);
  assert.strictEqual(L.name, 'dagre');
  assert.deepStrictEqual(L.edges, ['e["Person","Dog","owns"]']);
  assert.strictEqual(p.cyNow().edges.length, 4);
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a hierarchy ranked by "owns": 4 nodes, 4 connections.');
  // A file with no "is a", switched to Hierarchy: nothing to rank by.
  await p.open('web.json', WEB_TEXT);
  p.pickLayout('hierarchy');
  await p.settle();
  assert.strictEqual(p.msg(), 'Arranged as a hierarchy, ranked by "is a". No connections have that label, so all nodes are in one row. Choose another label in Rank by.');
  assert.deepStrictEqual(p.options(), ['is a (0)', 'chases (1)', 'eats (3)', 'lives in (1)', 'self (1)']);
  p.pickRank('eats');
  await p.settle();
  assert.strictEqual(p.msg(), 'Ranked by "eats".');
  assert.strictEqual(p.cyNow().edges.length, 6);
});

test('T12 page: choosing what is already shown does nothing', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const before = p.log.instances.length;
  p.els.messages.textContent = 'kept';
  p.pickLayout('hierarchy');
  p.pickRank('is a');
  await p.settle();
  assert.strictEqual(p.log.instances.length, before);
  assert.strictEqual(p.msg(), 'kept');
});

test('T12 page: rapid Rank by changes are merged: only the latest is arranged', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const before = p.log.instances.length;
  p.pickRank('owns');
  p.pickRank('is a');
  p.pickRank('owns');
  await p.settle();
  assert.strictEqual(p.log.instances.length, before + 1, 'one arrangement');
  assert.deepStrictEqual(p.log.layouts.at(-1).edges, ['e["Person","Dog","owns"]']);
  assert.strictEqual(p.msg(), 'Ranked by "owns".');
  // Changes that end where they started arrange nothing.
  p.pickRank('is a');
  p.pickRank('owns');
  await p.settle();
  assert.strictEqual(p.log.instances.length, before + 1);
});

test('T12 page: choices are ignored while a file is opening', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  let release;
  const slow = { name: 'slow.json', size: 10, text: () => new Promise(r => { release = () => r(WEB_TEXT); }) };
  p.els['file-input'].files = [slow];
  p.els['file-input'].fire('change');
  const before = p.log.instances.length;
  p.pickLayout('network');
  await p.settle();
  assert.strictEqual(p.log.instances.length, before, 'nothing redrawn');
  assert.strictEqual(p.layout(), 'hierarchy', 'the control goes back to what is shown');
  assert.match(p.msg(), /^Opening slow\.json/);
  release();
  await p.settle();
  assert.strictEqual(p.layout(), 'network', 'the opened file brings its own layout');
});

test('T12 page: if a switch fails, the previous layout and view come back with an error', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.cyNow().zoom = 2;
  p.cyNow().pan = { x: 5, y: 7 };
  p.cyNow().emit('scrollzoom');
  p.log.failDraw = 1;
  p.pickLayout('network');
  await p.settle();
  assert.strictEqual(p.msg(), 'Couldn\'t arrange the graph as a network. The previous arrangement is still shown.');
  assert.strictEqual(p.els.messages.className, 'has-message is-error');
  assert.strictEqual(p.layout(), 'hierarchy');
  assert.strictEqual(p.log.layouts.at(-1).name, 'dagre', 'redrawn as before');
  assert.deepStrictEqual(p.cyNow().viewports.at(-1), { zoom: 2, pan: { x: 5, y: 7 } }, 'the moved view is put back');
  assert.strictEqual(Math.random, p.realRandom, 'Math.random put back after the failure');
  // A failed Rank by choice.
  p.log.failDraw = 1;
  p.pickRank('owns');
  await p.settle();
  assert.strictEqual(p.msg(), 'Couldn\'t rank the graph by "owns". It is still ranked by "is a".');
  assert.strictEqual(p.chosen(), 'is a (3)');
  // When even the redraw fails.
  p.log.failDraw = 2;
  p.pickLayout('network');
  await p.settle();
  assert.strictEqual(p.msg(), 'Couldn\'t arrange the graph as a network.');
});

test('T12 page: a ranking label that an edit removes stays chosen as (0), and the edit says so', async () => {
  const p = bootPage();
  await p.open('ghost.json', GHOST_TEXT);
  assert.deepStrictEqual(p.options(), ['is a (1)'], '"owns" goes to a missing node: not drawn, not listed');
  const find = (e, tag) => { if (e.tagName === tag) return e; for (const c of e.children || []) { const r = find(c, tag); if (r) return r; } return null; };
  find(p.els['problems-list'], 'BUTTON').fire('click');
  await p.settle();
  assert.deepStrictEqual(p.options(), ['is a (1)', 'owns (1)']);
  p.pickRank('owns');
  await p.settle();
  const select = p.els['rank-label'];
  select.focus();
  const rebuilds = select.rebuilds;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid creating node "Ghost". 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed. ' +
    'No connections are labelled "owns" now, so Hierarchy has nothing to rank by.');
  assert.deepStrictEqual(p.options(), ['is a (1)', 'owns (0)']);
  assert.strictEqual(p.chosen(), 'owns (0)');
  assert.strictEqual(select.rebuilds, rebuilds + 1, 'rebuilt once, as the list changed');
  // Redo brings it back; a render with the same list does not rebuild.
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.chosen(), 'owns (1)');
  const r2 = select.rebuilds;
  p.pickLayout('network');
  await p.settle();
  p.pickLayout('hierarchy');
  await p.settle();
  assert.strictEqual(select.rebuilds, r2, 'same list: options kept');
  assert.strictEqual(p.chosen(), 'owns (1)', 'the ranking label survives a trip to Network');
  // In Network, an edit that removes it says nothing about ranking.
  p.pickLayout('network');
  await p.settle();
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.doesNotMatch(p.msg(), /rank/);
});

test('T12 page: option text is set with textContent and matched to its label by position', async () => {
  const p = bootPage();
  const tricky = '<img src=x onerror=alert(1)>';
  await p.open('t.json', fileText([n('A', [['B', 'is a'], ['B', tricky], ['B', 'is a (1)']]), n('B')]));
  assert.deepStrictEqual(p.options(), ['is a (1)', tricky + ' (1)', 'is a (1) (1)']);
  p.pickRank('is a (1) (1)');
  await p.settle();
  assert.strictEqual(p.msg(), 'Ranked by "is a (1)".', 'the exact label, found by position, not by text');
});

test('T12 page: without the Network library, files open in Hierarchy and Network says why', async () => {
  const p = bootPage({ noNetwork: true });
  await p.open('web.json', WEB_TEXT);
  assert.strictEqual(p.msg(), 'Opened web.json: 6 nodes, 6 connections. ' + app.NETWORK_MISSING);
  assert.strictEqual(p.els.messages.className, 'has-message is-error');
  assert.strictEqual(p.layout(), 'hierarchy');
  assert.strictEqual(p.log.layouts.at(-1).name, 'dagre');
  p.pickLayout('network');
  await p.settle();
  assert.strictEqual(p.msg(), app.NETWORK_MISSING);
  assert.strictEqual(p.layout(), 'hierarchy');
  // A file with "is a" opens as usual.
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.msg(), 'Opened animals.json: 4 nodes, 4 connections.');
});

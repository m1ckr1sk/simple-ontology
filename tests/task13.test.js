'use strict';

// Task 13 tests: selecting a node, reading its description and seeing its
// details in the panel. Model.nodeDetails; the pure helpers (moving focus
// between nodes, panning to show a node, placing the tip, the wording);
// the highlight styles; the markup and styles; and app.js run against a
// stand-in DOM and a stand-in Cytoscape that keeps each element's classes
// and styles and answers getElementById, closedNeighborhood,
// connectedEdges and renderedBoundingBox.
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
const animalsDoc = () => Model.parseOntology(ANIMALS).doc;

// Person knows itself, owns Dog, feeds a missing Cat, and has an unlabelled
// connection to Dog; Dog has no description; the third name is HTML.
const IMG = '<img src=x onerror=alert(2)>';
const MIXED = [
  n('Person', [['Person', 'knows'], ['Dog', 'owns'], ['Cat', 'feeds'], ['Dog']], 'A human being.\nSecond line <b>bold</b> <script>alert(1)</script>'),
  n('Dog', [['Person', 'likes']]),
  n(IMG, [['Dog', 'chases']], 'x'.repeat(400))
];
const MIXED_TEXT = fileText(MIXED);

// ================================================================ Model.nodeDetails

test('T13: Model.nodeDetails - Dog in animals.json', () => {
  assert.deepStrictEqual(Model.nodeDetails(animalsDoc(), 'Dog'), {
    name: 'Dog',
    description: 'A domesticated animal.',
    from: [{ to: 'Animal', label: 'is a', missing: false }],
    to: [{ from: 'Person', label: 'owns' }]
  });
  assert.deepStrictEqual(Model.nodeDetails(animalsDoc(), 'Animal').to, [{ from: 'Dog', label: 'is a' }, { from: 'Person', label: 'is a' }],
    'node order then connection order');
  assert.deepStrictEqual(Model.nodeDetails(animalsDoc(), 'Living thing').from, []);
});

test('T13: Model.nodeDetails - loops in both lists, missing targets, blank labels, exact names only', () => {
  const doc = Model.parseOntology(MIXED_TEXT).doc;
  const d = Model.nodeDetails(doc, 'Person');
  assert.deepStrictEqual(d.from, [
    { to: 'Person', label: 'knows', missing: false },
    { to: 'Dog', label: 'owns', missing: false },
    { to: 'Cat', label: 'feeds', missing: true },
    { to: 'Dog', label: '', missing: false }
  ]);
  assert.deepStrictEqual(d.to, [{ from: 'Person', label: 'knows' }, { from: 'Dog', label: 'likes' }]);
  assert.strictEqual(d.description, MIXED[0].description);
  assert.strictEqual(Model.nodeDetails(doc, 'person'), null, 'case counts');
  assert.strictEqual(Model.nodeDetails(doc, 'Person '), null, 'spaces count');
  assert.strictEqual(Model.nodeDetails(doc, 'Cat'), null, 'a missing target is not a node');
});

test('T13: Model.nodeDetails - never throws, and is linear', () => {
  for (const bad of [null, undefined, {}, { nodes: null }, { nodes: [null, 5, { name: 3 }] }, 'x']) {
    assert.strictEqual(Model.nodeDetails(bad, 'A'), null);
  }
  assert.strictEqual(Model.nodeDetails(animalsDoc(), undefined), null);
  assert.strictEqual(Model.nodeDetails(animalsDoc(), 5), null);
  const odd = { nodes: [{ name: 'A', description: 7, connections: [{ to: 5 }, { to: 'A' }] }] };
  assert.deepStrictEqual(Model.nodeDetails(odd, 'A'), { name: 'A', description: '', from: [{ to: 'A', label: '', missing: false }], to: [{ from: 'A', label: '' }] });
  assert.doesNotThrow(() => Model.nodeDetails({ nodes: [{ name: 'A', connections: [null] }] }, 'A'));
  assert.doesNotThrow(() => Model.nodeDetails({ nodes: [{ name: 'A', connections: 'x' }, { name: 'B', connections: [{ to: 'A' }] }] }, 'A'));
  // 20,000 nodes and 40,000 connections in well under a second.
  const nodes = [];
  for (let i = 0; i < 20000; i++) nodes.push({ name: 'N' + i, description: '', connections: [{ to: 'N0', label: 'a' }, { to: 'N' + ((i + 1) % 20000), label: 'b' }] });
  const t0 = performance.now();
  const d = Model.nodeDetails({ nodes }, 'N0');
  assert.strictEqual(d.to.length, 20001);
  assert.ok(performance.now() - t0 < 1000);
});

// ================================================================ pure helpers

const P = (id, x, y) => ({ id, x, y });

test('T13: nearestInDirection - 45 degree cone, along + 2 x across, ties to the earlier, no wrap', () => {
  const pts = [P('c', 0, 0), P('r1', 100, 0), P('r2', 60, 50), P('up', 0, -80), P('down', 10, 200), P('left', -50, 49), P('far', 1000, 0)];
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'right'), 'r1', '100 beats 60 + 2 x 50');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'up'), 'up');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'down'), 'down', 'r2 at 50 down is 60 across: outside the cone');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'left'), 'left');
  assert.strictEqual(app.nearestInDirection(pts, 'far', 'right'), null, 'no wrap');
  assert.strictEqual(app.nearestInDirection(pts, 'up', 'up'), null);
  // Exactly on the 45 degree line counts; ties go to the earlier point.
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 10), P('c', 10, -10)], 'a', 'right'), 'b');
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 11)], 'a', 'right'), null);
  // Screen axes: up is a smaller y.
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 0, 10)], 'a', 'up'), null);
  assert.strictEqual(app.nearestInDirection(pts, 'nope', 'right'), null);
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'sideways'), null);
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'constructor'), null);
  assert.strictEqual(app.nearestInDirection(null, 'c', 'right'), null);
});

test('T13: panToShow - the least pan that keeps a box the margin inside the view; big boxes centred', () => {
  const size = { w: 800, h: 600 };
  assert.strictEqual(app.panToShow({ x1: 100, y1: 100, x2: 200, y2: 140 }, size, 40), null);
  assert.deepStrictEqual(app.panToShow({ x1: 10, y1: 100, x2: 110, y2: 140 }, size, 40), { x: 30, y: 0 });
  assert.deepStrictEqual(app.panToShow({ x1: 700, y1: 580, x2: 790, y2: 620 }, size, 40), { x: -30, y: -60 });
  assert.deepStrictEqual(app.panToShow({ x1: -500, y1: -300, x2: -400, y2: -260 }, size, 40), { x: 540, y: 340 });
  // A box wider than the view less its margins is centred on that axis.
  assert.deepStrictEqual(app.panToShow({ x1: -100, y1: 100, x2: 800, y2: 140 }, size, 40), { x: 50, y: 0 });
  assert.strictEqual(app.panToShow({ x1: -50, y1: 100, x2: 850, y2: 140 }, size, 40), null, 'already centred');
  assert.strictEqual(app.panToShow({ x1: NaN, y1: 0, x2: 1, y2: 1 }, size, 40), null);
  assert.strictEqual(app.panToShow(null, size, 40), null);
});

test('T13: tipPlacement - above, below when no room, kept inside sideways, never over the node when it fits', () => {
  const area = { w: 800, h: 600 };
  const tip = { w: 200, h: 60 };
  assert.deepStrictEqual(app.tipPlacement({ x1: 300, y1: 300, x2: 400, y2: 340 }, tip, area, 8), { left: 250, top: 232, placement: 'above' });
  assert.deepStrictEqual(app.tipPlacement({ x1: 300, y1: 40, x2: 400, y2: 80 }, tip, area, 8), { left: 250, top: 88, placement: 'below' });
  assert.strictEqual(app.tipPlacement({ x1: 0, y1: 300, x2: 60, y2: 340 }, tip, area, 8).left, 0, 'kept inside on the left');
  assert.strictEqual(app.tipPlacement({ x1: 760, y1: 300, x2: 800, y2: 340 }, tip, area, 8).left, 600, 'and on the right');
  assert.strictEqual(app.tipPlacement({ x1: 300, y1: 300, x2: 400, y2: 340 }, tip, area).top, 232, 'gap defaults to 8');
  // No room either side: the side with more room, inside the area.
  const tall = { w: 200, h: 500 };
  const r = app.tipPlacement({ x1: 300, y1: 100, x2: 400, y2: 140 }, tall, area, 8);
  assert.strictEqual(r.placement, 'below');
  assert.ok(r.top >= 0 && r.top + tall.h <= area.h);
  for (let y = 0; y < 560; y += 37) {
    const box = { x1: 100, y1: y, x2: 200, y2: y + 40 };
    const p = app.tipPlacement(box, tip, area, 8);
    assert.ok(p.top + tip.h <= box.y1 || p.top >= box.y2, 'covers the node at y ' + y);
    assert.ok(p.top >= 0 && p.top + tip.h <= area.h, 'outside the area at y ' + y);
  }
});

test('T13: focusStart - the selected node, else the last focused, else the one nearest the centre', () => {
  const pts = [P('a', 0, 0), P('b', 100, 0), P('c', 50, 100)];
  assert.strictEqual(app.focusStart(pts, { x: 90, y: 0 }, 'c', 'a'), 'c');
  assert.strictEqual(app.focusStart(pts, { x: 90, y: 0 }, null, 'a'), 'a');
  assert.strictEqual(app.focusStart(pts, { x: 90, y: 0 }, 'gone', 'gone too'), 'b');
  assert.strictEqual(app.focusStart(pts, { x: 50, y: 0 }, null, null), 'a', 'a tie goes to the earlier');
  assert.strictEqual(app.focusStart([], { x: 0, y: 0 }, null, null), null);
  assert.strictEqual(app.focusStart(null, null, null, null), null);
});

test('T13: wording - focus, selection, edge of the graph, footer note, empty panel', () => {
  const doc = animalsDoc();
  const animal = Model.nodeDetails(doc, 'Animal');
  assert.strictEqual(app.focusAnnouncement(animal, null), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it.');
  assert.strictEqual(app.focusAnnouncement(animal, 'Animal'), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Selected.');
  assert.strictEqual(app.focusAnnouncement(animal, 'Dog'), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Connected to Dog.');
  assert.strictEqual(app.focusAnnouncement(Model.nodeDetails(doc, 'Living thing'), 'Dog'),
    'Living thing. Anything that is or was alive. 0 connections from it, 1 to it.', 'not connected: nothing added');
  const d = { name: 'A\u202Eb', description: '', from: [], to: [] };
  assert.strictEqual(app.focusAnnouncement(d, null), 'Ab. No description. 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement({ name: 'A', description: 'No full stop', from: [], to: [] }, null), 'A. No full stop. 0 connections from it, 0 to it.');
  const long = app.focusAnnouncement({ name: 'n'.repeat(250), description: 'd'.repeat(250), from: [], to: [] }, null);
  assert.strictEqual(long, 'n'.repeat(200) + '\u2026. ' + 'd'.repeat(200) + '\u2026 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(null, null), '');
  assert.strictEqual(app.selectedAnnouncement('Animal'), 'Selected Animal. Its details are in the panel.');
  assert.strictEqual(app.SELECTION_CLEARED, 'Selection cleared.');
  assert.strictEqual(app.noNodeFurther('right'), 'No node further right.');
  assert.strictEqual(app.selectionNoteText('Dog'), 'Selected: Dog');
  assert.strictEqual(app.selectionNoteText('x'.repeat(41)), 'Selected: ' + 'x'.repeat(40) + '\u2026');
  assert.strictEqual(app.SELECTION_NOTE_NARROW, ' (details below the graph)');
  // Updated in Task 14: the empty panel says how to add or edit a node.
  assert.strictEqual(app.panelEmptyText(false), 'Nothing selected. Press + Node to add a node.');
  // Updated in Task 17: a connection can be clicked too.
  assert.strictEqual(app.panelEmptyText(true),
    'Nothing selected. Click a node or a connection to see and edit its details here. With the keyboard, Tab to the graph, use the arrow keys, then press Enter.');
  assert.strictEqual(app.graphLabel('animals.json', doc, 'hierarchy', 'is a', 'Dog'),
    'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections. Selected: Dog.');
  assert.strictEqual(app.graphLabel('animals.json', doc, 'hierarchy', 'is a', null),
    'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
});

test('T13: tipContent and plainText - cut at 200 and 300, "No description.", line breaks kept, bidi removed', () => {
  assert.deepStrictEqual(app.tipContent('Dog', 'A dog.'), { name: 'Dog', description: 'A dog.', empty: false, cut: false });
  assert.deepStrictEqual(app.tipContent('Dog', ''), { name: 'Dog', description: 'No description.', empty: true, cut: false });
  assert.deepStrictEqual(app.tipContent('Dog', '  \n '), { name: 'Dog', description: 'No description.', empty: true, cut: false });
  const c = app.tipContent('n'.repeat(201), 'x'.repeat(301));
  assert.strictEqual(c.name, 'n'.repeat(200) + '\u2026');
  assert.strictEqual(c.description, 'x'.repeat(300) + '\u2026');
  assert.strictEqual(c.cut, true);
  assert.strictEqual(app.tipContent('a', '\uD83D\uDC15'.repeat(300)).cut, false, 'graphemes, not code units');
  assert.strictEqual(app.TIP_MORE, 'Select the node to read all of it.');
  assert.strictEqual(app.plainText('a\r\nb\rc\nd\te\u0001\u202Ef<b>'), 'a\nb\nc\nd\te\uFFFDf<b>');
  assert.strictEqual(app.plainText('x'.repeat(500)).length, 500, 'not cut');
});

test('T13: zoomWidths - the highlight stays at least 4px (border), 3px (ring) and 2.5px (lines) on screen', () => {
  const w1 = app.zoomWidths(1);
  assert.deepStrictEqual([w1.border, w1.outline, w1.offset, w1.line], [6, 3, 4, 3]);
  assert.ok(Math.abs(w1.arrowScale - 1.2) < 1e-9, 'the arrowhead keeps its size at width 3');
  for (const z of [0.5, 0.17, 0.01]) {
    const w = app.zoomWidths(z);
    assert.ok(w.border * z >= 4 - 1e-9 && w.outline * z >= 3 - 1e-9 && w.line * z >= 2.5 - 1e-9, String(z));
    // Cytoscape's arrow size: max((13.37 x width) ^ 0.9, 29) x scale, the same as an ordinary edge's.
    const size = Math.max(Math.pow(13.37 * w.line, 0.9), 29) * w.arrowScale;
    assert.ok(Math.abs(size - 29 * 1.2) < 1e-6, 'arrow size at ' + z);
  }
  assert.deepStrictEqual(app.zoomWidths(NaN), app.zoomWidths(1));
});

// ================================================================ styles and options

test('T13: GRAPH_STYLE - highlight classes, shown by more than colour, never setting routing properties', () => {
  const rule = sel => app.GRAPH_STYLE.find(s => s.selector === sel);
  const i = sel => app.GRAPH_STYLE.findIndex(s => s.selector === sel);
  const sel = rule('node.sel').style;
  assert.strictEqual(sel['border-width'], 6);
  assert.strictEqual(sel['border-style'], 'double', 'not colour alone');
  assert.strictEqual(sel['border-color'], '#0a3069');
  assert.ok(!('font-weight' in sel), 'names stay at the weight they are measured at');
  const hl = rule('edge.hl').style;
  assert.strictEqual(hl.width, 3, 'thicker, not only darker');
  assert.strictEqual(hl['line-color'], '#1f2328');
  assert.strictEqual(hl['target-arrow-color'], '#1f2328');
  assert.ok(hl['z-index'] > 0);
  assert.strictEqual(rule('node.dim').style.opacity, 0.3);
  assert.strictEqual(rule('edge.dim-edge').style.opacity, 0.2);
  const ring = rule('node.focus-ring').style;
  assert.deepStrictEqual([ring['outline-width'], ring['outline-style'], ring['outline-color'], ring['outline-offset']], [3, 'solid', '#0b57d0', 4]);
  for (const s of ['node.sel', 'edge.hl', 'node.dim', 'edge.dim-edge', 'node.focus-ring']) {
    assert.ok(i(s) > i('edge:loop') && i(s) < i('node.names-hidden'), s + ': after the base rules, before the label-hiding rules');
  }
  const ROUTING = /^(curve-style|control-point-|loop-|segment-|text-margin-|source-endpoint|target-endpoint|edge-distances)/;
  for (const s of app.GRAPH_STYLE) {
    if (s.selector === 'edge' || s.selector === 'edge:loop') continue;
    for (const k of Object.keys(s.style)) assert.doesNotMatch(k, ROUTING, s.selector + ' sets ' + k);
  }
  // Cytoscape's own selection stays off.
  assert.strictEqual(app.GRAPH_OPTIONS.autounselectify, true);
  assert.strictEqual(app.GRAPH_OPTIONS.autoungrabify, true);
  assert.doesNotMatch(APP_SRC, /\.select\(\)|\.unselect\(\)|:selected/);
});

test('T13: markup - graph is an application with a key hint, live region, tip and panel details', () => {
  const area = HTML.match(/<section id="graph-area"[\s\S]*?<\/section>/)[0];
  assert.match(area, /<div id="graph" role="application" aria-roledescription="graph" aria-label="Graph of ontology\.json: no nodes yet\." aria-describedby="graph-keys"><\/div>/);
  assert.doesNotMatch(area.match(/<div id="graph"[^>]*>/)[0], /tabindex/, 'a Tab stop only once it has nodes');
  assert.match(area, /<div id="graph-live" class="visually-hidden" aria-live="polite"><\/div>/);
  assert.match(area, /<div id="node-tip" hidden aria-hidden="true"><p id="node-tip-name" dir="auto"><\/p><p id="node-tip-desc" dir="auto"><\/p><p id="node-tip-more" hidden>Select the node to read all of it\.<\/p><\/div>/);
  assert.ok(area.indexOf('id="node-tip"') < area.indexOf('id="graph-footer"'), 'the tip is outside #graph and the footer');
  const footer = area.match(/<div id="graph-footer">[\s\S]*$/)[0];
  assert.match(footer, /<span id="selection-note" hidden><\/span>/);
  // Updated in Task 14: F2 edits the name.
  assert.match(footer, /<p id="graph-keys">Arrow keys: move between nodes\. Enter: select\. F2: edit the name\. Delete: delete the selected connection, or the selected node if no connection is selected\. Escape: clear selection\.<\/p>/);
  const panel = HTML.match(/<section id="panel"[\s\S]*?<\/main>/)[0];
  assert.match(panel, /<h2 id="panel-heading" tabindex="-1">Details<\/h2>\s*<p id="panel-empty">Nothing selected\.<\/p>\s*<div id="node-details" hidden>/);
  // Updated in Task 14: the name and description are edited in a form
  // (its details are checked in task14.test.js); the ids stay.
  assert.match(panel, /<div id="node-fields">\s*<label for="node-name">Name<\/label>\s*<input type="text" id="node-name" dir="auto"[^>]*>/);
  assert.match(panel, /<label for="node-description">Description<\/label>\s*<textarea id="node-description" dir="auto"[^>]*><\/textarea>/);
  // Updated in Task 17: "Connections to" can take focus by script (after deleting its last connection).
  for (const k of ['out', 'in']) {
    assert.match(panel, new RegExp('<h3 id="' + k + '-heading"' + (k === 'in' ? ' tabindex="-1"' : '') + '>Connections (from|to)</h3>\\s*<ul id="' + k + '-list" class="conn-list"></ul>\\s*<p id="' + k + '-none" class="conn-none" hidden>None\\.</p>'));
  }
  // #node-details is one grid child of the panel (the problems box spans 3 rows).
  const details = panel.match(/<div id="node-details" hidden>[\s\S]*?\n {6}<\/div>/)[0];
  assert.ok(panel.indexOf(details) + details.length < panel.indexOf('<section id="problems"'));
});

test('T13: style.css - focus ring on the graph, tip, key hint, cursor on the graph area, panel rows', () => {
  assert.match(CSS, /#graph:focus-visible\s*\{\s*outline:\s*3px solid var\(--focus\);\s*outline-offset:\s*-3px;/);
  const tip = CSS.match(/#node-tip\s*\{([^}]*)\}/)[1];
  for (const re of [/max-width:\s*20rem/, /pointer-events:\s*none/, /z-index:\s*2/, /white-space:\s*pre-wrap/, /overflow-wrap:\s*anywhere/,
    /border:\s*1px solid var\(--button-border\)/, /font-size:\s*0\.875rem/, /line-height:\s*1\.4/]) assert.match(tip, re);
  assert.match(CSS, /#node-tip\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(CSS, /#graph-area\[data-over-node\] #graph\[data-movable\]\s*\{\s*cursor:\s*pointer;/);
  assert.doesNotMatch(APP_SRC, /setAttr\(el\.graph, 'data-over-node'/, 'never on #graph (its attribute changes fire resize)');
  assert.match(CSS, /#graph-keys\s*\{[^}]*display:\s*none;[^}]*position:\s*absolute;/);
  assert.match(CSS, /#graph:focus ~ #graph-footer #graph-keys\s*\{\s*display:\s*block;/);
  assert.match(CSS, /#selection-note\s*\{[^}]*white-space:\s*nowrap;[^}]*text-overflow:\s*ellipsis;/);
  assert.match(CSS, /\.conn-list li\s*\{[^}]*min-height:\s*2\.25rem;/);
  assert.match(CSS, /#panel \.node-link\s*\{[^}]*min-height:\s*2\.25rem;[^}]*border:\s*0;[^}]*background:\s*none;[^}]*color:\s*var\(--focus\);[^}]*text-decoration:\s*underline;/);
  // Updated in Task 14: the description is a box that keeps line breaks and
  // breaks long words; an empty one is just empty (the tip still says "No
  // description.").
  assert.match(CSS, /#node-description\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/);
  assert.match(CSS, /\.conn-no-label\s*\{[^}]*font-style:\s*italic;/);
});

test('T13: the panel, tip and live region are written with textContent only', () => {
  for (const name of ['renderPanel', 'showTip', 'announce', 'renderSelectionNote', 'nodeLinkButton', 'connLabelSpan', 'appendConnName', 'setConnHeading']) {
    const start = APP_SRC.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const body = APP_SRC.slice(start, APP_SRC.indexOf('\n  }\n', start));
    assert.doesNotMatch(body, /innerHTML|outerHTML|insertAdjacentHTML|el\.messages/, name);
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
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, offsetWidth: 120, scrollTop: 0, style: {},
      type: '', checked: false, selectedIndex: -1, clicks: 0, scrolledIntoView: 0,
      _text: '',
      get textContent() { return this.nodeType === 3 ? this._text : this.children.map(c => c.textContent).join(''); },
      set textContent(v) { if (this.nodeType === 3) { this._text = String(v); return; } this.children.forEach(c => { c.parentNode = null; }); this.children = []; if (v !== '') this.appendChild(textNode(String(v))); },
      get firstChild() { return this.children[0] || null; },
      get options() { return this.children; },
      appendChild(c) {
        if (c.isFragment) { c.children.slice().forEach(x => e.appendChild(x)); c.children = []; return c; }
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
      focus(opts) { document.activeElement = e; e.focusOpts = opts; },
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
    'graph-live', 'node-tip', 'node-tip-name', 'node-tip-desc', 'node-tip-more', 'graph-empty', 'graph-footer', 'status-line', 'zoom-note',
    'selection-note', 'graph-keys', 'view-controls', 'btn-zoom-out', 'btn-zoom-in', 'btn-fit',
    'panel', 'panel-heading', 'panel-empty', 'node-details', 'node-fields', 'node-name', 'node-description',
    'out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none',
    'problems', 'problems-heading', 'problems-intro', 'problems-list', 'drop-overlay', 'workspace',
    'group-layout', 'layout-hierarchy', 'layout-network', 'rank-by', 'rank-label'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul', 'zoom-note': 'span',
    'layout-hierarchy': 'input', 'layout-network': 'input', 'rank-by': 'span', 'rank-label': 'select', 'selection-note': 'span',
    'panel-heading': 'h2', 'panel-empty': 'p', 'node-fields': 'div', 'node-name': 'input', 'node-description': 'textarea',
    'out-heading': 'h3', 'in-heading': 'h3', 'out-list': 'ul', 'in-list': 'ul', 'out-none': 'p', 'in-none': 'p', 'graph-keys': 'p',
    'node-tip-name': 'p', 'node-tip-desc': 'p', 'node-tip-more': 'p' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  const put = (parent, kids) => kids.forEach(k => byId[parent].appendChild(byId[k]));
  put('problems', ['problems-heading', 'problems-intro', 'problems-list']);
  put('node-fields', ['node-name', 'node-description']);
  put('node-details', ['node-fields', 'out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none']);
  put('panel', ['panel-heading', 'panel-empty', 'node-details', 'problems']);
  put('node-tip', ['node-tip-name', 'node-tip-desc', 'node-tip-more']);
  put('view-controls', ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']);
  put('graph-footer', ['status-line', 'zoom-note', 'selection-note', 'graph-keys', 'view-controls']);
  put('graph-area', ['graph', 'graph-live', 'node-tip', 'graph-empty', 'graph-footer']);
  put('group-layout', ['layout-hierarchy', 'layout-network', 'rank-by']);
  put('rank-by', ['rank-label']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'group-layout', 'file-name', 'graph-area', 'panel']) body.appendChild(byId[id]);
  byId['layout-hierarchy'].type = 'radio';
  byId['layout-network'].type = 'radio';
  byId['layout-network'].checked = true;
  for (const id of ['group-layout', 'rank-by', 'view-controls', 'problems', 'download-note', 'open-notice', 'drop-overlay', 'node-tip',
    'node-tip-more', 'node-details', 'out-none', 'in-none', 'selection-note']) byId[id].hidden = true;
  byId['file-name'].value = 'ontology.json';
  byId['panel-empty'].textContent = 'Nothing selected.';
  return { document, els: byId, docListeners };
}

/*
 * Stand-in for Cytoscape. Elements keep their classes (a Set) and bypass
 * styles; collections answer what app.js asks for. Running a layout puts
 * the nodes at log.positions[name] when given, else in a row 300px apart.
 * Handlers get { type, target } (target: a collection of one element, or
 * the core for the background). Rendered position = position x zoom + pan;
 * each node is 100 x 40 graph px.
 */
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = { opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 }, min: 1e-50, max: opts.maxZoom || 1e50, pos: new Map(), batches: 0, classOps: 0, styleOps: 0 };
    log.instances.push(inst);
    const clamp = z => Math.min(inst.max, Math.max(inst.min, z));
    const isNode = e => e.data.source === undefined;
    const prep = e => { const c = Object.assign({}, e); c.classSet = new Set(); c.bypass = {}; return c; };
    function coll(arr) {
      const c = {
        arr, length: arr.length,
        id: () => arr[0].data.id,
        data: k => arr[0].data[k],
        isNode: () => arr.length > 0 && isNode(arr[0]),
        isEdge: () => arr.length > 0 && !isNode(arr[0]),
        position(p) {
          if (p) { arr.forEach(e => inst.pos.set(e.data.id, { x: p.x, y: p.y })); return undefined; }
          return inst.pos.get(arr[0].data.id) || { x: 0, y: 0 };
        },
        renderedBoundingBox() {
          const p = inst.pos.get(arr[0].data.id) || { x: 0, y: 0 };
          const cx = p.x * inst.zoom + inst.pan.x;
          const cyy = p.y * inst.zoom + inst.pan.y;
          return { x1: cx - 50 * inst.zoom, x2: cx + 50 * inst.zoom, y1: cyy - 20 * inst.zoom, y2: cyy + 20 * inst.zoom, w: 100 * inst.zoom, h: 40 * inst.zoom };
        },
        union(o) { return coll(arr.concat(o.arr.filter(x => !arr.includes(x)))); },
        difference(o) { return coll(arr.filter(x => !o.arr.includes(x))); },
        nodes() { return coll(arr.filter(isNode)); },
        edges() { return coll(arr.filter(e => !isNode(e))); },
        map(fn) { return arr.map(e => fn(coll([e]))); },
        forEach(fn) { arr.forEach(e => fn(coll([e]))); },
        filter(fn) { return coll(arr.filter((e, i) => fn(coll([e]), i))); },
        // touches: how often an element was passed to addClass or removeClass
        // (Cytoscape restyles each one, changed or not).
        addClass(names) { inst.classOps++; arr.forEach(e => { e.touches = (e.touches || 0) + 1; names.split(' ').forEach(k => e.classSet.add(k)); }); return c; },
        removeClass(names) { inst.classOps++; arr.forEach(e => { e.touches = (e.touches || 0) + 1; names.split(' ').forEach(k => e.classSet.delete(k)); }); return c; },
        hasClass(k) { return arr.length > 0 && arr[0].classSet.has(k); },
        style(k, v) {
          if (typeof k === 'string' && v === undefined) return arr[0].bypass[k];
          inst.styleOps++;
          const o = typeof k === 'string' ? { [k]: v } : k;
          arr.forEach(e => Object.assign(e.bypass, o));
          return c;
        },
        removeStyle(names) { inst.styleOps++; arr.forEach(e => names.split(' ').forEach(k => delete e.bypass[k])); return c; },
        connectedEdges() {
          const ids = new Set(arr.map(e => e.data.id));
          return coll(inst.edges.filter(e => ids.has(e.data.source) || ids.has(e.data.target)));
        },
        closedNeighborhood() {
          const ids = new Set(arr.map(e => e.data.id));
          const edges = inst.edges.filter(e => ids.has(e.data.source) || ids.has(e.data.target));
          edges.forEach(e => { ids.add(e.data.source); ids.add(e.data.target); });
          return coll(inst.nodes.filter(x => ids.has(x.data.id)).concat(edges));
        },
        remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); inst.nodes = inst.nodes.filter(e => !arr.includes(e)); },
        layout(o) {
          return {
            run() {
              if (log.failLayout > 0) { log.failLayout--; throw new Error('layout failed'); }
              arr.filter(isNode).forEach((e, i) => {
                const at = log.positions && log.positions[e.data.name];
                inst.pos.set(e.data.id, at ? { x: at[0], y: at[1] } : { x: i * 300, y: 0 });
              });
              if (o.stop) o.stop();
            }
          };
        }
      };
      return c;
    }
    const cy = {
      batch(fn) { inst.batches++; fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (isNode(e) ? inst.nodes : inst.edges).push(prep(e)); },
      nodes() { return coll(inst.nodes); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges); },
      getElementById(id) { return coll(inst.nodes.concat(inst.edges).filter(e => e.data.id === id)); },
      collection(defs) {
        return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(prep(d)); } };
      },
      on(types, fn) { for (const t of types.split(' ')) (inst.handlers[t] = inst.handlers[t] || []).push(fn); },
      fit() { inst.zoom = clamp(log.fitZoom); inst.pan = { x: 400, y: 300 }; emit('zoom'); emit('viewport'); },
      zoom(v) { if (v === undefined) return inst.zoom; inst.zoom = clamp(typeof v === 'number' ? v : v.level); emit('zoom'); emit('viewport'); return cy; },
      center() {},
      minZoom(v) { if (v === undefined) return inst.min; if (v <= inst.max) inst.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return inst.max; if (v >= inst.min) inst.max = v; return cy; },
      pan() { return { x: inst.pan.x, y: inst.pan.y }; },
      panBy(d) { inst.pan = { x: inst.pan.x + d.x, y: inst.pan.y + d.y }; emit('viewport'); },
      viewport(v) { inst.zoom = v.zoom; inst.pan = { x: v.pan.x, y: v.pan.y }; emit('zoom'); return cy; },
      width() { return 800; },
      height() { return log.height ? log.height() : 600; },
      resize() { emit('resize'); },
      destroy() { inst.destroyed = true; inst.handlers = {}; }
    };
    function emit(type, target) { for (const fn of (inst.handlers[type] || []).slice()) fn({ type, target: target === undefined ? cy : target }); }
    inst.emit = emit;
    inst.cy = cy;
    inst.node = name => cy.getElementById('n' + name);
    inst.classesOf = name => [...inst.nodes.find(e => e.data.name === name).classSet].sort().join(' ');
    inst.edgeClasses = () => inst.edges.map(e => [...e.classSet].sort().join(' '));
    return cy;
  };
}

// The animals.json hierarchy as dagre draws it: Living thing at the top,
// Animal below it, Person and Dog side by side at the bottom.
const ANIMAL_POSITIONS = { 'Living thing': [0, -200], Animal: [0, -110], Person: [-90, 0], Dog: [100, 0] };

function bootPage() {
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const log = { instances: [], fitZoom: 1, positions: ANIMAL_POSITIONS };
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
  ctx.confirm = () => true; // Task 16: OK is pressed when asked about unsaved edits
  ctx.cytoscape = fakeCytoscape(log);
  ctx.cytoscapeFcose = function () {};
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
  async function open(name, text) {
    els['file-input'].files = [{ name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) }];
    els['file-input'].fire('change');
    await settle();
  }
  function key(k2, extra) {
    const e = Object.assign({
      type: 'keydown', key: k2, code: '', target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  function docEvent(type, extra) { for (const fn of docListeners[type] || []) fn(Object.assign({ type }, extra || {})); }
  const cyNow = () => log.instances[log.instances.length - 1];
  const tapNode = name => cyNow().emit('tap', cyNow().node(name));
  const tapBackground = () => cyNow().emit('tap');
  // Keyboard focus moves to the graph (Tab): a key, then focus.
  function tabToGraph() {
    key('Tab', { target: document.activeElement });
    els.graph.focus();
    els.graph.fire('focus');
  }
  function find(root, pred) {
    if (pred(root)) return root;
    for (const c of root.children || []) { const r = find(c, pred); if (r) return r; }
    return null;
  }
  const rows = list => els[list].children.map(li => li.textContent);
  const links = () => {
    const out = [];
    (function walk(e) { if (e.tagName === 'BUTTON' && e.className === 'node-link') out.push(e); (e.children || []).forEach(walk); })(els['node-details']);
    return out;
  };
  const live = () => els['graph-live'].textContent;
  const tipShown = () => (els['node-tip'].hidden ? null : [els['node-tip-name'].textContent, els['node-tip-desc'].textContent]);
  return { els, document, log, settle, open, key, docEvent, cyNow, tapNode, tapBackground, tabToGraph, find, rows, links, live, tipShown, timers };
}

// ================================================================ page: selecting

test('T13 page: a tap on a node selects it - classes, panel, footer note, accessible name; the view stays', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  assert.strictEqual(p.els.graph.getAttribute('tabindex'), '0', 'a Tab stop now it has nodes');
  assert.match(p.els['panel-empty'].textContent, /^Nothing selected\. Click a node/);
  const pan = JSON.stringify(inst.cy.pan());
  p.tapNode('Dog');
  assert.strictEqual(inst.classesOf('Dog'), 'sel');
  assert.strictEqual(inst.classesOf('Animal'), '');
  assert.strictEqual(inst.classesOf('Person'), '');
  assert.strictEqual(inst.classesOf('Living thing'), 'dim');
  // Edges in file order: Animal->Living thing, Dog->Animal, Person->Animal, Person->Dog.
  assert.deepStrictEqual(inst.edgeClasses(), ['dim-edge', 'hl', 'dim-edge', 'hl'], 'Person->Animal, between two neighbours, is dimmed');
  assert.strictEqual(JSON.stringify(inst.cy.pan()), pan, 'selecting never moves the view');
  assert.strictEqual(p.els['node-details'].hidden, false);
  assert.strictEqual(p.els['panel-empty'].hidden, true);
  assert.strictEqual(p.els['selection-note'].textContent, 'Selected: Dog (details below the graph)');
  assert.strictEqual(p.els['selection-note'].hidden, false);
  assert.strictEqual(p.els.graph.getAttribute('aria-label'), 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections. Selected: Dog.');
  // Another node: only the highlight moves.
  p.tapNode('Living thing');
  assert.strictEqual(inst.classesOf('Living thing'), 'sel');
  assert.strictEqual(inst.classesOf('Dog'), 'dim');
  assert.strictEqual(inst.classesOf('Animal'), '');
  assert.deepStrictEqual(inst.edgeClasses(), ['hl', 'dim-edge', 'dim-edge', 'dim-edge']);
});

// Updated in Task 17: a tap on a connection selects it (its source shows
// in the panel when the selected node is not one of its ends).
test('T13 page: a tap on empty space clears the selection; a tap on a connection selects it', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  const edge = inst.cy.edges().map(e => e)[0]; // Animal -> Living thing
  inst.emit('tap', edge);
  assert.strictEqual(inst.classesOf('Animal'), 'sel', 'edge: its source is selected');
  p.tapBackground();
  for (const name of ['Dog', 'Animal', 'Person', 'Living thing']) assert.strictEqual(inst.classesOf(name), '');
  assert.ok(inst.edgeClasses().every(c => c === ''));
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.strictEqual(p.els['panel-empty'].hidden, false);
  assert.strictEqual(p.els['selection-note'].textContent, '');
  assert.strictEqual(p.els['selection-note'].hidden, false, 'its line is kept while the graph is shown');
  assert.doesNotMatch(p.els.graph.getAttribute('aria-label'), /Selected/);
  // A handler call with no target (as older stand-ins send) is ignored.
  assert.doesNotThrow(() => { for (const fn of inst.handlers.tap) fn({ type: 'tap' }); });
});

test('T13 page: the highlight is only redone when the selection changes, in one batch', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  const ops = inst.classOps;
  const batches = inst.batches;
  p.tapNode('Dog');
  assert.strictEqual(inst.classOps, ops, 'same node: nothing done');
  assert.strictEqual(inst.batches, batches);
  p.tapNode('Animal');
  assert.strictEqual(inst.batches, batches + 1, 'one batch for the classes (no widths to set at zoom 1)');
});

test('T13 page: the panel for Dog in animals.json', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  assert.strictEqual(p.els['node-name'].value, 'Dog');
  assert.strictEqual(p.els['node-description'].value, 'A domesticated animal.');
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from Dog');
  assert.strictEqual(p.els['in-heading'].textContent, 'Connections to Dog');
  assert.strictEqual(p.els['out-heading'].children[1].tagName, 'BDI');
  assert.deepStrictEqual(p.rows('out-list'), ['is a -> Animal']);
  assert.deepStrictEqual(p.rows('in-list'), ['Person owns']);
  assert.strictEqual(p.els['out-none'].hidden, true);
  assert.strictEqual(p.els['in-none'].hidden, true);
  const [animal, person] = p.links();
  assert.strictEqual(animal.getAttribute('aria-label'), 'Select Animal');
  assert.strictEqual(animal.type, 'button');
  assert.strictEqual(person.getAttribute('aria-label'), 'Select Person');
  // The arrow is hidden from screen readers (the button names the node).
  const arrow = p.find(p.els['out-list'], e => e.textContent === '->' && e.tagName === 'SPAN');
  assert.strictEqual(arrow.getAttribute('aria-hidden'), 'true');
  // Living thing has no connections from it.
  p.tapNode('Living thing');
  assert.deepStrictEqual(p.rows('out-list'), []);
  assert.strictEqual(p.els['out-none'].hidden, false);
  assert.strictEqual(p.els['out-none'].textContent || 'None.', 'None.');
});

test('T13 page: loops, missing targets, no label, an empty description and HTML all shown as text', async () => {
  const p = bootPage();
  await p.open('mixed.json', MIXED_TEXT);
  p.tapNode('Person');
  assert.strictEqual(p.els['node-description'].value, 'A human being.\nSecond line <b>bold</b> <script>alert(1)</script>');
  assert.deepStrictEqual(p.rows('out-list'), ['knows -> Person (this node)', 'owns -> Dog', 'feeds -> Cat (missing node)', '(no label) -> Dog']);
  assert.deepStrictEqual(p.rows('in-list'), ['Person (this node) knows', 'Dog likes']);
  assert.deepStrictEqual(p.links().map(b => b.getAttribute('aria-label')), ['Select Dog', 'Select Dog', 'Select Dog'], 'no button for a loop or a missing node');
  const noLabel = p.find(p.els['out-list'], e => e.textContent === '(no label)' && e.tagName === 'SPAN');
  assert.match(noLabel.className, /conn-no-label/);
  p.tapNode('Dog');
  // Updated in Task 14: an empty description is an empty box.
  assert.strictEqual(p.els['node-description'].value, '');
  p.tapNode(IMG);
  assert.strictEqual(p.els['node-name'].value, IMG, 'the name in full, as text');
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from ' + IMG);
  assert.strictEqual(p.els['node-description'].value, 'x'.repeat(400), 'the description in full');
});

test('T13 page: choosing a name in the lists selects that node, focuses its name, pans only when it is out of view', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  const pan = JSON.stringify(inst.cy.pan());
  const [animal] = p.links();
  animal.focus();
  animal.fire('click');
  assert.strictEqual(inst.classesOf('Animal'), 'sel');
  assert.strictEqual(p.els['node-name'].value, 'Animal');
  assert.ok(p.document.activeElement === p.els['node-name']);
  assert.strictEqual(JSON.stringify(inst.cy.pan()), pan, 'on screen: the view stays');
  // Pan Living thing out of view, then choose it.
  inst.cy.panBy({ x: 0, y: 1000 });
  const living = p.links().find(b => b.getAttribute('aria-label') === 'Select Living thing');
  living.fire('click');
  const box = inst.node('Living thing').renderedBoundingBox();
  assert.ok(box.y1 >= 40 && box.y2 <= 560, 'panned into view: ' + JSON.stringify(box));
  p.key('0'); // Fit clears viewMoved; the pan had set it
  assert.strictEqual(inst.classesOf('Living thing'), 'sel', 'kept across Fit');
});

test('T13 page: the selection survives redraws, layout switches and undo, and goes with its node, on New and on open', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]));
  p.tapNode('A');
  assert.deepStrictEqual(p.rows('out-list'), ['is a -> Top', 'owns -> Ghost (missing node)']);
  // Create node Ghost: a redraw in a new instance, the selection kept.
  p.find(p.els['problems-list'], e => e.tagName === 'BUTTON' && e.textContent === 'Create node').fire('click');
  await p.settle();
  assert.strictEqual(p.cyNow().classesOf('A'), 'sel', 'the new instance is given the highlight');
  assert.deepStrictEqual(p.rows('out-list'), ['is a -> Top', 'owns -> Ghost']);
  // Layout switch.
  p.els['layout-network'].checked = true;
  p.els['layout-hierarchy'].checked = false;
  p.els['layout-network'].fire('change');
  await p.settle();
  assert.strictEqual(p.cyNow().classesOf('A'), 'sel');
  assert.strictEqual(p.els['node-name'].value, 'A');
  // Select Ghost, then undo creating it: the selection goes.
  p.tapNode('Ghost');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.match(p.els.messages.textContent, /^Undid creating node "Ghost"/);
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.strictEqual(p.els['selection-note'].textContent, '');
  assert.doesNotMatch(p.els.graph.getAttribute('aria-label'), /Selected/);
  // Redo does not bring it back.
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.els['node-details'].hidden, true);
  // Opening a file clears it, and so does New.
  p.tapNode('Top');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.els['node-details'].hidden, true);
  p.tapNode('Dog');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.strictEqual(p.els['panel-empty'].textContent, 'Nothing selected. Press + Node to add a node.');
  assert.strictEqual(p.els.graph.getAttribute('tabindex'), null, 'no Tab stop without nodes');
  assert.strictEqual(p.els['selection-note'].hidden, true);
});

test('T13 page: after an edit, focus stays on the same row of the details; when the selection goes, on the heading', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]));
  p.tapNode('A');
  p.find(p.els['problems-list'], e => e.tagName === 'BUTTON' && e.textContent === 'Create node').fire('click');
  await p.settle();
  assert.deepStrictEqual(p.rows('out-list'), ['is a -> Top', 'owns -> Ghost']);
  // Focus on the "Top" row; undo (which leaves focus alone outside the problems list) rebuilds the details.
  const top = p.links()[0];
  top.focus();
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.deepStrictEqual(p.rows('out-list'), ['is a -> Top', 'owns -> Ghost (missing node)']);
  assert.ok(p.links()[0] !== top, 'rebuilt');
  assert.ok(p.document.activeElement === p.links()[0], 'focus back on the "Top" row');
  // A row that is gone: focus goes to the name.
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  const ghost = p.links().find(b => b.getAttribute('aria-label') === 'Select Ghost');
  ghost.focus();
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.ok(p.document.activeElement === p.els['node-name'], 'the Ghost row went: focus on the name');
  // Updated in Task 14: the name is a text box now, which keeps Escape
  // (it puts back a changed name); Escape from a button in the details
  // clears and moves focus to the heading.
  p.key('Escape');
  assert.strictEqual(p.els['node-details'].hidden, false, 'Escape in the Name box does not clear the selection');
  p.links()[0].focus();
  p.key('Escape');
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.ok(p.document.activeElement === p.els['panel-heading']);
  assert.strictEqual(p.live(), 'Selection cleared.');
});

// ================================================================ page: keyboard

test('T13 page: keys move between nodes only while the graph has focus', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  let e = p.key('ArrowUp');
  assert.strictEqual(e.defaultPrevented, false, 'focus on the page: arrows scroll as usual');
  e = p.key('Enter');
  assert.strictEqual(p.els['node-details'].hidden, true);
  p.tabToGraph();
  const inst = p.cyNow();
  // Nothing selected, nothing focused before: the node nearest the centre of the view.
  const focused = () => ['Living thing', 'Animal', 'Person', 'Dog'].filter(x => inst.classesOf(x).includes('focus-ring'));
  assert.deepStrictEqual(focused(), ['Person'], 'nearest the view centre');
  assert.strictEqual(p.live(), 'Person. A human being. 2 connections from it, 0 to it.');
  assert.deepStrictEqual(p.tipShown(), ['Person', 'A human being.'], 'focus shows the tip at once');
  e = p.key('ArrowRight');
  assert.strictEqual(e.defaultPrevented, true);
  assert.deepStrictEqual(focused(), ['Dog']);
  assert.strictEqual(p.live(), 'Dog. A domesticated animal. 1 connection from it, 1 to it.');
  assert.deepStrictEqual(p.tipShown(), ['Dog', 'A domesticated animal.']);
  p.key('ArrowRight');
  assert.strictEqual(p.live(), 'No node further right.');
  assert.deepStrictEqual(focused(), ['Dog'], 'stays');
  p.key('ArrowUp');
  assert.deepStrictEqual(focused(), ['Animal']);
  e = p.key('Enter');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(inst.classesOf('Animal'), 'focus-ring sel');
  assert.strictEqual(p.live(), 'Selected Animal. Its details are in the panel.');
  assert.strictEqual(p.els['node-name'].value, 'Animal');
  assert.ok(p.document.activeElement === p.els.graph, 'focus stays in the graph');
  p.key('ArrowUp');
  assert.strictEqual(p.live(), 'Living thing. Anything that is or was alive. 0 connections from it, 1 to it. Connected to Animal.');
  p.key('ArrowDown');
  assert.strictEqual(p.live(), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Selected.');
  // Modifiers and other keys are left alone (Delete deletes since Task 15).
  assert.strictEqual(p.key('ArrowLeft', { altKey: true }).defaultPrevented, false);
  assert.strictEqual(p.key('Home').defaultPrevented, false);
  assert.strictEqual(inst.classesOf('Animal'), 'focus-ring sel');
});

test('T13 page: one Escape hides the tip and clears the selection; Space selects', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tabToGraph();
  let e = p.key(' ');
  assert.strictEqual(e.defaultPrevented, true, 'Space never scrolls the page');
  assert.strictEqual(p.cyNow().classesOf('Person'), 'focus-ring sel');
  assert.ok(p.tipShown());
  e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.tipShown(), null);
  assert.strictEqual(p.cyNow().classesOf('Person'), 'focus-ring', 'one press clears the selection too');
  assert.strictEqual(p.live(), 'Selection cleared.');
  e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, false, 'nothing left to do');
  // With nothing selected, Escape only hides the tip.
  p.key('ArrowRight');
  assert.ok(p.tipShown());
  const liveBefore = p.live();
  e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.tipShown(), null);
  assert.strictEqual(p.live(), liveBefore, 'no "Selection cleared." with nothing selected');
  // Focus comes back to the selected node.
  p.tapNode('Living thing');
  p.document.activeElement = p.document.body;
  p.els.graph.fire('blur');
  assert.strictEqual(p.cyNow().classesOf('Person'), 'dim', 'no ring without focus (dimmed: not next to Living thing)');
  p.tabToGraph();
  assert.strictEqual(p.cyNow().classesOf('Living thing'), 'focus-ring sel');
});

test('T13 page: Escape on the page or a panel button clears the selection, never in the file name box', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['file-name'].focus();
  p.key('Escape');
  assert.strictEqual(p.cyNow().classesOf('Dog'), 'sel', 'the file name box keeps Escape');
  p.els['btn-download'].focus();
  p.key('Escape');
  assert.strictEqual(p.cyNow().classesOf('Dog'), 'sel', 'a toolbar button: not the panel');
  p.document.activeElement = p.document.body;
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.cyNow().classesOf('Dog'), '');
  p.tapNode('Dog');
  p.links()[0].focus();
  p.key('Escape');
  assert.strictEqual(p.cyNow().classesOf('Dog'), '');
  assert.ok(p.document.activeElement === p.els['panel-heading']);
});

test('T13 page: the focus ring shows only for the keyboard, and arrows pan just enough to keep the node in view', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  // A click focuses the graph quietly.
  p.docEvent('pointerdown', { pointerType: 'mouse' });
  p.els.graph.focus();
  p.els.graph.fire('focus');
  assert.ok(['Living thing', 'Animal', 'Person', 'Dog'].every(x => !inst.classesOf(x).includes('focus-ring')));
  assert.strictEqual(p.live(), '');
  // The first key shows the ring.
  p.key('ArrowRight');
  assert.ok(inst.classesOf('Dog').includes('focus-ring'), inst.classesOf('Dog'));
  // Move Living thing out of view; arrowing to it pans it back, 40px in.
  inst.cy.panBy({ x: 0, y: 450 });
  p.key('ArrowUp');
  p.key('ArrowUp');
  assert.ok(inst.classesOf('Living thing').includes('focus-ring'));
  const box = inst.node('Living thing').renderedBoundingBox();
  assert.ok(box.y1 >= 40 - 1e-9 && box.y2 <= 560, JSON.stringify(box));
  // The pan counts as moving the view: a redraw keeps it.
  p.docEvent('pointerdown', { pointerType: 'mouse' });
  assert.ok(!inst.classesOf('Living thing').includes('focus-ring'), 'the mouse hides the ring');
});

test('T13 page: zoomed out, the highlighted elements get wider bypasses, removed again by name', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  inst.cy.edges().map(e => e)[1].style('curve-style', 'unbundled-bezier'); // a route style stays
  inst.cy.zoom(0.5); // the lowest this graph allows
  await p.settle();
  assert.strictEqual(inst.node('Dog').style('border-width'), 8);
  const dogEdges = inst.node('Dog').connectedEdges();
  dogEdges.forEach(e => assert.strictEqual(e.style('width'), 5));
  assert.strictEqual(inst.node('Animal').style('border-width'), undefined, 'only the selected node');
  inst.cy.zoom(1);
  await p.settle();
  assert.strictEqual(inst.node('Dog').style('border-width'), undefined);
  dogEdges.forEach(e => assert.strictEqual(e.style('width'), undefined));
  assert.strictEqual(inst.cy.edges().map(e => e)[1].style('curve-style'), 'unbundled-bezier', 'other bypasses kept');
});

// ================================================================ page: the tip

test('T13 page: the hover tip waits 400 ms, shows name and description, hides on mouseout, and never for touch', async () => {
  const p = bootPage();
  await p.open('mixed.json', MIXED_TEXT);
  const inst = p.cyNow();
  inst.emit('mouseover', inst.node('Person'));
  assert.strictEqual(p.els['graph-area'].getAttribute('data-over-node'), 'true', 'pointer cursor over a node');
  assert.strictEqual(p.els.graph.getAttribute('data-over-node'), null);
  assert.strictEqual(p.tipShown(), null, 'not at once');
  const pending = p.timers.filter(t => !t.done && t.ms === 400);
  assert.strictEqual(pending.length, 1);
  pending[0].done = true;
  pending[0].fn();
  assert.deepStrictEqual(p.tipShown(), ['Person', 'A human being.\nSecond line <b>bold</b> <script>alert(1)</script>']);
  assert.strictEqual(p.els['node-tip-more'].hidden, true);
  assert.ok(/px$/.test(p.els['node-tip'].style.left) && /px$/.test(p.els['node-tip'].style.top));
  // Straight on to another node: at once.
  inst.emit('mouseout', inst.node('Person'));
  inst.emit('mouseover', inst.node(IMG));
  assert.deepStrictEqual(p.tipShown(), [IMG, 'x'.repeat(300) + '\u2026']);
  assert.strictEqual(p.els['node-tip-more'].hidden, false);
  inst.emit('mouseover', inst.node('Dog'));
  assert.deepStrictEqual(p.tipShown(), ['Dog', 'No description.']);
  assert.strictEqual(p.els['node-tip-desc'].className, 'is-empty');
  inst.emit('mouseout', inst.node('Dog'));
  assert.strictEqual(p.tipShown(), null);
  assert.strictEqual(p.els['graph-area'].getAttribute('data-over-node'), null);
  // A pan hides it.
  inst.emit('mouseover', inst.node('Dog'));
  assert.ok(p.tipShown());
  inst.emit('dragpan');
  assert.strictEqual(p.tipShown(), null);
  // Touch: no tip.
  const fresh = bootPage();
  await fresh.open('mixed.json', MIXED_TEXT);
  fresh.docEvent('pointerdown', { pointerType: 'touch' });
  fresh.docEvent('pointerup', { pointerType: 'touch' });
  fresh.cyNow().emit('mouseover', fresh.cyNow().node('Person'));
  await fresh.settle();
  assert.strictEqual(fresh.tipShown(), null);
});

test('T13 page: the tip follows its node as the view moves, and goes with it', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tabToGraph();
  const left = p.els['node-tip'].style.left;
  p.cyNow().cy.panBy({ x: 50, y: 0 });
  await p.settle();
  assert.strictEqual(parseInt(p.els['node-tip'].style.left, 10), parseInt(left, 10) + 50);
  p.cyNow().cy.panBy({ x: 5000, y: 0 });
  await p.settle();
  assert.strictEqual(p.els['node-tip'].style.visibility, 'hidden', 'its node is out of view');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.tipShown(), null);
});

test('T13 page: start-up and older stand-ins - nothing selected, no tip, graph not a Tab stop', () => {
  const p = bootPage();
  assert.strictEqual(p.els.graph.getAttribute('tabindex'), null);
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.strictEqual(p.els['panel-empty'].textContent, 'Nothing selected. Press + Node to add a node.');
  assert.strictEqual(p.tipShown(), null);
  assert.strictEqual(p.live(), '');
});

// ================================================================ fix round 1

test('T13: widthZoom - the widths change only at steps of a quarter doubling, never thinner than asked', () => {
  assert.strictEqual(app.widthZoom(1), 1);
  assert.strictEqual(app.widthZoom(3), 1);
  for (const z of [0, -1, NaN, Infinity, undefined, '0.5']) assert.strictEqual(app.widthZoom(z), 1, String(z));
  assert.strictEqual(app.widthZoom(0.5), 0.5);
  assert.strictEqual(app.widthZoom(0.25), 0.25);
  assert.strictEqual(app.widthZoom(0.99), Math.pow(2, -0.25));
  const seen = new Set();
  for (let z = 0.999; z > 0.01; z *= 0.995) {
    const q = app.widthZoom(z);
    assert.ok(q <= z + 1e-12, 'rounded down at ' + z);
    assert.ok(q > z / Math.pow(2, 0.25) - 1e-12, 'within one step at ' + z);
    const w = app.zoomWidths(q);
    assert.ok(w.border * z >= 4 - 1e-9 && w.outline * z >= 3 - 1e-9 && w.line * z >= 2.5 - 1e-9, String(z));
    seen.add(q);
  }
  assert.ok(seen.size <= 28, 'about 4 steps per doubling: ' + seen.size);
  assert.strictEqual(app.WIDE_EDGE_LIMIT, 200);
});

test('T13: GRAPH_STYLE - the thin highlight rules keep the widths of the base rules', () => {
  const rule = sel => app.GRAPH_STYLE.find(s => s.selector === sel);
  const i = sel => app.GRAPH_STYLE.findIndex(s => s.selector === sel);
  const edge = rule('edge').style;
  assert.deepStrictEqual(rule('edge.hl.hl-thin').style, { 'width': edge.width, 'arrow-scale': edge['arrow-scale'] });
  assert.ok(i('edge.hl.hl-thin') > i('edge.hl'), 'after edge.hl, so it wins');
  assert.deepStrictEqual(rule('node.sel.sel-thin').style, { 'border-width': rule('node').style['border-width'], 'border-style': 'dashed' });
  assert.ok(i('node.sel.sel-thin') > i('node.sel'));
});

const HL = new Set(['sel', 'sel-thin', 'dim', 'hl', 'hl-thin', 'dim-edge']);
const hlClasses = e => [...e.classSet].filter(c => HL.has(c)).sort().join(' ');
const hlOf = (inst, name) => hlClasses(inst.nodes.find(e => e.data.name === name));
const LOOPS = fileText([n('Hub', [['Hub', 'a'], ['Hub', 'b'], ['Other', 'x']]), n('Other', [['Hub', 'y']])]);

test('T13 page: loops keep their width when highlighted, and get no zoom-scaled width', async () => {
  const p = bootPage();
  await p.open('loops.json', LOOPS);
  const inst = p.cyNow();
  p.tapNode('Hub');
  const byLabel = {};
  inst.edges.forEach(e => { byLabel[e.data.label] = hlClasses(e); });
  assert.deepStrictEqual(byLabel, { a: 'hl hl-thin', b: 'hl hl-thin', x: 'hl', y: 'hl' });
  assert.strictEqual(inst.classesOf('Hub'), 'sel', 'two loops: the border still widens');
  inst.cy.zoom(0.5);
  await p.settle();
  inst.edges.forEach(e => assert.strictEqual(e.bypass.width, e.data.source === e.data.target ? undefined : 5, e.data.label));
  assert.strictEqual(inst.node('Hub').style('border-width'), 8);
  p.tapNode('Other');
  inst.edges.forEach(e => assert.strictEqual(e.bypass.width, e.data.source === e.data.target ? undefined : 5, e.data.label));
  assert.deepStrictEqual(inst.edges.map(hlClasses), ['dim-edge', 'dim-edge', 'hl', 'hl']);
  p.tapBackground();
  inst.edges.forEach(e => assert.strictEqual(e.bypass.width, undefined));
  assert.ok(inst.edges.every(e => hlClasses(e) === ''));
});

test('T13 page: a node with more than 200 loops keeps its border width (dashed); more than 200 other connections keep theirs', async () => {
  const many = [];
  for (let i = 0; i < 201; i++) many.push(['Hub', 'l' + i]);
  many.push(['Other', 'x']);
  const p = bootPage();
  await p.open('hub.json', fileText([n('Hub', many), n('Other')]));
  const inst = p.cyNow();
  inst.cy.zoom(0.5);
  p.tapNode('Hub');
  await p.settle();
  assert.strictEqual(hlOf(inst, 'Hub'), 'sel sel-thin');
  assert.strictEqual(inst.node('Hub').style('border-width'), undefined, 'no zoom-scaled border');
  const other = inst.edges.find(e => e.data.label === 'x');
  assert.strictEqual(other.bypass.width, 5, 'its one other connection still widens');
  p.tapNode('Other');
  assert.strictEqual(hlOf(inst, 'Hub'), '', 'sel-thin goes with sel');
  assert.strictEqual(inst.node('Other').style('border-width'), 8);

  const par = [];
  for (let i = 0; i < 201; i++) par.push(['B', 'p' + i]);
  const q = bootPage();
  await q.open('par.json', fileText([n('A', par), n('B')]));
  const qi = q.cyNow();
  qi.cy.zoom(0.5);
  q.tapNode('A');
  await q.settle();
  assert.ok(qi.edges.every(e => e.classSet.has('hl') && e.classSet.has('hl-thin')));
  assert.ok(qi.edges.every(e => e.bypass.width === undefined));
  assert.strictEqual(hlOf(qi, 'A'), 'sel');
  assert.strictEqual(qi.node('A').style('border-width'), 8, 'the node itself still widens');
});

test('T13 page: zooming within a step leaves the highlight widths alone', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  inst.cy.zoom(0.7);
  await p.settle();
  const w = inst.node('Dog').style('border-width');
  const ops = inst.styleOps;
  for (const z of [0.69, 0.68, 0.6, 0.6] ) { inst.cy.zoom(z); await p.settle(); }
  assert.strictEqual(inst.styleOps, ops, 'no restyling between 2^-0.5 and 2^-0.75');
  assert.strictEqual(inst.node('Dog').style('border-width'), w);
  inst.cy.zoom(0.59);
  await p.settle();
  assert.ok(inst.styleOps > ops, 'restyled once the zoom crosses a step');
  assert.ok(inst.node('Dog').style('border-width') > w);
});

test('T13 page: a hover tip still waiting never shows after a redraw or a pan; a focus tip stays through a pan', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  let inst = p.cyNow();
  inst.emit('mouseover', inst.node('Person'));
  // Switch layout within 400 ms.
  p.els['layout-network'].checked = true;
  p.els['layout-hierarchy'].checked = false;
  p.els['layout-network'].fire('change');
  await p.settle();
  assert.ok(p.cyNow() !== inst, 'redrawn');
  assert.strictEqual(p.tipShown(), null);
  assert.strictEqual(p.timers.filter(t => !t.done && t.ms === 400).length, 0);
  // A gesture before the tip shows.
  inst = p.cyNow();
  p.timers.forEach(t => { t.done = true; });
  inst.emit('mouseover', inst.node('Dog'));
  inst.emit('scrollzoom');
  await p.settle();
  assert.strictEqual(p.tipShown(), null);
  // A tip for keyboard focus stays through a pan.
  p.tabToGraph();
  assert.ok(p.tipShown());
  p.cyNow().emit('dragpan');
  assert.ok(p.tipShown());
});

test('T13 page: every press selects or pans - a press past the tap distance that never panned still selects', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  // No "tap" (moved 4px) and no pan: treated as a tap.
  inst.emit('tapstart', inst.node('Dog'));
  inst.emit('tapend', inst.node('Dog'));
  assert.strictEqual(inst.classesOf('Dog'), '', 'after Cytoscape has finished with the release');
  await p.settle();
  assert.strictEqual(inst.classesOf('Dog'), 'sel');
  // A press that panned does nothing else.
  inst.emit('tapstart', inst.node('Person'));
  inst.emit('dragpan');
  inst.emit('tapend', inst.node('Person'));
  await p.settle();
  assert.strictEqual(inst.classesOf('Dog'), 'sel');
  // An ordinary tap is handled once.
  const before = inst.batches;
  inst.emit('tapstart', inst.node('Animal'));
  inst.emit('tapend', inst.node('Animal'));
  inst.emit('tap', inst.node('Animal'));
  await p.settle();
  assert.strictEqual(inst.classesOf('Animal'), 'sel');
  const after = inst.batches;
  assert.ok(after - before <= 2, 'one highlight change: ' + (after - before));
  // A press on empty space past the tap distance clears the selection.
  inst.emit('tapstart');
  inst.emit('tapend');
  await p.settle();
  assert.strictEqual(inst.classesOf('Animal'), '');
  // A press that started on a graph that has since been redrawn does nothing.
  inst.emit('tapstart', inst.node('Dog'));
  p.els['layout-network'].checked = true;
  p.els['layout-hierarchy'].checked = false;
  p.els['layout-network'].fire('change');
  await p.settle();
  inst.emit('tapend', inst.node('Dog'));
  await p.settle();
  assert.strictEqual(p.els['node-details'].hidden, true);
});

test('T13 page: a failed redraw after an edit or during Upload keeps the selection and focus', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]));
  p.tabToGraph();
  p.key('ArrowLeft');
  p.find(p.els['problems-list'], e => e.tagName === 'BUTTON' && e.textContent === 'Create node').fire('click');
  await p.settle();
  p.tapNode('Ghost');
  // Undo would remove Ghost, but the redraw fails: Ghost stays, selected and focused.
  p.log.failLayout = 1;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.match(p.els.messages.textContent, /couldn't|could not/i);
  assert.strictEqual(p.els['node-name'].value, 'Ghost', 'still selected');
  assert.strictEqual(p.els['selection-note'].textContent.indexOf('Selected: Ghost'), 0);
  p.els.graph.focus();
  p.key('ArrowLeft');
  assert.ok(p.cyNow().classesOf('A').includes('focus-ring'), 'focus moves on from Ghost: ' + p.cyNow().classesOf('A'));
  p.tapNode('A');
  // Upload: the drawing fails, the previous file comes back with its selection.
  p.log.failLayout = 1;
  await p.open('animals.json', ANIMALS);
  assert.match(p.els.messages.textContent, /animals\.json/);
  assert.strictEqual(p.els['node-name'].value, 'A');
  assert.strictEqual(p.els['node-details'].hidden, false);
});

test('T13 page: focus in the panel moves only when its element goes, and without scrolling for a change from the graph', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  // Focus on the name: a tap on another node leaves it there.
  p.els['node-name'].focus();
  p.els['node-name'].focusOpts = 'untouched';
  p.tapNode('Animal');
  assert.ok(p.document.activeElement === p.els['node-name']);
  assert.strictEqual(p.els['node-name'].focusOpts, 'untouched', 'not focused again');
  // Focus on a row button: it goes, so focus moves to the name, without scrolling.
  p.links()[0].focus();
  p.tapNode('Person');
  assert.ok(p.document.activeElement === p.els['node-name']);
  assert.strictEqual(JSON.stringify(p.els['node-name'].focusOpts), '{"preventScroll":true}');
  // A tap on empty space with focus in the details: to the heading, without scrolling.
  p.links()[0].focus();
  p.tapBackground();
  assert.ok(p.document.activeElement === p.els['panel-heading']);
  assert.strictEqual(JSON.stringify(p.els['panel-heading'].focusOpts), '{"preventScroll":true}');
  // Escape from a panel button (not the graph) may scroll as usual.
  p.tapNode('Dog');
  p.links()[0].focus();
  p.key('Escape');
  assert.ok(p.document.activeElement === p.els['panel-heading']);
  assert.strictEqual(p.els['panel-heading'].focusOpts, undefined);
});

test('T13 page: Tab into the graph pans to its node without counting as moving the view; arrows count', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]));
  const inst = p.cyNow();
  p.tapNode('Top');
  inst.cy.panBy({ x: 0, y: 2000 }); // not a gesture: the view still counts as fitted
  p.tabToGraph();
  const box = inst.node('Top').renderedBoundingBox();
  assert.ok(box.y1 >= 0 && box.y2 <= 600, 'panned into view');
  // A redraw after an edit refits, as the user never moved the view.
  p.find(p.els['problems-list'], e => e.tagName === 'BUTTON' && e.textContent === 'Create node').fire('click');
  await p.settle();
  assert.ok(p.cyNow() !== inst, 'redrawn');
  assert.deepStrictEqual(p.cyNow().cy.pan(), { x: 400, y: 300 }, 'fitted');
  // An arrow key that pans does count: undo's redraw keeps the view.
  const next = p.cyNow();
  next.cy.panBy({ x: 3000, y: 0 });
  p.els.graph.focus();
  p.key('ArrowRight');
  const pan = next.cy.pan();
  assert.notDeepStrictEqual(pan, { x: 3400, y: 300 }, 'panned to the focused node');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.ok(p.cyNow() !== next, 'redrawn');
  assert.deepStrictEqual(p.cyNow().cy.pan(), pan, 'the view kept');
});

test('T13 page: Escape on the page does nothing while a file is opening', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(() => {}) }];
  p.els['file-input'].fire('change');
  await p.settle();
  p.document.activeElement = p.document.body;
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, false);
  assert.strictEqual(p.cyNow().classesOf('Dog'), 'sel');
});

// ================================================================ fix round 2

test('T13 page: a failed open puts a moved view back exactly, even if the graph area was another height meanwhile', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  inst.emit('scrollzoom'); // the user zooms
  inst.cy.viewport({ zoom: 0.8, pan: { x: 123, y: 77 } });
  // As in the browser: the view controls take 48px of the graph area, and
  // are hidden while the failed drawing is put back.
  p.log.height = () => (p.els['view-controls'].hidden ? 648 : 600);
  p.log.failLayout = 1;
  await p.open('chain.json', fileText([n('A', [['B', 'is a']]), n('B')]));
  assert.match(p.els.messages.textContent, /couldn't|could not/i);
  assert.strictEqual(p.els['view-controls'].hidden, false);
  const back = p.cyNow();
  assert.ok(back !== inst, 'redrawn');
  back.emit('resize'); // Cytoscape notices the controls are back
  assert.strictEqual(back.cy.zoom(), 0.8);
  assert.deepStrictEqual(back.cy.pan(), { x: 123, y: 77 });
});

test('T13 page: a node with more than 200 loops and its loops are never faded, and untouched unless it is selected', async () => {
  const conns = [['Top', 'is a']];
  for (let i = 0; i < 201; i++) conns.push(['Hub', 'l' + i]);
  const p = bootPage();
  await p.open('loops.json', fileText([n('Hub', conns), n('Top'), n('Other', [['Top', 'near']])]));
  const inst = p.cyNow();
  const hub = inst.nodes.find(e => e.data.name === 'Hub');
  const loops = inst.edges.filter(e => e.data.source === e.data.target);
  const touches = () => [hub].concat(loops).reduce((t, e) => t + (e.touches || 0), 0);
  const t0 = touches();
  p.tapNode('Other');
  assert.strictEqual(inst.classesOf('Hub'), '', 'not faded');
  assert.ok(loops.every(e => e.classSet.size === 0), 'its loops not faded');
  assert.strictEqual(inst.edges.find(e => e.data.label === 'is a').classSet.has('dim-edge'), true, 'its other connection fades');
  p.tapNode('Top');
  p.tapBackground();
  p.tapNode('Other');
  assert.strictEqual(touches(), t0, 'selecting and clearing other nodes leaves them alone');
  p.tapNode('Hub');
  assert.strictEqual(inst.classesOf('Hub'), 'sel sel-thin');
  assert.ok(loops.every(e => e.classSet.has('hl') && e.classSet.has('hl-thin')));
  p.tapNode('Other');
  assert.strictEqual(inst.classesOf('Hub'), '');
  assert.ok(loops.every(e => e.classSet.size === 0), 'highlight gone, not faded');
});

test('T13 page: a selection change passes only the elements whose classes change; normal files still fade', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  assert.strictEqual(hlOf(inst, 'Living thing'), 'dim');
  const top = inst.nodes.find(e => e.data.name === 'Living thing');
  const before = top.touches;
  p.tapNode('Person'); // Living thing stays faded
  assert.strictEqual(hlOf(inst, 'Living thing'), 'dim');
  assert.strictEqual(top.touches, before, 'not passed again');
  p.tapBackground();
  assert.ok(inst.nodes.concat(inst.edges).every(e => hlClasses(e) === ''));
  const after = top.touches;
  p.tapBackground();
  p.tapNode('Dog');
  p.tapBackground();
  assert.strictEqual(top.touches, after + 2, 'faded and back, nothing more');
});

test('T13 page: the zoom-width update waits 150 ms after the last zoom, and restarts', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.tapNode('Dog');
  await p.settle();
  const ops = inst.styleOps;
  const live = () => p.timers.filter(t => !t.done && t.ms === 150);
  inst.cy.zoom(0.5);
  assert.strictEqual(inst.styleOps, ops, 'nothing restyled yet');
  assert.strictEqual(live().length, 1);
  const first = live()[0];
  inst.cy.zoom(0.55);
  assert.strictEqual(first.done, true, 'the first wait is cancelled');
  assert.strictEqual(live().length, 1);
  assert.ok(live()[0] !== first, 'a new wait');
  assert.strictEqual(inst.styleOps, ops);
  await p.settle();
  assert.ok(inst.styleOps > ops, 'restyled after the wait');
});

test('T13 page: after a failed change or open, focus goes back to the row of the details it was on', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('Top'), n('A', [['Top', 'is a'], ['Ghost', 'owns']])]));
  p.find(p.els['problems-list'], e => e.tagName === 'BUTTON' && e.textContent === 'Create node').fire('click');
  await p.settle();
  p.tapNode('Ghost');
  p.links().find(b => b.textContent === 'A').focus();
  // Undo would remove Ghost, but the redraw fails.
  p.log.failLayout = 1;
  p.key('z', { ctrlKey: true, target: p.document.activeElement });
  await p.settle();
  assert.match(p.els.messages.textContent, /couldn't|could not/i);
  let active = p.document.activeElement;
  assert.ok(p.links().includes(active) && active.textContent === 'A', 'on the A row again');
  assert.strictEqual(JSON.stringify(active.focusOpts), '{"preventScroll":true}');
  // The name (not a row) stays focused through a failed open.
  p.els['node-name'].focus();
  p.log.failLayout = 1;
  await p.open('animals.json', ANIMALS);
  assert.match(p.els.messages.textContent, /animals\.json/);
  assert.ok(p.document.activeElement === p.els['node-name']);
  // A row through a failed open.
  p.links().find(b => b.textContent === 'A').focus();
  p.log.failLayout = 1;
  await p.open('animals.json', ANIMALS);
  active = p.document.activeElement;
  assert.ok(p.links().includes(active) && active.textContent === 'A');
});

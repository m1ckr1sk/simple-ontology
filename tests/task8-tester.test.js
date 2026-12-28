'use strict';

// Task 8 tester's tests: upload a file and see it as a hierarchy.
// Written independently of tests/task8.test.js, from SPEC.md
// (simple-ontology-specification.md), TASKS.md Task 8 and the user's Task 8
// decisions. Part 1 checks app.js's pure helpers; part 2 runs app.js against
// a small fake DOM and a recording stand-in for Cytoscape to check the
// upload flow. Browser behaviour is checked separately (outside node --test).
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { CONTEXT } = require('./helpers.js');

const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

const ELLIPSIS = '\u2026';
const MB = 1024 * 1024;

// Measures: 8px per code point (20 fit a 160px line), and a proportional one.
const m8 = s => Array.from(s).length * 8;
const mProp = s => Array.from(s).reduce((w, ch) => w + (/[iljt.,' ]/.test(ch) ? 4 : /[MW@]/.test(ch) ? 13 : 8), 0);

const ref = name => '#' + encodeURIComponent(name);
function fileNode(name, conns, extra) {
  return Object.assign({ '@id': ref(name), name, description: '', connections: (conns || []).map(c => {
    const o = { to: ref(c[0]) };
    if (c[1] !== undefined) o.label = c[1];
    return o;
  }) }, extra || {});
}
function fileText(nodes) {
  return JSON.stringify({ '@context': CONTEXT, nodes }, null, 2) + '\n';
}
function parsed(nodes) {
  const r = Model.parseOntology(fileText(nodes));
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  return r.doc;
}
function docOf(nodes) {
  // A model-shaped doc (names in `to`), built directly.
  return { nodes: nodes.map(([name, conns]) => ({ name, description: '', connections: (conns || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) })) };
}
const animalsDoc = () => Model.parseOntology(ANIMALS).doc;

// ============================================================ 1. helpers

test('T8 tester: app.js exports every helper the design names', () => {
  for (const k of ['nodeId', 'edgeId', 'wrapLabel', 'docToElements', 'isJsonFileName', 'cleanFileName',
    'openingMessage', 'refusedMessage', 'notJsonMessage', 'tooBigMessage', 'severalFilesMessage', 'folderMessage',
    'openedMessage', 'noticeContent', 'graphLabel', 'statusText', 'countConnections']) {
    assert.strictEqual(typeof app[k], 'function', k);
  }
  assert.ok(Array.isArray(app.GRAPH_STYLE));
  assert.strictEqual(typeof app.HIERARCHY_LAYOUT, 'object');
});

// ---------------------------------------------------------- status line

test('T8 tester: status line counts self-loops and connections to missing nodes', () => {
  const doc = docOf([['A', [['A', 'knows'], ['Ghost', 'x'], ['B']]], ['B', [['A', 'is a'], ['A', 'owns']]]]);
  assert.strictEqual(app.countConnections(doc), 5);
  assert.strictEqual(app.statusText(doc), '2 nodes, 5 connections');
  assert.strictEqual(app.statusText(docOf([['A', [['A']]]])), '1 node, 1 connection');
  assert.strictEqual(app.statusText({ nodes: [] }), '0 nodes, 0 connections');
  assert.strictEqual(app.statusText(animalsDoc()), '4 nodes, 4 connections');
});

// ------------------------------------------------------------------ ids

test('T8 tester: node and edge ids are distinct for awkward names and labels', () => {
  const names = ['', ' ', 'Dog', 'dog', ' Dog', 'Dog ', '"', '\\', '[', ']', ',', '","', 'a","b', '<script>alert(1)</script>',
    'n', 'e', 'nDog', 'e["a","b","c"]', '#Dog', 'Dog\n', '\u0000', '😀', 'x'.repeat(5000)];
  const nodeIds = names.map(app.nodeId);
  assert.strictEqual(new Set(nodeIds).size, names.length, 'node ids unique');
  const edgeIds = new Set();
  let count = 0;
  for (const a of ['a', 'a","b', 'b']) {
    for (const b of ['a', 'b', 'b","c', '']) {
      for (const label of ['', 'c', '","c', 'is a', 'Is a']) {
        edgeIds.add(app.edgeId(a, b, label));
        count++;
      }
    }
  }
  assert.strictEqual(edgeIds.size, count, 'edge ids unique for every (from, to, label)');
  for (const id of edgeIds) assert.ok(!nodeIds.includes(id), 'no edge id equals a node id: ' + id);
  assert.notStrictEqual(app.edgeId('A', 'B', 'x'), app.edgeId('B', 'A', 'x'), 'direction counts');
});

// ------------------------------------------------------------ wrapLabel

function assertFits(lines, width, measure, label) {
  for (const l of lines) assert.ok(measure(l) <= width, `${label}: line "${l}" is ${measure(l)}px > ${width}px`);
}

test('T8 tester: wrapLabel with blank, missing and short names', () => {
  assert.deepStrictEqual(app.wrapLabel('', 160, m8), ['']);
  assert.deepStrictEqual(app.wrapLabel(undefined, 160, m8), ['']);
  assert.deepStrictEqual(app.wrapLabel(null, 160, m8), ['']);
  assert.deepStrictEqual(app.wrapLabel('Dog', 160, m8), ['Dog']);
  assert.deepStrictEqual(app.wrapLabel('x'.repeat(20), 160, m8), ['x'.repeat(20)], 'exactly 160px fits on one line');
  assert.deepStrictEqual(app.wrapLabel('x'.repeat(21), 160, m8), ['x'.repeat(20), 'x'], 'one more code point wraps');
});

test('T8 tester: wrapLabel keeps <script> text exactly, as characters', () => {
  const s = '<script>alert(1)</script>';
  const lines = app.wrapLabel(s, 160, m8);
  assert.strictEqual(lines.join(''), s);
  assertFits(lines, 160, m8, 'script');
});

test('T8 tester: wrapLabel keeps every word, in order, when nothing is cut', () => {
  const texts = [
    'Living thing',
    'A very long node name that will certainly need more than one line',
    'Supercalifragilisticexpialidocious is a word that is quite long indeed',
    'one two  three   four', // repeated spaces
    'Ünïcödé naïve café déjà vu',
    '日本語の長いノード名前はここにあります',
    'emoji 😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀'
  ];
  for (const t of texts) {
    for (const measure of [m8, mProp]) {
      const lines = app.wrapLabel(t, 160, measure, 50);
      assertFits(lines, 160, measure, t);
      assert.ok(!lines.join('').includes(ELLIPSIS), 'no ellipsis when nothing is cut: ' + t);
      assert.strictEqual(lines.join('').replace(/ /g, ''), t.replace(/ /g, ''), 'all characters kept: ' + t);
    }
  }
});

test('T8 tester: wrapLabel never splits a surrogate pair', () => {
  const lines = app.wrapLabel('😀'.repeat(45), 160, m8, 10);
  for (const l of lines) assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(l), 'lone surrogate in ' + JSON.stringify(l));
});

test('T8 tester: wrapLabel caps a very long name at 5 lines ending in "…" that still fits', () => {
  for (const t of ['x'.repeat(10000), ('word '.repeat(3000)).trim(), 'a b '.repeat(500) + 'end']) {
    for (const measure of [m8, mProp]) {
      const lines = app.wrapLabel(t, 160, measure, 5);
      assert.strictEqual(lines.length, 5, 'five lines');
      assert.ok(lines[4].endsWith(ELLIPSIS), 'last line ends in …: ' + lines[4]);
      for (let i = 0; i < 4; i++) assert.ok(!lines[i].includes(ELLIPSIS));
      assertFits(lines, 160, measure, 'capped');
    }
  }
  // Default cap is 5 lines.
  assert.strictEqual(app.wrapLabel('x'.repeat(1000), 160, m8).length, 5);
});

test('T8 tester: wrapLabel needing exactly 5 lines shows them all, with no "…"', () => {
  const t = 'x'.repeat(100); // 5 lines of 20
  const lines = app.wrapLabel(t, 160, m8, 5);
  assert.deepStrictEqual(lines, Array(5).fill('x'.repeat(20)));
  const six = app.wrapLabel('x'.repeat(101), 160, m8, 5);
  assert.strictEqual(six.length, 5);
  assert.ok(six[4].endsWith(ELLIPSIS));
});

test('T8 tester: wrapLabel keeps line breaks in a name and caps them too', () => {
  assert.deepStrictEqual(app.wrapLabel('a\nb', 160, m8), ['a', 'b']);
  assert.deepStrictEqual(app.wrapLabel('a\r\nb\rc', 160, m8), ['a', 'b', 'c']);
  const lines = app.wrapLabel('1\n2\n3\n4\n5\n6\n7', 160, m8, 5);
  assert.strictEqual(lines.length, 5);
  assert.ok(lines[4].startsWith('5') && lines[4].endsWith(ELLIPSIS));
});

test('T8 tester: wrapLabel survives a measure that throws or returns nonsense', () => {
  assert.doesNotThrow(() => app.wrapLabel('some name here', 160, () => { throw new Error('x'); }));
  assert.doesNotThrow(() => app.wrapLabel('some name here', 160, () => NaN));
  assert.doesNotThrow(() => app.wrapLabel('some name here', 160, () => -5));
  assert.doesNotThrow(() => app.wrapLabel('some name here', 0, m8));
  assert.doesNotThrow(() => app.wrapLabel('some name here', 1, m8)); // narrower than any character
  assert.ok(app.wrapLabel('some name here', 1, m8, 5).length <= 5);
});

test('T8 tester: wrapLabel of a 100,000-character name is quick', () => {
  const t0 = Date.now();
  const lines = app.wrapLabel('y'.repeat(100000), 160, m8, 5);
  assert.ok(Date.now() - t0 < 500, 'took ' + (Date.now() - t0) + 'ms');
  assert.strictEqual(lines.length, 5);
});

// -------------------------------------------------------- docToElements

test('T8 tester: animals.json gives 4 nodes, 4 labelled edges, ranking by "is a" only', () => {
  const els = app.docToElements(animalsDoc(), 'is a', m8);
  assert.deepStrictEqual(els.nodes.map(n => n.data.name), ['Living thing', 'Animal', 'Dog', 'Person']);
  assert.deepStrictEqual(els.edges.map(e => [e.data.source, e.data.target, e.data.label, e.data.rank]), [
    [app.nodeId('Animal'), app.nodeId('Living thing'), 'is a', true],
    [app.nodeId('Dog'), app.nodeId('Animal'), 'is a', true],
    [app.nodeId('Person'), app.nodeId('Animal'), 'is a', true],
    [app.nodeId('Person'), app.nodeId('Dog'), 'owns', false]
  ]);
  assert.strictEqual(els.skipped, 0);
  for (const e of els.edges) assert.ok(e.data.label.length > 0, 'every animals connection is labelled');
});

test('T8 tester: ranking compares the label exactly, including case and inner spaces', () => {
  const doc = docOf([['A'], ['B', [['A', 'is a'], ['A', 'Is a'], ['A', 'IS A'], ['A', 'is  a'], ['A', 'isa'], ['A', 'is a.'], ['A']]]]);
  const els = app.docToElements(doc, 'is a', m8);
  assert.deepStrictEqual(els.edges.map(e => [e.data.label, e.data.rank]), [
    ['is a', true], ['Is a', false], ['IS A', false], ['is  a', false], ['isa', false], ['is a.', false], ['', false]
  ]);
  // With another ranking label, only that label ranks.
  const byOwns = app.docToElements(animalsDoc(), 'owns', m8);
  assert.deepStrictEqual(byOwns.edges.map(e => e.data.rank), [false, false, false, true]);
});

test('T8 tester: labels read from a file with spaces are trimmed, so " is a " still ranks', () => {
  const doc = parsed([fileNode('A'), fileNode('B', [['A', '  is a  ']])]);
  const els = app.docToElements(doc, 'is a', m8);
  assert.strictEqual(els.edges[0].data.label, 'is a');
  assert.strictEqual(els.edges[0].data.rank, true);
});

test('T8 tester: parallel connections with different labels, an unlabelled one and loops are all drawn', () => {
  const doc = parsed([
    fileNode('Person', [['Person', 'knows'], ['Person', 'is a'], ['Dog', 'owns'], ['Dog', 'walks'], ['Dog'], ['Dog', '']]),
    fileNode('Dog', [['Person', 'likes']])
  ]);
  // The model keeps one copy of the repeated blank-label connection.
  const els = app.docToElements(doc, 'is a', m8);
  assert.strictEqual(els.edges.length, app.countConnections(doc), 'one edge per stored connection');
  assert.deepStrictEqual(els.edges.map(e => [e.data.source, e.data.target, e.data.label]), [
    ['nPerson', 'nPerson', 'knows'], ['nPerson', 'nPerson', 'is a'], ['nPerson', 'nDog', 'owns'],
    ['nPerson', 'nDog', 'walks'], ['nPerson', 'nDog', ''], ['nDog', 'nPerson', 'likes']
  ]);
  assert.strictEqual(new Set(els.edges.map(e => e.data.id)).size, els.edges.length);
});

test('T8 tester: connections to missing nodes are not drawn, are counted, and match the model', () => {
  const doc = parsed([
    fileNode('Animal', [['Living thing', 'is a']]),
    fileNode('Dog', [['Animal', 'is a'], ['animal', 'is a'], ['Animal ', 'x'], ['Cat']])
  ]);
  const els = app.docToElements(doc, 'is a', m8);
  assert.strictEqual(els.skipped, 4, 'case and spaces must match exactly');
  assert.strictEqual(els.skipped, Model.findMissingTargets(doc).length);
  assert.strictEqual(els.edges.length, 1);
  assert.strictEqual(app.statusText(doc), '2 nodes, 5 connections', 'status line still counts them');
  for (const e of els.edges) {
    assert.ok(els.nodes.some(n => n.data.id === e.data.source));
    assert.ok(els.nodes.some(n => n.data.id === e.data.target));
  }
});

test('T8 tester: <script> as name, description and label stays text in graph data', () => {
  const s = '<script>alert(1)</script>';
  const doc = parsed([fileNode(s, [[s, s]], { description: s })]);
  const els = app.docToElements(doc, 'is a', m8);
  assert.strictEqual(els.nodes[0].data.name, s);
  assert.strictEqual(els.nodes[0].data.label.replace(/\n/g, ''), s);
  assert.strictEqual(els.edges[0].data.label, s);
  assert.strictEqual(els.edges[0].data.source, els.edges[0].data.target);
});

test('T8 tester: node boxes fit their wrapped label, with a minimum width', () => {
  const doc = docOf([['A'], ['A long name that wraps onto several lines in the graph'], ['z'.repeat(400)]]);
  const els = app.docToElements(doc, 'is a', m8);
  for (const n of els.nodes) {
    const lines = n.data.label.split('\n');
    const widest = Math.max(...lines.map(m8));
    assert.ok(n.data.w >= widest, `${n.data.name.slice(0, 20)}: width ${n.data.w} < text ${widest}`);
    assert.ok(n.data.w >= 60);
    assert.ok(n.data.h >= lines.length * 14, 'height holds every line');
    assert.ok(lines.length <= 5);
    assert.ok(n.data.w <= 160 + 2 * 12 + 1, 'no node wider than the wrap width plus padding');
  }
  const [a, two, capped] = els.nodes;
  assert.ok(two.data.h > a.data.h, 'a wrapped name makes a taller node');
  assert.strictEqual(capped.data.label.split('\n').length, 5);
  assert.ok(capped.data.label.endsWith(ELLIPSIS));
});

test('T8 tester: docToElements is repeatable and leaves the doc alone', () => {
  const doc = animalsDoc();
  const before = JSON.stringify(doc);
  const a = app.docToElements(doc, 'is a', m8);
  const b = app.docToElements(doc, 'is a', m8);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(JSON.stringify(doc), before);
});

// ------------------------------------------------------------ messages

test('T8 tester: success, loading and missing-target messages use the agreed words', () => {
  const doc = animalsDoc();
  assert.strictEqual(app.openingMessage('animals.json'), 'Opening animals.json' + ELLIPSIS);
  assert.strictEqual(app.openedMessage('animals.json', doc, 0, false), 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(app.openedMessage('animals.json', doc, 1, false),
    'Opened animals.json: 4 nodes, 4 connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.openedMessage('animals.json', doc, 3, false),
    'Opened animals.json: 4 nodes, 4 connections. 3 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.openedMessage('animals.json', doc, 0, true),
    'Opened animals.json: 4 nodes, 4 connections. The tool made changes while opening it; they are listed below.');
  assert.strictEqual(app.openedMessage('w.json', { nodes: [] }, 0, false), 'Opened w.json: 0 nodes, 0 connections.');
});

test('T8 tester: invalid JSON is refused with its line number (AC 8)', () => {
  const text = '{\n  "@context": {},\n  "nodes": [\n    { "name": "A", }\n  ]\n}\n';
  const r = Model.parseOntology(text);
  assert.strictEqual(r.ok, false);
  const msg = app.refusedMessage('bad.json', r.error);
  assert.ok(msg.startsWith('Couldn\'t open bad.json. '), msg);
  assert.ok(/line 4\b/.test(msg), 'names line 4: ' + msg);
  assert.ok(msg.endsWith(' The current graph has not changed.'), msg);
  assert.strictEqual(msg, 'Couldn\'t open bad.json. ' + r.error.message + ' The current graph has not changed.');
});

test('T8 tester: a plain-JSON file is refused as not in the JSON-LD format (AC 14)', () => {
  const plain = JSON.stringify({ nodes: [{ name: 'A', description: '', connections: [] }] }, null, 2);
  const r = Model.parseOntology(plain);
  assert.strictEqual(r.ok, false);
  const msg = app.refusedMessage('old.json', r.error);
  assert.ok(/not in this tool's JSON-LD format/.test(msg), msg);
  assert.ok(msg.startsWith('Couldn\'t open old.json. ') && msg.endsWith(' The current graph has not changed.'));
});

test('T8 tester: other refusals give node position and name', () => {
  const r = Model.parseOntology(fileText([fileNode('Dog'), fileNode('dog')]));
  assert.strictEqual(r.ok, false);
  const msg = app.refusedMessage('dup.json', r.error);
  assert.ok(/dog/.test(msg) && /2/.test(msg), msg);
});

test('T8 tester: non-.json, too big, several files and folder messages are word for word', () => {
  assert.strictEqual(app.notJsonMessage('notes.txt'),
    'Couldn\'t open notes.txt. Only .json files can be opened. Choose a file whose name ends in .json. The current graph has not changed.');
  assert.strictEqual(app.tooBigMessage('huge.json', 52 * MB),
    'Couldn\'t open huge.json. It is 52 MB, and files up to 10 MB can be opened. The current graph has not changed.');
  assert.strictEqual(app.severalFilesMessage(3), 'Couldn\'t open the files: 3 were dropped. Drop one .json file at a time.');
  assert.strictEqual(app.folderMessage('animals'), 'Couldn\'t open "animals": it is a folder. Drop a single .json file instead.');
  // Just over the limit never reads as "10 MB".
  assert.ok(!/ 10 MB,/.test(app.tooBigMessage('x.json', 10 * MB + 1)), app.tooBigMessage('x.json', 10 * MB + 1));
  assert.strictEqual(app.MAX_FILE_BYTES, 10 * MB);
});

test('T8 tester: .json check ignores case and needs the exact ending', () => {
  for (const n of ['a.json', 'A.JSON', 'a.Json', 'my file.json', 'a.txt.json', '<script>.json']) assert.strictEqual(app.isJsonFileName(n), true, n);
  for (const n of ['notes.txt', 'a.json.txt', 'a.jsonld', 'ajson', 'a.json ', 'a.js', '', undefined, null, 5]) assert.strictEqual(app.isJsonFileName(n), false, String(n));
});

test('T8 tester: notice content, graph label and bidi-safe file names', () => {
  const r = Model.parseOntology(fileText([fileNode('A', [['A', 'x'], ['A', 'x']], { colour: 'red' })]));
  assert.ok(r.ok && r.warnings.length >= 2);
  const c = app.noticeContent('warn.json', r.warnings);
  assert.strictEqual(c.heading, 'Changes made while opening warn.json');
  assert.deepStrictEqual(c.items, r.warnings.map(w => w.message));
  assert.strictEqual(c.footer, 'The file on your computer has not been changed.');
  // Task 12: the label names the layout and the ranking label.
  assert.strictEqual(app.graphLabel('animals.json', animalsDoc()), 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('ontology.json', { nodes: [] }), 'Graph of ontology.json: no nodes yet.');
  const evil = 'a\u202Enosj.txt';
  for (const msg of [app.notJsonMessage(evil), app.openingMessage(evil), app.graphLabel(evil, { nodes: [] })]) {
    assert.ok(!/[\u202A-\u202E\u2066-\u2069]/.test(msg), JSON.stringify(msg));
  }
});

// ------------------------------------------------------ graph settings

test('T8 tester: edges draw an arrow and their label; nodes show their label', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge').style;
  assert.ok(edge['target-arrow-shape'] && edge['target-arrow-shape'] !== 'none', 'arrow at the target');
  assert.strictEqual(edge.label, 'data(label)');
  const node = app.GRAPH_STYLE.find(s => s.selector === 'node').style;
  assert.strictEqual(node.label, 'data(label)');
  assert.strictEqual(node.width, 'data(w)');
  assert.strictEqual(node.height, 'data(h)');
});

test('T8 tester: hierarchy layout is dagre, general at the top, with no randomness', () => {
  const L = app.HIERARCHY_LAYOUT;
  assert.strictEqual(L.name, 'dagre');
  assert.strictEqual(L.rankDir, 'BT', '"is a" points from specific to general, so general goes on top');
  assert.ok(!L.randomize);
  assert.ok(L.nodeSep > 0 && L.rankSep > 0);
});

// =================================================== 2. page (fake DOM)

function boot(opts) {
  const o = opts || {};
  const docListeners = {};
  const els = {};
  const timers = [];
  const document = {
    title: '',
    activeElement: null,
    getElementById: id => els[id] || null,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
    createElement: tag => (tag === 'canvas'
      ? { getContext: () => ({ font: '', measureText: s => ({ width: m8(s) }) }) }
      : { tagName: tag.toUpperCase(), textContent: '' }),
    body: { classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); } } }
  };
  function mk(id) {
    const ls = {};
    const attrs = {};
    const e = {
      id, textContent: '', hidden: false, className: '', value: '', files: null, title: '', offsetHeight: 30, style: {}, scrollTop: 0,
      parentNode: { title: '' }, children: [], clicks: 0,
      get firstChild() { return this.children[0] || null; },
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; }, removeAttribute(k) { delete attrs[k]; },
      focus() { document.activeElement = e; }, click() { e.clicks++; },
      addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); },
      fire(t) { for (const fn of ls[t] || []) fn({ type: t, preventDefault() {} }); }
    };
    return e;
  }
  for (const id of ['btn-new', 'btn-upload', 'file-input', 'file-name', 'messages', 'open-notice', 'open-notice-heading', 'open-notice-list',
    'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph', 'graph-empty', 'status-line', 'drop-overlay',
    'btn-download', 'file-status']) els[id] = mk(id);
  els['open-notice'].hidden = true;
  els['drop-overlay'].hidden = true;
  document.title = 'ontology.json \u2013 Ontology graph editor';

  // Recording stand-in for Cytoscape. Layout puts nodes at stable positions
  // derived from the ids it was given, so "same input" means "same picture".
  // Task 9: each full redraw destroys the instance (rec.destroys) and makes
  // a new one (rec.created); destroying empties the graph.
  const rec = { created: 0, destroys: 0, layouts: [], adds: 0, removes: 0, nodes: [], edges: [], restores: 0, removedCollections: 0 };
  // With o.stopLayout the layout places the nodes and calls stop() before
  // run() returns, as Cytoscape's dagre layout does.
  const wrapEl = x => ({ id: () => x.data.id, data: k => (k === undefined ? x.data : x.data[k]), position: () => x.position || { x: 0, y: 0 } });
  function cytoscape(options) {
    rec.created++;
    rec.options = options;
    const coll = arr => ({ arr, length: arr.length, union: other => coll(arr.concat(other.arr)), addClass() { return this; }, removeClass() { return this; },
      map: fn => arr.map(x => fn(wrapEl(x))),
      remove() { rec.removes++; const gone = new Set(arr); rec.nodes = rec.nodes.filter(x => !gone.has(x)); rec.edges = rec.edges.filter(x => !gone.has(x)); },
      layout: lo => ({ run() {
        if (o.failWhen && o.failWhen(arr.map(x => x.data.id))) throw new Error('drawing failed');
        rec.layouts.push({ name: lo.name, rankDir: lo.rankDir, ids: arr.map(x => x.data.id) });
        if (o.stopLayout) {
          arr.filter(x => x.data.source === undefined).forEach((x, i) => { x.position = { x: (i % 4) * 220, y: -Math.floor(i / 4) * 140 }; });
          if (typeof lo.stop === 'function') lo.stop();
        }
      } }) });
    let z = 1;
    const view = { min: 1e-50, max: 1e50 }; // Task 11
    const cy = {
      batch: fn => fn(),
      elements: () => ({ length: rec.nodes.length + rec.edges.length, remove() { rec.removes++; rec.nodes = []; rec.edges = []; } }),
      add: list => { rec.adds++; for (const x of list) (x.data.source !== undefined ? rec.edges : rec.nodes).push(x); },
      nodes: () => coll(rec.nodes),
      // Elements made outside the graph; restore() puts them all in.
      collection: (defs, opts) => {
        if (!(opts && opts.removed)) throw new Error('only removed collections are expected');
        rec.removedCollections++;
        const items = defs.map(d => ({ data: d.data, style: null, styledOutside: false, inGraph: false }));
        const byId = new Map(items.map(it => [it.data.id, it]));
        return {
          length: items.length,
          getElementById: id => ({ style(s) { const it = byId.get(id); it.style = s; it.styledOutside = !it.inGraph; } }),
          restore() { rec.restores++; for (const it of items) { it.inGraph = true; rec.edges.push(it); } }
        };
      },
      edges: sel => coll(sel === '[?rank]' ? rec.edges.filter(x => x.data.rank) : sel === undefined ? rec.edges : (() => { throw new Error('unexpected selector ' + sel); })()),
      fit() {}, zoom(v) { if (v === undefined) return z; z = v; return cy; }, center() {}, resize() {},
      // Task 11: the view calls (zoom limits, pan, size) and the label classes.
      minZoom(v) { if (v === undefined) return view.min; view.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return view.max; view.max = v; return cy; },
      pan() { return { x: 0, y: 0 }; }, panBy() {}, viewport() {}, width() { return 800; }, height() { return 600; },
      on() {},
      destroy() { rec.destroys++; rec.nodes = []; rec.edges = []; }
    };
    return cy;
  }
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Array, JSON, Math, Object, Number, String, Error,
    document,
    setTimeout: fn => { timers.push({ fn, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.confirm = () => true; // Task 16: OK is pressed when asked about unsaved edits
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  if (!o.noLib) ctx.cytoscape = cytoscape;
  vm.runInContext(MODEL_SRC, ctx);
  if (o.patchModel) o.patchModel(ctx.OntologyModel);
  vm.runInContext(APP_SRC, ctx);

  async function settle() {
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done);
      for (const t of due) { t.done = true; t.fn(); }
      if (due.length === 0) { await new Promise(r => setImmediate(r)); if (timers.every(t => t.done)) return; }
    }
  }
  function file(name, text, x) {
    const f = { name, size: (x && x.size !== undefined) ? x.size : Buffer.byteLength(text || ''), reads: 0 };
    f.text = () => {
      f.reads++;
      if (x && x.later) return new Promise(res => { f.release = () => res(text); });
      return Promise.resolve(text);
    };
    return f;
  }
  function choose(f) {
    els['file-input'].files = [f];
    els['file-input'].value = 'C:\\fakepath\\' + f.name;
    els['file-input'].fire('change');
  }
  function drag(type, files, target, extra) {
    const e = Object.assign({ type, target: target || els.graph, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
      dataTransfer: { types: files ? ['Files'] : ['text/plain'], files: files || [], dropEffect: 'none',
        items: (files || []).map(f => ({ webkitGetAsEntry: () => ({ isDirectory: !!f.isDir, name: f.name }) })) } }, extra || {});
    for (const fn of docListeners[type] || []) fn(e);
    return e;
  }
  const view = () => ({
    msg: els.messages.textContent, error: /is-error/.test(els.messages.className), file: els['file-name'].value, title: document.title,
    status: els['status-line'].textContent, graphLabel: els.graph.getAttribute('aria-label'), emptyHidden: els['graph-empty'].hidden,
    noticeHidden: els['open-notice'].hidden, noticeHeading: els['open-notice-heading'].textContent,
    busy: els['graph-area'].getAttribute('aria-busy'),
    drawn: rec.nodes.map(n => n.data.id).concat(rec.edges.map(x => x.data.id))
  });
  return { els, document, rec, settle, file, choose, drag, view, docListeners };
}

const WARN_TEXT = fileText([fileNode('A', [['A', 'x'], ['A', 'x']]), fileNode('B', [], { '@type': 'Thing' })]);
const INVALID_TEXT = '{\n  "@context": {\n    "rdfs": "x"\n  ,\n}';
const PLAIN_TEXT = JSON.stringify({ nodes: [{ name: 'A', description: '', connections: [] }] });

test('T8 tester page: choosing animals.json draws it and keeps focus on Upload', async () => {
  const p = boot();
  p.els['btn-upload'].fire('click');
  assert.strictEqual(p.els['file-input'].clicks, 1, 'Upload opens the file picker');
  p.els['btn-upload'].focus();
  p.choose(p.file('animals.json', ANIMALS));
  assert.strictEqual(p.view().msg, 'Opening animals.json' + ELLIPSIS);
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.msg, 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(v.error, false);
  assert.strictEqual(v.file, 'animals.json');
  assert.strictEqual(v.title, 'animals.json \u2013 Ontology graph editor');
  assert.strictEqual(v.status, '4 nodes, 4 connections');
  assert.strictEqual(v.graphLabel, 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.'); // Task 12 wording
  assert.strictEqual(v.emptyHidden, true);
  assert.strictEqual(v.busy, null);
  assert.strictEqual(p.document.activeElement, p.els['btn-upload']);
  assert.strictEqual(p.rec.nodes.length, 4);
  assert.strictEqual(p.rec.edges.length, 4);
  // Selection and dragging off until later tasks; zoom and pan on (Task 11).
  const o = p.rec.options;
  assert.strictEqual(o.userZoomingEnabled, true);
  assert.strictEqual(o.userPanningEnabled, true);
  assert.strictEqual(o.autoungrabify, true);
  assert.strictEqual(o.autounselectify, true);
  assert.strictEqual(o.boxSelectionEnabled, false);
});

test('T8 tester page: layout gets every node but only the exact "is a" edges', async () => {
  const p = boot();
  // Without the "owns" edge excluded, B would sit above C; with only "is a"
  // edges, A and C are roots and B is below A.
  p.choose(p.file('r.json', fileText([
    fileNode('A'), fileNode('B', [['A', 'is a'], ['C', 'owns'], ['C', 'Is a'], ['C', 'is  a']]), fileNode('C', [['C', 'is a']])
  ])));
  await p.settle();
  const L = p.rec.layouts.at(-1);
  assert.strictEqual(L.name, 'dagre');
  assert.strictEqual(L.rankDir, 'BT');
  assert.deepStrictEqual(L.ids, ['nA', 'nB', 'nC', app.edgeId('B', 'A', 'is a'), app.edgeId('C', 'C', 'is a')]);
  assert.strictEqual(p.rec.edges.length, 5, 'all five connections are drawn');
});

test('T8 tester page: invalid JSON is refused and nothing changes (AC 8)', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  const layoutsBefore = p.rec.layouts.length;
  const addsBefore = p.rec.adds;
  p.choose(p.file('bad.json', INVALID_TEXT));
  await p.settle();
  const after = p.view();
  assert.ok(after.msg.startsWith('Couldn\'t open bad.json. This file is not valid JSON'), after.msg);
  assert.ok(/line \d+/.test(after.msg), 'gives the line: ' + after.msg);
  assert.ok(after.msg.endsWith(' The current graph has not changed.'));
  assert.strictEqual(after.error, true);
  for (const k of ['file', 'title', 'status', 'graphLabel', 'emptyHidden', 'drawn', 'noticeHidden']) assert.deepStrictEqual(after[k], before[k], k);
  assert.strictEqual(p.rec.layouts.length, layoutsBefore, 'not re-arranged');
  assert.strictEqual(p.rec.adds, addsBefore, 'graph not redrawn');
  assert.strictEqual(after.busy, null);
});

test('T8 tester page: a plain-JSON file is refused and the graph stays (AC 14)', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  p.choose(p.file('plain.json', PLAIN_TEXT));
  await p.settle();
  const after = p.view();
  assert.ok(/^Couldn't open plain\.json\. .*not in this tool's JSON-LD format.* The current graph has not changed\.$/.test(after.msg), after.msg);
  for (const k of ['file', 'title', 'status', 'graphLabel', 'drawn']) assert.deepStrictEqual(after[k], before[k], k);
});

test('T8 tester page: non-.json and over-10 MB files are refused without being read', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  const txt = p.file('notes.txt', ANIMALS);
  p.choose(txt);
  await p.settle();
  assert.strictEqual(txt.reads, 0);
  assert.strictEqual(p.view().msg, app.notJsonMessage('notes.txt'));
  const huge = p.file('huge.json', ANIMALS, { size: 52 * MB });
  p.choose(huge);
  await p.settle();
  assert.strictEqual(huge.reads, 0);
  assert.strictEqual(p.view().msg, 'Couldn\'t open huge.json. It is 52 MB, and files up to 10 MB can be opened. The current graph has not changed.');
  for (const k of ['file', 'title', 'status', 'drawn']) assert.deepStrictEqual(p.view()[k], before[k], k);
  // Exactly 10 MB and an upper-case .JSON are allowed.
  const limit = p.file('LIMIT.JSON', ANIMALS, { size: 10 * MB });
  p.choose(limit);
  await p.settle();
  assert.strictEqual(limit.reads, 1);
  assert.strictEqual(p.view().msg, 'Opened LIMIT.JSON: 4 nodes, 4 connections.');
});

test('T8 tester page: <script> name, description and label are shown only as text', async () => {
  const s = '<script>alert(1)</script>';
  const p = boot();
  p.choose(p.file(s + '.json', fileText([fileNode(s, [[s, s]], { description: s })])));
  await p.settle();
  assert.strictEqual(p.view().file, s + '.json', 'file name shown as text');
  assert.strictEqual(p.rec.nodes[0].data.name, s);
  assert.strictEqual(p.rec.edges[0].data.label, s);
  assert.ok(p.view().msg.startsWith('Opened ' + s + '.json: 1 node, 1 connection.'));
  // Nothing was given to any HTML sink: no element has innerHTML set.
  for (const e of Object.values(p.els)) assert.strictEqual(e.innerHTML, undefined, e.id);
});

test('T8 tester page: missing targets are mentioned, counted and not drawn', async () => {
  const p = boot();
  p.choose(p.file('m.json', fileText([fileNode('A', [['Ghost', 'x'], ['Phantom'], ['a', 'is a'], ['A', 'is a']])])));
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.msg, 'Opened m.json: 1 node, 4 connections. 3 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.');
  assert.strictEqual(v.status, '1 node, 4 connections (3 to missing nodes)'); // Task 10 wording
  assert.strictEqual(p.rec.edges.length, 1);
  p.choose(p.file('m1.json', fileText([fileNode('A', [['Ghost']])])));
  await p.settle();
  // Task 12: no drawn "is a" connection, so it opens in Network.
  assert.strictEqual(p.view().msg, 'Opened m1.json: 1 node, 1 connection. Shown as a network, as it has no "is a" connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
});

test('T8 tester page: the changes notice appears, survives a refusal, goes on New and on a clean file', async () => {
  const p = boot();
  p.choose(p.file('warn.json', WARN_TEXT));
  await p.settle();
  let v = p.view();
  assert.strictEqual(v.msg, 'Opened warn.json: 2 nodes, 1 connection. Shown as a network, as it has no "is a" connections. The tool made changes while opening it; they are listed below.');
  assert.strictEqual(v.noticeHidden, false);
  assert.strictEqual(v.noticeHeading, 'Changes made while opening warn.json');
  assert.ok(p.els['open-notice-list'].children.length >= 2);
  for (const li of p.els['open-notice-list'].children) assert.strictEqual(li.tagName, 'LI');
  assert.strictEqual(p.els['open-notice-footer'].textContent, 'The file on your computer has not been changed.');
  // Refusals leave it.
  p.choose(p.file('bad.json', INVALID_TEXT));
  await p.settle();
  p.choose(p.file('notes.txt', ''));
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, false);
  assert.strictEqual(p.view().noticeHeading, 'Changes made while opening warn.json');
  // Another file with warnings replaces it.
  p.choose(p.file('warn2.json', WARN_TEXT));
  await p.settle();
  assert.strictEqual(p.view().noticeHeading, 'Changes made while opening warn2.json');
  // A clean file removes it.
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, true);
  // New removes it.
  p.choose(p.file('warn.json', WARN_TEXT));
  await p.settle();
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, true);
  assert.strictEqual(p.view().file, 'ontology.json');
  assert.strictEqual(p.view().graphLabel, 'Graph of ontology.json: no nodes yet.');
  assert.strictEqual(p.view().emptyHidden, false);
  assert.deepStrictEqual(p.view().drawn, []);
  // Close notice moves focus to Upload.
  p.choose(p.file('warn.json', WARN_TEXT));
  await p.settle();
  p.els['btn-close-notice'].focus();
  p.els['btn-close-notice'].fire('click');
  assert.strictEqual(p.view().noticeHidden, true);
  assert.strictEqual(p.document.activeElement, p.els['btn-upload']);
});

test('T8 tester page: the later of two quickly chosen files wins', async () => {
  const p = boot();
  const slow = p.file('slow.json', ANIMALS, { later: true });
  const fast = p.file('fast.json', fileText([fileNode('Only')]));
  p.choose(slow);
  p.choose(fast);
  await p.settle();
  assert.strictEqual(p.view().file, 'fast.json');
  slow.release();
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.file, 'fast.json', 'the earlier read finishing late must not replace the later file');
  assert.strictEqual(v.msg, 'Opened fast.json: 1 node, 0 connections. Shown as a network, as it has no "is a" connections.'); // Task 12: opens in Network
  assert.deepStrictEqual(v.drawn, ['nOnly']);
  assert.strictEqual(v.busy, null);
});

test('T8 tester page: New during a slow read cancels it', async () => {
  const p = boot();
  const slow = p.file('slow.json', ANIMALS, { later: true });
  p.choose(slow);
  p.els['btn-new'].fire('click');
  slow.release();
  await p.settle();
  assert.strictEqual(p.view().file, 'ontology.json');
  assert.strictEqual(p.view().status, '0 nodes, 0 connections');
  assert.strictEqual(p.view().busy, null);
});

test('T8 tester page: same file opened again, after another file and after New, gets the same layout input', async () => {
  const p = boot();
  const open = async (name, text) => { p.choose(p.file(name, text)); await p.settle(); return JSON.stringify(p.rec.layouts.at(-1)); };
  const first = await open('animals.json', ANIMALS);
  const again = await open('animals.json', ANIMALS);
  await open('other.json', fileText([fileNode('X', [['Y', 'is a']]), fileNode('Y')]));
  const afterOther = await open('animals.json', ANIMALS);
  p.els['btn-new'].fire('click');
  await p.settle();
  const afterNew = await open('animals.json', ANIMALS);
  assert.strictEqual(again, first);
  assert.strictEqual(afterOther, first);
  assert.strictEqual(afterNew, first);
});

test('T8 tester page: drops anywhere are handled; several files or a folder open nothing', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  const tool = p.els['btn-upload'];
  const panel = { id: 'panel' };
  for (const target of [tool, panel, p.els['status-line']]) {
    const f = p.file('dropped.json', ANIMALS);
    assert.strictEqual(p.drag('dragenter', [f], target).defaultPrevented, true);
    assert.strictEqual(p.els['drop-overlay'].hidden, false, 'overlay shows');
    assert.strictEqual(p.drag('dragover', [f], target).defaultPrevented, true);
    assert.strictEqual(p.drag('drop', [f], target).defaultPrevented, true, 'browser never opens the file itself');
    assert.strictEqual(p.els['drop-overlay'].hidden, true, 'overlay hides after drop');
    await p.settle();
    assert.strictEqual(p.view().msg, 'Opened dropped.json: 4 nodes, 4 connections.');
  }
  const a = p.file('a.json', ANIMALS), b = p.file('b.json', ANIMALS), c = p.file('c.json', ANIMALS);
  assert.strictEqual(p.drag('drop', [a, b, c]).defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t open the files: 3 were dropped. Drop one .json file at a time.');
  assert.strictEqual(a.reads + b.reads + c.reads, 0, 'none read');
  const folder = p.file('animals', '');
  folder.isDir = true;
  p.drag('drop', [folder]);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t open "animals": it is a folder. Drop a single .json file instead.');
  assert.strictEqual(folder.reads, 0);
  assert.strictEqual(p.view().file, 'dropped.json');
  assert.deepStrictEqual(p.view().drawn, before.drawn);
  // Dragged text is not taken over.
  assert.strictEqual(p.drag('dragenter', null).defaultPrevented, false);
  assert.strictEqual(p.els['drop-overlay'].hidden, true);
});

test('T8 tester page: an empty valid file opens with the empty-graph text', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  p.choose(p.file('empty.json', fileText([])));
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.msg, 'Opened empty.json: 0 nodes, 0 connections.');
  assert.strictEqual(v.emptyHidden, false);
  assert.strictEqual(v.graphLabel, 'Graph of empty.json: no nodes yet.');
  assert.deepStrictEqual(v.drawn, [], 'previous graph removed');
});

// ======================================================= 3. fix round 1

// Grapheme clusters as single units; measure m8 counts code points.
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'; // 5 code points = 40px
const E_ACUTE = 'e\u0301';
const FLAG = '\u{1F1F3}\u{1F1F1}';
const segm = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const clusters = s => Array.from(segm.segment(s), x => x.segment);

test('T8 tester fix: wrapLabel - trailing newlines, CRLF and spaces never use up lines or give "…"', () => {
  // Exactly 5 lines of text followed by blank lines must show all 5 with no "…" (bug 5 from round 0).
  const five = 'one\ntwo\nthree\nfour\nfive';
  for (const tail of ['\n', '\n\n\n', '\r\n\r\n', '\r\r', ' \n \n ', '\t\n', '\u00A0\n']) {
    assert.deepStrictEqual(app.wrapLabel(five + tail, 160, m8), ['one', 'two', 'three', 'four', 'five'], JSON.stringify(tail));
  }
  // One line of text plus a newline is one line, so the node is one line tall.
  assert.deepStrictEqual(app.wrapLabel('Dog\n', 160, m8), ['Dog']);
  // Only blank lines: one empty line, never "…".
  assert.deepStrictEqual(app.wrapLabel('\n\n\n\n\n\n\n', 160, m8), ['']);
  // Wrapped text that needs exactly 5 lines, then a trailing newline: no "…".
  const word20 = 'x'.repeat(20);
  assert.deepStrictEqual(app.wrapLabel(Array(5).fill(word20).join(' ') + '\n', 160, m8), Array(5).fill(word20));
  // Real text on a 6th line still gives "…".
  const r = app.wrapLabel(five + '\nsix\n', 160, m8);
  assert.strictEqual(r.length, 5);
  assert.ok(r[4].endsWith(ELLIPSIS));
});

test('T8 tester fix: node size ignores trailing newlines (docToElements)', () => {
  const plain = app.docToElements(docOf([['Dog']]), 'is a', m8).nodes[0].data;
  const nl = app.docToElements(docOf([['Dog\n\n\n']]), 'is a', m8).nodes[0].data;
  assert.strictEqual(nl.h, plain.h);
  assert.strictEqual(nl.w, plain.w);
  assert.strictEqual(nl.label, 'Dog');
  assert.strictEqual(nl.name, 'Dog\n\n\n', 'the name itself is unchanged');
});

test('T8 tester fix: wrapLabel never splits a grapheme cluster and keeps every one, in order', () => {
  const texts = [
    FAMILY.repeat(7),
    E_ACUTE.repeat(30),
    FLAG.repeat(12),
    'Caf' + E_ACUTE + ' ' + FAMILY + 'x'.repeat(25) + FLAG + ' ok',
    '\u{1F44D}\u{1F3FD}'.repeat(10), // thumbs up + skin tone
    '\u0915\u094D\u0937'.repeat(15) // Devanagari conjunct
  ];
  for (const t of texts) {
    for (const width of [8, 16, 24, 40, 70, 160]) {
      const lines = app.wrapLabel(t, width, m8, 1000);
      // Every line is whole clusters of the text, and together they are the text without spaces at breaks.
      for (const line of lines) {
        const cs = clusters(line);
        assert.ok(cs.every(c => clusters(t).includes(c) || c === ' '), JSON.stringify(line));
      }
      assert.strictEqual(lines.join('').replace(/ /g, ''), t.replace(/ /g, ''), 'nothing lost at width ' + width);
      // A line wider than the limit only when it is a single cluster.
      for (const line of lines) if (m8(line) > width) assert.strictEqual(clusters(line).length, 1, JSON.stringify(line) + ' at ' + width);
    }
    // With the 5-line cap, the last line ends in "…", fits, and the cut is between clusters.
    const capped = app.wrapLabel(t + t + t, 40, m8);
    if (capped.length === 5 && capped[4].endsWith(ELLIPSIS)) {
      const body = capped[4].slice(0, -1);
      assert.ok(m8(capped[4]) <= 40 || clusters(body).length <= 1, JSON.stringify(capped[4]));
      assert.ok(clusters(body).every(c => clusters(t).includes(c) || c === ' '), 'cut inside a cluster: ' + JSON.stringify(capped[4]));
    }
  }
});

test('T8 tester fix: wrapLabel - <script> and very long names stay text and stay capped', () => {
  const s = '<script>alert(1)</script>'.repeat(20);
  const lines = app.wrapLabel(s, 160, m8);
  assert.strictEqual(lines.length, 5);
  assert.ok(lines[4].endsWith(ELLIPSIS));
  assert.ok(lines.slice(0, 4).join('') === s.slice(0, lines.slice(0, 4).join('').length), 'kept as characters, in order');
});

// ---- hierarchyNodeSep

const sepEdge = (label, o) => ({ data: Object.assign({ source: 'nA', target: 'nB', label, rank: false }, o || {}) });

test('T8 tester fix: hierarchyNodeSep is max(40, min(widest non-ranking label, 120) + 36)', () => {
  const m6 = s => Array.from(s).length * 6;
  assert.strictEqual(app.hierarchyNodeSep([], m6), 40);
  assert.strictEqual(app.hierarchyNodeSep(null, m6), 40);
  assert.strictEqual(app.hierarchyNodeSep('nonsense', m6), 40);
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('a')], m6), 42);
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('owns')], m6), 60);
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('x'.repeat(20))], m6), 156);
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('x'.repeat(10000))], m6), 156, 'capped');
  // The widest label wins, wherever it is in the list.
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('ab'), sepEdge('abcdefgh'), sepEdge('abc')], m6), 48 + 36);
});

test('T8 tester fix: hierarchyNodeSep ignores ranking edges, loops, blank labels and broken entries', () => {
  const m6 = s => Array.from(s).length * 6;
  const wide = 'x'.repeat(15);
  assert.strictEqual(app.hierarchyNodeSep([sepEdge(wide, { rank: true })], m6), 40, 'is a');
  assert.strictEqual(app.hierarchyNodeSep([sepEdge(wide, { target: 'nA' })], m6), 40, 'loop');
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('')], m6), 40, 'unlabelled');
  assert.strictEqual(app.hierarchyNodeSep([null, undefined, {}, { data: null }, sepEdge(undefined), sepEdge(42)], m6), 40);
  // A label that only differs from "is a" by case is not ranking, so it counts.
  assert.strictEqual(app.hierarchyNodeSep(app.docToElements(docOf([['A'], ['B', [['A', 'Is a']]]]), 'is a', m6).edges, m6), 24 + 36);
  assert.strictEqual(app.hierarchyNodeSep(app.docToElements(docOf([['A'], ['B', [['A', 'is a']]]]), 'is a', m6).edges, m6), 40);
});

test('T8 tester fix: hierarchyNodeSep survives a measure that throws or returns nonsense', () => {
  for (const m of [() => { throw new Error('x'); }, () => NaN, () => -50, () => Infinity, () => 'wide', () => undefined]) {
    const v = app.hierarchyNodeSep([sepEdge('owns')], m);
    assert.ok(Number.isFinite(v) && v >= 40 && v <= 156, String(v));
  }
  assert.strictEqual(app.hierarchyNodeSep([sepEdge('owns')]), 40, 'no measure');
});

// ---- routeEdges / routeStyle / segmentHitsBox (pure)

const N = (id, x, y, w, h) => ({ id, x, y, w: w || 62, h: h || 36 });
const E = (source, target, label, rank, w) => ({ id: source + '>' + target + ':' + (label || ''), source, target, rank: !!rank,
  labelW: label ? (w || Array.from(label).length * 6 + 8) : 0, labelH: label ? 20 : 0 });
const nodeBox = (n, d) => ({ x1: n.x - n.w / 2 - 1 - d, y1: n.y - n.h / 2 - 1 - d, x2: n.x + n.w / 2 + 1 + d, y2: n.y + n.h / 2 + 1 + d });
const boxHit = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
const pathHits = (pts, b) => pts.some((p, i) => i + 1 < pts.length && app.segmentHitsBox(p.x, p.y, pts[i + 1].x, pts[i + 1].y, b));
// Independent check of a set of routes: returns the problems found.
function routeProblems(nodes, edges, routes) {
  const out = [];
  routes.forEach((r, i) => {
    const e = edges.find(x => x.id === r.id);
    for (const n of nodes) {
      const own = n.id === e.source || n.id === e.target;
      if (!own && pathHits(r.points, nodeBox(n, 0))) out.push(r.id + ' line behind ' + n.id);
      if (r.label && boxHit(r.label, nodeBox(n, own && !r.loop ? 12 : 2))) out.push(r.id + ' label too close to ' + n.id);
    }
    routes.forEach((o, j) => { if (j > i && r.label && o.label && boxHit(r.label, o.label)) out.push(r.id + ' label on label ' + o.id); });
  });
  return out;
}

test('T8 tester fix: routeEdges - animals.json gives clear, straight edges', () => {
  // Positions as dagre gives them in the browser (model px).
  const nodes = [N('Living thing', 98.5, 18, 99), N('Animal', 98.5, 134, 69), N('Dog', 163, 250, 62), N('Person', 34, 250, 68)];
  const edges = [E('Animal', 'Living thing', 'is a', true, 26), E('Dog', 'Animal', 'is a', true, 26), E('Person', 'Animal', 'is a', true, 26), E('Person', 'Dog', 'owns', false, 36)];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routes.map(r => r.id), edges.map(e => e.id), 'one route per edge, in file order');
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  assert.ok(routes.every(r => r.cost === 0 && r.loop === false));
  assert.ok(routes.every(r => r.style.distance === 0), 'nothing in the way, so no bends');
});

test('T8 tester fix: routeEdges - connections to unknown nodes are left out; empty input is fine', () => {
  assert.deepStrictEqual(app.routeEdges([], []), []);
  assert.deepStrictEqual(app.routeEdges(undefined, undefined), []);
  const r = app.routeEdges([N('A', 0, 0)], [E('A', 'Ghost', 'x'), E('Ghost', 'A', 'y'), E('A', 'A', 'loop')]);
  assert.deepStrictEqual(r.map(x => x.id), ['A>A:loop']);
});

test('T8 tester fix: routeEdges - a loop on a node of any size starts outside it and its label clears it', () => {
  for (const [w, h] of [[30, 30], [62, 36], [106, 36], [170, 72], [190, 114], [400, 20], [20, 400]]) {
    for (const label of ['knows', '', 'a much longer loop label']) {
      const nodes = [N('X', 0, 0, w, h)];
      const edges = [E('X', 'X', label)];
      const [r] = app.routeEdges(nodes, edges);
      assert.strictEqual(r.loop, true);
      const inner = nodeBox(nodes[0], -0.01);
      const ctrlInside = r.points.slice(1, -1).every(p => p.x > inner.x1 && p.x < inner.x2 && p.y > inner.y1 && p.y < inner.y2);
      assert.ok(!ctrlInside, 'loop must leave the node ' + w + 'x' + h);
      // The far point of the loop is outside the node by at least LOOP_MIN-ish.
      const far = Math.max(...r.points.map(p => Math.max(p.x - inner.x2, inner.x1 - p.x, p.y - inner.y2, inner.y1 - p.y)));
      assert.ok(far >= 10, 'loop reaches ' + far + 'px out on ' + w + 'x' + h);
      if (label) assert.ok(!boxHit(r.label, nodeBox(nodes[0], 2)), 'loop label on its node ' + w + 'x' + h);
      else assert.strictEqual(r.label, null);
      const st = app.routeStyle(r);
      assert.strictEqual(st['curve-style'], 'bezier');
      assert.ok(st['control-point-step-size'] > 0);
      assert.match(st['loop-direction'], /^-?\d+(\.\d+)?deg$/);
      assert.match(st['loop-sweep'], /^-?\d+(\.\d+)?deg$/);
    }
  }
});

test('T8 tester fix: routeEdges - a loop avoids the side its other edges use', () => {
  // A has edges up (to Top) and down (from Child): its loop goes right or left.
  const nodes = [N('Top', 0, -116), N('A', 0, 0), N('Child', 0, 116)];
  const edges = [E('A', 'Top', 'is a', true), E('Child', 'A', 'is a', true), E('A', 'A', 'knows')];
  const routes = app.routeEdges(nodes, edges);
  const loop = routes[2];
  assert.ok([90, -90].includes(loop.style.direction), 'direction ' + loop.style.direction);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
});

test('T8 tester fix: routeEdges - siblings: an edge past the middle sibling bends, label not under it', () => {
  const nodes = [N('Top', 0, -116), N('D', -128, 0), N('C', 0, 0), N('B', 128, 0)];
  const edges = [E('B', 'Top', 'is a', true), E('B', 'D', 'likes'), E('C', 'Top', 'is a', true), E('D', 'Top', 'is a', true)];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  assert.notStrictEqual(routes[1].style.distance, 0);
});

test('T8 tester fix: routeEdges - 3 parallel edges in a row (both directions) are all distinct and readable', () => {
  const nodes = [N('Person', 0, 0, 82), N('Dog', 41 + 70 + 37, 0, 74)];
  const edges = [E('Person', 'Dog', 'owns'), E('Person', 'Dog', 'walks'), E('Person', 'Dog', ''), E('Dog', 'Person', 'licks')];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  // As seen from Person to Dog, no two share a bend (a reversed edge's bend is mirrored).
  const seen = routes.map((r, i) => (edges[i].source === 'Person' ? 1 : -1) * r.style.distance);
  assert.strictEqual(new Set(seen).size, seen.length, JSON.stringify(seen));
});

test('T8 tester fix: routeEdges - 5 labelled connections each way between two nodes in a row are all readable', () => {
  // par5.json: Alpha and Beta in one row (no "is a"), 10 labelled connections.
  const nodes = [N('Alpha', 0, 0), N('Beta', 166, 0)];
  const edges = ['likes', 'knows', 'owns', 'sees', 'helps'].map(l => E('Alpha', 'Beta', l))
    .concat(['fears', 'trusts', 'feeds', 'calls', 'meets'].map(l => E('Beta', 'Alpha', l)));
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
});

test('T8 tester fix: routeEdges - 5 labelled connections each way between a node and its parent are all readable', () => {
  // par5v.json: Beta "is a" Alpha, plus 5 other connections each way. Positions
  // and label sizes as measured in Chrome. In the browser, "helps", "owns" and
  // "knows" are partly hidden under "feeds", "meets" and "calls".
  const nodes = [N('Alpha', 31, 18), N('Beta', 31, 134)];
  const W = { likes: 32, knows: 42, owns: 36, sees: 31, helps: 37, 'is a': 26, fears: 34, trusts: 38, feeds: 37, calls: 31, meets: 41 };
  const edges = ['likes', 'knows', 'owns', 'sees', 'helps'].map(l => E('Alpha', 'Beta', l, false, W[l]))
    .concat([E('Beta', 'Alpha', 'is a', true, W['is a'])])
    .concat(['fears', 'trusts', 'feeds', 'calls', 'meets'].map(l => E('Beta', 'Alpha', l, false, W[l])));
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
});

test('T8 tester fix: routeEdges - a hub with 15 non-ranking edges to its row keeps every label clear', () => {
  const kids = Array.from({ length: 15 }, (_, i) => 'Item ' + (i + 1));
  const sep = 60; // hierarchyNodeSep for "uses" at 6px/char
  const nodes = [N('Top', 0, -116)].concat(['Hub'].concat(kids).map((k, i) => N(k, i * (62 + sep), 0)));
  const edges = [E('Hub', 'Top', 'is a', true)].concat(kids.map(k => E(k, 'Top', 'is a', true))).concat(kids.map(k => E('Hub', k, 'uses')));
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
});

test('T8 tester fix: routeEdges is deterministic and does not change its input', () => {
  const nodes = [N('Top', 0, -116), N('D', -128, 0), N('C', 0, 0), N('B', 128, 0)];
  const edges = [E('B', 'Top', 'is a', true), E('B', 'D', 'likes'), E('D', 'B', 'hates'), E('C', 'C', 'self'), E('C', 'Top', 'is a', true)];
  const before = JSON.stringify([nodes, edges]);
  const a = app.routeEdges(nodes, edges);
  const b = app.routeEdges(JSON.parse(JSON.stringify(nodes)), JSON.parse(JSON.stringify(edges)));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(JSON.stringify([nodes, edges]), before);
});

test('T8 tester fix: routeEdges - a 6-deep chain with cross-links has no line behind a node', () => {
  // chain6.json positions as dagre gives them in Chrome (model px).
  const P = { R0: [215, 18], R1: [215, 134], R2: [134, 250], B2: [296, 250], R3: [134, 366], B3: [296, 366], R4: [124, 482], B4: [306, 482], R5: [124, 598] };
  const nodes = Object.entries(P).map(([k, [x, y]]) => N(k, x, y));
  const edges = [E('R1', 'R0', 'is a', true), E('R2', 'R1', 'is a', true), E('R3', 'R2', 'is a', true), E('R3', 'B3', 'sees'), E('R4', 'R3', 'is a', true),
    E('R4', 'R0', 'part of'), E('R5', 'R4', 'is a', true), E('R5', 'R1', 'refers to'), E('R5', 'R2', 'depends on'), E('B2', 'R1', 'is a', true),
    E('B3', 'B2', 'is a', true), E('B3', 'R5', 'likes'), E('B4', 'B3', 'is a', true), E('B4', 'R0', 'mentions'), E('B4', 'R3', 'is a', true)];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes).filter(p => / line behind /.test(p)), []);
});

test('T8 tester fix: segmentHitsBox - inside, outside, touching an edge and corner cases', () => {
  const b = { x1: 0, y1: 0, x2: 10, y2: 10 };
  assert.strictEqual(app.segmentHitsBox(-5, 5, 15, 5, b), true, 'straight through');
  assert.strictEqual(app.segmentHitsBox(2, 2, 3, 3, b), true, 'wholly inside');
  assert.strictEqual(app.segmentHitsBox(-5, -5, -1, -1, b), false, 'outside');
  assert.strictEqual(app.segmentHitsBox(-5, 0, 15, 0, b), false, 'along the top edge only');
  assert.strictEqual(app.segmentHitsBox(-5, 10, 15, 10, b), false, 'along the bottom edge only');
  assert.strictEqual(app.segmentHitsBox(-5, 5, 0, 5, b), false, 'ends on the edge');
  assert.strictEqual(app.segmentHitsBox(-1, 11, 11, -1, b), true, 'diagonal across');
  assert.strictEqual(app.segmentHitsBox(-1, 1, 1, -1, b), false, 'cuts the corner from outside only at a point');
  assert.strictEqual(app.segmentHitsBox(5, 5, 5, 5, b), true, 'a point inside');
  assert.strictEqual(app.segmentHitsBox(15, 15, 15, 15, b), false, 'a point outside');
});

test('T8 tester fix: routeEdges with 500 nodes and 1,000 connections finishes well under the 2 s budget', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const nodes = []; const edges = [];
  for (let i = 0; i < 500; i++) nodes.push(N('n' + i, (i % 40) * 160, Math.floor(i / 40) * 116));
  for (let i = 1; i < 500; i++) edges.push(E('n' + i, 'n' + Math.floor(rnd() * i), 'is a', true));
  for (let k = 0; edges.length < 1000; k++) edges.push(E('n' + Math.floor(rnd() * 500), 'n' + Math.floor(rnd() * 500), 'related to ' + k));
  // Best of 3, so a pause from other programs on the machine doesn't fail it.
  let ms = Infinity;
  let routes;
  for (let attempt = 0; attempt < 3 && ms >= 1000; attempt++) {
    const t0 = Date.now();
    routes = app.routeEdges(nodes, edges);
    ms = Math.min(ms, Date.now() - t0);
  }
  assert.strictEqual(routes.length, 1000);
  assert.ok(ms < 1000, ms + ' ms');
});

test('T8 tester fix: drawFailedMessage wording', () => {
  assert.strictEqual(app.drawFailedMessage('big.json'), "Couldn't open big.json. Something went wrong while drawing the graph. The current graph has not changed.");
  assert.ok(!/\u202E/.test(app.drawFailedMessage('a\u202Eb.json')), 'bidi controls removed');
});

test('T8 tester fix page: if drawing fails, the previous graph, name and title stay and the error is shown', async () => {
  const boom = s => s.includes(app.nodeId('Boom'));
  const p = boot({ failWhen: boom });
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  assert.strictEqual(before.msg, 'Opened animals.json: 4 nodes, 4 connections.');
  p.choose(p.file('boom.json', fileText([fileNode('Boom'), fileNode('Other', [['Boom', 'is a']])])));
  await p.settle();
  const after = p.view();
  assert.strictEqual(after.msg, "Couldn't open boom.json. Something went wrong while drawing the graph. The current graph has not changed.");
  assert.strictEqual(after.error, true);
  assert.strictEqual(after.file, 'animals.json');
  assert.strictEqual(after.title, before.title);
  assert.strictEqual(after.status, '4 nodes, 4 connections');
  assert.strictEqual(after.graphLabel, before.graphLabel);
  assert.deepStrictEqual(after.drawn.slice().sort(), before.drawn.slice().sort(), 'previous graph drawn again');
  assert.strictEqual(after.busy, null, 'busy state ended');
  // The editor still works afterwards.
  p.choose(p.file('other.json', fileText([fileNode('X'), fileNode('Y', [['X', 'is a']])])));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened other.json: 2 nodes, 1 connection.');
});

test('T8 tester fix page: a refused non-.json or too-big file does not cancel a read in progress', async () => {
  const p = boot();
  const slow = p.file('animals.json', ANIMALS, { later: true });
  p.choose(slow);
  await p.settle();
  p.choose(p.file('notes.txt', 'x'));
  await p.settle();
  assert.match(p.view().msg, /^Couldn't open notes\.txt\./);
  p.choose(p.file('huge.json', '', { size: 11 * MB }));
  await p.settle();
  slow.release();
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.file, 'animals.json');
  assert.strictEqual(v.msg, 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(v.busy, null);
});

test('T8 tester fix: routeEdges - a very long connection label does not cover another connection or its label', () => {
  // longnospace.json, positions and label sizes as measured in Chrome. A
  // 300-character label wraps to 15 lines (124 x 188 px). In the browser it
  // is drawn over Right's "is a" line and hides that label completely.
  const nodes = [N('Top', 253, 18), N('Left', 475, 134), N('Middle', 253, 134, 70), N('Right', 31, 134)];
  const edges = [E('Left', 'Top', 'is a', true, 26), Object.assign(E('Left', 'Right', 'long1', false, 128), { labelH: 56 }),
    Object.assign(E('Left', 'Left', 'long2', false, 128), { labelH: 56 }), E('Middle', 'Top', 'is a', true, 26), E('Right', 'Top', 'is a', true, 26),
    Object.assign(E('Right', 'Middle', 'x300', false, 124), { labelH: 188 })];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  const long = routes[5];
  const other = routes[4];
  assert.ok(!pathHits(other.points, long.label), 'the long label hides the Right "is a" line');
});

// ============================================================ fix round 2 (tester)

// 12px label font stand-in: about 6.5px per grapheme, wide graphemes 13px.
const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemesOf = s => Array.from(seg.segment(s), x => x.segment);
const m12 = s => graphemesOf(s).reduce((w, g) => w + (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Script=Han}/u.test(g) ? 13 : 6.5), 0);
const edgeTextOf = (label, measure) => {
  const els = app.docToElements(docOf([['A', [['B', label]]], ['B']]), 'is a', m8, measure || m12);
  assert.strictEqual(els.edges.length, 1);
  assert.strictEqual(els.edges[0].data.label, label, 'the stored label is kept as it is');
  return els.edges[0].data.text;
};
// True when the lines (with any final "…" removed) are the label's
// graphemes, in order, split only at grapheme boundaries, with nothing added
// except dropped break spaces.
function linesAreWholeGraphemes(label, lines) {
  const want = graphemesOf(label);
  let k = 0;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (i === lines.length - 1 && line.endsWith(ELLIPSIS) && !label.endsWith(ELLIPSIS)) line = line.slice(0, -1);
    while (k < want.length && want[k] === ' ' && !line.startsWith(' ')) k++; // a space used as the break
    for (const g of graphemesOf(line)) {
      if (want[k] !== g) return false;
      k++;
    }
  }
  return true;
}

test('T8 tester fix 2: connection labels wrap at spaces, at most 120px a line, every word whole', () => {
  for (const label of ['this connection label is long and has many ordinary words in it',
    'loop label with several words', 'is a', 'owns', 'a b c d e f g h i j k l m n o p q r s t u v w x y z']) {
    const text = edgeTextOf(label);
    const lines = text.split('\n');
    assert.ok(lines.length <= 3, label);
    for (const line of lines) {
      assert.ok(m12(line) <= 120, JSON.stringify(line) + ' is ' + m12(line) + 'px');
      assert.ok(!line.startsWith(' ') && !line.endsWith(' '), 'no space at a line end: ' + JSON.stringify(line));
    }
    if (!text.endsWith(ELLIPSIS)) {
      assert.strictEqual(lines.join(' '), label, 'nothing lost or added: ' + JSON.stringify(lines));
      const words = label.split(' ');
      for (const line of lines) for (const w of line.split(' ')) assert.ok(words.includes(w), 'word split mid-way: ' + w);
    }
  }
  // A label that fits stays on one line and is not touched.
  assert.strictEqual(edgeTextOf('related to'), 'related to');
  // The exact break points for a plain sentence at 6.5px a character (18 fit).
  assert.strictEqual(edgeTextOf('loop label with several words'), 'loop label with\nseveral words');
  // An unlabelled connection draws no text.
  assert.strictEqual(edgeTextOf(''), '');
});

test('T8 tester fix 2: connection labels never split a grapheme (emoji, flags, accents, CJK)', () => {
  const zwj = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
  const dog = '\u{1F415}\u200D\u{1F9BA}';
  for (const label of [zwj.repeat(20), '\u{1F1EC}\u{1F1E7}'.repeat(25), 'e\u0301'.repeat(40), '\u6F22\u5B57'.repeat(30),
    'loop label with words ' + dog + dog + dog + ' more', 'Supercalifragilisticexpialidociousandthensomemorelettersthatgoon',
    'x'.repeat(300), '<script>alert(1)</script>', 'abc' + zwj + 'def' + 'e\u0301'.repeat(30) + ' tail']) {
    const text = edgeTextOf(label);
    const lines = text.split('\n');
    assert.ok(lines.length >= 1 && lines.length <= 3, JSON.stringify(label).slice(0, 40) + ': ' + lines.length + ' lines');
    assert.ok(linesAreWholeGraphemes(label, lines), 'grapheme split or changed in ' + JSON.stringify(lines));
    for (const line of lines) {
      assert.ok(m12(line) <= 120, JSON.stringify(line) + ' is ' + m12(line) + 'px');
      assert.ok(!/[\uD800-\uDBFF]$/.test(line.replace(/\u2026$/, '')) && !/^[\uDC00-\uDFFF]/.test(line), 'lone surrogate at a line end');
      assert.ok(!/^[\u0300-\u036F\u200D]/.test(line), 'line starts with a combining mark or joiner: ' + JSON.stringify(line));
    }
  }
  // <script> stays as characters.
  assert.strictEqual(edgeTextOf('<script>alert(1)</script>').replace(/\n/g, ''), '<script>alert(1)</script>');
});

test('T8 tester fix 2: connection labels are capped at 3 lines, the last ending in "…" and still fitting', () => {
  const words = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
  for (const label of [words, 'x'.repeat(300), 'word '.repeat(100).trim(), 'a\nb\nc\nd\ne', '\u{1F600}'.repeat(100)]) {
    const lines = edgeTextOf(label).split('\n');
    assert.strictEqual(lines.length, 3, JSON.stringify(label).slice(0, 30));
    assert.ok(lines[2].endsWith(ELLIPSIS), 'last line ends in …: ' + JSON.stringify(lines[2]));
    assert.ok(!lines[0].endsWith(ELLIPSIS) && !lines[1].endsWith(ELLIPSIS));
    assert.ok(m12(lines[2]) <= 120, 'last line with … fits: ' + m12(lines[2]));
    assert.ok(linesAreWholeGraphemes(label.replace(/\n/g, ' '), lines.map(l => l)) || label.includes('\n'), JSON.stringify(lines));
  }
  // Exactly 3 lines' worth: all shown, no "…".
  const three = 'aaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbb ccccccccccccccccc'; // 17 + 17 + 17 at 6.5px: one word a line
  assert.deepStrictEqual(edgeTextOf(three).split('\n'), ['aaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbb', 'ccccccccccccccccc']);
  // Trailing spaces and blank lines never push a label over the cap.
  assert.deepStrictEqual(edgeTextOf(three + '   \n\n\n  ').split('\n'), ['aaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbb', 'ccccccccccccccccc']);
  // Node names keep their own 5-line cap at 160px.
  const nodeLines = app.wrapLabel('word '.repeat(100), 160, m8).length;
  assert.strictEqual(nodeLines, 5);
});

test('T8 tester fix 2: loops on one node each get their own side and size, labelled or not', () => {
  for (const count of [2, 3, 4, 5, 8, 9, 12, 20]) {
    for (const withRank of [false, true]) {
      const nodes = [N('Top', 0, -116), N('Hub', 0, 0)];
      const labels = Array.from({ length: count }, (_, i) => (i % 3 === 2 ? '' : 'loop ' + i));
      const edges = (withRank ? [E('Hub', 'Top', 'is a', true)] : []).concat(labels.map((l, i) => Object.assign(E('Hub', 'Hub', l), { id: 'L' + i })));
      const routes = app.routeEdges(nodes, edges).filter(r => r.loop);
      assert.strictEqual(routes.length, count);
      // Drawn shape: Cytoscape uses direction, sweep and step size. No two the same.
      const shapes = routes.map(r => { const s = app.routeStyle(r); return [s['loop-direction'], s['loop-sweep'], s['control-point-step-size']].join('|'); });
      assert.strictEqual(new Set(shapes).size, count, count + ' loops: ' + shapes.join(', '));
      // Slots: a side and a size. Same side means clearly different size.
      for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
        const a = routes[i].style, b = routes[j].style;
        if (a.direction === b.direction) assert.ok(Math.abs(a.distance - b.distance) >= 8, `loops ${i} and ${j} nearly coincide: ${a.distance} vs ${b.distance}`);
      }
      // No two loops have the same drawn points.
      const pts = routes.map(r => JSON.stringify(r.points.map(p => [Math.round(p.x), Math.round(p.y)])));
      assert.strictEqual(new Set(pts).size, count);
    }
  }
});

test('T8 tester fix 2: f-loops.json - the two loops on Animal and the one on Dog never coincide', () => {
  const nodes = [N('Animal', 31, 18, 85), N('Dog', 31, 134, 76)];
  const edges = [E('Animal', 'Animal', 'related to', false, 62), E('Animal', 'Animal', ''), E('Dog', 'Animal', 'is a', true, 26),
    Object.assign(E('Dog', 'Dog', 'loop label with words', false, 124), { labelH: 36 })];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  const [l1, l2] = routes;
  assert.notDeepStrictEqual([l1.style.direction, l1.style.distance], [l2.style.direction, l2.style.distance]);
  assert.ok(!pathHits(l2.points, l1.label), 'the unlabelled loop runs through "related to"');
});

test('T8 tester fix 2: labels of many loops on one node stay apart and no loop runs through another loop\'s label', () => {
  // loops9.json, positions and label widths as measured in Chrome. In the
  // browser the "h" label is drawn over "self reference loop" (reads
  // "se hreference loop") and the "h" loop crosses that label.
  const W = { a: 15, b: 16, 'self reference loop': 107, d: 16, e: 15, f: 12, g: 16, h: 15 };
  const nodes = [N('Top', 31, 18, 64, 38), N('Hub', 31, 134, 64, 38)];
  const edges = [E('Hub', 'Top', 'is a', true, 26)].concat(['a', 'b', '', 'self reference loop', 'd', 'e', 'f', 'g', 'h'].map(l => E('Hub', 'Hub', l, false, W[l])));
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routeProblems(nodes, edges, routes), []);
  const crossings = [];
  routes.forEach(r => routes.forEach(o => { if (o !== r && o.label && pathHits(r.points, o.label)) crossings.push(r.id + ' through ' + o.id); }));
  assert.deepStrictEqual(crossings, []);
});

test('T8 tester fix 2: long runs of spaces inside names and labels are quick and stay capped', () => {
  const name = 'X' + ' '.repeat(200000) + 'Y';
  let t = process.hrtime.bigint();
  const lines = app.wrapLabel(name, 160, m8);
  let ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 200, 'wrapLabel took ' + ms.toFixed(0) + ' ms');
  assert.ok(lines.length <= 5);
  assert.ok(lines.every(l => m8(l) <= 160));
  assert.strictEqual(lines[0][0], 'X');

  // A proportional measure that is itself linear in the string length.
  t = process.hrtime.bigint();
  app.wrapLabel(' '.repeat(100000) + 'a' + ' '.repeat(100000), 160, mProp);
  ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 200, 'wrapLabel (proportional) took ' + ms.toFixed(0) + ' ms');

  // Trailing spaces in their hundreds of thousands too.
  t = process.hrtime.bigint();
  assert.deepStrictEqual(app.wrapLabel('Dog' + ' '.repeat(200000), 160, m8), ['Dog']);
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 200);

  // Through docToElements, with the space run in a node name and a connection label.
  t = process.hrtime.bigint();
  const els = app.docToElements(docOf([[name, [['Z', 'a' + ' '.repeat(200000) + 'b']]], ['Z']]), 'is a', m8, m12);
  ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 400, 'docToElements took ' + ms.toFixed(0) + ' ms');
  assert.strictEqual(els.nodes[0].data.name, name, 'the stored name is unchanged');
  assert.ok(els.nodes[0].data.label.split('\n').length <= 5);
  assert.ok(els.edges[0].data.text.split('\n').length <= 3);
  assert.ok(els.nodes[0].data.w <= 160 + 40, 'node width ' + els.nodes[0].data.w);
});

// ======================================================= fix round 3 checks

const finitePts = r => Array.isArray(r.points) && r.points.length >= 2 && r.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y));
const ms = t => Number(process.hrtime.bigint() - t) / 1e6;

test('T8 tester fix 3: 1,000 parallel connections route in under 1 s, in a row and between a node and its parent', () => {
  for (const layout of ['row', 'parent']) {
    const nodes = layout === 'row'
      ? [N('Top', 100, -116), N('A', 0, 0), N('B', 200, 0)]
      : [N('Top', 0, -116), N('A', 0, 0), N('B', 0, 116)];
    const edges = layout === 'row' ? [E('A', 'Top', 'is a', true), E('B', 'Top', 'is a', true)] : [E('A', 'Top', 'is a', true), E('B', 'A', 'is a', true)];
    for (let i = 0; i < 1000; i++) edges.push(Object.assign(E(i % 2 ? 'B' : 'A', i % 2 ? 'A' : 'B', 'rel ' + i), { id: 'p' + i }));
    const t = process.hrtime.bigint();
    let routes;
    assert.doesNotThrow(() => { routes = app.routeEdges(nodes, edges); });
    const took = ms(t);
    assert.ok(took < 1000, layout + ': routeEdges took ' + took.toFixed(0) + ' ms');
    assert.strictEqual(routes.length, edges.length, 'every connection gets a route');
    assert.ok(routes.every(finitePts), 'every route has finite points');
    assert.ok(routes.every(r => { const s = app.routeStyle(r); return s && typeof s === 'object'; }));
    // The bends are capped: nothing is sent to the far side of the world.
    const far = routes.filter(r => r.points.some(p => Math.abs(p.x) > 5000 || Math.abs(p.y) > 5000));
    assert.deepStrictEqual(far.map(r => r.id), [], layout + ': routes far from the graph');
    // Deterministic.
    assert.deepStrictEqual(app.routeEdges(nodes, edges), routes);
  }
});

test('T8 tester fix 3: 3,000 loops on one node route in under 1 s, never throw, and every loop is drawable', () => {
  for (const withLabels of [true, false]) {
    const nodes = [N('Top', 0, -116), N('Hub', 0, 0)];
    const edges = [E('Hub', 'Top', 'is a', true)];
    for (let i = 0; i < 3000; i++) edges.push(Object.assign(E('Hub', 'Hub', withLabels ? 'L' + i : ''), { id: 'L' + i }));
    const t = process.hrtime.bigint();
    let routes;
    assert.doesNotThrow(() => { routes = app.routeEdges(nodes, edges); });
    const took = ms(t);
    assert.ok(took < 1000, 'routeEdges took ' + took.toFixed(0) + ' ms');
    const loops = routes.filter(r => r.loop);
    assert.strictEqual(loops.length, 3000);
    assert.ok(loops.every(finitePts), 'finite points');
    const styles = loops.map(r => app.routeStyle(r));
    assert.ok(styles.every(s => Number.isFinite(parseFloat(s['control-point-step-size'])) && /deg$/.test(String(s['loop-direction'])) && /deg$/.test(String(s['loop-sweep']))),
      'every loop style is usable: ' + JSON.stringify(styles.find(s => !Number.isFinite(parseFloat(s['control-point-step-size'])))));
    assert.ok(styles.every(s => Math.abs(parseFloat(s['loop-sweep'])) < 180), 'sweep stays below 180deg');
  }
});

test('T8 tester fix 3: 100,000 zero-width characters wrap quickly and stay capped', () => {
  const cases = { zwsp: '\u200B'.repeat(100000), zwspWords: 'a\u200B'.repeat(50000), zwnj: 'b\u200C'.repeat(50000), wj: 'x\u2060'.repeat(50000) };
  for (const [k, s] of Object.entries(cases)) {
    for (const [mn, m] of [['m8', m8], ['m12', m12]]) {
      const t = process.hrtime.bigint();
      const lines = app.wrapLabel(s, 160, m);
      const took = ms(t);
      assert.ok(took < 200, `${k}/${mn}: ${took.toFixed(0)} ms`);
      assert.ok(lines.length <= 5, `${k}/${mn}: ${lines.length} lines`);
      assert.ok(lines.every(l => m(l) <= 160), `${k}/${mn}: a line is too wide`);
    }
  }
  const t = process.hrtime.bigint();
  const els = app.docToElements(docOf([[cases.zwsp + 'Visible', [['Z', cases.zwspWords]]], ['Z']]), 'is a', m8, m12);
  assert.ok(ms(t) < 400);
  assert.ok(els.nodes[0].data.label.split('\n').length <= 5);
  assert.ok(els.edges[0].data.text.split('\n').length <= 3);
  assert.strictEqual(els.nodes[0].data.name, cases.zwsp + 'Visible', 'stored name unchanged');
});

test('T8 tester fix 3: a single grapheme of 100,000 combining marks wraps quickly and keeps the grapheme whole', () => {
  // The 200-grapheme cut cannot shorten one huge grapheme; it must still be quick.
  for (const s of ['a' + '\u0301'.repeat(100000), 'a' + '\u200D'.repeat(100000)]) {
    for (const m of [m8, m12]) {
      const t = process.hrtime.bigint();
      const lines = app.wrapLabel(s, 160, m);
      assert.ok(ms(t) < 200);
      assert.ok(lines.length >= 1 && lines.length <= 5);
      assert.strictEqual(lines.join(''), s, 'the grapheme is not split');
    }
  }
});

test('T8 tester fix 3: checkFailedMessage wording', () => {
  assert.strictEqual(app.checkFailedMessage('x.json'), "Couldn't open x.json. Something went wrong while reading it. The current graph has not changed.");
  assert.ok(!/\u202E/.test(app.checkFailedMessage('a\u202Eb.json')), 'bidi controls removed');
});

test('T8 tester fix 3 page: if checking the file throws, the reading-failure message shows and nothing changes', async () => {
  let explode = false;
  const p = boot({ patchModel: M => { const real = M.parseOntology; M.parseOntology = t => { if (explode) throw new RangeError('boom'); return real(t); }; } });
  p.choose(p.file('warn.json', WARN_TEXT));
  await p.settle();
  const before = p.view();
  assert.match(before.msg, /^Opened warn\.json/);
  assert.strictEqual(before.noticeHidden, false);
  const layoutsBefore = p.rec.layouts.length;
  explode = true;
  p.choose(p.file('bad.json', ANIMALS));
  await p.settle();
  const after = p.view();
  assert.strictEqual(after.msg, "Couldn't open bad.json. Something went wrong while reading it. The current graph has not changed.");
  assert.strictEqual(after.error, true);
  for (const k of ['file', 'title', 'status', 'graphLabel', 'emptyHidden', 'noticeHidden', 'noticeHeading']) assert.deepStrictEqual(after[k], before[k], k);
  assert.deepStrictEqual(after.drawn, before.drawn, 'graph not redrawn or changed');
  assert.strictEqual(p.rec.layouts.length, layoutsBefore, 'no layout ran');
  assert.strictEqual(after.busy, null, 'busy state ended');
  explode = false;
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened animals.json: 4 nodes, 4 connections.');
});

test('T8 tester fix 3 page: a failure after the new file is open says "Opened NAME, but something went wrong while showing it."', async () => {
  const p = boot();
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  // Make showing the changes notice fail, after the file has been opened and drawn.
  p.els['open-notice-list'].appendChild = () => { throw new Error('notice broke'); };
  p.choose(p.file('warn.json', WARN_TEXT));
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.msg, 'Opened warn.json, but something went wrong while showing it.');
  assert.strictEqual(v.error, true);
  assert.strictEqual(v.file, 'warn.json', 'the new file is open, as the message says');
  assert.strictEqual(v.status, '2 nodes, 1 connection'); // the repeated connection is removed on open
  assert.ok(v.drawn.includes(app.nodeId('B')), 'the new graph is drawn');
  assert.strictEqual(v.busy, null);
  // The editor still works.
  p.choose(p.file('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened animals.json: 4 nodes, 4 connections.');
});

// ======================================================= fix round 4 checks

test('T8 tester fix 4: edgeLabelBox gives nothing for no text and the formula size otherwise', () => {
  for (const t of ['', undefined, null, 0, 42, {}, []]) assert.deepStrictEqual(app.edgeLabelBox(t, m8), { w: 0, h: 0 }, JSON.stringify(t));
  // One line: ceil(width) + 2*(2 padding + 2 margin); 12px per line + 8.
  assert.deepStrictEqual(app.edgeLabelBox('is a', m8), { w: 32 + 8, h: 12 + 8 });
  // Each line's width is rounded up on its own, then the widest is taken.
  const frac = s => ({ ab: 10.2, abc: 10.9 })[s] || 0;
  assert.deepStrictEqual(app.edgeLabelBox('ab\nabc', frac), { w: 11 + 8, h: 24 + 8 });
  assert.deepStrictEqual(app.edgeLabelBox('a\nbbbbb\ncc', m8), { w: 40 + 8, h: 36 + 8 });
  // A measure that fails or gives nonsense still gives finite sizes.
  for (const bad of [() => NaN, () => Infinity, () => -5, () => { throw new Error('x'); }, () => 'wide', undefined]) {
    const b = app.edgeLabelBox('owns', bad);
    assert.ok(Number.isFinite(b.w) && Number.isFinite(b.h) && b.w >= 8 && b.h === 20, JSON.stringify(b));
  }
});

test('T8 tester fix 4: edgeLabelBox of docToElements text: within the 3-line, 120px cap, even for huge labels', () => {
  const labels = ['owns', 'a much longer connection label that has to wrap over several lines and then some more', 'x'.repeat(100000),
    '<script>alert(1)</script>', ' '.repeat(5000) + 'z', 'a\u200B'.repeat(20000)];
  const els = app.docToElements(docOf([['A', labels.map(l => ['B', l])], ['B']]), 'is a', m8, m8);
  assert.strictEqual(els.edges.length, labels.length);
  for (const e of els.edges) {
    const t = process.hrtime.bigint();
    const b = app.edgeLabelBox(e.data.text, m8);
    assert.ok(ms(t) < 50, 'quick');
    assert.ok(b.w > 8 && b.w <= 120 + 8, e.data.label.slice(0, 20) + ': w ' + b.w);
    assert.ok([20, 32, 44].includes(b.h), e.data.label.slice(0, 20) + ': h ' + b.h);
  }
});

const ORDER_NODES = [
  fileNode('Top', [['Top', 'self'], ['A', 'down']]),
  fileNode('A', [['B', 'x'], ['Top', 'is a'], ['A'], ['Top', 'likes'], ['B']]),
  fileNode('B', [['A', 'back'], ['Top', 'is a'], ['B', 'me'], ['C', 'is a']]),
  fileNode('C', [['Top', 'is a'], ['C'], ['A', 'is a'], ['Gone', 'to nowhere']])
];

test('T8 tester fix 4 page: when the layout finishes, every connection is drawn once, in file order, each with its route', async () => {
  const p = boot({ stopLayout: true });
  const text = fileText(ORDER_NODES);
  p.choose(p.file('order.json', text));
  await p.settle();
  const v = p.view();
  assert.strictEqual(v.msg, 'Opened order.json: 4 nodes, 15 connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
  assert.strictEqual(p.rec.edges.length, 14);
  const expected = app.docToElements(Model.parseOntology(text).doc, 'is a', m8, m8);
  assert.deepStrictEqual(p.rec.edges.map(x => x.data.id), expected.edges.map(x => x.data.id), 'file order, missing target left out');
  assert.strictEqual(new Set(p.rec.edges.map(x => x.data.id)).size, p.rec.edges.length, 'no edge drawn twice');
  // The layout saw every node and only the exact "is a" edges.
  const L = p.rec.layouts.at(-1);
  assert.deepStrictEqual(L.ids, expected.nodes.map(n => n.data.id).concat(expected.edges.filter(x => x.data.rank).map(x => x.data.id)));
  // Every connection has the route worked out from the laid-out nodes.
  const nodes = p.rec.nodes.map(n => ({ id: n.data.id, x: n.position.x, y: n.position.y, w: n.data.w, h: n.data.h }));
  const edges = expected.edges.map(x => { const b = app.edgeLabelBox(x.data.text, m8); return { id: x.data.id, source: x.data.source, target: x.data.target, rank: x.data.rank, labelW: b.w, labelH: b.h }; });
  const routes = app.routeEdges(nodes, edges);
  for (const r of routes) {
    const drawn = p.rec.edges.find(x => x.data.id === r.id);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(drawn.style)), app.routeStyle(r), r.id); // the page runs in another realm
  }
  const loops = p.rec.edges.filter(x => x.data.source === x.data.target);
  assert.strictEqual(loops.length, 4);
  assert.ok(loops.every(x => x.style && /deg$/.test(String(x.style['loop-direction']))), 'loops have a direction');
  // All the edges go in at once (the round-4 fix for the slow bundles).
  assert.strictEqual(p.rec.restores, 1);
  assert.strictEqual(p.rec.removedCollections, 1);
  // Reopening draws exactly the same.
  const first = JSON.stringify(p.rec.edges.map(x => [x.data.id, x.style]));
  p.choose(p.file('animals.json', ANIMALS)); await p.settle();
  assert.strictEqual(p.view().status, '4 nodes, 4 connections');
  assert.deepStrictEqual(p.rec.edges.map(x => x.data.id), app.docToElements(animalsDoc(), 'is a', m8, m8).edges.map(x => x.data.id), 'animals edges replace the old ones');
  p.choose(p.file('order.json', text)); await p.settle();
  assert.strictEqual(JSON.stringify(p.rec.edges.map(x => [x.data.id, x.style])), first, 'same picture on reopen');
});

test('T8 tester fix 4 page: animals.json edges are all drawn in file order, each with a route', async () => {
  const p = boot({ stopLayout: true });
  p.choose(p.file('animals.json', ANIMALS)); await p.settle();
  assert.deepStrictEqual(p.rec.edges.map(x => x.data.id), app.docToElements(animalsDoc(), 'is a', m8, m8).edges.map(x => x.data.id));
  assert.ok(p.rec.edges.every(x => x.style), 'every edge styled');
});

test('T8 tester fix 4 page: 2,000 loops and 1,000 parallel connections open through the page quickly, all drawn', async () => {
  const conns = [['Top', 'is a']];
  for (let i = 0; i < 2000; i++) conns.push(['Hub', 'L' + i]);
  for (let i = 0; i < 1000; i++) conns.push(['Top', 'p' + i]);
  const p = boot({ stopLayout: true });
  const t = process.hrtime.bigint();
  p.choose(p.file('big.json', fileText([fileNode('Top'), fileNode('Hub', conns)])));
  await p.settle();
  const took = ms(t);
  assert.match(p.view().msg, /^Opened big\.json: 2 nodes, 3,001 connections\./);
  assert.strictEqual(p.rec.edges.length, 3001);
  assert.ok(p.rec.edges.every(x => x.style), 'every edge styled');
  assert.ok(took < 3000, 'page work took ' + took.toFixed(0) + ' ms');
});

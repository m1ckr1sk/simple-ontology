'use strict';

// Task 8 tests: upload and the hierarchy graph. Pure helpers in app.js,
// static checks on index.html and lib/, and app.js run against a fake DOM
// and a stand-in Cytoscape to check the upload flow. Run from the repo root
// with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
const CONTEXT = JSON.parse(ANIMALS)['@context'];

// 8px per code point, so 20 code points fill a 160px line.
const measure8 = s => Array.from(s).length * 8;

function n(name, connections) {
  return { name, description: '', connections: connections || [] };
}
function ref(name) { return '#' + encodeURIComponent(name); }
function fileText(nodes, extraTop) {
  return JSON.stringify(Object.assign({ '@context': CONTEXT, nodes }, extraTop || {}), null, 2);
}
function fileNode(name, connections, extra) {
  return Object.assign({ '@id': ref(name), name, description: '', connections: connections || [] }, extra || {});
}

// ================================================================ exports

test('T8: app.js exports the Task 8 helpers', () => {
  for (const k of ['nodeId', 'edgeId', 'wrapLabel', 'docToElements', 'isJsonFileName', 'cleanFileName',
    'openingMessage', 'refusedMessage', 'notJsonMessage', 'tooBigMessage', 'readFailedMessage',
    'severalFilesMessage', 'folderMessage', 'openedMessage', 'noticeContent', 'graphLabel']) {
    assert.strictEqual(typeof app[k], 'function', k);
  }
  assert.strictEqual(app.MAX_FILE_BYTES, 10 * 1024 * 1024);
});

// ================================================================ ids

test('T8: nodeId and edgeId have the agreed form', () => {
  assert.strictEqual(app.nodeId('Dog'), 'nDog');
  assert.strictEqual(app.edgeId('Person', 'Dog', 'owns'), 'e["Person","Dog","owns"]');
  assert.strictEqual(app.edgeId('A', 'B', ''), 'e["A","B",""]');
});

test('T8: ids keep awkward names as plain text and stay unique', () => {
  const names = ['<script>alert(1)</script>', 'a"b', 'a\'b', '#Dog', 'a]b', 'a[b', 'a,b', 'a\\b', 'a b', 'a  b',
    ' a', 'a ', 'A', 'a', 'x'.repeat(5000), '\u{1F600}', 'a\nb', ''];
  const nodeIds = names.map(app.nodeId);
  assert.strictEqual(new Set(nodeIds).size, names.length);
  assert.strictEqual(app.nodeId('<script>alert(1)</script>'), 'n<script>alert(1)</script>');
  // Edge ids cannot collide even when names contain the separators.
  const triples = [['a', 'b', 'c'], ['a","b', 'c', ''], ['a', 'b","c', ''], ['a', 'b', 'c"]'], ['a]', 'b', 'c'],
    ['a', 'b', ''], ['b', 'a', ''], ['a', 'a', ''], ['a', 'b', 'C'], ['a,b', '', 'c'], ['a', ',b', 'c']];
  const edgeIds = triples.map(t => app.edgeId(t[0], t[1], t[2]));
  assert.strictEqual(new Set(edgeIds).size, triples.length);
  for (let i = 0; i < triples.length; i++) assert.deepStrictEqual(JSON.parse(edgeIds[i].slice(1)), triples[i]);
  // A node id never equals an edge id.
  assert.ok(!edgeIds.some(id => nodeIds.includes(id)));
});

// ================================================================ wrapLabel

test('T8: wrapLabel keeps a short name on one line', () => {
  assert.deepStrictEqual(app.wrapLabel('Dog', 160, measure8), ['Dog']);
  assert.deepStrictEqual(app.wrapLabel('Living thing', 160, measure8), ['Living thing']);
  assert.deepStrictEqual(app.wrapLabel('x'.repeat(20), 160, measure8), ['x'.repeat(20)]);
});

test('T8: wrapLabel breaks at spaces and keeps each line within the width', () => {
  const text = 'A really long node name that goes on and on';
  const lines = app.wrapLabel(text, 160, measure8);
  assert.deepStrictEqual(lines, ['A really long node', 'name that goes on', 'and on']);
  for (const l of lines) assert.ok(measure8(l) <= 160, l);
});

test('T8: wrapLabel breaks a word with no spaces between code points', () => {
  const word = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH'; // 44 chars
  assert.deepStrictEqual(app.wrapLabel(word, 160, measure8),
    ['abcdefghijklmnopqrst', 'uvwxyz0123456789ABCD', 'EFGH']);
  // The rest of a broken word shares its line with the next word.
  assert.deepStrictEqual(app.wrapLabel('x'.repeat(25) + ' yy', 160, measure8), ['x'.repeat(20), 'xxxxx yy']);
});

test('T8: wrapLabel never splits a surrogate pair', () => {
  const emoji = '\u{1F600}'.repeat(25);
  const lines = app.wrapLabel(emoji, 160, measure8);
  assert.deepStrictEqual(lines, ['\u{1F600}'.repeat(20), '\u{1F600}'.repeat(5)]);
  for (const l of lines) assert.doesNotMatch(l, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/);
});

test('T8: wrapLabel caps at 5 lines and ends the last with "…" that fits', () => {
  const text = 'word '.repeat(60).trim();
  const lines = app.wrapLabel(text, 160, measure8);
  assert.strictEqual(lines.length, 5);
  assert.ok(lines[4].endsWith('\u2026'), lines[4]);
  for (const l of lines) assert.ok(measure8(l) <= 160, l);
  assert.deepStrictEqual(lines.slice(0, 4), Array(4).fill('word word word word'));
  // Exactly 5 full lines need no ellipsis.
  const five = Array(5).fill('word word word word').join(' ');
  assert.deepStrictEqual(app.wrapLabel(five, 160, measure8), Array(5).fill('word word word word'));
  // A long word with no spaces is capped too.
  const long = app.wrapLabel('y'.repeat(500), 160, measure8);
  assert.strictEqual(long.length, 5);
  assert.strictEqual(long[4], 'y'.repeat(19) + '\u2026');
});

test('T8: wrapLabel respects maxLines and keeps line breaks in the text', () => {
  assert.deepStrictEqual(app.wrapLabel('a\nb', 160, measure8), ['a', 'b']);
  assert.deepStrictEqual(app.wrapLabel('a\r\nb\rc', 160, measure8), ['a', 'b', 'c']);
  assert.deepStrictEqual(app.wrapLabel('a\nb\nc', 160, measure8, 2), ['a', 'b\u2026']);
  assert.deepStrictEqual(app.wrapLabel('one two three', 40, measure8, 1), ['one\u2026']);
});

test('T8: wrapLabel never returns an empty list and never throws', () => {
  assert.deepStrictEqual(app.wrapLabel('', 160, measure8), ['']);
  assert.deepStrictEqual(app.wrapLabel(undefined, 160, measure8), ['']);
  assert.deepStrictEqual(app.wrapLabel(null, 160, measure8), ['']);
  assert.doesNotThrow(() => app.wrapLabel('abc def', 160, () => { throw new Error('x'); }));
  assert.doesNotThrow(() => app.wrapLabel('abc def', 160, () => NaN));
  assert.doesNotThrow(() => app.wrapLabel('abc', 160));
  assert.doesNotThrow(() => app.wrapLabel('abc', 0, measure8));
  assert.doesNotThrow(() => app.wrapLabel('\uD800 lone', 160, measure8));
  // A width narrower than one character still makes progress.
  assert.deepStrictEqual(app.wrapLabel('abc', 4, measure8), ['a', 'b', 'c']);
  assert.ok(app.wrapLabel('abcdefgh', 4, measure8).length <= 5);
});

test('T8: wrapLabel is fast for a very long name', () => {
  const t0 = Date.now();
  app.wrapLabel('z'.repeat(200000), 160, measure8);
  app.wrapLabel('ab '.repeat(70000), 160, measure8);
  assert.ok(Date.now() - t0 < 1000);
});

// ================================================================ docToElements

function animalsDoc() {
  const r = Model.parseOntology(ANIMALS);
  assert.ok(r.ok);
  return r.doc;
}

test('T8: docToElements on animals.json gives 4 nodes and 4 edges in doc order', () => {
  const els = app.docToElements(animalsDoc(), 'is a', measure8);
  assert.strictEqual(els.skipped, 0);
  assert.deepStrictEqual(els.nodes.map(e => e.data.id), ['nLiving thing', 'nAnimal', 'nDog', 'nPerson']);
  assert.deepStrictEqual(els.nodes.map(e => e.data.name), ['Living thing', 'Animal', 'Dog', 'Person']);
  assert.deepStrictEqual(els.nodes.map(e => e.data.label), ['Living thing', 'Animal', 'Dog', 'Person']);
  assert.deepStrictEqual(els.edges.map(e => e.data), [
    { id: 'e["Animal","Living thing","is a"]', source: 'nAnimal', target: 'nLiving thing', label: 'is a', text: 'is a', rank: true },
    { id: 'e["Dog","Animal","is a"]', source: 'nDog', target: 'nAnimal', label: 'is a', text: 'is a', rank: true },
    { id: 'e["Person","Animal","is a"]', source: 'nPerson', target: 'nAnimal', label: 'is a', text: 'is a', rank: true },
    { id: 'e["Person","Dog","owns"]', source: 'nPerson', target: 'nDog', label: 'owns', text: 'owns', rank: false }
  ]);
});

test('T8: docToElements node sizes: padding 12px/8px, min width 60, line height 17.5px', () => {
  const els = app.docToElements(animalsDoc(), 'is a', measure8);
  const living = els.nodes[0].data;
  assert.strictEqual(living.w, 12 * 8 + 24);
  assert.strictEqual(living.h, Math.ceil(17.5) + 16);
  assert.strictEqual(els.nodes[2].data.w, 60, 'Dog uses the minimum width');
  const long = app.docToElements({ nodes: [n('word '.repeat(60).trim())] }, 'is a', measure8).nodes[0].data;
  assert.strictEqual(long.label.split('\n').length, 5);
  assert.strictEqual(long.w, 160 + 24);
  assert.strictEqual(long.h, Math.ceil(5 * 17.5) + 16);
});

test('T8: rank is true only for labels exactly equal to the ranking label', () => {
  const doc = { nodes: [n('A', [{ to: 'B', label: 'is a' }, { to: 'B', label: 'IS A' }, { to: 'B', label: 'Is a' },
    { to: 'B', label: 'is  a' }, { to: 'B', label: '' }, { to: 'B', label: 'owns' }]), n('B')] };
  const ranks = app.docToElements(doc, 'is a', measure8).edges.map(e => [e.data.label, e.data.rank]);
  assert.deepStrictEqual(ranks, [['is a', true], ['IS A', false], ['Is a', false], ['is  a', false], ['', false], ['owns', false]]);
  const byOwns = app.docToElements(doc, 'owns', measure8).edges.filter(e => e.data.rank).map(e => e.data.label);
  assert.deepStrictEqual(byOwns, ['owns']);
});

test('T8: connections to missing nodes are left out and counted', () => {
  const doc = { nodes: [n('A', [{ to: 'Ghost', label: 'is a' }, { to: 'B', label: '' }, { to: 'a', label: '' }]),
    n('B', [{ to: '', label: '' }])] };
  const els = app.docToElements(doc, 'is a', measure8);
  assert.strictEqual(els.skipped, 3, 'Ghost, "a" (case differs) and ""');
  assert.deepStrictEqual(els.edges.map(e => e.data.id), ['e["A","B",""]']);
  assert.strictEqual(els.skipped, Model.findMissingTargets(doc).length);
});

test('T8: self-loops are drawn, labelled, and can rank', () => {
  const doc = { nodes: [n('Person', [{ to: 'Person', label: 'knows' }, { to: 'Person', label: 'is a' }])] };
  const els = app.docToElements(doc, 'is a', measure8);
  assert.deepStrictEqual(els.edges.map(e => [e.data.source, e.data.target, e.data.label, e.data.rank]),
    [['nPerson', 'nPerson', 'knows', false], ['nPerson', 'nPerson', 'is a', true]]);
});

test('T8: docToElements keeps doc order, never mutates the doc and gives unique ids', () => {
  const doc = { nodes: [n('Z', [{ to: 'A', label: 'x' }]), n('A', [{ to: 'Z', label: 'x' }, { to: 'A', label: '' }]), n('M')] };
  const before = JSON.stringify(doc);
  const els = app.docToElements(doc, 'is a', measure8);
  assert.strictEqual(JSON.stringify(doc), before);
  assert.deepStrictEqual(els.nodes.map(e => e.data.name), ['Z', 'A', 'M']);
  assert.deepStrictEqual(els.edges.map(e => e.data.label), ['x', 'x', '']);
  const ids = els.nodes.concat(els.edges).map(e => e.data.id);
  assert.strictEqual(new Set(ids).size, ids.length);
});

test('T8: docToElements copes with odd input and the 500-node size', () => {
  for (const d of [undefined, null, {}, { nodes: null }]) {
    assert.deepStrictEqual(app.docToElements(d, 'is a', measure8), { nodes: [], edges: [], skipped: 0 });
  }
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push(n('N' + i, [{ to: 'N' + Math.floor(i / 2), label: 'is a' }, { to: 'N' + ((i * 7) % 500), label: 'r' }]));
  }
  const t0 = Date.now();
  const els = app.docToElements({ nodes }, 'is a', measure8);
  assert.ok(Date.now() - t0 < 500);
  assert.strictEqual(els.nodes.length, 500);
  assert.strictEqual(els.edges.length, 1000);
});

test('T8: names with HTML stay as plain text in labels', () => {
  const els = app.docToElements({ nodes: [n('<script>alert(1)</script>', [{ to: '<script>alert(1)</script>', label: '<b>x</b>' }])] }, 'is a', measure8);
  assert.strictEqual(els.nodes[0].data.name, '<script>alert(1)</script>');
  assert.strictEqual(els.nodes[0].data.label.replace(/\n/g, ''), '<script>alert(1)</script>');
  assert.strictEqual(els.edges[0].data.label, '<b>x</b>');
});

// ================================================================ file names and messages

test('T8: isJsonFileName ignores case and needs the .json ending', () => {
  for (const ok of ['animals.json', 'A.JSON', 'x.Json', '.json', 'my file.json', 'a.b.json']) assert.ok(app.isJsonFileName(ok), ok);
  for (const no of ['notes.txt', 'animals.json.txt', 'animals.jsonld', 'json', 'animals', 'animals.json ', '', undefined, null, 5]) {
    assert.ok(!app.isJsonFileName(no), String(no));
  }
});

test('T8: opening, success and missing-target messages', () => {
  const doc = animalsDoc();
  assert.strictEqual(app.openingMessage('animals.json'), 'Opening animals.json\u2026');
  assert.strictEqual(app.openedMessage('animals.json', doc, 0, false), 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(app.openedMessage('empty.json', { nodes: [] }, 0, false), 'Opened empty.json: 0 nodes, 0 connections.');
  assert.strictEqual(app.openedMessage('a.json', doc, 1, false),
    'Opened a.json: 4 nodes, 4 connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.openedMessage('a.json', doc, 3, false),
    'Opened a.json: 4 nodes, 4 connections. 3 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.openedMessage('animals.json', doc, 0, true),
    'Opened animals.json: 4 nodes, 4 connections. The tool made changes while opening it; they are listed below.');
  assert.strictEqual(app.openedMessage('a.json', doc, 2, true),
    'Opened a.json: 4 nodes, 4 connections. 2 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.' +
    ' The tool made changes while opening it; they are listed below.');
  assert.match(app.openedMessage('a.json', doc, 1234, false), /1,234 connections go to/);
});

test('T8: refusal messages', () => {
  const r = Model.parseOntology('{ "nodes": [ }');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(app.refusedMessage('bad.json', r.error),
    'Couldn\'t open bad.json. ' + r.error.message + ' The current graph has not changed.');
  const plain = Model.parseOntology(JSON.stringify({ nodes: [] }));
  assert.strictEqual(plain.ok, false);
  assert.match(app.refusedMessage('old.json', plain.error), /^Couldn't open old\.json\. .*JSON-LD format.* The current graph has not changed\.$/);
  assert.strictEqual(app.notJsonMessage('notes.txt'),
    'Couldn\'t open notes.txt. Only .json files can be opened. Choose a file whose name ends in .json. The current graph has not changed.');
  assert.strictEqual(app.tooBigMessage('huge.json', 52 * 1024 * 1024),
    'Couldn\'t open huge.json. It is 52 MB, and files up to 10 MB can be opened. The current graph has not changed.');
  assert.strictEqual(app.readFailedMessage('animals.json'),
    'Couldn\'t open animals.json. The browser could not read it. Check that the file still exists and is not a folder, then try again. The current graph has not changed.');
  assert.strictEqual(app.severalFilesMessage(3), 'Couldn\'t open the files: 3 were dropped. Drop one .json file at a time.');
  assert.strictEqual(app.folderMessage('animals'), 'Couldn\'t open "animals": it is a folder. Drop a single .json file instead.');
});

test('T8: file sizes in the too-big message never read as the limit itself', () => {
  const size = bytes => app.tooBigMessage('h.json', bytes).match(/It is (.*?) MB/)[1];
  assert.strictEqual(size(10 * 1024 * 1024 + 1), '10.1');
  assert.strictEqual(size(12.34 * 1024 * 1024), '12.4');
  assert.strictEqual(size(52 * 1024 * 1024), '52');
  assert.strictEqual(size(150.4 * 1024 * 1024), '150');
  assert.strictEqual(size(2048 * 1024 * 1024), '2,048');
});

test('T8: the notice content lists warnings in model order', () => {
  const text = fileText([fileNode('A', [{ to: '#B', label: 'x' }, { to: '#B', label: 'x' }], { color: 'red' }), fileNode('B')]);
  const r = Model.parseOntology(text);
  assert.ok(r.ok && r.changed);
  const c = app.noticeContent('animals.json', r.warnings);
  assert.strictEqual(c.heading, 'Changes made while opening animals.json');
  assert.deepStrictEqual(c.items, r.warnings.map(w => w.message));
  assert.strictEqual(c.footer, 'The file on your computer has not been changed.');
});

// Updated in Task 12: the label names the layout and the ranking label.
test('T8: graph accessible name', () => {
  assert.strictEqual(app.graphLabel('animals.json', animalsDoc()),
    'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.');
  assert.strictEqual(app.graphLabel('ontology.json', { nodes: [] }), 'Graph of ontology.json: no nodes yet.');
});

test('T8: bidirectional control characters are removed from file names in messages', () => {
  const evil = 'invoice\u202Enosj.exe\u2066x\u2069\u202A\u202B\u202C\u202D\u2067\u2068.json';
  const clean = 'invoicenosj.exex.json';
  assert.strictEqual(app.cleanFileName(evil), clean);
  const doc = animalsDoc();
  const all = [app.openingMessage(evil), app.openedMessage(evil, doc, 1, true), app.refusedMessage(evil, { message: 'm' }),
    app.notJsonMessage(evil), app.tooBigMessage(evil, 2e7), app.readFailedMessage(evil), app.folderMessage(evil),
    app.noticeContent(evil, []).heading, app.graphLabel(evil, doc), app.graphLabel(evil, { nodes: [] })];
  for (const m of all) {
    assert.doesNotMatch(m, /[\u202A-\u202E\u2066-\u2069]/, m);
    assert.ok(m.includes(clean), m);
  }
  // Other characters are kept exactly.
  assert.strictEqual(app.cleanFileName('caf\u00e9 \u200D <b>.json'), 'caf\u00e9 \u200D <b>.json');
});

// ================================================================ graph settings

test('T8: hierarchy layout is dagre bottom-to-top, not animated, fitted by the page', () => {
  assert.deepStrictEqual(app.HIERARCHY_LAYOUT, {
    name: 'dagre', rankDir: 'BT', nodeSep: 40, rankSep: 80, edgeSep: 20, fit: false, animate: false
  });
});

test('T8: graph style uses measured sizes, never width: label, and the agreed colours', () => {
  const byName = sel => app.GRAPH_STYLE.find(s => s.selector === sel).style;
  const node = byName('node');
  const edge = byName('edge');
  assert.strictEqual(node.width, 'data(w)');
  assert.strictEqual(node.height, 'data(h)');
  assert.strictEqual(node.label, 'data(label)');
  assert.strictEqual(node.shape, 'round-rectangle');
  assert.strictEqual(node['background-color'], '#ddf4ff');
  assert.strictEqual(node['border-color'], '#0969da');
  assert.strictEqual(node['font-size'], 14);
  assert.strictEqual(node['text-wrap'], 'wrap');
  assert.ok(parseInt(node['text-max-width'], 10) >= 10000, 'Cytoscape must not re-wrap our lines');
  assert.strictEqual(edge['target-arrow-shape'], 'triangle');
  assert.strictEqual(edge['curve-style'], 'unbundled-bezier', 'as routeStyle draws them (Cytoscape draws loops as bezier)');
  assert.strictEqual(edge['line-color'], '#57606a');
  assert.strictEqual(edge['font-size'], 12);
  assert.ok(parseInt(edge['text-max-width'], 10) >= 10000, 'Cytoscape must not re-wrap edge labels either');
  for (const s of app.GRAPH_STYLE) {
    for (const v of Object.values(s.style)) assert.notStrictEqual(v, 'label', s.selector);
  }
  // The graph font matches the page font.
  const pageFont = CSS.match(/body\s*\{[^}]*font-family:\s*([^;]+);/)[1].trim();
  assert.strictEqual(node['font-family'], pageFont);
  assert.strictEqual(edge['font-family'], pageFont);
});

// ================================================================ static checks

test('T8: lib/ holds the two graph libraries and their licences', () => {
  for (const f of ['cytoscape.min.js', 'cytoscape-dagre.min.js', 'LICENSE-cytoscape', 'LICENSE-cytoscape-dagre']) {
    assert.ok(fs.statSync(path.join(ROOT, 'lib', f)).size > 0, f);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'lib', 'cytoscape-dagre.min.js'), 'utf8').slice(0, 200), /cytoscape-dagre 4\.1\.0/);
});

test('T8: index.html refers only to local files that exist', () => {
  const refs = [...HTML.matchAll(/\b(?:src|href)="([^"]*)"/g)].map(m => m[1]);
  assert.ok(refs.length >= 5);
  for (const r of refs) {
    if (r.startsWith('data:')) continue;
    assert.doesNotMatch(r, /^[a-z]+:|^\/\//i, r);
    assert.ok(fs.existsSync(path.join(ROOT, r)), r + ' missing');
  }
});

test('T8: Upload button, file input, notice and overlay markup', () => {
  assert.match(HTML, /<button type="button" id="btn-upload" title="Open a \.json ontology file from your computer">Upload<\/button>/);
  assert.match(HTML, /<input type="file" id="file-input" accept="\.json,application\/json" hidden aria-label="Choose an ontology file to upload">/);
  // Upload comes straight after New.
  assert.ok(HTML.indexOf('id="btn-new"') < HTML.indexOf('id="btn-upload"'));
  // The notice sits between the message line and main, is hidden and is not live.
  const iMsg = HTML.indexOf('id="messages"');
  const iNotice = HTML.indexOf('id="open-notice"');
  assert.ok(iMsg < iNotice && iNotice < HTML.indexOf('<main'));
  const notice = HTML.match(/<section id="open-notice"[\s\S]*?<\/section>/)[0];
  assert.match(notice, /^<section id="open-notice"[^>]*\bhidden\b/);
  assert.doesNotMatch(notice, /aria-live|role="(status|alert)"/);
  assert.match(notice, /<h2 id="open-notice-heading">/);
  assert.match(notice, /<button type="button" id="btn-close-notice">Close notice<\/button>/);
  assert.match(notice, /<ul id="open-notice-list" tabindex="0" aria-labelledby="open-notice-heading">/);
  // The overlay is hidden from screen readers and starts hidden.
  const overlay = HTML.match(/<div id="drop-overlay"[^>]*>/)[0];
  assert.match(overlay, /aria-hidden="true"/);
  assert.match(overlay, /\bhidden\b/);
  assert.match(HTML, />Drop the \.json file to open it</);
  assert.match(HTML, />The file is read on this computer and is not sent anywhere\.</);
  // The graph has a name and no Tab stop in the HTML. (Updated in Task 13:
  // role="application" instead of "img"; app.js makes it a Tab stop while
  // it has nodes.)
  assert.match(HTML, /<div id="graph" role="application" aria-roledescription="graph" aria-label="Graph of ontology\.json: no nodes yet\." aria-describedby="graph-keys"><\/div>/);
});

test('T8: app.js never uses names in Cytoscape selectors or builds HTML', () => {
  assert.doesNotMatch(APP_SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(APP_SRC, /cy\.\$\(|\.\$id\(|cy\.filter\(\s*['"]|(?:nodes|edges|elements)\(\s*['"][^'"]*['"]\s*\+/);
  // The only selector used is the fixed rank filter.
  const selectors = [...APP_SRC.matchAll(/\.(?:nodes|edges|elements)\(\s*'([^']*)'\s*\)/g)].map(m => m[1]);
  assert.deepStrictEqual(selectors, ['[?rank]']);
  // Dragging and selection are off (Task 11 turns zoom and pan on).
  for (const opt of ['autounselectify: true', 'boxSelectionEnabled: false', 'autoungrabify: true',
    'userZoomingEnabled: true', 'userPanningEnabled: true']) {
    assert.ok(APP_SRC.includes(opt), opt);
  }
});

test('T8: style.css has the error, notice and overlay styles', () => {
  assert.match(CSS, /#messages\.is-error\s*\{[^}]*background:\s*#ffebe9;[^}]*border-left:\s*4px solid #cf222e;/);
  assert.match(CSS, /#open-notice\s*\{[^}]*max-height:\s*33vh;[^}]*overflow-y:\s*auto;[^}]*background:\s*#fff8c5;[^}]*border-left:\s*4px solid #9a6700;/);
  assert.match(CSS, /#drop-overlay\s*\{[^}]*position:\s*fixed;[^}]*background:\s*rgba\(255, 255, 255, 0\.92\);[^}]*pointer-events:\s*none;/);
  assert.match(CSS, /\.drop-box\s*\{[^}]*inset:\s*0\.75rem;[^}]*border:\s*3px dashed var\(--focus\);[^}]*border-radius:\s*8px;/);
  assert.match(CSS, /body\.is-opening[^{]*\{[^}]*cursor:\s*progress;/);
});

// ================================================================ fake DOM run

function fakeEl(id, doc) {
  const listeners = {};
  const attrs = {};
  const el = {
    id, textContent: '', hidden: false, title: '', className: '', value: '', files: null,
    offsetHeight: 40, scrollTop: 0, style: {},
    parentNode: { title: '' },
    children: [],
    get firstChild() { return this.children[0] || null; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    focus() { doc.activeElement = el; },
    clicks: 0,
    click() { el.clicks++; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, ev) { for (const fn of listeners[type] || []) fn(ev || { type, preventDefault() {} }); },
    listeners, attrs
  };
  return el;
}

// Stand-in for Cytoscape. Layout puts the nodes in a row, 200px apart,
// and calls the layout's stop callback as the real (unanimated) one does.
// log.layoutThrows makes run() throw, like a missing layout library;
// log.noStop makes run() return without calling stop.
// log.boundingBoxCalls counts label size requests (there must be none);
// log.styleSteps records each edge style as [id, 'removed' | 'in graph'].
// Task 9: each full redraw destroys the old instance (log.destroys counts
// them; its resize handlers go with it) and makes a new one (log.created).
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    log.opts = opts;
    log.created++;
    let nodes = [];
    let edges = [];
    let zoom = 1;
    const pos = new Map();
    const wrap = e => ({
      id: () => e.data.id,
      data: k => e.data[k],
      position: () => pos.get(e.data.id) || { x: 0, y: 0 },
      boundingBox: () => { log.boundingBoxCalls++; return { w: 0, h: 0 }; }
    });
    const coll = arr => ({
      arr, length: arr.length,
      union(o) { return coll(arr.concat(o.arr)); }, addClass() { return this; }, removeClass() { return this; },
      map(fn) { return arr.map(e => fn(wrap(e))); },
      remove() { edges = edges.filter(e => !arr.includes(e)); nodes = nodes.filter(n => !arr.includes(n)); },
      layout(o) {
        log.layouts.push({ opts: o, ids: arr.map(e => e.data.id) });
        return {
          run() {
            if (log.layoutThrows) throw new Error('No such layout');
            arr.filter(e => e.data.source === undefined).forEach((n, i) => pos.set(n.data.id, { x: i * 200, y: 0 }));
            if (o.stop && !log.noStop) o.stop();
          }
        };
      }
    });
    const styleOf = (e, inGraph) => st => {
      log.styles[e.data.id] = st;
      log.styleSteps.push([e.data.id, inGraph() ? 'in graph' : 'removed']);
    };
    const view = { min: 1e-50, max: 1e50 }; // Task 11
    const cy = {
      batch(fn) { log.batches++; fn(); },
      elements() { return { length: nodes.length + edges.length, remove() { nodes = []; edges = []; log.styles = {}; } }; },
      add(list) { for (const e of list) (e.data.source !== undefined ? edges : nodes).push(e); },
      nodes() { return coll(nodes); },
      edges(sel) { log.selectors.push(sel); return coll(sel === '[?rank]' ? edges.filter(e => e.data.rank) : edges); },
      getElementById(id) {
        const e = edges.find(x => x.data.id === id);
        return { style: styleOf(e, () => true) };
      },
      // Elements made outside the graph (options.removed), put in by restore().
      collection(defs, o) {
        log.collections.push({ ids: defs.map(d => d.data.id), removed: !!(o && o.removed) });
        let restored = false;
        return {
          length: defs.length,
          getElementById(id) {
            const e = defs.find(d => d.data.id === id);
            return { style: styleOf(e, () => restored) };
          },
          restore() { restored = true; for (const d of defs) edges.push(d); }
        };
      },
      on(type, fn) { (log.handlers[type] = log.handlers[type] || []).push(fn); },
      fit() { log.fits++; zoom = log.fitZoom; },
      zoom(z) { if (z === undefined) return zoom; zoom = z; log.zooms.push(z); return cy; },
      center() { log.centers++; },
      // Task 11: the view calls (zoom limits, pan, size) and the label classes.
      minZoom(v) { if (v === undefined) return view.min; view.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return view.max; view.max = v; return cy; },
      pan() { return { x: 0, y: 0 }; }, panBy() {}, viewport() {}, width() { return log.size ? log.size.w : 800; }, height() { return log.size ? log.size.h : 600; },
      resize() { log.resizes++; },
      destroy() { log.destroys++; log.handlers = {}; log.styles = {}; nodes = []; edges = []; },
      get nodeList() { return nodes; },
      get edgeList() { return edges; }
    };
    log.cy = cy;
    return cy;
  };
}

function fakeFile(name, text, opts) {
  const o = opts || {};
  const f = { name, size: o.size !== undefined ? o.size : Buffer.byteLength(text || ''), reads: 0 };
  f.text = () => {
    f.reads++;
    if (o.fail) return Promise.reject(new Error('NotReadableError'));
    if (o.defer) return new Promise(res => { f.resolve = () => res(text); });
    return Promise.resolve(text);
  };
  return f;
}

function bootPage8(options) {
  const opts = options || {};
  const ids = ['btn-new', 'btn-upload', 'file-input', 'file-name', 'messages', 'open-notice', 'open-notice-heading',
    'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph', 'graph-empty', 'status-line',
    'drop-overlay', 'file-status', 'panel', 'panel-empty', 'workspace', 'btn-download'];
  const els = {};
  const document = {
    title: 'ontology.json \u2013 Ontology graph editor',
    activeElement: null,
    getElementById: id => els[id] || null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    createElement: tag => {
      if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: measure8(s) }) }) };
      return { tagName: tag.toUpperCase(), textContent: '' };
    },
    body: { classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } } }
  };
  for (const id of ids) els[id] = fakeEl(id, document);
  els['open-notice'].hidden = true;
  els['drop-overlay'].hidden = true;
  const docListeners = {};
  const winListeners = {};
  let timers = [];
  const log = { layouts: [], batches: 0, fits: 0, zooms: [], centers: 0, resizes: 0, selectors: [], fitZoom: 3, handlers: {}, styles: {}, histories: [],
    boundingBoxCalls: 0, styleSteps: [], collections: [], created: 0, destroys: 0 };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Array, JSON, Math, Object, Number, String, Error,
    document,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); }
  });
  ctx.window = ctx;
  ctx.confirm = () => true; // Task 16: OK is pressed when asked about unsaved edits
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  if (!opts.noLibrary) ctx.cytoscape = fakeCytoscape(log);
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  // Records every history the page starts, so tests can read its state.
  const startHistory = ctx.OntologyModel.startHistory;
  ctx.OntologyModel.startHistory = function (doc, unsaved) {
    const h = startHistory(doc, unsaved);
    log.histories.push(h);
    return h;
  };
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });
  // Runs promise callbacks and due timers until nothing is left.
  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done);
      if (due.length === 0) {
        await new Promise(r => setImmediate(r));
        if (timers.every(t => t.done)) return;
        continue;
      }
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  function choose(file) {
    els['file-input'].files = [file];
    els['file-input'].value = 'C:\\fakepath\\' + file.name;
    els['file-input'].fire('change');
  }
  function dragEvent(type, files, extra) {
    const e = Object.assign({
      type, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      dataTransfer: { types: files ? ['Files'] : ['text/plain'], files: files || [], items: (files || []).map(() => ({ webkitGetAsEntry: () => ({ isDirectory: false }) })), dropEffect: 'none' }
    }, extra || {});
    for (const fn of docListeners[type] || []) fn(e);
    return e;
  }
  const view = () => ({
    msg: els.messages.textContent, msgClass: els.messages.className, file: els['file-name'].value,
    title: document.title, status: els['status-line'].textContent, noticeHidden: els['open-notice'].hidden,
    graphLabel: els.graph.getAttribute('aria-label'), emptyHidden: els['graph-empty'].hidden
  });
  return { els, document, ctx, log, settle, choose, dragEvent, view, docListeners, winListeners, timers: () => timers };
}

test('T8 page: start-up draws nothing and creates no graph', async () => {
  const p = bootPage8();
  assert.strictEqual(p.log.cy, undefined, 'graph is created lazily');
  assert.strictEqual(p.view().graphLabel, 'Graph of ontology.json: no nodes yet.');
  assert.strictEqual(p.timers().length, 0);
  // Task 13 adds the pointer listeners (which input was used last).
  assert.deepStrictEqual(Object.keys(p.docListeners).sort(), ['dragenter', 'dragleave', 'dragover', 'drop', 'keydown',
    'pointercancel', 'pointerdown', 'pointermove', 'pointerup']);
});

test('T8 page: Upload opens the picker; choosing animals.json opens and draws it', async () => {
  const p = bootPage8();
  p.els['btn-upload'].fire('click');
  assert.strictEqual(p.els['file-input'].clicks, 1);
  p.els['btn-upload'].focus();
  p.choose(fakeFile('animals.json', ANIMALS));
  assert.strictEqual(p.els['file-input'].value, '', 'input is reset so the same file can be chosen again');
  assert.strictEqual(p.els.messages.textContent, 'Opening animals.json\u2026', 'shown at once');
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), 'true');
  assert.ok(p.document.body.classList.set.has('is-opening'));
  await p.settle();
  assert.deepStrictEqual(p.view(), {
    msg: 'Opened animals.json: 4 nodes, 4 connections.', msgClass: 'has-message', file: 'animals.json',
    title: 'animals.json \u2013 Ontology graph editor', status: '4 nodes, 4 connections', noticeHidden: true,
    graphLabel: 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.', emptyHidden: true
  });
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
  assert.ok(!p.document.body.classList.set.has('is-opening'));
  assert.strictEqual(p.document.activeElement, p.els['btn-upload'], 'focus stays on Upload');
  // Graph: options, elements, layout on all nodes plus rank edges only, fit.
  const o = p.log.opts;
  assert.strictEqual(o.container, p.els.graph);
  assert.strictEqual(o.autounselectify, true);
  assert.strictEqual(o.autoungrabify, true);
  assert.strictEqual(o.boxSelectionEnabled, false);
  // Task 11: zoom and pan are on.
  assert.strictEqual(o.userZoomingEnabled, true);
  assert.strictEqual(o.userPanningEnabled, true);
  assert.strictEqual(p.log.cy.nodeList.length, 4);
  assert.strictEqual(p.log.cy.edgeList.length, 4);
  assert.strictEqual(p.log.layouts.length, 1);
  assert.strictEqual(p.log.layouts[0].opts.name, 'dagre');
  assert.deepStrictEqual(p.log.layouts[0].ids, ['nLiving thing', 'nAnimal', 'nDog', 'nPerson',
    'e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]']);
  assert.deepStrictEqual(p.log.selectors.filter(sel => sel !== undefined), ['[?rank]']);
  assert.ok(p.log.fits >= 1);
  assert.deepStrictEqual(p.log.zooms, [1.25], 'a small graph is not zoomed past 1.25');
  assert.strictEqual(p.log.handlers.resize.length, 1, 'refits when Cytoscape sees its box change size');
  assert.strictEqual(p.winListeners.resize, undefined, 'Cytoscape watches the window itself');
});

test('T8 page: an invalid file is refused and nothing changes', async () => {
  const p = bootPage8();
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  const before = p.view();
  const layouts = p.log.layouts.length;
  p.choose(fakeFile('bad.json', '{ "nodes": [ }'));
  await p.settle();
  const after = p.view();
  assert.match(after.msg, /^Couldn't open bad\.json\. This file is not valid JSON.* The current graph has not changed\.$/);
  assert.strictEqual(after.msgClass, 'has-message is-error');
  for (const k of ['file', 'title', 'status', 'noticeHidden', 'graphLabel', 'emptyHidden']) assert.strictEqual(after[k], before[k], k);
  assert.strictEqual(p.log.layouts.length, layouts, 'graph not redrawn');
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
  // A plain-JSON file (no @context) is refused the same way (AC 14).
  p.choose(fakeFile('old.json', JSON.stringify({ nodes: [] })));
  await p.settle();
  assert.match(p.view().msg, /^Couldn't open old\.json\. .*JSON-LD format/);
  assert.strictEqual(p.view().file, 'animals.json');
  // The next good message drops the error style.
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().msgClass, 'has-message');
});

test('T8 page: non-.json and too-big files are refused without being read', async () => {
  const p = bootPage8();
  const txt = fakeFile('notes.txt', ANIMALS);
  p.choose(txt);
  await p.settle();
  assert.strictEqual(txt.reads, 0);
  assert.strictEqual(p.view().msg, app.notJsonMessage('notes.txt'));
  assert.strictEqual(p.view().msgClass, 'has-message is-error');
  const big = fakeFile('huge.json', '', { size: 52 * 1024 * 1024 });
  p.choose(big);
  await p.settle();
  assert.strictEqual(big.reads, 0);
  assert.strictEqual(p.view().msg, app.tooBigMessage('huge.json', 52 * 1024 * 1024));
  const exact = fakeFile('exact.json', fileText([]), { size: 10 * 1024 * 1024 });
  p.choose(exact);
  await p.settle();
  assert.strictEqual(exact.reads, 1, 'exactly 10 MB is allowed');
  assert.strictEqual(p.view().file, 'ontology.json'.replace('ontology', 'exact'));
});

test('T8 page: a read failure shows the read-failure message', async () => {
  const p = bootPage8();
  p.choose(fakeFile('animals.json', '', { fail: true }));
  await p.settle();
  assert.strictEqual(p.view().msg, app.readFailedMessage('animals.json'));
  assert.strictEqual(p.view().file, 'ontology.json');
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
});

test('T8 page: changes notice appears, is replaced, survives a refusal, and closes to Upload', async () => {
  const p = bootPage8();
  const warnText = fileText([fileNode('A', [{ to: '#B', label: 'is a' }, { to: '#B', label: 'is a' }], { color: 'red' }), fileNode('B')]);
  p.choose(fakeFile('warn.json', warnText));
  await p.settle();
  const r = Model.parseOntology(warnText);
  assert.strictEqual(p.view().msg, 'Opened warn.json: 2 nodes, 1 connection. The tool made changes while opening it; they are listed below.');
  assert.strictEqual(p.view().noticeHidden, false);
  assert.strictEqual(p.els['open-notice-heading'].textContent, 'Changes made while opening warn.json');
  assert.deepStrictEqual(p.els['open-notice-list'].children.map(li => [li.tagName, li.textContent]),
    r.warnings.map(w => ['LI', w.message]));
  assert.strictEqual(p.els['open-notice-footer'].textContent, 'The file on your computer has not been changed.');
  const resizes = p.log.resizes;
  // A refusal leaves the notice.
  p.choose(fakeFile('bad.json', '{'));
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, false);
  // Opening another changed file replaces the list (no stale items).
  const warn2 = fileText([fileNode('X', [], { '@type': 'T' })]);
  p.choose(fakeFile('warn2.json', warn2));
  await p.settle();
  assert.strictEqual(p.els['open-notice-heading'].textContent, 'Changes made while opening warn2.json');
  assert.deepStrictEqual(p.els['open-notice-list'].children.map(li => li.textContent),
    Model.parseOntology(warn2).warnings.map(w => w.message));
  // Close: hidden, focus to Upload (Cytoscape notices its box grow and
  // fires "resize", which refits the graph).
  p.els['btn-close-notice'].fire('click');
  assert.strictEqual(p.view().noticeHidden, true);
  assert.strictEqual(p.document.activeElement, p.els['btn-upload']);
  assert.ok(p.log.resizes >= resizes);
  // A clean file removes it; New removes it.
  p.choose(fakeFile('warn.json', warnText));
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, false);
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, true);
  p.choose(fakeFile('warn.json', warnText));
  await p.settle();
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.view().noticeHidden, true);
  assert.strictEqual(p.view().msg, 'Started a new, empty ontology called ontology.json.');
  assert.strictEqual(p.log.cy.nodeList.length, 0, 'New empties the graph');
  assert.strictEqual(p.view().graphLabel, 'Graph of ontology.json: no nodes yet.');
});

test('T8 page: a file opened with changes starts unsaved; a clean one does not', async () => {
  // Checked through the history the page itself started.
  const p = bootPage8();
  assert.strictEqual(p.log.histories.length, 1, 'start-up');
  assert.strictEqual(Model.isUnsaved(p.log.histories[0]), false);
  p.choose(fakeFile('extra.json', fileText([fileNode('A', [], { extra: 1 })])));
  await p.settle();
  assert.strictEqual(p.log.histories.length, 2);
  assert.strictEqual(Model.isUnsaved(p.log.histories[1]), true, 'the tool changed the file while opening it');
  assert.deepStrictEqual(Model.currentDoc(p.log.histories[1]).nodes.map(x => x.name), ['A']);
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(Model.isUnsaved(p.log.histories[2]), false);
  // A refused file starts no history.
  p.choose(fakeFile('bad.json', '{'));
  await p.settle();
  assert.strictEqual(p.log.histories.length, 3);
});

test('T8 page: missing targets are mentioned and not drawn', async () => {
  const p = bootPage8();
  p.choose(fakeFile('missing.json', fileText([fileNode('A', [{ to: '#Ghost', label: 'is a' }]), fileNode('B', [{ to: '#A', label: 'is a' }])])));
  await p.settle();
  assert.strictEqual(p.view().msg,
    'Opened missing.json: 2 nodes, 2 connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
  assert.strictEqual(p.view().status, '2 nodes, 2 connections (1 to a missing node)'); // Task 10 wording
  assert.strictEqual(p.log.cy.edgeList.length, 1);
});

test('T8 page: an empty valid file opens with the empty-graph text', async () => {
  const p = bootPage8();
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  p.choose(fakeFile('empty.json', fileText([])));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened empty.json: 0 nodes, 0 connections.');
  assert.strictEqual(p.view().emptyHidden, false);
  assert.strictEqual(p.view().graphLabel, 'Graph of empty.json: no nodes yet.');
  assert.strictEqual(p.log.cy.nodeList.length, 0);
});

test('T8 page: the later file wins; New cancels a read in progress', async () => {
  const p = bootPage8();
  const slow = fakeFile('slow.json', ANIMALS, { defer: true });
  p.choose(slow);
  p.choose(fakeFile('fast.json', fileText([fileNode('Only')])));
  await p.settle();
  assert.strictEqual(p.view().file, 'fast.json');
  slow.resolve();
  await p.settle();
  assert.strictEqual(p.view().file, 'fast.json', 'stale read ignored');
  // Task 12: a file with no "is a" connections opens in Network.
  assert.strictEqual(p.view().msg, 'Opened fast.json: 1 node, 0 connections. Shown as a network, as it has no "is a" connections.');
  const slow2 = fakeFile('slow2.json', ANIMALS, { defer: true });
  p.choose(slow2);
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null, 'New ends the busy state');
  slow2.resolve();
  await p.settle();
  assert.strictEqual(p.view().file, 'ontology.json');
  assert.strictEqual(p.view().msg, 'Started a new, empty ontology called ontology.json.');
});

test('T8 page: same file gives the same graph input each time it opens', async () => {
  const p = bootPage8();
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  const first = JSON.stringify([p.log.cy.nodeList, p.log.cy.edgeList, p.log.layouts[0]]);
  p.choose(fakeFile('other.json', fileText([fileNode('Q')])));
  await p.settle();
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(JSON.stringify([p.log.cy.nodeList, p.log.cy.edgeList, p.log.layouts[2]]), first);
});

test('T8 page: file drags show the overlay and never let the browser open the file', async () => {
  const p = bootPage8();
  const file = fakeFile('dropped.json', ANIMALS);
  const enter = p.dragEvent('dragenter', [file]);
  assert.ok(enter.defaultPrevented);
  assert.strictEqual(p.els['drop-overlay'].hidden, false);
  p.dragEvent('dragenter', [file]);
  p.dragEvent('dragleave', [file]);
  assert.strictEqual(p.els['drop-overlay'].hidden, false, 'moving inside the page does not hide it');
  const over = p.dragEvent('dragover', [file]);
  assert.ok(over.defaultPrevented);
  assert.strictEqual(over.dataTransfer.dropEffect, 'copy');
  const drop = p.dragEvent('drop', [file]);
  assert.ok(drop.defaultPrevented);
  assert.strictEqual(p.els['drop-overlay'].hidden, true);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened dropped.json: 4 nodes, 4 connections.');
  // Leaving the window hides it.
  p.dragEvent('dragenter', [file]);
  p.dragEvent('dragleave', [file]);
  assert.strictEqual(p.els['drop-overlay'].hidden, true);
  // A drag that ends without dragleave (Escape) hides it once dragover stops.
  p.dragEvent('dragenter', [file]);
  await p.settle();
  assert.strictEqual(p.els['drop-overlay'].hidden, true);
});

test('T8 page: text drags are ignored', () => {
  const p = bootPage8();
  for (const t of ['dragenter', 'dragover', 'drop']) {
    const e = p.dragEvent(t, null);
    assert.strictEqual(e.defaultPrevented, false, t);
  }
  assert.strictEqual(p.els['drop-overlay'].hidden, true);
});

test('T8 page: several files or a folder open nothing', async () => {
  const p = bootPage8();
  const files = [fakeFile('a.json', ANIMALS), fakeFile('b.json', ANIMALS), fakeFile('c.json', ANIMALS)];
  const drop = p.dragEvent('drop', files);
  assert.ok(drop.defaultPrevented);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t open the files: 3 were dropped. Drop one .json file at a time.');
  assert.strictEqual(p.view().msgClass, 'has-message is-error');
  assert.ok(files.every(f => f.reads === 0));
  const folder = fakeFile('animals', '');
  const e = p.dragEvent('drop', [folder], {});
  // Re-dispatch with a directory entry.
  e.dataTransfer.items = [{ webkitGetAsEntry: () => ({ isDirectory: true, name: 'animals' }) }];
  e.defaultPrevented = false;
  for (const fn of p.docListeners.drop) fn(e);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t open "animals": it is a folder. Drop a single .json file instead.');
  assert.strictEqual(p.view().file, 'ontology.json');
});

test('T8 page: a missing graph library is reported', async () => {
  const p = bootPage8({ noLibrary: true });
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().msg, 'The graph library in lib/ could not be loaded.');
  assert.strictEqual(p.view().msgClass, 'has-message is-error');
  // An empty file needs no graph, so it opens normally.
  p.choose(fakeFile('empty.json', fileText([])));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened empty.json: 0 nodes, 0 connections.');
});

test('T8 page: a big graph is fitted without the 1.25 cap', async () => {
  const p = bootPage8();
  p.log.fitZoom = 0.5;
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.deepStrictEqual(p.log.zooms, []);
  assert.strictEqual(p.log.centers, 0);
  // A resize of the graph's box refits it, without calling cy.resize()
  // (which would fire "resize" again). Task 11: only when the size really
  // changes.
  const fits = p.log.fits;
  const resizes = p.log.resizes;
  p.log.handlers.resize[0]();
  assert.strictEqual(p.log.fits, fits, 'same size: no refit');
  p.log.size = { w: 900, h: 500 };
  p.log.handlers.resize[0]();
  assert.strictEqual(p.log.fits, fits + 1);
  assert.strictEqual(p.log.resizes, resizes);
});

// ================================================================ fix round 1

test('T8 fix: trailing blank lines and spaces never count toward the line cap', () => {
  assert.deepStrictEqual(app.wrapLabel('A\nB\nC\nD\nE\n', 160, measure8), ['A', 'B', 'C', 'D', 'E']);
  assert.deepStrictEqual(app.wrapLabel('A\nB\nC\nD\nE\n  \n\r\n ', 160, measure8), ['A', 'B', 'C', 'D', 'E']);
  assert.deepStrictEqual(app.wrapLabel('A\n', 160, measure8), ['A']);
  assert.deepStrictEqual(app.wrapLabel('x'.repeat(100) + ' '.repeat(50), 160, measure8), Array(5).fill('x'.repeat(20)));
  // Blank lines in the middle are kept, and real text after the cap still gives "…".
  assert.deepStrictEqual(app.wrapLabel('A\n\nB', 160, measure8), ['A', '', 'B']);
  assert.deepStrictEqual(app.wrapLabel('A\nB\nC\nD\nE\n \nF', 160, measure8), ['A', 'B', 'C', 'D', 'E\u2026']);
});

test('T8 fix: wrapLabel never splits a grapheme cluster (ZWJ emoji, combining accents, flags)', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'; // 5 code points, 40px with measure8
  assert.deepStrictEqual(app.wrapLabel(family.repeat(3), 16, measure8), [family, family, family]);
  const e = 'e\u0301'; // e + combining acute, 16px
  assert.deepStrictEqual(app.wrapLabel(e.repeat(4), 20, measure8), [e, e, e, e]);
  const flag = '\u{1F1EC}\u{1F1E7}';
  assert.deepStrictEqual(app.wrapLabel(flag.repeat(3), 8, measure8), [flag, flag, flag]);
  // The "…" cut also keeps clusters whole.
  const capped = app.wrapLabel(e.repeat(40), 40, measure8, 1);
  assert.strictEqual(capped.length, 1);
  assert.ok(capped[0].endsWith('\u2026'));
  assert.doesNotMatch(capped[0], /e\u2026|^\u0301/);
});

test('T8 fix: labelGap (was hierarchyNodeSep) leaves room for the widest non-ranking label and its arrow', () => {
  const m6 = s => Array.from(s).length * 6;
  const edge = (label, rank, source, target) => ({ data: { source: source || 'nA', target: target || 'nB', label, rank: !!rank } });
  // max(40, min(widest, 120) + 4 + 2 * 16)
  assert.strictEqual(app.labelGap([], m6), 40);
  assert.strictEqual(app.labelGap(undefined, m6), 40);
  assert.strictEqual(app.labelGap([edge('ab')], m6), 48, '12 + 36');
  assert.strictEqual(app.labelGap([edge('a')], m6), 42);
  assert.strictEqual(app.labelGap([edge('owns')], m6), 24 + 36);
  // Labels are wrapped at spaces first: "is the legal owner" (108px) is the widest line.
  assert.strictEqual(app.labelGap([edge('owns'), edge('is the legal owner of')], m6), 18 * 6 + 36);
  // The wrapped text in data.text is used when present.
  assert.strictEqual(app.labelGap([{ data: { source: 'nA', target: 'nB', label: 'abcdefgh abcdefgh', text: 'abcdefgh\nabcdefgh', rank: false } }], m6), 48 + 36);
  assert.strictEqual(app.labelGap([edge('x'.repeat(500))], m6), 120 + 36, 'capped by the wrap width');
  assert.strictEqual(app.labelGap([edge('abc\nabcdefgh')], m6), 48 + 36, 'widest line');
  // Ranking edges, loops and unlabelled edges do not count.
  assert.strictEqual(app.labelGap([edge('x'.repeat(30), true), edge('x'.repeat(30), false, 'nA', 'nA'), edge('')], m6), 40);
  // Fractional widths round up; a throwing measure gives the minimum.
  assert.strictEqual(app.labelGap([edge('ab')], () => 10.2), 11 + 36);
  assert.strictEqual(app.labelGap([edge('ab')], () => { throw new Error('x'); }), 40);
});

// ---- routeEdges (pure)

const rn = (id, x, y, w, h) => ({ id, x, y, w: w || 60, h: h || 34 });
const re = (source, target, label, rank) => ({
  id: app.edgeId(source, target, label || ''), source, target, rank: !!rank,
  labelW: label ? Array.from(label).length * 6 + 8 : 0, labelH: label ? 20 : 0
});
const outline = n => ({ x1: n.x - n.w / 2 - 1, y1: n.y - n.h / 2 - 1, x2: n.x + n.w / 2 + 1, y2: n.y + n.h / 2 + 1 });
const overlaps = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
const grow = (b, d) => ({ x1: b.x1 - d, y1: b.y1 - d, x2: b.x2 + d, y2: b.y2 + d });
const inside = (p, b) => p.x > b.x1 + 1e-6 && p.x < b.x2 - 1e-6 && p.y > b.y1 + 1e-6 && p.y < b.y2 - 1e-6;
function lineHits(route, b) {
  for (let i = 0; i + 1 < route.points.length; i++) {
    const a = route.points[i], c = route.points[i + 1];
    if (app.segmentHitsBox(a.x, a.y, c.x, c.y, b)) return true;
  }
  return false;
}
// Checks every rule: no line behind another node, labels 4px from nodes
// (14px from their own nodes), labels apart.
function assertClear(nodes, edges, routes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  routes.forEach((r, i) => {
    const e = edges[i];
    assert.strictEqual(r.cost, 0, r.id);
    for (const n of nodes) {
      const own = n.id === e.source || n.id === e.target;
      if (!own) assert.ok(!lineHits(r, outline(n)), r.id + ' line behind ' + n.id);
      if (r.label) assert.ok(!overlaps(r.label, grow(outline(n), own && e.source !== e.target ? 12 : 2)), r.id + ' label on ' + n.id);
    }
    routes.forEach((o, j) => {
      if (j > i && r.label && o.label) assert.ok(!overlaps(r.label, o.label), r.id + ' label on ' + o.id);
    });
    assert.ok(byId.has(e.source));
  });
}

test('T8 fix: routeEdges - a clear edge stays straight and its label sits in the middle with room for the arrow', () => {
  // Two nodes in a row, as far apart as labelGap makes them.
  const sep = app.labelGap([{ data: { source: 'nPerson', target: 'nDog', label: 'owns', text: 'owns', rank: false } }], s => Array.from(s).length * 6);
  const nodes = [rn('nPerson', 0, 0), rn('nDog', 31 + sep + 31, 0)];
  const edges = [re('nPerson', 'nDog', 'owns')];
  const routes = app.routeEdges(nodes, edges);
  assert.strictEqual(routes.length, 1);
  assert.strictEqual(routes[0].loop, false);
  assert.strictEqual(routes[0].style.distance, 0);
  assertClear(nodes, edges, routes);
  // The white label box (2px inside the box used here) is 16px from both nodes.
  const l = routes[0].label;
  assert.ok(Math.abs((l.x1 + 2) - 31 - 16) < 1e-9, 'left gap ' + ((l.x1 + 2) - 31));
  assert.ok(Math.abs((31 + sep) - (l.x2 - 2) - 16) < 1e-9);
  assert.deepStrictEqual(app.routeStyle(routes[0]), { 'curve-style': 'unbundled-bezier', 'control-point-distances': 0, 'control-point-weights': 0.5 });
});

test('T8 fix: routeEdges - an edge past a node in between bends around it (siblings and skip files)', () => {
  // siblings.json: B likes D with C between them, all under Top.
  const nodes = [rn('nTop', 0, -114), rn('nD', -128, 0), rn('nC', 0, 0), rn('nB', 128, 0)];
  const edges = [re('nB', 'nTop', 'is a', true), re('nB', 'nD', 'likes'), re('nC', 'nTop', 'is a', true), re('nD', 'nTop', 'is a', true)];
  const routes = app.routeEdges(nodes, edges);
  assert.deepStrictEqual(routes.map(r => r.id), edges.map(e => e.id), 'routes come back in the order given');
  assert.notStrictEqual(routes[1].style.distance, 0, 'bent');
  assert.ok(routes.filter((r, i) => edges[i].rank).every(r => r.style.distance === 0), 'clear ranking edges stay straight');
  assertClear(nodes, edges, routes);
  // A long label still clears the node in between.
  const long = [re('nB', 'nD', 'is the legal owner of something')];
  const r2 = app.routeEdges(nodes, long);
  assertClear(nodes, long, r2);
  // skip.json: Person owns Cat with Dog between them.
  const n3 = [rn('nAnimal', 0, -114), rn('nAnt', -240, 0), rn('nPerson', -80, 0), rn('nDog', 80, 0), rn('nCat', 240, 0)];
  const e3 = [re('nCat', 'nAnimal', 'is a', true), re('nDog', 'nAnimal', 'is a', true), re('nPerson', 'nAnimal', 'is a', true), re('nPerson', 'nCat', 'owns'), re('nAnt', 'nAnimal', 'is a', true)];
  assertClear(n3, e3, app.routeEdges(n3, e3));
});

test('T8 fix: routeEdges - edges between the same two nodes never share a curve, and their labels stay apart', () => {
  const nodes = [rn('nP', 0, 0), rn('nD', -200, 0), rn('nA', -100, -114)];
  const edges = [re('nP', 'nD', 'owns'), re('nP', 'nD', 'walks'), re('nP', 'nD', ''), re('nD', 'nP', 'likes'), re('nD', 'nP', ''),
    re('nP', 'nA', 'is a', true), re('nD', 'nA', 'is a', true)];
  const routes = app.routeEdges(nodes, edges);
  assertClear(nodes, edges, routes);
  // Bends seen from nP to nD (the bend's side flips with the direction).
  const seen = routes.slice(0, 5).map((r, i) => r.style.distance * (edges[i].source === 'nP' ? 1 : -1));
  assert.strictEqual(new Set(seen.map(d => d + 0)).size, 5, JSON.stringify(seen));
});

test('T8 fix: routeEdges - loops start outside nodes of every size and their labels clear the node', () => {
  const sizes = [[60, 34], [100, 34], [124, 34], [184, 34], [184, 52], [184, 104], [60, 104]];
  sizes.forEach(([w, h]) => {
    const nodes = [rn('nX', 0, 0, w, h)];
    const edges = [re('nX', 'nX', 'knows')];
    const routes = app.routeEdges(nodes, edges);
    const r = routes[0];
    assert.strictEqual(r.loop, true);
    assertClear(nodes, edges, routes);
    const box = outline(nodes[0]);
    for (const p of r.points) assert.ok(!inside(p, box), `${w}x${h}: loop point inside its node`);
    // Cytoscape puts the control points 1.4 x control-point-step-size from the
    // centre; they must be outside the node.
    const st = app.routeStyle(r);
    assert.strictEqual(st['curve-style'], 'bezier');
    assert.strictEqual(st['control-point-step-size'], r.style.distance);
    const reach = 1.4 * r.style.distance;
    const half = Math.abs(r.style.sweep) / 2 * Math.PI / 180;
    const dir = (r.style.direction - 90) * Math.PI / 180;
    for (const a of [dir - half, dir + half]) assert.ok(!inside({ x: reach * Math.cos(a), y: reach * Math.sin(a) }, box), `${w}x${h}: control point inside`);
    assert.match(st['loop-direction'], /^-?\d+deg$/);
    assert.match(st['loop-sweep'], /^-?[\d.]+deg$/);
    assert.strictEqual(typeof st['text-margin-x'], 'number');
    assert.strictEqual(typeof st['text-margin-y'], 'number');
  });
});

test('T8 fix: routeEdges - several loops on one node get their own shape and labels', () => {
  const nodes = [rn('nTop', 0, -114), rn('nX', 0, 0, 184, 70)];
  const edges = [re('nX', 'nTop', 'is a', true), re('nX', 'nX', 'knows'), re('nX', 'nX', 'likes'), re('nX', 'nX', 'a much longer loop label here'), re('nX', 'nX', '')];
  const routes = app.routeEdges(nodes, edges);
  assertClear(nodes, edges, routes);
  const loops = routes.filter(r => r.loop);
  assert.strictEqual(loops.length, 4);
  const keys = loops.map(r => r.style.direction + '_' + r.style.sweep);
  assert.strictEqual(new Set(keys).size, 4, 'Cytoscape would draw loops with the same direction and sweep bigger');
  // No two loops are drawn on top of each other, labelled or not.
  const shapes = loops.map(r => r.style.direction + '_' + r.style.distance);
  assert.strictEqual(new Set(shapes).size, 4, JSON.stringify(shapes));
  // The first loop avoids the side the ranking edge leaves from.
  assert.notStrictEqual(loops[0].style.direction, 0);
});

test('T8 fix: routeEdges is deterministic, ignores unknown ends and copes with empty input', () => {
  const nodes = [rn('nA', 0, 0), rn('nB', 100, 0), rn('nC', 200, 0), rn('nD', 100, -114)];
  const edges = [re('nA', 'nC', 'x'), re('nA', 'nA', 'y'), re('nB', 'nD', 'is a', true), re('nA', 'nGhost', 'z'), re('nC', 'nA', '')];
  const a = app.routeEdges(nodes, edges);
  const b = app.routeEdges(nodes.slice(), edges.slice());
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a.map(r => r.id), [edges[0].id, edges[1].id, edges[2].id, edges[4].id]);
  assert.deepStrictEqual(app.routeEdges([], []), []);
  assert.deepStrictEqual(app.routeEdges(undefined, undefined), []);
});

test('T8 fix: routeEdges - a long ranking edge bends past the node in between', () => {
  // Dog is a Animal and is a Living thing, straight above each other.
  const nodes = [rn('nLiving', 0, -228), rn('nAnimal', 0, -114), rn('nDog', 0, 0)];
  const edges = [re('nAnimal', 'nLiving', 'is a', true), re('nDog', 'nAnimal', 'is a', true), re('nDog', 'nLiving', 'is a', true)];
  const routes = app.routeEdges(nodes, edges);
  assertClear(nodes, edges, routes);
  assert.notStrictEqual(routes[2].style.distance, 0);
});

test('T8 fix: routeEdges with 500 nodes and 1,000 edges is quick', () => {
  const nodes = [];
  const edges = [];
  for (let i = 0; i < 500; i++) {
    const rank = Math.floor(Math.log2(i + 1));
    nodes.push(rn('n' + i, (i - Math.pow(2, rank)) * 110, -rank * 114));
    if (i > 0) edges.push(re('n' + i, 'n' + Math.floor((i - 1) / 2), 'is a', true));
    edges.push(re('n' + i, 'n' + ((i * 7 + 3) % 500), 'related to'));
  }
  // Best of 3, so a pause from other programs on the machine doesn't fail it.
  let ms = Infinity;
  let routes;
  for (let attempt = 0; attempt < 3 && ms >= 1500; attempt++) {
    const t0 = Date.now();
    routes = app.routeEdges(nodes, edges);
    ms = Math.min(ms, Date.now() - t0);
  }
  assert.ok(ms < 1500, ms + 'ms');
  assert.strictEqual(routes.length, edges.length);
});

test('T8 fix: segmentHitsBox', () => {
  const b = { x1: 0, y1: 0, x2: 10, y2: 10 };
  assert.ok(app.segmentHitsBox(-5, 5, 15, 5, b));
  assert.ok(app.segmentHitsBox(2, 2, 3, 3, b), 'inside');
  assert.ok(!app.segmentHitsBox(-5, -5, -1, 20, b));
  assert.ok(!app.segmentHitsBox(-5, 10, 15, 10, b), 'along an edge does not count');
  assert.ok(app.segmentHitsBox(-5, -4, 15, 16, b), 'diagonal');
  assert.ok(!app.segmentHitsBox(11, 0, 20, -9, b));
});

test('T8 fix: edges draw their wrapped label, and loops are drawable before they are routed', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge').style;
  assert.strictEqual(edge['text-overflow-wrap'], undefined, 'Cytoscape would break inside words and emoji');
  const wrapped = app.GRAPH_STYLE.find(s => s.selector === 'edge[text]').style;
  assert.strictEqual(wrapped.label, 'data(text)');
  const loop = app.GRAPH_STYLE.find(s => s.selector === 'edge:loop').style;
  // The widest node is 160 + 24px, plus 1px of border on each side.
  assert.ok(1.4 * loop['control-point-step-size'] > (160 + 24) / 2 + 1);
});

// ---- the page

test('T8 fix page: the layout gets the wider node gap and every edge gets its route', async () => {
  const p = bootPage8();
  const text = fileText([fileNode('Person', [{ to: '#Person', label: 'knows' }, { to: '#Dog', label: 'owns' }, { to: '#Animal', label: 'is a' }]),
    fileNode('Dog', [{ to: '#Animal', label: 'is a' }]), fileNode('Animal')]);
  p.choose(fakeFile('loops.json', text));
  await p.settle();
  const opts = p.log.layouts[0].opts;
  const { nodeSep, stop, ...rest } = opts;
  const shared = Object.assign({}, app.HIERARCHY_LAYOUT);
  delete shared.nodeSep;
  assert.deepStrictEqual(rest, shared, 'otherwise the shared hierarchy settings');
  assert.strictEqual(nodeSep, 4 * 8 + 36, 'the fake measures 8px per character: "owns" is 32px');
  assert.strictEqual(typeof stop, 'function');
  assert.strictEqual(app.HIERARCHY_LAYOUT.nodeSep, 40, 'the shared settings are not changed');
  // Every edge was given a route; the loop a loop shape.
  const ids = p.log.cy.edgeList.map(e => e.data.id);
  assert.deepStrictEqual(Object.keys(p.log.styles).sort(), ids.slice().sort());
  const loopStyle = p.log.styles['e["Person","Person","knows"]'];
  assert.strictEqual(loopStyle['curve-style'], 'bezier');
  assert.ok(loopStyle['control-point-step-size'] * 1.4 > 31);
  assert.strictEqual(p.log.styles['e["Person","Dog","owns"]']['curve-style'], 'unbundled-bezier');
  assert.strictEqual(p.view().msg, 'Opened loops.json: 3 nodes, 4 connections.');
});

// ---- speed with many edges between the same two nodes (4th fix round)

// Cytoscape recalculates every edge between the same two nodes when asked
// for one edge's label size, so asking edge by edge is quadratic.
test('T8 fix4 page: label sizes are never asked of Cytoscape, edge by edge or at all', async () => {
  const p = bootPage8();
  const conns = [{ to: '#B', label: 'is a' }];
  for (let i = 0; i < 50; i++) conns.push({ to: '#A', label: 'loop ' + i }, { to: '#B', label: 'rel ' + i });
  p.choose(fakeFile('many.json', fileText([fileNode('A', conns), fileNode('B')])));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened many.json: 2 nodes, 101 connections.');
  assert.strictEqual(p.log.cy.edgeList.length, 101);
  assert.strictEqual(p.log.boundingBoxCalls, 0);
  assert.strictEqual(Object.keys(p.log.styles).length, 101, 'every edge still gets its route');
});

// Loops get their shapes while outside the graph (else Cytoscape redoes
// every loop on the node each time); the other edges right after they go
// in. All edges end up in the graph in file order.
test('T8 fix4 page: edges are made outside the graph, loops shaped there, then put in in file order', async () => {
  const p = bootPage8();
  const text = fileText([fileNode('Person', [{ to: '#Person', label: 'knows' }, { to: '#Dog', label: 'owns' }, { to: '#Animal', label: 'is a' }]),
    fileNode('Dog', [{ to: '#Animal', label: 'is a' }, { to: '#Dog', label: 'chases' }]), fileNode('Animal')]);
  p.choose(fakeFile('loops.json', text));
  await p.settle();
  const fileOrder = ['e["Person","Person","knows"]', 'e["Person","Dog","owns"]', 'e["Person","Animal","is a"]',
    'e["Dog","Animal","is a"]', 'e["Dog","Dog","chases"]'];
  // Only the ranking edges are in the graph for the layout.
  assert.deepStrictEqual(p.log.layouts[0].ids.filter(id => id[0] === 'e'), ['e["Person","Animal","is a"]', 'e["Dog","Animal","is a"]']);
  assert.strictEqual(JSON.stringify(p.log.collections), JSON.stringify([{ ids: fileOrder, removed: true }]));
  assert.deepStrictEqual(p.log.cy.edgeList.map(e => e.data.id), fileOrder, 'each edge once, in file order');
  const steps = Object.fromEntries(p.log.styleSteps.map(([id, where]) => [id, where]));
  assert.strictEqual(p.log.styleSteps.length, 5, 'one style per edge');
  assert.strictEqual(steps['e["Person","Person","knows"]'], 'removed');
  assert.strictEqual(steps['e["Dog","Dog","chases"]'], 'removed');
  assert.strictEqual(steps['e["Person","Dog","owns"]'], 'in graph');
  assert.strictEqual(steps['e["Person","Animal","is a"]'], 'in graph');
  assert.strictEqual(steps['e["Dog","Animal","is a"]'], 'in graph');
  // Opening the same file again gives the same graph.
  const first = JSON.stringify([p.log.cy.edgeList, p.log.styles]);
  p.choose(fakeFile('other.json', ANIMALS));
  await p.settle();
  p.choose(fakeFile('loops.json', text));
  await p.settle();
  assert.strictEqual(JSON.stringify([p.log.cy.edgeList, p.log.styles]), first);
});

test('T8 fix4 page: if the layout does not call stop at once, every edge is still drawn', async () => {
  const p = bootPage8();
  p.log.noStop = true;
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  assert.strictEqual(p.view().msg, 'Opened animals.json: 4 nodes, 4 connections.');
  assert.strictEqual(p.log.cy.edgeList.length, 4);
  assert.deepStrictEqual(p.log.styles, {}, 'no routes without the layout');
});

// The stylesheet must draw edges between two nodes as routeStyle does, so
// giving an edge its route never changes it from or to 'bezier' (which
// makes Cytoscape redo all the edges between the same two nodes).
test('T8 fix4: the stylesheet draws edges unbundled, as their routes do', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge').style;
  const nodes = [{ id: 'A', x: 0, y: 0, w: 60, h: 34 }, { id: 'B', x: 300, y: 0, w: 60, h: 34 }];
  const routes = app.routeEdges(nodes, [{ id: 'e1', source: 'A', target: 'B', rank: false, labelW: 0, labelH: 0 }]);
  assert.strictEqual(edge['curve-style'], app.routeStyle(routes[0])['curve-style']);
});

// edgeLabelBox gives what Cytoscape's label-only boundingBox gave in Chrome
// for the GRAPH_STYLE edge style: each line's width rounded up, 12px a
// line, plus 2px background padding and Cytoscape's own 2px on every side.
test('T8 fix4: edgeLabelBox matches the edge label style', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge').style;
  const fontSize = edge['font-size'];
  const lineHeight = edge['line-height'];
  const pad = parseFloat(edge['text-background-padding']);
  assert.strictEqual(fontSize, 12);
  assert.strictEqual(lineHeight, 1);
  assert.strictEqual(pad, 2);
  const CY_MARGIN = 2;
  const expected = (lines, widths) => ({
    w: Math.max(...widths.map(Math.ceil)) + 2 * (pad + CY_MARGIN),
    h: lines * fontSize * lineHeight + 2 * (pad + CY_MARGIN)
  });
  // Widths measured in Chrome with the label font, and the boxes Cytoscape gave.
  const chrome = { 'is a': 17.390625, 'owns': 27.5859375, 'this connection label': 111.931640625, 'is long ': 60.5, 'f': 3.755859375 };
  const m = s => chrome[s];
  assert.deepStrictEqual(app.edgeLabelBox('is a', m), { w: 26, h: 20 });
  assert.deepStrictEqual(app.edgeLabelBox('owns', m), { w: 36, h: 20 });
  assert.deepStrictEqual(app.edgeLabelBox('f', m), { w: 12, h: 20 });
  assert.deepStrictEqual(app.edgeLabelBox('this connection label\nis long ', m), { w: 120, h: 32 });
  assert.deepStrictEqual(app.edgeLabelBox('this connection label\nis long ', m), expected(2, [111.931640625, 60.5]));
  // Three lines, as wrapped by docToElements with the 8px-a-character fake.
  const el = app.docToElements({ nodes: [n('A', [{ to: 'A', label: 'a label long enough to need all three lines of it' }])] },
    'is a', measure8, measure8).edges[0];
  const lines = el.data.text.split('\n');
  assert.strictEqual(lines.length, 3);
  assert.deepStrictEqual(app.edgeLabelBox(el.data.text, measure8), expected(3, lines.map(measure8)));
  // No label, no box; a measure that fails counts as 0 wide.
  assert.deepStrictEqual(app.edgeLabelBox('', m), { w: 0, h: 0 });
  assert.deepStrictEqual(app.edgeLabelBox(undefined, m), { w: 0, h: 0 });
  assert.deepStrictEqual(app.edgeLabelBox('x', () => { throw new Error('no canvas'); }), { w: 8, h: 20 });
});

test('T8 fix page: if drawing fails, the previous graph and file stay and the busy state ends', async () => {
  const rejections = [];
  const onRejection = r => rejections.push(r);
  process.on('unhandledRejection', onRejection);
  try {
    // On a fresh page.
    const p = bootPage8();
    p.log.layoutThrows = true;
    p.choose(fakeFile('animals.json', ANIMALS));
    await p.settle();
    assert.strictEqual(p.view().msg, 'Couldn\'t open animals.json. Something went wrong while drawing the graph. The current graph has not changed.');
    assert.strictEqual(p.view().msg, app.drawFailedMessage('animals.json'));
    assert.strictEqual(p.view().msgClass, 'has-message is-error');
    assert.strictEqual(p.view().file, 'ontology.json');
    assert.strictEqual(p.view().status, '0 nodes, 0 connections');
    assert.strictEqual(p.view().title, 'ontology.json \u2013 Ontology graph editor');
    assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
    assert.ok(!p.document.body.classList.set.has('is-opening'));
    // After a good file, with its changes notice showing.
    const q = bootPage8();
    const warnText = fileText([fileNode('A', [], { color: 'red' })]);
    q.choose(fakeFile('warn.json', warnText));
    await q.settle();
    const before = q.view();
    const heading = q.els['open-notice-heading'].textContent;
    q.log.layoutThrows = true;
    q.choose(fakeFile('animals.json', ANIMALS));
    await q.settle();
    const after = q.view();
    // warn.json can't be drawn again either (every layout fails), so the
    // message doesn't say the graph is unchanged (Task 10 fix 2).
    assert.strictEqual(after.msg, app.drawFailedMessage('animals.json', true));
    for (const k of ['file', 'title', 'status', 'noticeHidden', 'graphLabel', 'emptyHidden']) assert.strictEqual(after[k], before[k], k);
    assert.strictEqual(q.els['open-notice-heading'].textContent, heading, 'the notice is left alone');
    // The page is still on the warn.json history, and draws it again once
    // the library works.
    q.log.layoutThrows = false;
    q.choose(fakeFile('animals.json', ANIMALS));
    await q.settle();
    assert.strictEqual(q.view().msg, 'Opened animals.json: 4 nodes, 4 connections.');
    // Anything else that goes wrong while opening still ends the busy state.
    const r = bootPage8();
    r.els['open-notice-list'].appendChild = () => { throw new Error('boom'); };
    r.choose(fakeFile('warn.json', warnText));
    await r.settle();
    assert.strictEqual(r.els['graph-area'].getAttribute('aria-busy'), null);
    assert.strictEqual(r.view().msgClass, 'has-message is-error');
    await new Promise(res => setImmediate(res));
    assert.deepStrictEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('T8 fix page: a refused file or drop leaves a read in progress alone', async () => {
  const cases = [
    ['not .json', p => p.choose(fakeFile('notes.txt', ANIMALS)), app.notJsonMessage('notes.txt')],
    ['too big', p => p.choose(fakeFile('huge.json', '', { size: 11 * 1024 * 1024 })), app.tooBigMessage('huge.json', 11 * 1024 * 1024)],
    ['several files', p => p.dragEvent('drop', [fakeFile('a.json', ANIMALS), fakeFile('b.json', ANIMALS)]), app.severalFilesMessage(2)],
    ['folder', p => {
      const e = p.dragEvent('dragover', [fakeFile('animals', '')]);
      e.type = 'drop';
      e.dataTransfer.items = [{ webkitGetAsEntry: () => ({ isDirectory: true, name: 'animals' }) }];
      for (const fn of p.docListeners.drop) fn(e);
    }, app.folderMessage('animals')]
  ];
  for (const [what, refuse, message] of cases) {
    const p = bootPage8();
    const slow = fakeFile('slow.json', ANIMALS, { defer: true });
    p.choose(slow);
    refuse(p);
    await p.settle();
    assert.strictEqual(p.view().msg, message, what);
    assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), 'true', what + ': still reading slow.json');
    slow.resolve();
    await p.settle();
    assert.strictEqual(p.view().file, 'slow.json', what);
    assert.strictEqual(p.view().msg, 'Opened slow.json: 4 nodes, 4 connections.', what);
    assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null, what);
  }
});

// ================================================================ fix round 2

test('T8 fix 2: loops on one node never share a side and size, however many there are', () => {
  for (const count of [2, 4, 12, 13, 20]) {
    for (const labelled of [true, false]) {
      const nodes = [rn('nTop', 0, -114), rn('nX', 0, 0, 120, 40), rn('nB', 200, 0)];
      const edges = [re('nX', 'nTop', 'is a', true), re('nX', 'nB', 'owns')];
      for (let i = 0; i < count; i++) edges.push(re('nX', 'nX', labelled ? 'loop ' + i : (i === 0 ? '' : ' '.repeat(i))));
      const routes = app.routeEdges(nodes, edges);
      const loops = routes.filter(r => r.loop);
      assert.strictEqual(loops.length, count);
      const shapes = loops.map(r => r.style.direction + '_' + r.style.distance);
      assert.strictEqual(new Set(shapes).size, count, count + ' loops: ' + JSON.stringify(shapes));
      const keys = loops.map(r => r.style.direction + '_' + r.style.sweep);
      assert.strictEqual(new Set(keys).size, count, 'Cytoscape must not resize any of them');
      // No two loops have the same drawn points.
      const drawn = loops.map(r => JSON.stringify(r.points));
      assert.strictEqual(new Set(drawn).size, count);
    }
  }
});

test('T8 fix 2: an unlabelled loop does not take the shape of a labelled one', () => {
  const nodes = [rn('nTop', 0, -114), rn('nX', 0, 0, 184, 70)];
  const edges = [re('nX', 'nTop', 'is a', true), re('nX', 'nX', 'knows'), re('nX', 'nX', '')];
  const [, a, b] = app.routeEdges(nodes, edges);
  assert.ok(a.style.direction !== b.style.direction || a.style.distance !== b.style.distance,
    JSON.stringify([a.style, b.style]));
});

test('T8 fix 2: wrapLabel stays fast with a long run of spaces inside the text', () => {
  const text = 'a' + ' '.repeat(200000) + 'b';
  for (const measure of [measure8, () => 0, undefined]) {
    const t0 = Date.now();
    const lines = app.wrapLabel(text, 160, measure);
    const ms = Date.now() - t0;
    assert.ok(ms < 200, ms + ' ms');
    assert.ok(lines.length >= 1 && lines.length <= 5);
  }
  // Also as a node name and a connection label, through docToElements.
  const doc = { nodes: [{ name: text, description: '', connections: [{ to: text, label: text }] }] };
  const t0 = Date.now();
  const els = app.docToElements(doc, 'is a', measure8, measure8);
  assert.ok(Date.now() - t0 < 400, (Date.now() - t0) + ' ms');
  assert.ok(els.edges[0].data.text.split('\n').length <= 3);
  assert.strictEqual(els.edges[0].data.label, text, 'the stored label is kept as it is');
  assert.strictEqual(app.wrapLabel('ab' + ' '.repeat(100000), 160, measure8).join('|'), 'ab', 'trailing spaces dropped');
});

test('T8 fix 2: connection labels are wrapped at spaces, never inside an emoji, and capped at 3 lines', () => {
  const m6 = s => Array.from(s).length * 6; // 20 code points fit 120px
  const edgeText = label => app.docToElements({ nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label }] }] }, 'is a', measure8, m6).edges[0].data.text;
  // Wrapped at the space, not mid-word.
  assert.strictEqual(edgeText('loop label that is long'), 'loop label that is\nlong');
  assert.strictEqual(edgeText('owns'), 'owns');
  assert.strictEqual(edgeText(''), '');
  // A ZWJ emoji (5 code points, 30px) is never split, even in a long run.
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const lines = edgeText(family.repeat(8)).split('\n');
  for (const line of lines) assert.match(line, new RegExp('^(' + family + ')+$', 'u'), JSON.stringify(line));
  assert.strictEqual(lines.join(''), family.repeat(8));
  // No lone surrogate anywhere.
  assert.doesNotMatch(edgeText(family.repeat(40)), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  // At most 3 lines; a longer label ends in "…" and every line fits.
  const long = edgeText('x'.repeat(300)).split('\n');
  assert.strictEqual(long.length, 3);
  assert.ok(long[2].endsWith('\u2026'));
  for (const line of long) assert.ok(m6(line) <= 120, line);
  const words = edgeText('one two three four five six seven eight nine ten eleven twelve thirteen fourteen').split('\n');
  assert.strictEqual(words.length, 3);
  assert.ok(words[2].endsWith('\u2026'));
  // Without a separate measure, the node measure is used.
  assert.strictEqual(app.docToElements({ nodes: [{ name: 'A', description: '', connections: [{ to: 'A', label: 'x'.repeat(16) }] }] }, 'is a', measure8).edges[0].data.text, 'x'.repeat(15) + '\nx');
});

test('T8 fix 2: the page measures connection labels with the 12px label font', async () => {
  const p = bootPage8();
  p.choose(fakeFile('loops.json', fileText([fileNode('A', [{ to: '#A', label: 'loop label that is long' }])])));
  await p.settle();
  const e = p.log.cy.edgeList[0].data;
  assert.strictEqual(e.label, 'loop label that is long');
  // The fake canvas measures 8px a character: 15 fit in 120px.
  assert.strictEqual(e.text, 'loop label that\nis long');
});

test('T8 fix 2: routeEdges - a long label between parallel edges and a parent still finds room (par5v, longnospace)', () => {
  // Five labelled connections each way between a node and its parent: all
  // labels sit in one row, so the bends go as far as the labels need.
  const nodes = [rn('nA', 0, 0), rn('nB', 0, 116)];
  const edges = [re('nB', 'nA', 'is a', true)];
  for (let i = 0; i < 6; i++) edges.push(re('nA', 'nB', 'labelled ' + i), re('nB', 'nA', 'other ' + i));
  const routes = app.routeEdges(nodes, edges);
  assertClear(nodes, edges, routes);
  const seen = routes.map((r, i) => (edges[i].source === 'nA' ? 1 : -1) * r.style.distance);
  assert.strictEqual(new Set(seen).size, seen.length);
});

test('T8 fix 2: routeEdges on a big graph is quick', () => {
  // 500 nodes in a grid with 1,000 random connections, the slowest kind.
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const nodes = [];
  const edges = [];
  for (let i = 0; i < 500; i++) nodes.push(rn('n' + i, (i % 40) * 160, Math.floor(i / 40) * 116));
  for (let i = 1; i < 500; i++) edges.push(re('n' + i, 'n' + Math.floor(rnd() * i), 'is a', true));
  for (let k = 0; edges.length < 1000; k++) edges.push(re('n' + Math.floor(rnd() * 500), 'n' + Math.floor(rnd() * 500), 'related to ' + k));
  app.routeEdges(nodes, edges); // warm up
  // Then the best of 3, so a pause from other programs on the machine doesn't fail it.
  let ms = Infinity;
  let routes;
  for (let attempt = 0; attempt < 3 && ms >= 1500; attempt++) {
    const t0 = Date.now();
    routes = app.routeEdges(nodes, edges);
    ms = Math.min(ms, Date.now() - t0);
  }
  assert.strictEqual(routes.length, 1000);
  assert.ok(ms < 1500, ms + ' ms');
});

test('T8 fix 2 page: a failure after the new file is open says it is open', async () => {
  const rejections = [];
  const onRejection = r => rejections.push(r);
  process.on('unhandledRejection', onRejection);
  try {
    // Fails after the file is open (while showing the changes notice).
    const p = bootPage8();
    p.els['open-notice-list'].appendChild = () => { throw new Error('boom'); };
    p.choose(fakeFile('warn.json', fileText([fileNode('A', [], { color: 'red' })])));
    await p.settle();
    assert.strictEqual(p.view().msg, 'Opened warn.json, but something went wrong while showing it.');
    assert.strictEqual(p.view().msg, app.shownFailedMessage('warn.json'));
    assert.strictEqual(p.view().msgClass, 'has-message is-error');
    assert.strictEqual(p.view().file, 'warn.json');
    assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
    assert.strictEqual(app.shownFailedMessage('a\u202Eb.json'), 'Opened ab.json, but something went wrong while showing it.');
    // Fails before anything changed (while checking the file).
    const q = bootPage8();
    q.choose(fakeFile('animals.json', ANIMALS));
    await q.settle();
    q.ctx.OntologyModel.parseOntology = () => { throw new Error('boom'); };
    q.choose(fakeFile('other.json', ANIMALS));
    await q.settle();
    assert.strictEqual(q.view().msg, "Couldn't open other.json. Something went wrong while reading it. The current graph has not changed.");
    assert.strictEqual(q.view().msg, app.checkFailedMessage('other.json'));
    assert.strictEqual(q.view().file, 'animals.json');
    assert.strictEqual(q.els['graph-area'].getAttribute('aria-busy'), null);
    await new Promise(res => setImmediate(res));
    assert.deepStrictEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('T8 fix 2 page: an error inside a graph batch still ends the batch', async () => {
  const p = bootPage8();
  let open = 0;
  p.choose(fakeFile('animals.json', ANIMALS));
  await p.settle();
  // Task 9: every redraw uses a new instance, so the next ones are broken.
  const make = p.ctx.cytoscape;
  p.ctx.cytoscape = o => {
    const cy = make(o);
    // Like Cytoscape's batch: the batch only ends if fn returns.
    cy.batch = fn => { open++; fn(); open--; };
    cy.add = () => { throw new Error('boom'); };
    return cy;
  };
  p.choose(fakeFile('other.json', fileText([fileNode('X')])));
  await p.settle();
  assert.strictEqual(open, 0);
  // animals.json can't be drawn again either (Task 10 fix 2).
  assert.strictEqual(p.view().msg, app.drawFailedMessage('other.json', true));
  p.ctx.cytoscape = make;
});

test('T8 fix 3: 1,000 connections between the same two nodes route quickly, and a few still route clear', () => {
  const nodes = [rn('nA', 0, 0), rn('nB', 0, 116)];
  const edges = [re('nB', 'nA', 'is a', true)];
  for (let i = 0; i < 1000; i++) edges.push(re('nA', 'nB', 'rel ' + i));
  const t0 = Date.now();
  const routes = app.routeEdges(nodes, edges);
  const ms = Date.now() - t0;
  assert.strictEqual(routes.length, 1001);
  assert.ok(ms < 1000, ms + ' ms');
  // Bends are capped, so the curves stay a sensible size.
  assert.ok(routes.every(r => Math.abs(r.style.distance) <= 48 * 24), 'a bend past 1,152px');
  // Five labelled each way plus "is a" are all clear (par5v).
  const few = [re('nB', 'nA', 'is a', true)];
  for (const l of ['likes', 'knows', 'owns', 'sees', 'helps']) few.push(re('nA', 'nB', l));
  for (const l of ['fears', 'trusts', 'feeds', 'calls', 'meets']) few.push(re('nB', 'nA', l));
  assertClear(nodes, few, app.routeEdges(nodes, few));
});

test('T8 fix 3: thousands of loops on one node route quickly, never throw, and loops past the cap still draw', () => {
  for (const count of [3000, 10000]) {
    const nodes = [rn('Top', 0, -116), rn('Hub', 0, 0)];
    const edges = [re('Hub', 'Top', 'is a', true)];
    for (let i = 0; i < count; i++) edges.push(Object.assign(re('Hub', 'Hub', i % 3 === 2 ? '' : 'loop ' + i), { id: 'L' + i }));
    const t0 = Date.now();
    const routes = app.routeEdges(nodes, edges);
    const ms = Date.now() - t0;
    assert.strictEqual(routes.length, count + 1);
    if (count === 3000) assert.ok(ms < 1000, ms + ' ms');
    for (const r of routes.filter(x => x.loop)) {
      assert.ok(r.points.length > 0, r.id);
      const s = app.routeStyle(r);
      assert.ok(Number.isFinite(s['control-point-step-size']) && s['control-point-step-size'] > 0, r.id);
      // The sweep stays well under 180 degrees, where a loop can no longer be drawn.
      assert.ok(-r.style.sweep < 100, r.id + ' sweep ' + r.style.sweep);
    }
  }
});

test('T8 fix 3: a loop past a long loop label goes outside it', () => {
  // Like loops9.json: seven loops, one with a long label, at 6px a character.
  const nodes = [rn('Top', 0, -116), rn('Hub', 0, 0)];
  const edges = [re('Hub', 'Top', 'is a', true)];
  for (const l of ['a', 'b', '', 'self reference loop', 'd', 'e', 'f', 'g', 'h']) edges.push(Object.assign(re('Hub', 'Hub', l), { id: 'L' + l }));
  const routes = app.routeEdges(nodes, edges);
  assertClear(nodes, edges, routes);
});

test('T8 fix 3: wrapping text full of zero-width characters is quick and stays capped', () => {
  const measureVisible = s => Array.from(s).filter(c => c !== '\u200B').length * 8;
  for (const [width, lines] of [[160, 5], [120, 3]]) {
    const t0 = Date.now();
    const out = app.wrapLabel('\u200B'.repeat(100000) + 'W'.repeat(30), width, measureVisible, lines);
    const out2 = app.wrapLabel('Dog' + '\u200B'.repeat(100000), width, measureVisible, lines);
    const ms = Date.now() - t0;
    assert.ok(ms < 200, ms + ' ms');
    for (const o of [out, out2]) {
      assert.ok(o.length <= lines);
      assert.ok(o.every(l => measureVisible(l) <= width));
      assert.ok(o[o.length - 1].endsWith('\u2026'), 'cut text ends in …');
    }
    assert.ok(out2[0].startsWith('Dog'));
  }
  // Ordinary long text is unchanged by the cut.
  assert.deepStrictEqual(app.wrapLabel('word '.repeat(100), 160, measure8).length, 5);
});

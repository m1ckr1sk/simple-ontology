'use strict';

// Task 7 independent tester checks: page helpers (statusText,
// countConnections), static checks on index.html / app.js / style.css, and
// app.js run against a tiny fake DOM in a vm to check start-up (D1) and New.
// Run from the repo root with: node --test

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

function n(name, connections) {
  return { name, description: '', connections: connections || [] };
}
function many(count, each) {
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const c = [];
    for (let j = 0; j < (each || 0); j++) c.push({ to: 'N' + ((i + j) % count), label: 'l' + j });
    nodes.push(n('N' + i, c));
  }
  return { nodes };
}

// ================================================================ statusText

test('T7-tester: statusText 0 nodes, 0 connections (plural at zero)', () => {
  assert.strictEqual(app.statusText({ nodes: [] }), '0 nodes, 0 connections');
});

test('T7-tester: statusText 1 node, 0 connections', () => {
  assert.strictEqual(app.statusText({ nodes: [n('A')] }), '1 node, 0 connections');
});

test('T7-tester: statusText 1 node with self-loop is 1 connection', () => {
  assert.strictEqual(app.statusText({ nodes: [n('Person', [{ to: 'Person', label: 'knows' }])] }),
    '1 node, 1 connection');
});

test('T7-tester: statusText 2 nodes, 1 connection (singular connection only)', () => {
  assert.strictEqual(app.statusText({ nodes: [n('A', [{ to: 'B' }]), n('B')] }), '2 nodes, 1 connection');
});

test('T7-tester: statusText 1 node, 2 connections (unlabelled and labelled to same target)', () => {
  const doc = { nodes: [n('A', [{ to: 'A' }, { to: 'A', label: 'x' }])] };
  assert.strictEqual(app.statusText(doc), '1 node, 2 connections');
});

test('T7-tester: statusText counts connections to missing nodes', () => {
  const doc = { nodes: [n('A', [{ to: 'Ghost', label: 'is a' }, { to: '', label: '' }])] };
  assert.strictEqual(app.statusText(doc), '1 node, 2 connections');
});

test('T7-tester: statusText at the spec size target, 500 nodes, 1,000 connections', () => {
  assert.strictEqual(app.statusText(many(500, 2)), '500 nodes, 1,000 connections');
});

test('T7-tester: statusText groups thousands for nodes too, and 999 has no comma', () => {
  assert.strictEqual(app.statusText(many(999, 0)), '999 nodes, 0 connections');
  assert.strictEqual(app.statusText(many(1000, 0)), '1,000 nodes, 0 connections');
  assert.strictEqual(app.statusText(many(1234, 1)), '1,234 nodes, 1,234 connections');
});

test('T7-tester: statusText groups millions', () => {
  const nodes = [n('A', new Array(1234567).fill({ to: 'A' }))];
  assert.strictEqual(app.statusText({ nodes }), '1 node, 1,234,567 connections');
});

test('T7-tester: statusText for a model doc from startHistory/currentDoc (New)', () => {
  const h = Model.startHistory({ nodes: [] }, false);
  assert.strictEqual(app.statusText(Model.currentDoc(h)), '0 nodes, 0 connections');
});

test('T7-tester: statusText for animals.json and for a parsed file with a missing target', () => {
  const r = Model.parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'));
  assert.ok(r.ok);
  assert.strictEqual(app.statusText(r.doc), '4 nodes, 4 connections');
  const ctx = JSON.parse(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'))['@context'];
  const file = JSON.stringify({ '@context': ctx, nodes: [
    { '@id': '#A', name: 'A', description: '', connections: [{ to: '#Missing', label: 'is a' }] }
  ] });
  const r2 = Model.parseOntology(file);
  assert.ok(r2.ok, JSON.stringify(r2.error));
  assert.strictEqual(app.statusText(r2.doc), '1 node, 1 connection');
});

test('T7-tester: statusText does not throw on odd input', () => {
  for (const d of [undefined, null, {}, { nodes: null }, { nodes: 'x' }]) {
    assert.strictEqual(app.statusText(d), '0 nodes, 0 connections', JSON.stringify(d));
  }
  assert.strictEqual(app.statusText({ nodes: [null, { name: 'A' }, { name: 'B', connections: 'x' }] }),
    '3 nodes, 0 connections');
});

test('T7-tester: statusText does not mutate the doc', () => {
  const doc = { nodes: [n('A', [{ to: 'A', label: 'x' }])] };
  const before = JSON.stringify(doc);
  app.statusText(doc);
  app.countConnections(doc);
  assert.strictEqual(JSON.stringify(doc), before);
});

// ================================================================ countConnections

test('T7-tester: countConnections sums across nodes, repeats and loops each count', () => {
  const doc = { nodes: [
    n('A', [{ to: 'B' }, { to: 'B', label: 'x' }, { to: 'A' }]),
    n('B', [{ to: 'A' }]),
    n('C')
  ] };
  assert.strictEqual(app.countConnections(doc), 4);
});

test('T7-tester: countConnections handles missing doc / nodes', () => {
  assert.strictEqual(app.countConnections(undefined), 0);
  assert.strictEqual(app.countConnections({}), 0);
  assert.strictEqual(app.countConnections({ nodes: [{}] }), 0);
});

// ================================================================ static: index.html

function tagWithId(id) {
  const m = HTML.match(new RegExp('<([a-z0-9]+)\\b[^>]*\\bid="' + id + '"[^>]*>', 'i'));
  assert.ok(m, id + ' missing');
  return m;
}
function innerOf(id) {
  const m = tagWithId(id);
  const rest = HTML.slice(m.index + m[0].length);
  const close = rest.indexOf('</' + m[1]);
  return rest.slice(0, close);
}
const strip = s => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

test('T7-tester: html lang and viewport', () => {
  assert.match(HTML, /<html\b[^>]*\blang="en"/);
  assert.match(HTML, /<meta\s+name="viewport"[^>]*width=device-width/);
  assert.match(HTML, /<meta\s+charset="utf-8"/i);
});

test('T7-tester: title is exactly "ontology.json – Ontology graph editor" with en dash', () => {
  const t = HTML.match(/<title>([^<]*)<\/title>/)[1];
  assert.strictEqual(t, 'ontology.json \u2013 Ontology graph editor');
});

test('T7-tester: exactly one h1, hidden, "Ontology graph editor"', () => {
  const h1s = [...HTML.matchAll(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/gi)];
  assert.strictEqual(h1s.length, 1);
  assert.match(h1s[0][1], /visually-hidden/);
  assert.strictEqual(h1s[0][2].trim(), 'Ontology graph editor');
});

// Updated in Task 8: Upload, its hidden file input, and the changes
// notice's Close button and scrollable list (hidden until a file opens).
// Updated in Task 9: Download and the file name box.
test('T7-tester: controls are New, Upload, Download (+ hidden file input), the file name and the notice; New keeps its tooltip and label', () => {
  const focusable = HTML.match(/<(button|input|select|textarea|a\s[^>]*href|summary|details|iframe)\b|tabindex=|contenteditable/gi) || [];
  // Task 10 adds the problems list's heading (tabindex="-1", focused by script only).
  // Task 11 adds the three view buttons under the graph.
  // Task 12 adds the two layout radios and the Rank by select in the toolbar.
  // Task 13 adds the panel's heading (tabindex="-1", focused by script only).
  // Task 14 adds "+ Node" in the toolbar, and in the panel the Name box,
  // Add node and Cancel, and the Description box (the name is no longer a
  // tabindex="-1" text). Task 15 adds "Delete node" in the panel.
  // Task 17 adds "+ Add connection", the connection form's two boxes and
  // five buttons, and tabindex="-1" on the "Connections to" heading.
  assert.deepStrictEqual(focusable.map(s => s.toLowerCase()), ['<button', '<button', '<button', '<input', '<button', '<input', '<input', '<select', '<input', '<button', 'tabindex=', '<button', '<button', '<button', 'tabindex=', '<input', '<button', '<button', '<textarea', '<button', '<input', '<input', '<button', '<button', '<button', '<button', '<button', 'tabindex=', '<button', 'tabindex=']);
  const b = HTML.match(/<button\b([^>]*)>([\s\S]*?)<\/button>/i);
  assert.strictEqual(b[2].trim(), 'New');
  assert.match(b[1], /title="Start a new, empty ontology"/);
  assert.match(b[1], /type="button"/);
  assert.doesNotMatch(b[1], /disabled|hidden|aria-hidden/);
});

test('T7-tester: toolbar has no controls for later tasks (Upload, Download, Node, Undo, Search...)', () => {
  const header = HTML.match(/<header\b[\s\S]*?<\/header>/i)[0];
  // Task 9: Download is now in the toolbar. Task 12: Hierarchy / Network.
  // Task 14: "+ Node".
  for (const w of ['Rearrange', 'Search', 'Undo', 'Redo', 'Fit']) {
    assert.ok(!header.includes(w), 'header mentions ' + w);
  }
});

// Updated in Task 9: the file name is a text input with a hidden label.
test('T7-tester: file name is a text input with a hidden "File name" label', () => {
  const fs1 = innerOf('file-status');
  assert.match(fs1, /^\s*<label for="file-name" class="visually-hidden">File name<\/label><input type="text" id="file-name" value="ontology\.json"[^>]*><span id="unsaved-mark"><\/span>\s*$/); // the mark: Task 16
  assert.strictEqual(tagWithId('file-name')[1].toLowerCase(), 'input');
  assert.doesNotMatch(tagWithId('file-name')[0], /aria-label|maxlength|placeholder|title=/);
});

test('T7-tester: message line is role=status and empty in the HTML', () => {
  assert.match(tagWithId('messages')[0], /role="status"/);
  assert.strictEqual(innerOf('messages'), '');
});

test('T7-tester: status line text and not a live region; nothing else is live', () => {
  assert.strictEqual(strip(innerOf('status-line')), '0 nodes, 0 connections');
  assert.doesNotMatch(tagWithId('status-line')[0], /aria-live|role=|aria-atomic/);
  // Task 13 adds #graph-live (aria-live="polite") for the graph's keyboard focus.
  // Task 14 adds #node-name-error (aria-live="polite") beside the Name box.
  // Task 17 adds the connection form's three errors (aria-live="polite").
  assert.strictEqual((HTML.match(/aria-live=|role="(status|alert|log)"/g) || []).length, 7,
    'only #messages, #graph-live and the field errors should carry role=status / aria-live');
  assert.doesNotMatch(HTML, /role="alert"/);
});

test('T7-tester: graph area shows "No nodes yet", panel has h2 Details and "Nothing selected."', () => {
  // Updated in Task 8: the Upload line. Task 14: the line for starting from scratch.
  assert.strictEqual(strip(innerOf('graph-empty')),
    'No nodes yet Upload a .json file, or drag one onto this page, to open an ontology.' +
    ' To start from scratch, press + Node or double-click here.');
  assert.doesNotMatch(tagWithId('graph-empty')[0], /\bhidden\b/);
  // Task 10 nests the problems section inside the panel.
  const panel = HTML.match(/<section id="panel"[\s\S]*?<\/main>/)[0];
  assert.match(panel, /<h2\b[^>]*>Details<\/h2>/);
  assert.doesNotMatch(panel.match(/<h2\b[^>]*>/)[0], /visually-hidden/, 'Details heading should be visible');
  assert.match(panel, /<p\b[^>]*>Nothing selected\.<\/p>/);
});

test('T7-tester: structure - header, messages, main with graph section then panel section', () => {
  const iHeader = HTML.indexOf('<header');
  const iMsg = HTML.indexOf('id="messages"');
  const iMain = HTML.indexOf('<main');
  const iGraph = HTML.indexOf('id="graph-area"');
  const iPanel = HTML.indexOf('id="panel"');
  assert.ok(iHeader < iMsg && iMsg < iMain && iMain < iGraph && iGraph < iPanel);
  assert.ok(HTML.indexOf('id="status-line"') < iPanel, 'status line sits in the graph area');
  assert.strictEqual((HTML.match(/<main\b/g) || []).length, 1);
});

test('T7-tester: ids are unique', () => {
  const ids = [...HTML.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(new Set(ids).size, ids.length, ids.join(','));
});

// ================================================================ static: no outside requests

test('T7-tester: no outside URLs, web fonts or CDN in html/css/app.js', () => {
  // The one allowed request: the bundled example, by relative name (spec "Files").
  assert.match(APP_SRC, /var EXAMPLE_FILE_NAME = 'aerospacemetal\.json';/);
  const appSrc = APP_SRC.replace('fetch(EXAMPLE_FILE_NAME)', '');
  for (const [name, src] of [['index.html', HTML], ['style.css', CSS], ['app.js', appSrc]]) {
    assert.doesNotMatch(src, /https?:\/\//i, name);
    assert.doesNotMatch(src, /(src|href)="\/\//i, name);
    assert.doesNotMatch(src, /@import|@font-face/i, name);
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, name);
  }
  // every src/href in the html is a local relative file (Task 8: or a
  // script in lib/) or a data: URL
  for (const m of HTML.matchAll(/\b(?:src|href)="([^"]*)"/g)) {
    assert.match(m[1], /^(data:|[a-z0-9_-]+\.(js|css)$|lib\/[a-z0-9_.-]+\.js$)/i, m[1]);
  }
  assert.doesNotMatch(CSS, /url\(/i);
});

test('T7-tester: no ES modules (double-click / file:// support)', () => {
  assert.doesNotMatch(HTML, /type="module"/);
  assert.doesNotMatch(APP_SRC, /^\s*(import|export)\s/m);
  assert.doesNotMatch(APP_SRC, /\bimport\(/);
});

// Updated in Task 9: one keydown listener (Ctrl/Cmd+S).
// Updated in Task 16: confirm() asks before unsaved edits are lost, and
// beforeunload warns on closing (one of each, only there).
test('T7-tester: no alert or prompt box, confirm and beforeunload only for unsaved edits, and only keydown', () => {
  assert.doesNotMatch(APP_SRC, /\balert\s*\(|\bprompt\s*\(/);
  assert.strictEqual((APP_SRC.match(/\bconfirm\s*\(/g) || []).length, 1);
  assert.doesNotMatch(APP_SRC, /addEventListener\(\s*['"]key(up|press)/);
  assert.strictEqual((APP_SRC.match(/addEventListener\(\s*['"]keydown/g) || []).length, 1);
  assert.doesNotMatch(APP_SRC, /onbeforeunload/);
  assert.strictEqual((APP_SRC.match(/beforeunload/g) || []).length, 1);
});

test('T7-tester: app.js shows text only through textContent', () => {
  assert.doesNotMatch(APP_SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test('T7-tester: style.css has the agreed breakpoint, 20rem panel, 44px buttons and a focus ring', () => {
  assert.match(CSS, /@media \(min-width: 48rem\)/);
  assert.match(CSS, /grid-template-columns:\s*minmax\(0, 1fr\) 20rem/);
  assert.match(CSS, /min-height:\s*2\.75rem/);
  assert.match(CSS, /:focus-visible\s*\{[^}]*outline:\s*\d+px solid/);
  assert.doesNotMatch(CSS, /outline:\s*(none|0)\b/);
});

// ================================================================ fake DOM run of app.js

function fakeEl(id) {
  const listeners = {};
  const attrs = {};
  return {
    id, textContent: '', hidden: false, title: '', value: '', files: null,
    parentNode: { title: '' },
    attrs,
    setAttribute(name, v) { attrs[name] = String(v); },
    removeAttribute(name) { delete attrs[name]; },
    getAttribute(name) { return name in attrs ? attrs[name] : null; },
    click() {},
    focus() {},
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type) { for (const fn of listeners[type] || []) fn({ type, preventDefault() {} }); },
    listeners
  };
}

function bootPage() {
  const ids = ['btn-new', 'file-name', 'messages', 'graph-empty', 'status-line', 'graph', 'panel',
    'panel-empty', 'workspace', 'graph-area', 'file-status',
    // Task 8
    'btn-upload', 'file-input', 'open-notice', 'open-notice-heading', 'open-notice-list',
    'open-notice-footer', 'btn-close-notice', 'drop-overlay',
    // Task 9
    'btn-download'];
  const els = {};
  for (const id of ids) els[id] = fakeEl(id);
  // HTML starting text
  els['file-name'].value = 'ontology.json';
  els['status-line'].textContent = '0 nodes, 0 connections';
  const timers = [];
  const docListeners = {};
  const document = {
    title: 'ontology.json \u2013 Ontology graph editor',
    getElementById: id => els[id] || null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const calls = { confirm: 0, alert: 0 };
  const ctx = vm.createContext({
    Intl, console,
    document,
    window: {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].done = true; },
    confirm: () => { calls.confirm++; return true; },
    alert: () => { calls.alert++; }
  });
  ctx.window = ctx;
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });
  function flush() {
    for (const t of timers) if (!t.done) { t.done = true; t.fn(); }
  }
  return { els, document, timers, flush, calls, docListeners, ctx };
}

test('T7-tester: start-up (D1) - empty ontology.json, no message, empty-graph text shown', () => {
  const p = bootPage();
  p.flush();
  assert.strictEqual(p.els['messages'].textContent, '', 'no message at first load');
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
  assert.strictEqual(p.els['graph-empty'].hidden, false);
  assert.strictEqual(p.timers.length, 0, 'no message timer started at load');
});

test('T7-tester: start-up adds no globals besides OntologyModel and registers no keyboard shortcut', () => {
  const p = bootPage();
  const keys = Object.keys(p.ctx).filter(k => !['Intl', 'console', 'document', 'window', 'setTimeout',
    'clearTimeout', 'confirm', 'alert', 'OntologyModel'].includes(k));
  assert.deepStrictEqual(keys, []);
  // Task 8 adds drag-and-drop listeners on document; Task 9 one keydown.
  assert.deepStrictEqual(Object.keys(p.docListeners).filter(t => /^key/i.test(t)), ['keydown']);
  assert.strictEqual(p.docListeners.keydown.length, 1);
});

test('T7-tester: New shows the agreed message, keeps the counts and asks nothing', () => {
  const p = bootPage();
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.els['messages'].textContent, '', 'cleared first');
  p.flush();
  assert.strictEqual(p.els['messages'].textContent, 'Started a new, empty ontology called ontology.json.');
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
  assert.strictEqual(p.els['graph-empty'].hidden, false);
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
  assert.strictEqual(p.calls.confirm, 0);
  assert.strictEqual(p.calls.alert, 0);
});

test('T7-tester: pressing New twice re-announces (message cleared then set again)', () => {
  const p = bootPage();
  p.els['btn-new'].fire('click');
  p.flush();
  const MSG = 'Started a new, empty ontology called ontology.json.';
  assert.strictEqual(p.els['messages'].textContent, MSG);
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.els['messages'].textContent, '', 'second press clears the line first');
  p.flush();
  assert.strictEqual(p.els['messages'].textContent, MSG);
});

test('T7-tester: rapid double press leaves exactly one message (earlier timer cancelled)', () => {
  const p = bootPage();
  p.els['btn-new'].fire('click');
  p.els['btn-new'].fire('click');
  const live = p.timers.filter(t => !t.done);
  assert.strictEqual(live.length, 1);
  p.flush();
  assert.strictEqual(p.els['messages'].textContent, 'Started a new, empty ontology called ontology.json.');
});

test('T7-tester: file-status tooltip carries the full file name (for ellipsis)', () => {
  const p = bootPage();
  assert.strictEqual(p.els['file-status'].title, 'ontology.json');
});

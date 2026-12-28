'use strict';

// Task 10 tester's tests: settle connections to missing nodes. Written from
// SPEC.md (simple-ontology-specification.md, "Checks when a file opens" row 2
// and AC 7) and the Task 10 checks and decisions in TASKS.md. Covers the
// model round trip, the exported page helpers, and app.js run against a
// stand-in DOM: listing, Create, Remove, refused downloads, undo and redo
// keys, focus, and awkward names. Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile } = require('./helpers.js');

const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function node(name, conns, description, extra) {
  return Object.assign({ name, description: description || '', connections: (conns || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) }, extra || {});
}
function text(nodes) { return JSON.stringify(asFile(nodes), null, 2); }
const plain = x => JSON.parse(JSON.stringify(x)); // values from the page's realm

// ================================================================ stand-in DOM
// Same shape as the one in task10.test.js (written again here so this file
// stands alone): only what app.js touches.

function makeDom() {
  const docListeners = {};
  const document = {
    title: '', activeElement: null, documentElement: null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  function el(tag) {
    const listeners = {};
    const attrs = {};
    const e = {
      tagName: tag ? tag.toUpperCase() : '#text', nodeType: tag ? 1 : 3, children: [], parentNode: null,
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, scrollTop: 0, style: {},
      type: '', scrolledIntoView: 0, _text: '',
      get textContent() { return this.nodeType === 3 ? this._text : this.children.map(c => c.textContent).join(''); },
      set textContent(v) { if (this.nodeType === 3) { this._text = String(v); return; } this.children.forEach(c => { c.parentNode = null; }); this.children = []; if (v !== '') this.appendChild(textNode(String(v))); },
      get firstChild() { return this.children[0] || null; },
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
      setAttribute(k, v) { attrs[k] = String(v); },
      removeAttribute(k) { delete attrs[k]; },
      getAttribute(k) { return k in attrs ? attrs[k] : null; },
      focus() { document.activeElement = e; },
      scrollIntoView() { e.scrolledIntoView++; },
      setSelectionRange() {},
      click() {},
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type, ev) { for (const fn of listeners[type] || []) fn(ev || { type, target: e, preventDefault() {} }); },
      attrs, listeners
    };
    Object.defineProperty(e, 'innerHTML', { set() { throw new Error('innerHTML must not be used'); }, get() { return undefined; } });
    return e;
  }
  function textNode(t) { const x = el(null); x._text = t; return x; }
  const body = el('body');
  body.classList = { add() {}, remove() {} };
  document.body = body;
  document.activeElement = body;
  const byId = {};
  document.getElementById = id => byId[id] || null;
  document.createElement = tag => {
    if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: Array.from(String(s)).length * 8 }) }) };
    return el(tag);
  };
  document.createTextNode = t => textNode(t);
  document.createDocumentFragment = () => { const f = el('#fragment'); f.isFragment = true; return f; };
  const ids = ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'download-note', 'file-status', 'file-name', 'messages',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-empty', 'status-line', 'panel', 'problems', 'problems-heading', 'problems-intro', 'problems-list', 'panel-empty',
    'drop-overlay', 'workspace'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul' };
  for (const id of ids) { byId[id] = el(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  for (const id of ['problems-heading', 'problems-intro', 'problems-list']) byId.problems.appendChild(byId[id]);
  byId.panel.appendChild(byId.problems);
  byId.panel.appendChild(byId['panel-empty']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'file-name', 'panel', 'open-notice']) body.appendChild(byId[id]);
  byId['open-notice'].appendChild(byId['btn-close-notice']);
  byId.problems.hidden = true;
  byId['download-note'].hidden = true;
  byId['open-notice'].hidden = true;
  byId['drop-overlay'].hidden = true;
  byId['file-name'].value = 'ontology.json';
  return { document, els: byId, docListeners };
}

function fakeCytoscape(log) {
  return function cytoscape() {
    const inst = { nodes: [], edges: [] };
    log.instances.push(inst);
    const wrap = e => ({ id: () => e.data.id, data: k => e.data[k], position: () => ({ x: 0, y: 0 }) });
    const coll = arr => ({
      arr, length: arr.length,
      union(o) { return coll(arr.concat(o.arr)); }, addClass() { return this; }, removeClass() { return this; },
      map(fn) { return arr.map(e => fn(wrap(e))); },
      remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); },
      layout(o) { return { run() { if (o.stop) o.stop(); if (log.failDraw > 0) { log.failDraw--; throw new Error('injected draw failure'); } } }; }
    });
    const view = { min: 1e-50, max: 1e50 }; // Task 11
    const cy = {
      batch(fn) { fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (e.data.source !== undefined ? inst.edges : inst.nodes).push(e); },
      nodes() { return coll(inst.nodes); },
      getElementById() { return coll([]); }, // Task 17: undoing a Remove selects that connection
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges); },
      collection(defs) {
        return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(d); } };
      },
      on() {}, fit() {}, zoom(z) { return z === undefined ? 1 : cy; }, center() {}, resize() {}, destroy() {},
      // Task 11: the view calls (zoom limits, pan, size) and the label classes.
      minZoom(v) { if (v === undefined) return view.min; view.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return view.max; view.max = v; return cy; },
      pan() { return { x: 0, y: 0 }; }, panBy() {}, viewport() {}, width() { return 800; }, height() { return 600; }
    };
    return cy;
  };
}

function bootPage(options) {
  const opts = options || {};
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const dl = { texts: [], names: [] };
  const log = { instances: [], edits: [] };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol,
    document,
    Blob: class { constructor(parts) { this.parts = parts; dl.texts.push(parts.join('')); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    navigator: { platform: opts.platform || 'Win32' },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.confirm = () => true; // Task 16: OK is pressed when asked about unsaved edits
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  ctx.cytoscape = fakeCytoscape(log);
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  const M = ctx.OntologyModel;
  for (const name of ['startHistory', 'markSaved']) {
    const orig = M[name];
    M[name] = function () { const h = orig.apply(null, arguments); log.current = h; return h; };
  }
  const applyEdit = M.applyEdit;
  M.applyEdit = function (h, edit) {
    log.edits.push({ edit, args: Array.prototype.slice.call(arguments, 2) });
    const r = applyEdit.apply(null, arguments);
    if (r.ok) log.current = r.history;
    return r;
  };
  for (const name of ['undo', 'redo']) {
    const orig = M[name];
    M[name] = function (h) { const r = orig(h); log.current = r.history; return r; };
  }
  const origCreate = document.createElement;
  document.createElement = tag => {
    const e = origCreate(tag);
    if (tag === 'a') e.click = () => { dl.names.push(e.download); };
    return e;
  };
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });

  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      if (due.length === 0) return;
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  async function open(name, body) {
    els['file-input'].files = [{ name, size: Buffer.byteLength(body), text: () => Promise.resolve(body) }];
    els['file-input'].fire('change');
    await settle();
  }
  function key(k, extra) {
    const e = Object.assign({
      type: 'keydown', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  const undo = () => key('z', { ctrlKey: true });
  const redo = () => key('Z', { ctrlKey: true, shiftKey: true });
  function groups() {
    return els['problems-list'].children.map(li => {
      const title = li.children.find(c => c.className === 'problem-title');
      const rows = li.children.find(c => c.className === 'problem-rows');
      const count = li.children.find(c => c.className === 'problem-count');
      const reason = li.children.find(c => c.className === 'problem-reason');
      const buttons = [];
      (function walk(x) { if (x.tagName === 'BUTTON') buttons.push(x); x.children.forEach(walk); })(li);
      return {
        li, title: title.children[0].textContent, create: title.children.find(c => c.tagName === 'BUTTON') || null,
        count: count ? count.textContent : null, reason: reason ? reason.textContent : null, buttons,
        rows: rows.children.map(r => ({ text: r.children[0].textContent, button: r.children.find(c => c.tagName === 'BUTTON') }))
      };
    });
  }
  const msg = () => els.messages.textContent;
  const isError = () => /is-error/.test(els.messages.className);
  const current = () => M.currentDoc(log.current);
  const focus = () => document.activeElement;
  return { els, document, M, log, dl, settle, open, key, undo, redo, groups, msg, isError, current, focus };
}

// Connections of the current doc as [from, to, label] triples.
function triples(doc) {
  const out = [];
  for (const x of doc.nodes) for (const c of x.connections) out.push([x.name, c.to, c.label]);
  return out;
}

// ================================================================ model

test('T10 tester model: a file with connections to missing nodes opens (not refused), and each one is found', () => {
  const r = Model.parseOntology(text([node('Dog', [['Cat', 'chases'], ['Cat'], ['Dog', 'self']]), node('Person', [['Cat', 'feeds'], ['Ghost', '']])]));
  assert.strictEqual(r.ok, true);
  const m = Model.findMissingTargets(r.doc);
  assert.deepStrictEqual(m.map(x => [x.nodeName, x.to, x.label, x.canCreate]),
    [['Dog', 'Cat', 'chases', true], ['Dog', 'Cat', '', true], ['Person', 'Cat', 'feeds', true], ['Person', 'Ghost', '', true]]);
  assert.strictEqual(Model.saveOntology(r.doc).ok, false);
  assert.strictEqual(Model.saveOntology(r.doc).error.code, 'missing-targets');
  assert.strictEqual(Model.saveOntology(r.doc).error.count, 4);
});

test('T10 tester model: Create keeps the missing name exactly (spaces, case, Unicode); the saved file re-opens with no problems and no positions', () => {
  for (const name of [' Cat ', 'cAT', '猫 🐈‍⬛', '<script>alert(1)</script>', 'L'.repeat(3000), 'Ünïcødé']) {
    const doc = Model.parseOntology(text([node('Dog', [[name, 'x'], [name]])])).doc;
    let h = Model.startHistory(doc);
    const c = Model.applyEdit(h, 'createMissingTarget', name);
    assert.strictEqual(c.ok, true, JSON.stringify(name).slice(0, 40));
    const after = Model.currentDoc(c.history);
    assert.strictEqual(after.nodes.at(-1).name, name, 'exact name, not trimmed');
    assert.strictEqual(after.nodes.at(-1).description, '');
    assert.strictEqual(c.info.settled, 2);
    const s = Model.saveOntology(after);
    assert.strictEqual(s.ok, true);
    assert.doesNotMatch(s.text, /"(position|x|y|positions|pinned)"\s*:/);
    const back = Model.parseOntology(s.text);
    assert.strictEqual(back.ok, true);
    assert.strictEqual(back.changed, false);
    assert.deepStrictEqual(Model.findMissingTargets(back.doc), []);
    assert.deepStrictEqual(back.doc, after);
    // one undo step brings the problem back
    assert.strictEqual(Model.findMissingTargets(Model.currentDoc(Model.undo(c.history).history)).length, 2);
  }
});

test('T10 tester model: names that can only be removed - blank, spaces-only, invisible-only, case/space/NFC/ß/bidi clash, self-clash, broken character', () => {
  const doc = Model.parseOntology(text([
    node('Dog', [['', ''], ['   '], ['\u200B'], ['dog', 'self-clash'], ['Dog ', 'trailing'], ['e\u0301'], ['SS'], ['a\u202Eb'], ['CAT']]),
    node('é'), node('ß'), node('ab'), node('cat')
  ])).doc;
  const m = Model.findMissingTargets(doc);
  assert.strictEqual(m.length, 9);
  for (const x of m) {
    assert.strictEqual(x.canCreate, false, JSON.stringify(x.to));
    const r = Model.createMissingTarget(doc, x.to);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.code, 'cannot-create');
    const d = Model.deleteConnection(doc, { from: 'Dog', to: x.to, label: x.label });
    assert.strictEqual(d.ok, true, 'Remove always works');
  }
  const broken = { nodes: [node('Dog', [['x\uD800']])] };
  assert.strictEqual(Model.findMissingTargets(broken)[0].canCreate, false);
});

// ================================================================ helpers

test('T10 tester: groupMissingTargets keeps "Cat", "cat", " Cat " and "Cat\\u200B" apart; canCreate is carried', () => {
  const doc = Model.parseOntology(text([node('A', [['Cat', 'x'], ['cat'], [' Cat '], ['Cat\u200B'], ['Cat', 'y']]), node('B', [['cat', 'z']])])).doc;
  const g = app.groupMissingTargets(Model.findMissingTargets(doc));
  assert.deepStrictEqual(plain(g), [
    { to: 'Cat', canCreate: true, rows: [{ from: 'A', label: 'x' }, { from: 'A', label: 'y' }] },
    { to: 'cat', canCreate: true, rows: [{ from: 'A', label: '' }, { from: 'B', label: 'z' }] },
    { to: ' Cat ', canCreate: true, rows: [{ from: 'A', label: '' }] },
    { to: 'Cat\u200B', canCreate: true, rows: [{ from: 'A', label: '' }] }
  ]);
});

test('T10 tester: text helpers never produce markup and cut long names', () => {
  const s = '<script>alert(1)</script>';
  assert.strictEqual(app.partsText(app.groupTitleParts(s)), 'No node called "' + s + '"');
  assert.strictEqual(app.createLabel(s), 'Create node "' + s + '"');
  assert.strictEqual(app.removeLabel({ from: s, label: s }, s), 'Remove connection from "' + s + '", labelled "' + s + '", to "' + s + '"');
  const long = 'Ä'.repeat(5000);
  assert.strictEqual(app.partsText(app.groupTitleParts(long)), 'No node called "' + 'Ä'.repeat(100) + '\u2026"');
  assert.strictEqual(app.createdMessage(long, 1, 0, [], 'Ctrl').length < 250, true, 'message stays short');
  // spaces round a name are visible inside the quotes
  assert.strictEqual(app.partsText(app.groupTitleParts(' Cat ')), 'No node called " Cat "');
  assert.strictEqual(app.partsText(app.rowParts({ from: 'Dog', label: 'is a' })), 'From "Dog", labelled "is a"');
});

test('T10 tester: undoShortcut - Ctrl+Y and Ctrl+Shift+Y are not taken; Ctrl+Z on a button or the notice list acts', () => {
  const k = extra => Object.assign({ key: 'z', code: 'KeyZ', target: { tagName: 'BODY' } }, extra);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 'y', code: 'KeyY' })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, shiftKey: true })), 'redo', 'shift with lower-case key');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'UL' } })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'H3' } })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, metaKey: true })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ shiftKey: true })), null);
});

// ================================================================ page: check 1 (AC 7)

const CASES_TEXT = text([
  node('Dog', [['Cat', 'chases'], ['Cat', 'sniffs'], ['Cat'], ['cat', 'x'], [' Cat ', ''], ['Dog', 'self'], ['dog', 'self-clash']]),
  node('Person', [['Cat', 'feeds'], ['Ghost']])
]);

test('T10 tester page: AC 7 - opens, lists every connection to a missing name grouped by exact name, labels shown or "no label"', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  // Task 12: no drawn "is a" connection, so it opens in Network.
  assert.match(p.msg(), /^Opened cases\.json: 2 nodes, 9 connections\. Shown as a network, as it has no "is a" connections\. 8 connections go to nodes that are not in the file/);
  assert.strictEqual(p.isError(), false);
  assert.strictEqual(p.els['status-line'].textContent, '2 nodes, 9 connections (8 to missing nodes)');
  assert.strictEqual(p.els.problems.hidden, false);
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (8)');
  const g = p.groups();
  assert.deepStrictEqual(g.map(x => x.title), ['No node called "Cat"', 'No node called "cat"', 'No node called " Cat "', 'No node called "dog"', 'No node called "Ghost"']);
  assert.deepStrictEqual(g.map(x => !!x.create), [true, true, true, false, true]);
  assert.deepStrictEqual(g[0].rows.map(r => r.text), ['From "Dog", labelled "chases"', 'From "Dog", labelled "sniffs"', 'From "Dog", no label', 'From "Person", labelled "feeds"']);
  assert.strictEqual(g[0].count, '4 connections go to it.');
  assert.strictEqual(g[3].reason, 'A node can\'t be called "dog" because there is already a node called "Dog". Remove the connection.');
  // every row has exactly one Remove button, every creatable group exactly one Create
  for (const x of g) {
    assert.strictEqual(x.buttons.length, x.rows.length + (x.create ? 1 : 0));
    for (const r of x.rows) assert.strictEqual(r.button.textContent, 'Remove connection');
  }
  // the self-loop Dog -> Dog is drawn, not listed
  const drawn = p.log.instances.at(-1);
  assert.strictEqual(drawn.nodes.length, 2);
  assert.strictEqual(drawn.edges.length, 1);
  // aria-labels are unique so a screen reader can tell the buttons apart
  const labels = g.flatMap(x => x.buttons.map(b => b.getAttribute('aria-label')));
  assert.strictEqual(new Set(labels).size, labels.length, labels.join(' | '));
});

test('T10 tester page: a file with extra fields, repeats and a missing target opens with the notice AND the list', async () => {
  const p = bootPage();
  const t = text([node('Dog', [['Cat', 'x'], ['Cat', ' x ']], '', { colour: 'red' })]);
  await p.open('a.json', t);
  assert.strictEqual(p.els['open-notice'].hidden, false);
  assert.strictEqual(p.els.problems.hidden, false);
  assert.deepStrictEqual(p.groups()[0].rows.map(r => r.text), ['From "Dog", labelled "x"'], 'the repeat is removed, one row');
});

test('T10 tester page: an invalid file does not replace the list or the history of the file already open (AC 8)', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  p.groups()[4].rows[0].button.fire('click'); // remove Person -> Ghost
  await p.settle();
  const before = p.groups().map(x => x.title);
  await p.open('bad.json', '{ "nodes": [ ');
  assert.strictEqual(p.isError(), true);
  assert.deepStrictEqual(p.groups().map(x => x.title), before);
  p.undo();
  await p.settle();
  assert.match(p.msg(), /^Undid removing the connection from "Person" to "Ghost"\./);
  assert.strictEqual(p.groups().length, 5);
});

test('T10 tester page: names with <script>, bidi controls, control characters and 5000 characters show as plain, cut text', async () => {
  const p = bootPage();
  const long = 'Z'.repeat(5000);
  await p.open('a.json', text([node('<script>alert(1)</script>', [['<script>x</script>', '<b>'], ['a\u202Eb\u2066c'], [long], ['tab\there']])]));
  const g = p.groups();
  assert.strictEqual(g[0].title, 'No node called "<script>x</script>"');
  assert.strictEqual(g[0].rows[0].text, 'From "<script>alert(1)</script>", labelled "<b>"');
  assert.strictEqual(g[1].title, 'No node called "abc"');
  assert.strictEqual(g[2].title, 'No node called "' + 'Z'.repeat(100) + '\u2026"');
  assert.strictEqual(g[2].create.getAttribute('aria-label'), 'Create node "' + 'Z'.repeat(100) + '\u2026"');
  assert.strictEqual(g[3].title, 'No node called "tab\uFFFDhere"');
  // Creating the long one creates the full name
  g[2].create.fire('click');
  await p.settle();
  assert.strictEqual(p.current().nodes.at(-1).name, long);
  assert.strictEqual(p.msg(), 'Created node "' + 'Z'.repeat(40) + '\u2026". 1 connection now goes to it. 3 connections still go to missing nodes. Ctrl+Z undoes this.');
});

test('T10 tester page: Unicode names - creatable ones create exactly; NFC and ß clashes are remove-only with a reason', async () => {
  const p = bootPage();
  await p.open('u.json', text([node('é', [['e\u0301'], ['猫 🐈‍⬛', 'likes'], ['SS']]), node('ß')]));
  const g = p.groups();
  assert.deepStrictEqual(g.map(x => [x.title, !!x.create]), [['No node called "e\u0301"', false], ['No node called "猫 🐈‍⬛"', true], ['No node called "SS"', false]]);
  assert.strictEqual(g[2].reason, 'A node can\'t be called "SS" because there is already a node called "ß". Remove the connection.');
  g[1].create.fire('click');
  await p.settle();
  assert.strictEqual(p.current().nodes.at(-1).name, '猫 🐈‍⬛');
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (2)');
});

// ================================================================ page: checks 2 and 3

test('T10 tester page: Create "Cat" makes "cat" and " Cat " remove-only and says so; undo and redo flip them back and forth', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  const g = p.groups();
  g[0].create.focus();
  g[0].create.fire('click');
  assert.deepStrictEqual(plain(p.log.edits), [{ edit: 'createMissingTarget', args: ['Cat'] }]);
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "Cat". 4 connections now go to it. 2 other missing names can now only be removed, as they clash with "Cat". 4 connections still go to missing nodes. Ctrl+Z undoes this.');
  let a = p.groups();
  assert.deepStrictEqual(a.map(x => [x.title, !!x.create]), [['No node called "cat"', false], ['No node called " Cat "', false], ['No node called "dog"', false], ['No node called "Ghost"', true]]);
  assert.strictEqual(a[0].reason, 'A node can\'t be called "cat" because there is already a node called "Cat". Remove the connection.');
  assert.strictEqual(a[1].reason, 'A node can\'t be called " Cat " because there is already a node called "Cat". Remove the connection.');
  assert.strictEqual(p.focus(), a[0].rows[0].button, 'focus on the next group\'s first button, now a Remove');
  // one undo step
  p.undo();
  await p.settle();
  assert.strictEqual(p.current().nodes.length, 2);
  assert.strictEqual(p.msg(), 'Undid creating node "Cat". 8 connections still go to missing nodes.');
  assert.deepStrictEqual(p.groups().map(x => !!x.create), [true, true, true, false, true]);
  assert.strictEqual(p.focus(), p.groups()[0].create);
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid creating node "Cat". 4 connections still go to missing nodes.');
  assert.deepStrictEqual(p.groups().map(x => !!x.create), [false, false, false, true]);
});

test('T10 tester page: Create "Cat" when only "cat" also missing - the single-name sentence', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['cat'], ['Cat']])]));
  p.groups()[1].create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "Cat". 1 connection now goes to it. "cat" can now only be removed, as a node called "Cat" exists. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  // Create on the last group: focus goes to the previous group's first button
  assert.strictEqual(p.focus(), p.groups()[0].rows[0].button);
});

test('T10 tester page: Remove takes out exactly that connection (same source, same target, other labels kept) in one undo step', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  const before = triples(p.current());
  const b = p.groups()[0].rows[1].button; // Dog -sniffs-> Cat
  b.focus();
  b.fire('click');
  assert.deepStrictEqual(plain(p.log.edits), [{ edit: 'deleteConnection', args: [{ from: 'Dog', to: 'Cat', label: 'sniffs' }] }]);
  await p.settle();
  assert.deepStrictEqual(triples(p.current()), before.filter(t => !(t[0] === 'Dog' && t[1] === 'Cat' && t[2] === 'sniffs')));
  assert.strictEqual(p.msg(), 'Removed the connection from "Dog" to "Cat". 7 connections still go to missing nodes. Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.groups()[0].rows.map(r => r.text), ['From "Dog", labelled "chases"', 'From "Dog", no label', 'From "Person", labelled "feeds"']);
  assert.strictEqual(p.focus(), p.groups()[0].rows[1].button, 'focus on the Remove now in the same row');
  // the no-label one
  p.groups()[0].rows[1].button.fire('click');
  await p.settle();
  assert.deepStrictEqual(p.groups()[0].rows.map(r => r.text), ['From "Dog", labelled "chases"', 'From "Person", labelled "feeds"']);
  // two undos restore both, in their original places
  p.undo(); p.undo();
  await p.settle();
  assert.deepStrictEqual(triples(p.current()), before);
  assert.deepStrictEqual(p.groups()[0].rows.map(r => r.text), ['From "Dog", labelled "chases"', 'From "Dog", labelled "sniffs"', 'From "Dog", no label', 'From "Person", labelled "feeds"']);
  p.redo(); p.redo();
  await p.settle();
  assert.strictEqual(triples(p.current()).length, before.length - 2);
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to redo.');
});

test('T10 tester page: Remove on a remove-only name (self-clash "dog" from Dog), then the last row of a group', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  const g = p.groups();
  g[3].rows[0].button.focus();
  g[3].rows[0].button.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Removed the connection from "Dog" to "dog". 7 connections still go to missing nodes. Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.groups().map(x => x.title).includes('No node called "dog"'), false);
  assert.strictEqual(p.focus(), p.groups()[3].create, 'focus on the next group (Ghost)');
});

// ================================================================ page: checks 4, 5, 6

test('T10 tester page: Download and Ctrl+S refused while listed (focus to heading), allowed after; the download re-opens with no problems', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.names.length, 0);
  assert.strictEqual(p.isError(), true);
  assert.strictEqual(p.msg(), 'Couldn\'t download cases.json: 8 connections go to nodes that are not in the file. Create those nodes or remove those connections in "Connections to missing nodes".');
  assert.strictEqual(p.focus(), p.els['problems-heading']);
  // Ctrl+S from inside the list and from the file name box
  p.groups()[0].create.focus();
  const e1 = p.key('s', { ctrlKey: true });
  assert.strictEqual(e1.defaultPrevented, true);
  assert.strictEqual(p.focus(), p.els['problems-heading']);
  p.els['file-name'].focus();
  const e2 = p.key('s', { ctrlKey: true });
  assert.strictEqual(e2.defaultPrevented, true);
  assert.strictEqual(p.dl.names.length, 0);
  // settle everything: Create Cat, then remove cat, " Cat ", dog, create Ghost
  p.groups()[0].create.fire('click');
  while (p.groups().length) {
    const x = p.groups()[0];
    (x.create || x.rows[0].button).fire('click');
  }
  await p.settle();
  assert.strictEqual(p.els.problems.hidden, true);
  assert.strictEqual(p.focus(), p.els['btn-download']);
  assert.match(p.msg(), /Every connection now goes to a node in the file, so you can download it\. Ctrl\+Z undoes this\.$/);
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 6 connections');
  assert.strictEqual(p.els['btn-download'].getAttribute('aria-describedby'), null);
  p.key('s', { ctrlKey: true });
  assert.deepStrictEqual(p.dl.names, ['cases.json']);
  const saved = p.dl.texts.at(-1);
  assert.doesNotMatch(saved, /"(position|positions|x|y)"\s*:/);
  // re-open the download
  await p.open('cases.json', saved);
  assert.strictEqual(p.msg(), 'Opened cases.json: 4 nodes, 6 connections. Shown as a network, as it has no "is a" connections.'); // Task 12: opens in Network
  assert.strictEqual(p.els.problems.hidden, true);
  const back = Model.parseOntology(saved);
  assert.strictEqual(back.changed, false);
  assert.deepStrictEqual(Model.findMissingTargets(back.doc), []);
});

test('T10 tester page: held Ctrl+S while refused downloads nothing and keeps one refusal; held Ctrl+Z undoes once', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['Cat'], ['Ghost']])]));
  p.key('s', { ctrlKey: true });
  const r = p.key('s', { ctrlKey: true, repeat: true });
  assert.strictEqual(r.defaultPrevented, true);
  assert.strictEqual(p.dl.names.length, 0);
  p.groups()[0].create.fire('click');
  p.groups()[0].create.fire('click');
  assert.strictEqual(p.log.current.at, 2);
  p.document.activeElement = p.document.body;
  p.undo();
  for (let i = 0; i < 5; i++) p.key('z', { ctrlKey: true, repeat: true });
  assert.strictEqual(p.log.current.at, 1);
});

test('T10 tester page: D6 - after a download, undo lists the problem again, marks unsaved and blocks saving; redo allows it again', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['Cat', 'chases']])]));
  p.groups()[0].rows[0].button.fire('click');
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.dl.names.length, 1);
  assert.strictEqual(p.M.isUnsaved(p.log.current), false);
  p.document.activeElement = p.document.body; // focus nowhere
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Dog" to "Cat". 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.');
  assert.strictEqual(p.M.isUnsaved(p.log.current), true);
  assert.strictEqual(p.els.problems.hidden, false);
  assert.strictEqual(p.focus(), p.groups()[0].create, 'focus was nowhere, so it goes to the group that came back');
  assert.strictEqual(p.els['status-line'].textContent, '1 node, 1 connection (1 to a missing node)');
  p.key('s', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.dl.names.length, 1, 'blocked');
  assert.match(p.msg(), /^Couldn't download a\.json: 1 connection goes to a node/);
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid removing the connection from "Dog" to "Cat". Every connection now goes to a node in the file, so you can download it.');
  assert.strictEqual(p.M.isUnsaved(p.log.current), false, 'back at the downloaded state');
  p.key('s', { ctrlKey: true });
  assert.strictEqual(p.dl.names.length, 2);
});

test('T10 tester page: focus when undo/redo removes the focused button - heading if problems remain, Download if none', async () => {
  const p = bootPage();
  await p.open('cases.json', CASES_TEXT);
  // Remove Person -> Ghost (last group), focus goes to the previous group
  const ghost = p.groups()[4].rows[0].button;
  ghost.focus();
  ghost.fire('click');
  await p.settle();
  // Undo: Ghost comes back, focus (in the list) goes to it
  p.undo();
  await p.settle();
  assert.strictEqual(p.focus(), p.groups()[4].create);
  // Redo removes Ghost's group with focus in it: focus to the heading
  p.redo();
  await p.settle();
  assert.strictEqual(p.focus(), p.els['problems-heading']);

  const q = bootPage();
  await q.open('a.json', text([node('Dog', [['Cat']])]));
  q.groups()[0].create.fire('click');
  assert.strictEqual(q.focus(), q.els['btn-download']);
  q.undo();
  await q.settle();
  // focus was on Download (outside the list): it stays there
  assert.strictEqual(q.focus(), q.els['btn-download']);
  q.groups()[0].create.focus();
  q.redo();
  await q.settle();
  assert.strictEqual(q.focus(), q.els['btn-download'], 'nothing left: focus to Download');
});

test('T10 tester page: the undo keys are left alone in the file name box (Ctrl+Z, Ctrl+Shift+Z), with Alt, and while composing', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['Cat']])]));
  p.groups()[0].create.fire('click');
  const at = p.log.current.at;
  p.els['file-name'].focus();
  for (const ex of [{ ctrlKey: true }, { ctrlKey: true, shiftKey: true, key: 'Z' }, { metaKey: true }]) {
    const e = p.key(ex.key || 'z', ex);
    assert.strictEqual(e.defaultPrevented, false, JSON.stringify(ex));
  }
  assert.strictEqual(p.log.current.at, at);
  p.document.activeElement = p.document.body;
  assert.strictEqual(p.key('z', { ctrlKey: true, altKey: true }).defaultPrevented, false);
  assert.strictEqual(p.key('z', { ctrlKey: true, keyCode: 229 }).defaultPrevented, false);
  assert.strictEqual(p.log.current.at, at);
  // and on a Mac, Cmd+Z works and messages say Cmd
  const m = bootPage({ platform: 'MacIntel' });
  await m.open('a.json', text([node('Dog', [['Cat']])]));
  m.groups()[0].rows[0].button.fire('click');
  await m.settle();
  assert.match(m.msg(), /Cmd\+Z undoes this\.$/);
  m.key('z', { metaKey: true });
  await m.settle();
  assert.match(m.msg(), /^Undid removing/);
});

test('T10 tester page: opening another file or New starts a fresh history - Ctrl+Z says "Nothing to undo." and changes nothing', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['Cat']])]));
  p.groups()[0].create.fire('click');
  await p.open('animals.json', ANIMALS);
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  assert.strictEqual(p.current().nodes.length, 4);
  assert.strictEqual(p.els.problems.hidden, true);
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to redo.');

  await p.open('a.json', text([node('Dog', [['Cat']])]));
  p.groups()[0].rows[0].button.fire('click');
  p.els['btn-new'].fire('click');
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  assert.strictEqual(p.current().nodes.length, 0);
});

test('T10 tester page: a new edit after undo drops the redo step', async () => {
  const p = bootPage();
  await p.open('a.json', text([node('Dog', [['Cat'], ['Ghost']])]));
  p.groups()[0].create.fire('click'); // Cat
  p.undo();
  p.groups()[1].rows[0].button.fire('click'); // remove Ghost
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to redo.');
  assert.deepStrictEqual(p.groups().map(x => x.title), ['No node called "Cat"']);
});

test('T10 tester page: 300 missing names - every fix keeps the list right and stays quick', async () => {
  const p = bootPage();
  const conns = [];
  for (let i = 0; i < 300; i++) conns.push(['Missing ' + i, i % 2 ? 'l' + i : undefined]);
  for (let i = 0; i < 50; i++) conns.push(['dog' + (i ? i : ''), 'clash']); // "dog" clashes with Dog
  await p.open('big.json', text([node('Dog', conns)]));
  assert.strictEqual(p.groups().length, 350);
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (350)');
  let worst = 0;
  for (let i = 0; i < 20; i++) {
    const t0 = process.hrtime.bigint();
    const x = p.groups()[0];
    (x.create || x.rows[0].button).fire('click');
    worst = Math.max(worst, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  assert.strictEqual(p.groups().length, 330);
  assert.ok(worst < 500, 'worst fix took ' + worst.toFixed(1) + ' ms');
});

// ================================================================ re-test after fix round 1

test('T10 tester retest: shortcut keys - letter typed counts; key position only for one non-Latin letter', () => {
  const save = (key, code, extra) => app.isSaveShortcut(Object.assign({ ctrlKey: true, key, code }, extra || {}));
  const undo = (key, code, extra) => app.undoShortcut(Object.assign({ ctrlKey: true, key, code, target: { tagName: 'BUTTON' } }, extra || {}));
  // Dvorak: the S and Z positions type ";"/"o" and "/"; the letters are elsewhere
  assert.strictEqual(save(';', 'KeyS'), false, 'Dvorak Ctrl+; in the S position');
  assert.strictEqual(save('o', 'KeyS'), false);
  assert.strictEqual(save('s', 'Semicolon'), true, 'Dvorak S key');
  assert.strictEqual(undo(';', 'KeyZ'), null, 'Dvorak Ctrl+; in the Z position');
  assert.strictEqual(undo('/', 'KeyZ'), null);
  assert.strictEqual(undo('z', 'Slash'), 'undo', 'Dvorak Z key');
  assert.strictEqual(undo('Z', 'Slash', { shiftKey: true }), 'redo');
  // German QWERTZ: the Z position types y, and z is at KeyY
  assert.strictEqual(undo('y', 'KeyZ'), null);
  assert.strictEqual(undo('z', 'KeyY'), 'undo');
  // Unidentified / empty / odd keys never count
  for (const k of ['Unidentified', '', 'Dead', 'Process', 'zz', '1', 'Ж1', undefined, null]) {
    assert.strictEqual(save(k, 'KeyS'), false, 'save ' + JSON.stringify(k));
    assert.strictEqual(undo(k, 'KeyZ'), null, 'undo ' + JSON.stringify(k));
  }
  // one non-Latin letter in the right position counts
  assert.strictEqual(save('ы', 'KeyS'), true, 'Russian');
  assert.strictEqual(undo('я', 'KeyZ'), 'undo', 'Russian');
  assert.strictEqual(undo('Я', 'KeyZ', { shiftKey: true }), 'redo');
  assert.strictEqual(undo('ζ', 'KeyZ'), 'undo', 'Greek');
  assert.strictEqual(save('σ', 'KeyS'), true, 'Greek');
  // ... but not in another position
  assert.strictEqual(save('ы', 'KeyA'), false);
  assert.strictEqual(undo('я', 'KeyX'), null);
  // a non-Latin letter in the S position is not undo, and vice versa
  assert.strictEqual(undo('ы', 'KeyS'), null);
  assert.strictEqual(save('я', 'KeyZ'), false);
  // modifiers
  assert.strictEqual(save('s', 'KeyS', { altKey: true }), false, 'AltGr');
  assert.strictEqual(save('s', 'KeyS', { shiftKey: true }), false);
  assert.strictEqual(save('ы', 'KeyS', { isComposing: true }), false);
  assert.strictEqual(undo('я', 'KeyZ', { keyCode: 229 }), null);
  assert.strictEqual(undo('я', 'KeyZ', { target: { tagName: 'INPUT' } }), null);
  assert.strictEqual(app.isSaveShortcut({ metaKey: true, key: 'ы', code: 'KeyS' }), true, 'Cmd on a Mac');
  assert.strictEqual(app.isSaveShortcut({ key: 'ы', code: 'KeyS' }), false, 'no modifier');
});

test('T10 tester retest 2: accented and other Latin letters in the S/Z position never count; non-Latin still do', () => {
  const save = (key, code, extra) => app.isSaveShortcut(Object.assign({ ctrlKey: true, key, code }, extra || {}));
  const undo = (key, code, extra) => app.undoShortcut(Object.assign({ ctrlKey: true, key, code, target: { tagName: 'BUTTON' } }, extra || {}));
  // Composed accented Latin (lower and upper), Latin Extended, IPA, fullwidth Latin,
  // long s (U+017F), capital sharp s (U+1E9E), ordinal indicator (Latin script, Lo)
  const latin = ['\u00e9', '\u00c9', '\u015b', '\u015a', '\u017a', '\u0179', '\u017c', '\u017e', '\u017d',
    '\u0161', '\u0160', '\u0219', '\u0218', '\u00e0', '\u00fc', '\u00dc', '\u0131', '\u0130',
    '\u1e9e', '\u017f', '\uff53', '\uff5a', '\uff33', '\uff3a', '\u00aa', '\u0292', '\u1e93'];
  for (const k of latin) {
    const id = 'U+' + k.codePointAt(0).toString(16).toUpperCase();
    assert.strictEqual(save(k, 'KeyS'), false, 'save ' + id);
    assert.strictEqual(undo(k, 'KeyZ'), null, 'undo ' + id);
    assert.strictEqual(undo(k, 'KeyZ', { shiftKey: true }), null, 'redo ' + id);
    assert.strictEqual(undo(k, 'KeyZ', { metaKey: true, ctrlKey: false }), null, 'Cmd undo ' + id);
  }
  // Decomposed accented letters are two code points: never one letter
  assert.strictEqual(undo('z\u0301', 'KeyZ'), null);
  assert.strictEqual(save('s\u030c', 'KeyS'), false);
  // Plain s / z still count in any case and any position
  assert.strictEqual(save('S', 'KeyS'), true);
  assert.strictEqual(undo('Z', 'KeyZ', { shiftKey: true }), 'redo');
  assert.strictEqual(undo('z', 'KeyQ'), 'undo');
  // Non-Latin single letters in the right position still count (Cyrillic incl. Serbian/Ukrainian, Greek uppercase for Shift)
  for (const k of ['\u044f', '\u0417', '\u0455', '\u0437', '\u0396', '\u03b6']) {
    const id = 'U+' + k.codePointAt(0).toString(16).toUpperCase();
    assert.strictEqual(undo(k, 'KeyZ'), 'undo', 'undo ' + id);
    assert.strictEqual(undo(k, 'KeyZ', { shiftKey: true }), 'redo', 'redo ' + id);
    assert.strictEqual(save(k, 'KeyS'), true, 'save ' + id);
  }
  // AltGr (Ctrl+Alt) never counts, even for plain letters or non-Latin ones
  assert.strictEqual(save('\u015b', 'KeyS', { altKey: true }), false, 'Polish AltGr+S');
  assert.strictEqual(undo('\u017c', 'KeyZ', { altKey: true }), null, 'Polish AltGr+Z');
  assert.strictEqual(undo('\u044f', 'KeyZ', { altKey: true }), null);
});

test('T10 tester retest: clash wording - "differs only in invisible characters or accent encoding" only when the names look the same', () => {
  const r = (name, otherName) => app.partsText(app.cannotCreateParts({ code: 'cannot-create', reason: 'duplicate', name, otherName }));
  const same = (a, b) => 'A node can\'t be called "' + a + '" because there is already a node called "' + b + '" that differs only in invisible characters or accent encoding. Remove the connection.';
  const plainR = (a, b) => 'A node can\'t be called "' + a + '" because there is already a node called "' + b + '". Remove the connection.';
  assert.strictEqual(r('e\u0301', '\u00e9'), same('e\u0301', '\u00e9'), 'NFD vs NFC');
  assert.strictEqual(r('\u00e9', 'e\u0301'), same('\u00e9', 'e\u0301'), 'NFC vs NFD');
  assert.strictEqual(r('Bob\u200B', 'Bob'), same('Bob\u200B', 'Bob'), 'zero-width space');
  assert.strictEqual(r('Bo\u00ADb', 'Bob'), same('Bo\u00ADb', 'Bob'), 'soft hyphen');
  assert.strictEqual(r('dog', 'Dog'), plainR('dog', 'Dog'), 'case only');
  assert.strictEqual(r('E\u0301', '\u00e9'), plainR('E\u0301', '\u00e9'), 'case and accent encoding: not the same');
  assert.strictEqual(r(' Cat ', 'Cat'), plainR(' Cat ', 'Cat'), 'spaces show inside the quotes');
  assert.strictEqual(r('SS', '\u00df'), plainR('SS', '\u00df'));
  // never markup, long names cut in the reason too
  const long = '<script>' + 'x'.repeat(500);
  const t = r(long + '\u200B', long);
  assert.ok(t.length < 400, 'reason is short: ' + t.length);
  assert.match(t, /^A node can't be called "<script>x+…" because/);
});

test('T10 tester retest: the page shows the new wording for an NFC pair and a zero-width pair; an ordinary name stays creatable', async () => {
  const p = bootPage();
  await p.open('nfc.json', text([node('\u00e9'), node('Bob', [['e\u0301', 'nfd'], ['Bob\u200B', 'zw'], ['Ann', 'ok']])]));
  const g = p.groups();
  const by = t => g.find(x => x.title === 'No node called "' + t + '"');
  assert.strictEqual(by('e\u0301').create, null);
  assert.strictEqual(by('e\u0301').reason, 'A node can\'t be called "e\u0301" because there is already a node called "\u00e9" that differs only in invisible characters or accent encoding. Remove the connection.');
  assert.strictEqual(by('Bob\u200B').reason, 'A node can\'t be called "Bob\u200B" because there is already a node called "Bob" that differs only in invisible characters or accent encoding. Remove the connection.');
  assert.ok(by('Ann').create);
  assert.strictEqual(by('Ann').reason, null);
});

test('T10 tester retest: quoteName cuts at 40 characters (grapheme clusters), drops bidi controls, keeps markup as text', () => {
  assert.strictEqual(app.quoteName('a'.repeat(40)), '"' + 'a'.repeat(40) + '"');
  assert.strictEqual(app.quoteName('a'.repeat(41)), '"' + 'a'.repeat(40) + '\u2026"');
  const cat = '🐈‍⬛';
  assert.strictEqual(app.quoteName(cat.repeat(40)), '"' + cat.repeat(40) + '"', '40 emoji sequences are 40 characters');
  assert.strictEqual(app.quoteName(cat.repeat(41)), '"' + cat.repeat(40) + '\u2026"', 'never cut inside an emoji sequence');
  assert.strictEqual(app.quoteName('e\u0301'.repeat(41)), '"' + 'e\u0301'.repeat(40) + '\u2026"', 'never cut between letter and accent');
  assert.strictEqual(app.quoteName('a\u202Eb\u2066c'), '"abc"');
  assert.strictEqual(app.quoteName('<script>alert(1)</script>'), '"<script>alert(1)</script>"');
  assert.strictEqual(app.quoteName(''), '""');
  assert.strictEqual(app.quoteName(' Cat '), '" Cat "');
  // messages use it
  assert.ok(app.createdMessage('Q'.repeat(3000), 1, 0, [], 'Ctrl').includes('"' + 'Q'.repeat(40) + '\u2026"'));
  assert.ok(app.removedMessage('F'.repeat(100), 'T'.repeat(100), 0, 'Ctrl').includes('"' + 'F'.repeat(40) + '\u2026"'));
});

test('T10 tester retest: undo/redo keys while a file is opening do nothing; after a failed open they act on the old file again', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  p.groups()[0].create.fire('click'); // Create "Cat"
  await p.settle();
  assert.match(p.msg(), /^Created node "Cat"/);
  let release;
  p.els['file-input'].files = [{ name: 'bad.json', size: 10, text: () => new Promise(r => { release = r; }) }];
  p.els['file-input'].fire('change');
  const opening = p.msg();
  assert.match(opening, /^Opening bad\.json/);
  const doc = JSON.stringify(p.current());
  for (const e of [p.undo(), p.redo(), p.key('я', { ctrlKey: true, code: 'KeyZ' })]) assert.strictEqual(e.defaultPrevented, true, 'browser undo still prevented');
  assert.strictEqual(p.msg(), opening, '"Opening…" stays');
  assert.strictEqual(JSON.stringify(p.current()), doc, 'nothing undone or redone');
  release('{ not json');
  await p.settle();
  assert.match(p.msg(), /^Couldn't open bad\.json/);
  // the old file and its history are still there: Ctrl+Z undoes the Create
  p.document.activeElement = p.document.body;
  p.undo();
  await p.settle();
  assert.match(p.msg(), /^Undid creating node "Cat"/);
  assert.strictEqual(p.groups().length, 5);
});

test('T10 tester retest: undo keys after an opening finishes act on the new file (fresh history)', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  p.groups()[0].create.fire('click');
  await p.settle();
  let release;
  p.els['file-input'].files = [{ name: 'b.json', size: 10, text: () => new Promise(r => { release = r; }) }];
  p.els['file-input'].fire('change');
  p.undo();
  release(CASES_TEXT);
  await p.settle();
  assert.match(p.msg(), /^Opened b\.json/);
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  assert.strictEqual(p.groups().length, 5);
});

const FAILED = 'Couldn\'t make that change. Something went wrong while drawing the graph. The current graph has not changed.';

test('T10 tester retest: drawing fails during Create - message, nothing changes, focus kept, history intact; works again afterwards', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  const before = p.groups().map(g => [g.title, !!g.create, g.reason, g.rows.map(r => r.text)]);
  const status = p.els['status-line'].textContent;
  const ghost = p.groups().find(g => g.title === 'No node called "Ghost"');
  ghost.create.focus();
  p.log.failDraw = 1;
  ghost.create.fire('click');
  await p.settle();
  assert.strictEqual(p.log.failDraw, 0, 'the failure was hit');
  assert.strictEqual(p.msg(), FAILED);
  assert.strictEqual(p.isError(), true);
  assert.deepStrictEqual(p.groups().map(g => [g.title, !!g.create, g.reason, g.rows.map(r => r.text)]), before);
  assert.strictEqual(p.els['status-line'].textContent, status);
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (8)');
  assert.strictEqual(p.focus().getAttribute('aria-label'), 'Create node "Ghost"', 'focus on the same (redrawn) button');
  assert.ok(p.groups().some(g => g.create === p.focus()), 'focus is on a button that is in the list');
  const lastGraph = p.log.instances.at(-1);
  assert.strictEqual(lastGraph.nodes.length, 2, 'graph drawn again with the old nodes');
  // history: nothing to undo, nothing to redo
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to redo.');
  // unsaved flag not set by a failed change: Download still refused for the missing nodes only
  p.groups().find(g => g.title === 'No node called "Ghost"').create.fire('click');
  await p.settle();
  assert.match(p.msg(), /^Created node "Ghost"/);
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 3);
});

test('T10 tester retest: drawing fails during undo and redo - message, nothing changes, the step can be tried again', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  p.groups().find(g => g.title === 'No node called "Ghost"').create.fire('click');
  await p.settle();
  const afterCreate = p.groups().map(g => g.title);
  const btn = p.groups()[0].buttons[0];
  btn.focus();
  const label = btn.getAttribute('aria-label');
  p.log.failDraw = 1;
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), FAILED);
  assert.deepStrictEqual(p.groups().map(g => g.title), afterCreate);
  assert.strictEqual(p.focus().getAttribute('aria-label'), label, 'focus kept on the same button');
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 3);
  p.undo();
  await p.settle();
  assert.match(p.msg(), /^Undid creating node "Ghost"/);
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 2);
  p.log.failDraw = 1;
  p.redo();
  await p.settle();
  assert.strictEqual(p.msg(), FAILED);
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 2);
  p.redo();
  await p.settle();
  assert.match(p.msg(), /^Redid creating node "Ghost"/);
});

test('T10 tester retest: drawing fails twice (the change and the redraw of the old graph) - message still shown, nothing thrown', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  const before = p.groups().map(g => g.title);
  p.log.failDraw = 2;
  assert.doesNotThrow(() => p.groups().find(g => g.title === 'No node called "Ghost"').create.fire('click'));
  await p.settle();
  // Lead decision (round 2): when the restored graph could not be redrawn either,
  // the "has not changed" sentence is dropped, since the drawing may be stale.
  assert.strictEqual(p.msg(), 'Couldn\'t make that change. Something went wrong while drawing the graph.');
  assert.deepStrictEqual(p.groups().map(g => g.title), before);
  p.undo();
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
});

test('T10 tester retest: Remove that leaves the drawn graph the same does not redraw, so a draw failure cannot hit it', async () => {
  const p = bootPage();
  await p.open('a.json', CASES_TEXT);
  const n = p.log.instances.length;
  p.log.failDraw = 1;
  p.groups()[0].rows[0].button.fire('click');
  await p.settle();
  assert.match(p.msg(), /^Removed the connection from "Dog" to "Cat"/);
  assert.strictEqual(p.log.failDraw, 1);
  assert.strictEqual(p.log.instances.length, n, 'no new graph');
  p.log.failDraw = 0;
});

// ------------------------------------------------ style.css (round 3 layout)
// Static checks only; the browser checks measure the real layout.
function cssRules(text) {
  const out = [];
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) out.push({ selectors: m[1].trim().split(',').map(s => s.trim()), body: m[2] });
  return out;
}
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('T10 tester round 3 CSS: the hidden attribute always wins - no rule shows #problems without :not([hidden])', () => {
  const offenders = [];
  let hiddenRule = false;
  for (const r of cssRules(CSS)) {
    if (!/(^|[;\s])display\s*:/.test(r.body)) continue;
    for (const s of r.selectors) {
      // the rule's subject is the #problems box itself (last compound is #problems...)
      const last = s.split(/\s+|>|\+|~/).filter(Boolean).pop();
      if (!/^#problems(?![-\w])/.test(last)) continue;
      if (/\[hidden\]/.test(last) && !/:not\(\[hidden\]\)/.test(last)) {
        if (/display\s*:\s*none/.test(r.body)) hiddenRule = true;
        continue;
      }
      if (!/:not\(\[hidden\]\)/.test(last)) offenders.push(s + ' { ' + r.body.trim() + ' }');
    }
  }
  assert.ok(hiddenRule, '#problems[hidden] { display: none } exists');
  assert.deepStrictEqual(offenders, []);
});

test('T10 tester round 3 CSS: scroll padding on the panel and the list, so tabbing keeps focus rings in view', () => {
  const has = (sel) => cssRules(CSS).some(r => r.selectors.includes(sel) && /scroll-padding\s*:\s*[1-9]/.test(r.body));
  assert.ok(has('#panel'), '#panel scroll-padding');
  assert.ok(has('#problems-list'), '#problems-list scroll-padding');
});

test('T10 tester round 3 CSS: the wide page never scrolls - body is fixed to the window and hides overflow at >= 48rem', () => {
  const m = CSS.match(/@media \(min-width: 48rem\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'wide media block');
  const body = cssRules(m[1]).find(r => r.selectors.includes('body'));
  assert.ok(body && /overflow\s*:\s*hidden/.test(body.body) && /height\s*:\s*100d?vh/.test(body.body), body && body.body);
});

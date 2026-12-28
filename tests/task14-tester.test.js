'use strict';

// Task 14 tester's regression tests: adding and editing nodes, with undo
// and redo. Model edits and their undo (AC 4, AC 6, rename settling and
// merging, names that differ by case or spaces, <script> and very long
// names, self-loops, round trips with no positions); the page's pure
// helpers and wording; and app.js against a stand-in page (a copy of the
// one in task14.test.js, so these tests stand alone) for the cases found
// in the browser: the glide surviving Cytoscape's "resize" events when the
// size has not changed, and typing dropped from the Name box by keyboard
// actions on the graph being reported.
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
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
const fileText = nodes => JSON.stringify(asFile(nodes), null, 2);
const animalsDoc = () => Model.parseOntology(ANIMALS).doc;
const open = text => { const r = Model.parseOntology(text); assert.ok(r.ok, JSON.stringify(r.error)); return r.doc; };
const save = doc => { const r = Model.saveOntology(doc); assert.ok(r.ok, JSON.stringify(r.error)); return r.text; };
function edit(h, kind, ...args) {
  const r = Model.applyEdit(h, kind, ...args);
  assert.ok(r.ok, kind + ': ' + JSON.stringify(r.error));
  return r;
}

// ================================================================ model edits

test('T14 tester: AC 4 - rename Animal to Creature updates Dog and Person (and its own), one undo restores the exact file, redo again', () => {
  const h0 = Model.startHistory(animalsDoc());
  const r = edit(h0, 'renameNode', 'Animal', 'Creature');
  assert.deepStrictEqual({ updated: r.info.updated, settled: r.info.settled, merged: r.info.merged, oldName: r.info.oldName, name: r.info.name },
    { updated: 2, settled: 0, merged: 0, oldName: 'Animal', name: 'Creature' });
  const doc = Model.currentDoc(r.history);
  assert.deepStrictEqual(doc.nodes.map(x => x.name), ['Living thing', 'Creature', 'Dog', 'Person'], 'renamed in place');
  assert.deepStrictEqual(doc.nodes[2].connections, [{ to: 'Creature', label: 'is a' }]);
  assert.deepStrictEqual(doc.nodes[3].connections, [{ to: 'Creature', label: 'is a' }, { to: 'Dog', label: 'owns' }]);
  const u = Model.undo(r.history);
  assert.strictEqual(save(Model.currentDoc(u.history)), ANIMALS, 'one undo gives back the original file byte for byte');
  const re = Model.redo(u.history);
  assert.strictEqual(save(Model.currentDoc(re.history)), save(doc));
  assert.strictEqual(Model.undo(Model.undo(r.history).history).step, null, 'the rename was one step');
});

test('T14 tester: AC 6 - "dog", " DOG ", "Dog" with a zero-width space are refused as duplicates; nothing changes', () => {
  const h0 = Model.startHistory(animalsDoc());
  for (const name of ['dog', ' DOG ', 'Dog\u200B', 'DOG']) {
    const r = Model.applyEdit(h0, 'addNode', name, '');
    assert.strictEqual(r.ok, false, JSON.stringify(name));
    assert.strictEqual(r.error.code, 'duplicate-name');
    assert.strictEqual(r.error.otherName, 'Dog');
    const f = app.nameFieldError(Model.currentDoc(h0), name, null);
    assert.strictEqual(f.message, 'There is already a node called "Dog". Names must differ by more than capital letters or spaces. The node isn\'t added until the name is fixed. Escape cancels.');
  }
  assert.strictEqual(save(Model.currentDoc(h0)), ANIMALS);
  assert.strictEqual(Model.undo(h0).step, null, 'no step was recorded');
});

test('T14 tester: blank, spaces-only and broken names are refused with the page\'s wording, for adding and renaming', () => {
  const doc = animalsDoc();
  for (const name of ['', '   ', '\t \n']) {
    assert.strictEqual(app.nameFieldError(doc, name, null).code, 'blank', JSON.stringify(name));
    assert.strictEqual(app.nameFieldError(doc, name, 'Dog').message,
      'Type a name. It can\'t be blank or only spaces. Until this is fixed, the node keeps the name "Dog". Escape puts it back.');
    assert.strictEqual(Model.applyEdit(Model.startHistory(doc), 'renameNode', 'Dog', name).ok, false);
  }
  const broken = app.nameFieldError(doc, 'Bad\uD800', 'Dog');
  assert.strictEqual(broken.code, 'unencodable');
  assert.strictEqual(broken.message, 'This name contains a broken character, so it can\'t be saved. Retype the name. Until this is fixed, the node keeps the name "Dog". Escape puts it back.');
});

test('T14 tester: a node may be renamed to another case or spacing of its own name; the same name trimmed is no change', () => {
  const h0 = Model.startHistory(animalsDoc());
  const doc = Model.currentDoc(h0);
  for (const t of ['dog', 'DOG', ' dOg ']) assert.strictEqual(app.nameFieldError(doc, t, 'Dog'), null, t);
  const r = edit(h0, 'renameNode', 'Dog', ' dOg ');
  assert.strictEqual(r.info.name, 'dOg', 'stored trimmed');
  assert.deepStrictEqual(Model.currentDoc(r.history).nodes[3].connections[1], { to: 'dOg', label: 'owns' });
  const same = edit(h0, 'renameNode', 'Dog', '  Dog  ');
  assert.strictEqual(same.history, h0, 'no change, no undo step');
  // But not to another node's name in another case.
  assert.strictEqual(app.nameFieldError(doc, 'animal', 'Dog').code, 'duplicate');
});

test('T14 tester: renaming to a missing target settles those connections; repeats removed keeping the first copy; undo restores all', () => {
  const text = fileText([n('A', [['Ghost', 'x'], ['B', 'x'], ['B']]), n('B', [['B', 'self']]), n('C', [['Ghost']])]);
  const h0 = Model.startHistory(open(text));
  const r = edit(h0, 'renameNode', 'B', 'Ghost');
  assert.deepStrictEqual([r.info.updated, r.info.settled, r.info.merged], [3, 2, 1]);
  const doc = Model.currentDoc(r.history);
  assert.deepStrictEqual(doc.nodes[0].connections.map(c => [c.to, c.label || '']), [['Ghost', 'x'], ['Ghost', '']], 'first copy kept, in place');
  assert.deepStrictEqual(doc.nodes[1].connections.map(c => [c.to, c.label]), [['Ghost', 'self']], 'the self-loop follows the rename');
  assert.strictEqual(Model.findMissingTargets(doc).length, 0);
  assert.strictEqual(app.renamedMessage(r.info, 2, 0, 'Ctrl'),
    'Renamed "B" to "Ghost". 3 connections to it were updated. 2 connections that went to a missing node called "Ghost" now go to it.' +
    ' 1 connection became an exact repeat of another and was removed. ' + app.remainingSentence(0) + ' Ctrl+Z undoes this.');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(Model.currentDoc(Model.undo(r.history).history))), JSON.parse(JSON.stringify(open(text))), 'undo gives back the doc as opened');
});

test('T14 tester: adding a node named as a missing target settles it; the added node goes last; undo and redo', () => {
  const text = fileText([n('Dog', [['Cat', 'chases']]), n('Person', [['Cat', 'feeds']])]);
  const h0 = Model.startHistory(open(text));
  const r = edit(h0, 'addNode', '  Cat ', '');
  assert.strictEqual(r.info.name, 'Cat');
  assert.strictEqual(r.info.settled, 2);
  assert.deepStrictEqual(Model.currentDoc(r.history).nodes.map(x => x.name), ['Dog', 'Person', 'Cat']);
  assert.strictEqual(app.addedMessage('Cat', 2, 0, [], 'Ctrl'),
    'Added node "Cat". 2 connections that went to a missing node now go to it. ' + app.remainingSentence(0) + ' Ctrl+Z undoes this.');
  const u = Model.undo(r.history);
  assert.strictEqual(Model.findMissingTargets(Model.currentDoc(u.history)).length, 2);
  assert.strictEqual(Model.currentDoc(Model.redo(u.history).history).nodes.length, 3);
});

test('T14 tester: <script> and very long names are stored and saved as plain text, and round-trip', () => {
  const long = 'Very long name '.repeat(40).trim();
  let h = Model.startHistory(animalsDoc());
  h = edit(h, 'addNode', '<script>alert(1)</script>', '<b>bold</b>').history;
  h = edit(h, 'renameNode', 'Dog', long).history;
  const text = save(Model.currentDoc(h));
  const back = open(text);
  assert.ok(back.nodes.some(x => x.name === '<script>alert(1)</script>' && x.description === '<b>bold</b>'));
  assert.ok(back.nodes.some(x => x.name === long));
  assert.strictEqual(save(back), text, 'upload then download gives the same data');
  assert.doesNotMatch(text, /"position"|"x":|"y":|"pinned"/, 'no positions saved');
  assert.strictEqual(app.quoteName('<script>alert(1)</script>'), '"<script>alert(1)</script>"', 'messages quote the characters as they are');
});

test('T14 tester: descriptions - line endings become LF; the same text is no change; empty removes', () => {
  const h0 = Model.startHistory(animalsDoc());
  const r = edit(h0, 'setDescription', 'Dog', 'One\r\nTwo\rThree');
  assert.strictEqual(Model.nodeDetails(Model.currentDoc(r.history), 'Dog').description, 'One\nTwo\nThree');
  assert.strictEqual(edit(r.history, 'setDescription', 'Dog', 'One\nTwo\r\nThree').history, r.history, 'same text after line endings: no step');
  assert.strictEqual(app.describedMessage('Dog', '', 'Ctrl'), 'Removed the description of "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(app.describedMessage('Dog', 'x', 'Ctrl'), 'Changed the description of "Dog". Ctrl+Z undoes this.');
});

test('T14 tester: rename and add on files with odd content - extra fields dropped, label-less connections, loops, repeats', () => {
  const raw = asFile([
    Object.assign(n('A', [['A'], ['A', 'loop'], ['B']]), { extra: 1 }),
    n('B', [['A', 'is a'], ['A', 'is a']])
  ]);
  const r0 = Model.parseOntology(JSON.stringify(raw, null, 2));
  assert.ok(r0.ok);
  let h = Model.startHistory(r0.doc);
  const r = edit(h, 'renameNode', 'A', 'Alpha');
  const doc = Model.currentDoc(r.history);
  assert.deepStrictEqual(doc.nodes[0].connections.map(c => [c.to, c.label || '']), [['Alpha', ''], ['Alpha', 'loop'], ['B', '']]);
  assert.deepStrictEqual(doc.nodes[1].connections.map(c => [c.to, c.label]), [['Alpha', 'is a']], 'the repeat in the file was removed when it opened');
  assert.doesNotMatch(save(doc), /extra/);
  // Invalid JSON and missing fields still refuse to open (nothing to edit).
  assert.strictEqual(Model.parseOntology('{"nodes": [').ok, false);
});

// ================================================================ pure helpers and wording

test('T14 tester: carryName follows a rename through edit, undo and redo, and ignores a case-only miss', () => {
  const step = { edit: 'renameNode', info: { changed: true, oldName: 'Dog', name: 'dOg' } };
  assert.strictEqual(app.carryName('Dog', step, 'edit'), 'dOg');
  assert.strictEqual(app.carryName('dOg', step, 'undo'), 'Dog');
  assert.strictEqual(app.carryName('dOg', step, 'redo'), 'dOg');
  assert.strictEqual(app.carryName('DOG', step, 'edit'), 'DOG', 'exact names only');
});

test('T14 tester: wording for dropped typing, Download waiting, and undo/redo of each Task 14 edit', () => {
  assert.strictEqual(app.renameDroppedMessage('Animal', { code: 'duplicate', otherName: 'Dog' }), 'The name of "Animal" wasn\'t changed: there is already a node called "Dog".');
  assert.strictEqual(app.renameDroppedMessage('Animal', { code: 'blank' }), 'The name of "Animal" wasn\'t changed, because the box was left empty.');
  assert.strictEqual(app.renameDroppedMessage('Animal', { code: 'unencodable' }), 'The name of "Animal" wasn\'t changed, because the new name has a broken character.');
  assert.strictEqual(app.pendingDroppedMessage({ code: 'duplicate', otherName: 'Dog' }), 'No node was added: there is already a node called "Dog".');
  assert.strictEqual(app.pendingDroppedMessage({ code: 'blank' }), null);
  assert.strictEqual(app.nameFirstMessage('Animal'), 'Fix the node\'s name first, or press Escape in the Name box to put back "Animal".');
  assert.strictEqual(app.nameFirstMessage(null), 'Fix the new node\'s name first, or press Escape to cancel adding it.');
  const add = { edit: 'addNode', info: { name: 'Cat' } };
  const ren = { edit: 'renameNode', info: { changed: true, oldName: 'Animal', name: 'Creature' } };
  const des = { edit: 'setDescription', info: { changed: true, name: 'Dog' } };
  assert.strictEqual(app.undoMessage('undo', add, 0, 0), 'Undid adding node "Cat".');
  assert.strictEqual(app.undoMessage('redo', add, 0, 0), 'Redid adding node "Cat".');
  assert.strictEqual(app.undoMessage('undo', ren, 0, 0), 'Undid renaming "Animal" to "Creature".');
  assert.strictEqual(app.undoMessage('redo', ren, 0, 0), 'Redid renaming "Animal" to "Creature".');
  assert.strictEqual(app.undoMessage('undo', des, 0, 0), 'Undid the change to the description of "Dog".');
  assert.strictEqual(app.undoMessage('redo', des, 0, 0), 'Redid the change to the description of "Dog".');
  assert.strictEqual(app.renamedMessage({ oldName: 'Animal', name: 'Creature', updated: 2, settled: 0, merged: 0 }, 0, 0, 'Ctrl'),
    'Renamed "Animal" to "Creature". 2 connections to it were updated. Ctrl+Z undoes this.');
  assert.strictEqual(app.renamedMessage({ oldName: 'Dog', name: 'Hound', updated: 1, settled: 1, merged: 2 }, 1, 0, 'Cmd'),
    'Renamed "Dog" to "Hound". 1 connection to it was updated. 1 connection that went to a missing node called "Hound" now goes to it.' +
    ' 2 connections became exact repeats of others and were removed. ' + app.remainingSentence(0) + ' Cmd+Z undoes this.');
});

test('T14 tester: startPositions puts several new nodes at the click point apart from each other, deterministically', () => {
  const doc = { nodes: [n('A'), n('B'), n('C'), n('D')] };
  const els = app.docToElements(doc, null, () => 10);
  const known = new Map([['A', { x: 5, y: 5 }]]);
  const p1 = app.startPositions(els, known, { x: 100, y: 100 }, { x: 0, y: 0 });
  const p2 = app.startPositions(els, known, { x: 100, y: 100 }, { x: 0, y: 0 });
  assert.deepStrictEqual([...p1], [...p2]);
  assert.deepStrictEqual(p1.get('nA'), { x: 5, y: 5 });
  assert.deepStrictEqual(p1.get('nB'), { x: 100, y: 100 });
  const pts = ['nB', 'nC', 'nD'].map(id => p1.get(id));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) > 5);
});

// ================================================================ stand-in page

function makeDom() {
  const docListeners = {};
  const document = {
    title: '', activeElement: null, documentElement: null, hidden: false, focused: true,
    hasFocus() { return this.focused; },
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  function node(tag) {
    const listeners = {};
    const attrs = {};
    const e = {
      tagName: tag ? tag.toUpperCase() : '#text', nodeType: tag ? 1 : 3, children: [], parentNode: null,
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, offsetWidth: 120, scrollTop: 0, style: {},
      type: '', checked: false, selectedIndex: -1, clicks: 0, scrolledIntoView: 0, selection: null,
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
      setSelectionRange(a, b) { e.selection = [a, b]; },
      click() { e.clicks++; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type, ev) {
        const event = Object.assign({ type, target: e, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, ev || {});
        for (const fn of listeners[type] || []) fn(event);
        return event;
      },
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
    'btn-add-node',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-live', 'node-tip', 'node-tip-name', 'node-tip-desc', 'node-tip-more', 'graph-empty', 'graph-footer', 'status-line', 'zoom-note',
    'selection-note', 'graph-keys', 'view-controls', 'btn-zoom-out', 'btn-zoom-in', 'btn-fit',
    'panel', 'panel-heading', 'panel-empty', 'node-details', 'new-node-heading', 'node-fields', 'node-name', 'node-name-error', 'node-name-hint',
    'new-node-actions', 'btn-add-confirm', 'btn-add-cancel', 'node-description-field', 'node-description', 'node-description-hint',
    'node-connections', 'out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none',
    'problems', 'problems-heading', 'problems-intro', 'problems-list', 'drop-overlay', 'workspace',
    'group-layout', 'layout-hierarchy', 'layout-network', 'rank-by', 'rank-label'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul', 'zoom-note': 'span',
    'layout-hierarchy': 'input', 'layout-network': 'input', 'rank-by': 'span', 'rank-label': 'select', 'selection-note': 'span',
    'panel-heading': 'h2', 'panel-empty': 'p', 'new-node-heading': 'h3', 'node-name': 'input', 'node-name-error': 'p', 'node-name-hint': 'p',
    'node-description': 'textarea', 'node-description-hint': 'p',
    'out-heading': 'h3', 'in-heading': 'h3', 'out-list': 'ul', 'in-list': 'ul', 'out-none': 'p', 'in-none': 'p', 'graph-keys': 'p',
    'node-tip-name': 'p', 'node-tip-desc': 'p', 'node-tip-more': 'p' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  byId['node-name'].type = 'text';
  const put = (parent, kids) => kids.forEach(k => byId[parent].appendChild(byId[k]));
  put('problems', ['problems-heading', 'problems-intro', 'problems-list']);
  put('new-node-actions', ['btn-add-confirm', 'btn-add-cancel']);
  put('node-description-field', ['node-description', 'node-description-hint']);
  put('node-fields', ['node-name', 'node-name-error', 'node-name-hint', 'new-node-actions', 'node-description-field']);
  put('node-connections', ['out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none']);
  put('node-details', ['new-node-heading', 'node-fields', 'node-connections']);
  put('panel', ['panel-heading', 'panel-empty', 'node-details', 'problems']);
  put('node-tip', ['node-tip-name', 'node-tip-desc', 'node-tip-more']);
  put('view-controls', ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']);
  put('graph-footer', ['status-line', 'zoom-note', 'selection-note', 'graph-keys', 'view-controls']);
  put('graph-area', ['graph', 'graph-live', 'node-tip', 'graph-empty', 'graph-footer']);
  put('group-layout', ['layout-hierarchy', 'layout-network', 'rank-by']);
  put('rank-by', ['rank-label']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'btn-add-node', 'group-layout', 'file-name', 'graph-area', 'panel']) body.appendChild(byId[id]);
  byId['layout-hierarchy'].type = 'radio';
  byId['layout-network'].type = 'radio';
  byId['layout-network'].checked = true;
  for (const id of ['group-layout', 'rank-by', 'view-controls', 'problems', 'download-note', 'open-notice', 'drop-overlay', 'node-tip',
    'node-tip-more', 'node-details', 'out-none', 'in-none', 'selection-note', 'new-node-heading', 'new-node-actions']) byId[id].hidden = true;
  byId['file-name'].value = 'ontology.json';
  byId['panel-empty'].textContent = 'Nothing selected.';
  return { document, els: byId, docListeners };
}

/*
 * Stand-in for Cytoscape (task13.test.js's, extended). Nodes added with a
 * position start there (log.added keeps every add call's definitions);
 * running a layout records its options in log.layouts and puts the nodes
 * at log.positions[name] when given, else in a row 300px apart. Rendered
 * position = position x zoom + pan; each node is 100 x 40 graph px.
 */
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = { opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 }, min: 1e-50, max: opts.maxZoom || 1e50, pos: new Map(), batches: 0, viewports: [] };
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
        addClass(names) { arr.forEach(e => names.split(' ').forEach(k => e.classSet.add(k))); return c; },
        removeClass(names) { arr.forEach(e => names.split(' ').forEach(k => e.classSet.delete(k))); return c; },
        hasClass(k) { return arr.length > 0 && arr[0].classSet.has(k); },
        style(k, v) {
          if (typeof k === 'string' && v === undefined) return arr[0].bypass[k];
          const o = typeof k === 'string' ? { [k]: v } : k;
          arr.forEach(e => Object.assign(e.bypass, o));
          return c;
        },
        removeStyle(names) { arr.forEach(e => names.split(' ').forEach(k => delete e.bypass[k])); return c; },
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
              log.layouts.push({ opts: o, startedAt: new Map([...inst.pos]) });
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
      add(list) {
        log.added.push(list);
        for (const e of list) {
          (isNode(e) ? inst.nodes : inst.edges).push(prep(e));
          if (isNode(e) && e.position) inst.pos.set(e.data.id, { x: e.position.x, y: e.position.y });
        }
      },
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
      viewport(v) { inst.viewports.push(v); inst.zoom = v.zoom; inst.pan = { x: v.pan.x, y: v.pan.y }; emit('zoom'); return cy; },
      width() { return 800; },
      height() { return 600; },
      resize() { emit('resize'); },
      destroy() { inst.destroyed = true; inst.handlers = {}; }
    };
    function emit(type, target, extra) {
      for (const fn of (inst.handlers[type] || []).slice()) fn(Object.assign({ type, target: target === undefined ? cy : target }, extra || {}));
    }
    inst.emit = emit;
    inst.cy = cy;
    inst.node = name => cy.getElementById('n' + name);
    inst.posOf = name => inst.pos.get('n' + name);
    return cy;
  };
}

const ANIMAL_POSITIONS = { 'Living thing': [0, -200], Animal: [0, -110], Person: [-90, 0], Dog: [100, 0] };

/*
 * bootPage(options): options.animate gives the page matchMedia (reduced
 * motion when options.reducedMotion), a requestAnimationFrame that only
 * queues (p.frame() runs the queued frames) and a clock (p.tick(ms)).
 */
function bootPage(options) {
  const o = options || {};
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const frames = [];
  const clock = { now: 1000 };
  const winListeners = {};
  const log = { instances: [], fitZoom: 1, positions: Object.assign({}, ANIMAL_POSITIONS), layouts: [], added: [] };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol, Date,
    document,
    Blob: class { constructor(parts) { this.parts = parts; log.blobs = (log.blobs || []).concat([parts.join('')]); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    navigator: { platform: 'Win32' },
    performance: { now: () => clock.now },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: o.animate
      ? fn => { frames.push({ fn, done: false }); return frames.length; }
      : fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    cancelAnimationFrame: i => { if (o.animate && frames[i - 1]) frames[i - 1].done = true; },
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); }
  });
  ctx.window = ctx;
  if (o.animate) ctx.matchMedia = q => ({ matches: !!o.reducedMotion && /reduce/.test(q) });
  ctx.cytoscape = fakeCytoscape(log);
  ctx.cytoscapeFcose = function () {};
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });
  const M = ctx.OntologyModel;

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
      type: 'keydown', key: k2, code: k2.length === 1 ? 'Key' + k2.toUpperCase() : '', target: document.activeElement || document.body,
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
  function tabToGraph() {
    key('Tab', { target: document.activeElement });
    els.graph.focus();
    els.graph.fire('focus');
  }
  // Typing in a box: its value changes and "input" fires.
  function type(box, text) {
    els[box].value = text;
    els[box].fire('input');
  }
  // Focus leaves a box for another element (null: nowhere in the page).
  function leave(box, to) {
    document.activeElement = to || document.body;
    return els[box].fire('blur', { relatedTarget: to || null });
  }
  function find(root, pred) {
    if (pred(root)) return root;
    for (const c of root.children || []) { const r = find(c, pred); if (r) return r; }
    return null;
  }
  const links = () => {
    const out = [];
    (function walk(e) { if (e.tagName === 'BUTTON' && e.className === 'node-link') out.push(e); (e.children || []).forEach(walk); })(els['node-details']);
    return out;
  };
  const doc = () => M.currentDoc(ctx.__history ? ctx.__history : null);
  const msg = () => els.messages.textContent;
  // The current doc, read back through a Download.
  const names = () => {
    // The panel's view of the graph: node ids in the newest instance.
    return cyNow().nodes.map(e => e.data.name);
  };
  function frame(ms) {
    if (ms) clock.now += ms;
    const due = frames.filter(f => !f.done);
    for (const f of due) { f.done = true; f.fn(); }
    return due.length;
  }
  const pendingFrames = () => frames.filter(f => !f.done).length;
  return { els, document, log, ctx, M, settle, open, key, docEvent, cyNow, tapNode, tapBackground, tabToGraph, type, leave, find, links, doc, msg, names, timers, frame, pendingFrames, clock, winListeners };
}

const nameBox = p => p.els['node-name'];
// Objects made inside the page's context have that context's prototypes.
const plain = x => JSON.parse(JSON.stringify(x));
const errorText = p => p.els['node-name-error'].textContent;
const edgeIds = p => p.cyNow().edges.map(e => e.data.id).sort();


// ================================================================ stand-in page tests

test('T14 tester page: the glide keeps going when Cytoscape fires "resize" without a size change (it fires one after every message)', async () => {
  // In Chrome and Edge, Cytoscape emits "resize" about 120 ms into every
  // glide (after the edit's message is written), with the graph's size
  // unchanged. The glide must not jump to its end because of it.
  const p = bootPage({ animate: true });
  await p.open('animals.json', ANIMALS);
  const oldDog = p.cyNow().posOf('Dog');
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.log.positions.Hound = [400, 50];
  p.key('Enter');
  const inst = p.cyNow();
  p.frame(0);
  p.frame(16);
  inst.emit('resize'); // same 800 x 600
  p.frame(16);
  const now = inst.posOf('Hound');
  assert.ok(now.x > oldDog.x && now.x < 400 - 1, 'still gliding after a resize event with no size change: x = ' + now.x);
  assert.ok(p.pendingFrames() >= 1, 'more frames asked for');
  p.frame(400);
  assert.deepStrictEqual(inst.posOf('Hound'), { x: 400, y: 50 }, 'and ends exactly at the layout');
});

test('T14 tester page: a refused name, then Enter on another node from the graph by keyboard - the typing is dropped with a message', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Person');
  nameBox(p).focus();
  p.type('node-name', 'dog');
  p.key('Enter');
  await p.settle();
  assert.match(p.els['node-name-error'].textContent, /There is already a node called "Dog"/);
  // Focus goes to the graph (the blur re-applies the same refused text).
  p.leave('node-name', p.els.graph);
  p.els.graph.fire('focus');
  await p.settle();
  p.els.messages.textContent = '';
  // Keyboard focus to Dog, then Enter selects it.
  p.key('ArrowRight', { target: p.els.graph });
  let guard = 0;
  while (p.els['graph-live'].textContent.indexOf('Dog') !== 0 && guard++ < 6) p.key('ArrowRight', { target: p.els.graph });
  p.key('Enter', { target: p.els.graph });
  await p.settle();
  assert.notStrictEqual(nameBox(p).value, 'dog', 'typing dropped');
  assert.strictEqual(p.msg(), 'The name of "Person" wasn\'t changed: there is already a node called "Dog".',
    'the design: moving on with an error showing drops the typed text with a message');
});

test('T14 tester page: a refused name, then Escape on the graph clears the selection - the typing is dropped with a message', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Person');
  nameBox(p).focus();
  p.type('node-name', 'dog');
  p.key('Enter');
  await p.settle();
  p.leave('node-name', p.els.graph);
  p.els.graph.fire('focus');
  await p.settle();
  p.els.messages.textContent = '';
  p.key('Escape', { target: p.els.graph });
  await p.settle();
  assert.strictEqual(p.els['node-details'].hidden, true, 'selection cleared');
  assert.strictEqual(p.msg(), 'The name of "Person" wasn\'t changed: there is already a node called "Dog".');
});

test('T14 tester page: Download with a typed but unapplied rename saves the new name; with a refused name it saves nothing', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.els['btn-download'].fire('click');
  await p.settle();
  const saved = (p.log.blobs || []).slice(-1)[0];
  assert.ok(saved && /"name": "Hound"/.test(saved) && /"to": "#Hound"/.test(saved), 'the rename was applied before saving');
  const count = (p.log.blobs || []).length;
  p.type('node-name', 'person');
  p.key('s', { ctrlKey: true, code: 'KeyS', target: nameBox(p) });
  await p.settle();
  assert.strictEqual((p.log.blobs || []).length, count, 'nothing downloaded');
  assert.strictEqual(p.msg(), 'Fix the node\'s name first, or press Escape in the Name box to put back "Hound".');
  assert.strictEqual(nameBox(p).value, 'person', 'the typed text is kept');
});

test('T14 tester page: a <script> name typed in the panel is written as text everywhere (the stand-in throws on innerHTML)', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', '<script>alert(1)</script>');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Renamed "Dog" to "<script>alert(1)</script>". 1 connection to it was updated. Ctrl+Z undoes this.');
  assert.strictEqual(nameBox(p).value, '<script>alert(1)</script>');
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from <script>alert(1)</script>');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Dog" to "<script>alert(1)</script>".');
});

test('T14 tester page: smart undo - Ctrl+Z in a Name box holding typing is left to the box; once clean it undoes the rename', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.key('Enter');
  await p.settle();
  p.type('node-name', 'CreatureX');
  const e1 = p.key('z', { ctrlKey: true, code: 'KeyZ', target: nameBox(p) });
  assert.strictEqual(e1.defaultPrevented, false, 'the box\'s own undo runs');
  p.type('node-name', 'Creature'); // what the browser's undo gives back
  const e2 = p.key('z', { ctrlKey: true, code: 'KeyZ', target: nameBox(p) });
  assert.strictEqual(e2.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Animal" to "Creature".');
  assert.strictEqual(nameBox(p).value, 'Animal');
  assert.strictEqual(p.document.activeElement, nameBox(p));
});

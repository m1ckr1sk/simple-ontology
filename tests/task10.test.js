'use strict';

// Task 10 tests: settle connections to missing nodes. The page helpers
// (grouping, display text, messages, undoShortcut, focusAfterSettle); the
// model's history round trip for "Create node" and "Remove connection";
// and app.js run against a stand-in DOM that can hold the problems list:
// listing, Create, Remove, refused downloads, undo and redo.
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
  return { name, description: description || '', connections: connections || [] };
}
function fileText(nodes) {
  return JSON.stringify(asFile(nodes), null, 2);
}

// animals.json plus connections to missing nodes:
//   Dog -chases-> Cat, Person -feeds-> Cat, Person -(no label)-> Ghost
function animalsPlus(extra) {
  const doc = Model.parseOntology(ANIMALS).doc;
  const nodes = doc.nodes.map(x => n(x.name, x.connections.map(c => ({ to: c.to, label: c.label })), x.description));
  for (const [from, to, label] of extra) nodes.find(x => x.name === from).connections.push({ to, label });
  return nodes;
}
const MISSING = animalsPlus([['Dog', 'Cat', 'chases'], ['Person', 'Cat', 'feeds'], ['Person', 'Ghost', '']]);
const MISSING_TEXT = fileText(MISSING);

// ================================================================ helpers

test('T10: statusLineText adds the count of connections to missing nodes', () => {
  const doc = { nodes: [n('A', [{ to: 'B', label: '' }, { to: 'X', label: '' }]), n('B')] };
  assert.strictEqual(app.statusLineText(doc, 0), '2 nodes, 2 connections');
  assert.strictEqual(app.statusLineText(doc, 1), '2 nodes, 2 connections (1 to a missing node)');
  assert.strictEqual(app.statusLineText(doc, 312), '2 nodes, 2 connections (312 to missing nodes)');
  assert.strictEqual(app.statusLineText(doc, 1234), '2 nodes, 2 connections (1,234 to missing nodes)');
});

test('T10: groupMissingTargets groups by exact name, first-seen order, rows in file order', () => {
  const doc = { nodes: [
    n('A', [{ to: 'Cat', label: 'x' }, { to: 'cat', label: '' }]),
    n('B', [{ to: 'Ghost', label: '' }, { to: 'Cat', label: '' }])
  ] };
  const groups = app.groupMissingTargets(Model.findMissingTargets(doc));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(groups)), [
    { to: 'Cat', canCreate: true, rows: [{ from: 'A', label: 'x' }, { from: 'B', label: '' }] },
    { to: 'cat', canCreate: true, rows: [{ from: 'A', label: '' }] },
    { to: 'Ghost', canCreate: true, rows: [{ from: 'B', label: '' }] }
  ]);
  assert.deepStrictEqual(app.groupMissingTargets([]), []);
  assert.deepStrictEqual(app.groupMissingTargets(undefined), []);
});

test('T10: displayText strips bidi controls, shows control characters as U+FFFD and cuts at 100 characters', () => {
  assert.strictEqual(app.displayText('  Cat  '), '  Cat  ', 'spaces kept');
  assert.strictEqual(app.displayText('a\u202Eb\u2066c'), 'abc');
  assert.strictEqual(app.displayText('a\u0000b\tc\nd\u007Fe'), 'a\uFFFDb\uFFFDc\nd\uFFFDe');
  assert.strictEqual(app.displayText('x'.repeat(100)), 'x'.repeat(100));
  assert.strictEqual(app.displayText('x'.repeat(101)), 'x'.repeat(100) + '\u2026');
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  assert.strictEqual(app.displayText(family.repeat(101)), family.repeat(100) + '\u2026', 'graphemes are never split');
  assert.strictEqual(app.quoteName('Cat'), '"Cat"');
  assert.strictEqual(app.quoteName('y'.repeat(41)), '"' + 'y'.repeat(40) + '\u2026"');
  assert.strictEqual(app.quoteName('a\u202Eb'), '"ab"');
  const flag = '\u{1F1EC}\u{1F1E7}';
  assert.strictEqual(app.quoteName(flag.repeat(41)), '"' + flag.repeat(40) + '\u2026"', 'quoteName cuts by grapheme');
  assert.strictEqual(app.quoteName('e\u0301'.repeat(40)), '"' + 'e\u0301'.repeat(40) + '"');
});

test('T10: group titles, rows and button labels', () => {
  assert.strictEqual(app.partsText(app.groupTitleParts('Cat')), 'No node called "Cat"');
  assert.strictEqual(app.groupCountText(1), '');
  assert.strictEqual(app.groupCountText(2), '2 connections go to it.');
  assert.strictEqual(app.partsText(app.rowParts({ from: 'Dog', label: 'chases' })), 'From "Dog", labelled "chases"');
  assert.strictEqual(app.partsText(app.rowParts({ from: 'Dog', label: '' })), 'From "Dog", no label');
  assert.strictEqual(app.createLabel('Cat'), 'Create node "Cat"');
  assert.strictEqual(app.removeLabel({ from: 'Dog', label: 'chases' }, 'Cat'), 'Remove connection from "Dog", labelled "chases", to "Cat"');
  assert.strictEqual(app.removeLabel({ from: 'Dog', label: '' }, 'Cat'), 'Remove connection from "Dog", no label, to "Cat"');
  const long = 'L'.repeat(150);
  assert.strictEqual(app.createLabel(long), 'Create node "' + 'L'.repeat(100) + '\u2026"', 'labels use the shown text');
  assert.strictEqual(app.problemsHeading(3), 'Connections to missing nodes (3)');
  assert.strictEqual(app.PROBLEMS_INTRO, 'The file can\'t be downloaded until each one is fixed. Create the missing node, or remove the connection.');
  assert.strictEqual(app.downloadNote(1), '1 connection to a missing node must be fixed first.');
  assert.strictEqual(app.downloadNote(3), '3 connections to missing nodes must be fixed first.');
});

const reasonText = e => app.partsText(app.cannotCreateParts(e));

test('T10: cannotCreateParts gives the reason from a trial createMissingTarget (blank, clash, broken character)', () => {
  // Blank: "#" in a file is a connection to the blank name.
  const blankDoc = Model.parseOntology(fileText([n('A')]).replace('"connections": []', '"connections": [{ "to": "#", "label": "" }]')).doc;
  const blank = Model.findMissingTargets(blankDoc);
  assert.strictEqual(blank.length, 1);
  assert.strictEqual(blank[0].canCreate, false);
  assert.strictEqual(reasonText(Model.createMissingTarget(blankDoc, blank[0].to).error),
    'The name is blank, so no node can be created for it. Remove the connection.');
  // Clash: "cat" when "Cat" exists.
  const clashDoc = { nodes: [n('Cat'), n('Dog', [{ to: 'cat', label: '' }])] };
  assert.strictEqual(Model.findMissingTargets(clashDoc)[0].canCreate, false);
  assert.strictEqual(reasonText(Model.createMissingTarget(clashDoc, 'cat').error),
    'A node can\'t be called "cat" because there is already a node called "Cat". Remove the connection.');
  // Broken character (an unpaired surrogate), only possible from an edit.
  const brokenDoc = { nodes: [n('Dog', [{ to: 'x\uD800', label: '' }])] };
  assert.strictEqual(Model.findMissingTargets(brokenDoc)[0].canCreate, false);
  assert.strictEqual(reasonText(Model.createMissingTarget(brokenDoc, 'x\uD800').error),
    'The name contains a broken character, so no node can be created. Remove the connection.');
  // Anything else.
  assert.strictEqual(reasonText(null), 'No node can be created with this name. Remove the connection.');
  assert.strictEqual(reasonText({ code: 'not-missing' }), 'No node can be created with this name. Remove the connection.');
  // A clash that is only invisible characters or accent encoding says so.
  const nfdDoc = { nodes: [n('e\u0301'), n('Dog', [{ to: '\u00E9', label: '' }])] };
  assert.strictEqual(reasonText(Model.createMissingTarget(nfdDoc, '\u00E9').error),
    'A node can\'t be called "\u00E9" because there is already a node called "e\u0301" that differs only in invisible characters or accent encoding. Remove the connection.');
  const zwspDoc = { nodes: [n('Cat'), n('Dog', [{ to: 'Ca\u200Bt', label: '' }])] };
  assert.match(reasonText(Model.createMissingTarget(zwspDoc, 'Ca\u200Bt').error), /that differs only in invisible characters/);
  assert.doesNotMatch(reasonText(Model.createMissingTarget(clashDoc, 'cat').error), /differs only/, 'a case clash looks different');
  // Names in the clash sentence are kept apart from the words (bdi on the page).
  const parts = app.cannotCreateParts(Model.createMissingTarget(clashDoc, 'cat').error);
  assert.deepStrictEqual(parts.filter(p => typeof p !== 'string').map(p => p.name), ['cat', 'Cat']);
});

test('T10: open, refusal, fix and undo messages', () => {
  const doc = { nodes: [n('A')] };
  assert.strictEqual(app.openedMessage('a.json', doc, 1, false),
    'Opened a.json: 1 node, 0 connections. 1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.openedMessage('a.json', doc, 3, false),
    'Opened a.json: 1 node, 0 connections. 3 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.');
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 1),
    'Couldn\'t download animals.json: 1 connection goes to a node that is not in the file. Create that node or remove the connection in "Connections to missing nodes".');
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 3),
    'Couldn\'t download animals.json: 3 connections go to nodes that are not in the file. Create those nodes or remove those connections in "Connections to missing nodes".');
  assert.strictEqual(app.remainingSentence(0), 'Every connection now goes to a node in the file, so you can download it.');
  assert.strictEqual(app.remainingSentence(1), '1 connection still goes to a missing node.');
  assert.strictEqual(app.remainingSentence(4), '4 connections still go to missing nodes.');
  assert.strictEqual(app.createdMessage('Cat', 2, 1, [], 'Ctrl'),
    'Created node "Cat". 2 connections now go to it. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(app.createdMessage('Cat', 1, 0, [], 'Cmd'),
    'Created node "Cat". 1 connection now goes to it. Every connection now goes to a node in the file, so you can download it. Cmd+Z undoes this.');
  assert.strictEqual(app.createdMessage('Cat', 1, 1, ['cat'], 'Ctrl'),
    'Created node "Cat". 1 connection now goes to it. "cat" can now only be removed, as a node called "Cat" exists. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(app.createdMessage('Cat', 1, 2, ['cat', 'CAT'], 'Ctrl'),
    'Created node "Cat". 1 connection now goes to it. 2 other missing names can now only be removed, as they clash with "Cat". 2 connections still go to missing nodes. Ctrl+Z undoes this.');
  assert.strictEqual(app.removedMessage('Dog', 'Cat', 2, 'Ctrl'),
    'Removed the connection from "Dog" to "Cat". 2 connections still go to missing nodes. Ctrl+Z undoes this.');
  const create = { edit: 'createMissingTarget', info: { name: 'Cat' } };
  const remove = { edit: 'deleteConnection', info: { connection: { from: 'Dog', to: 'Cat', label: 'chases' } } };
  assert.strictEqual(app.undoMessage('undo', null), 'Nothing to undo.');
  assert.strictEqual(app.undoMessage('redo', null), 'Nothing to redo.');
  assert.strictEqual(app.undoMessage('undo', create, 1, 3), 'Undid creating node "Cat". 3 connections still go to missing nodes.');
  assert.strictEqual(app.undoMessage('undo', create, 0, 2),
    'Undid creating node "Cat". 2 connections go to missing nodes again, so the file can\'t be downloaded until they are fixed.');
  assert.strictEqual(app.undoMessage('undo', remove, 0, 1),
    'Undid removing the connection from "Dog" to "Cat". 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.');
  assert.strictEqual(app.undoMessage('redo', remove, 1, 0),
    'Redid removing the connection from "Dog" to "Cat". Every connection now goes to a node in the file, so you can download it.');
  assert.strictEqual(app.undoMessage('redo', create, 3, 1), 'Redid creating node "Cat". 1 connection still goes to a missing node.');
  assert.strictEqual(app.undoMessage('undo', { edit: 'renameNode', info: {} }, 0, 0), 'Undid the last change.');
  assert.strictEqual(app.undoMessage('redo', { edit: 'renameNode', info: {} }, 0, 0), 'Redid the last change.');
});

test('T10: undoShortcut - Ctrl/Cmd+Z undoes, with Shift redoes; never in text fields, with Alt or while composing', () => {
  const k = (extra) => Object.assign({ key: 'z', code: 'KeyZ', target: { tagName: 'BODY' } }, extra);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ metaKey: true })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 'Z' })), 'undo', 'Caps Lock');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, shiftKey: true, key: 'Z' })), 'redo');
  assert.strictEqual(app.undoShortcut(k({ metaKey: true, shiftKey: true, key: 'z' })), 'redo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 'я' })), 'undo', 'a non-Latin layout uses the key position');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 'y', code: 'KeyZ' })), null, 'German layout: the Z position types y');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: ';', code: 'KeyZ' })), null, 'Dvorak: the Z position types ;');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 'Unidentified', code: 'KeyZ' })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, shiftKey: true, key: 'Я', code: 'KeyZ' })), 'redo');
  assert.strictEqual(app.undoShortcut(k({})), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, altKey: true })), null, 'AltGr');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, isComposing: true })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, keyCode: 229 })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'INPUT' } })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'TEXTAREA' } })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, target: { tagName: 'BUTTON' } })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true, key: 's', code: 'KeyS' })), null);
  assert.strictEqual(app.undoShortcut(null), null);
  const throwing = { get ctrlKey() { throw new Error('x'); } };
  assert.strictEqual(app.undoShortcut(throwing), null, 'never throws');
});

test('T10: focusAfterSettle', () => {
  const g = (to, rows, canCreate) => ({ to, canCreate: canCreate !== false, rows: Array.from({ length: rows }, (_, i) => ({ from: 'F' + i, label: '' })) });
  const before = [g('A', 1), g('B', 3), g('C', 1)];
  // Remove, group still there: the next Remove, or the previous one if it was last.
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'remove', to: 'B', row: 0 }, [g('A', 1), g('B', 2), g('C', 1)]), { target: 'group', group: 1, row: 0 });
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'remove', to: 'B', row: 2 }, [g('A', 1), g('B', 2), g('C', 1)]), { target: 'group', group: 1, row: 1 });
  // Remove that empties the group, or Create: the next group's first button, else the previous group's.
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'remove', to: 'A', row: 0 }, [g('B', 3), g('C', 1)]), { target: 'group', group: 0, row: -1 });
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'create', to: 'B' }, [g('A', 1), g('C', 1)]), { target: 'group', group: 1, row: -1 });
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'create', to: 'C' }, [g('A', 1), g('B', 3)]), { target: 'group', group: 1, row: -1 });
  // Nothing left.
  assert.deepStrictEqual(app.focusAfterSettle([g('A', 1)], { kind: 'create', to: 'A' }, []), { target: 'download' });
  // Undo or redo: the first group that came back, else leave focus.
  assert.deepStrictEqual(app.focusAfterSettle([g('A', 1), g('C', 1)], { kind: 'undo' }, before), { target: 'group', group: 1, row: -1 });
  assert.deepStrictEqual(app.focusAfterSettle(before, { kind: 'redo' }, [g('A', 1)]), { target: 'none' });
  assert.deepStrictEqual(app.focusAfterSettle([], { kind: 'undo' }, []), { target: 'none' });
});

// ================================================================ model round trip

test('T10 model: Create and Remove through the history; undo brings the problem back and blocks saving', () => {
  const doc = Model.parseOntology(fileText(animalsPlus([['Dog', 'Cat', 'chases']]))).doc;
  const missingBefore = Model.findMissingTargets(doc);
  assert.strictEqual(missingBefore.length, 1);
  let h = Model.startHistory(doc);
  assert.strictEqual(Model.saveOntology(Model.currentDoc(h)).ok, false);

  // Create.
  const c = Model.applyEdit(h, 'createMissingTarget', 'Cat');
  assert.strictEqual(c.ok, true);
  assert.strictEqual(Model.canSave(Model.currentDoc(c.history)), true);
  assert.strictEqual(Model.saveOntology(Model.currentDoc(c.history)).ok, true);
  const u = Model.undo(c.history);
  assert.strictEqual(Model.canSave(Model.currentDoc(u.history)), false);
  assert.deepStrictEqual(Model.findMissingTargets(Model.currentDoc(u.history)), missingBefore);
  assert.strictEqual(Model.saveOntology(Model.currentDoc(u.history)).error.code, 'missing-targets');

  // Remove.
  const r = Model.applyEdit(h, 'deleteConnection', { from: 'Dog', to: 'Cat', label: 'chases' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(Model.canSave(Model.currentDoc(r.history)), true);
  const ur = Model.undo(r.history);
  assert.strictEqual(Model.canSave(Model.currentDoc(ur.history)), false);
  assert.deepStrictEqual(Model.findMissingTargets(Model.currentDoc(ur.history)), missingBefore);

  // Saved after the fix, then undone: unsaved again.
  h = Model.markSaved(r.history);
  assert.strictEqual(Model.isUnsaved(h), false);
  assert.strictEqual(Model.isUnsaved(Model.undo(h).history), true);
});

// ================================================================ stand-in DOM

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
      type: '', clicks: 0, scrolledIntoView: 0,
      _text: '',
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
  // The page's elements, nested as in index.html where it matters.
  const ids = ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'download-note', 'file-status', 'file-name', 'messages',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-empty', 'status-line', 'panel', 'problems', 'problems-heading', 'problems-intro', 'problems-list', 'panel-empty',
    'drop-overlay', 'workspace'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  for (const id of ['problems-heading', 'problems-intro', 'problems-list']) byId.problems.appendChild(byId[id]);
  byId.panel.appendChild(byId.problems);
  byId.panel.appendChild(byId['panel-empty']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'file-name', 'panel']) body.appendChild(byId[id]);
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
      layout(o) { return { run() { if (o.stop) o.stop(); } }; }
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
        return {
          length: defs.length, getElementById() { return { style() {} }; },
          restore() {
            // log.restoreThrowsFor(ids): fail inside the layout's stop callback.
            if (log.restoreThrowsFor && log.restoreThrowsFor(inst.nodes.map(x => x.data.id))) throw new Error('restore failed');
            for (const d of defs) inst.edges.push(d);
          }
        };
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
  const dl = { blobs: [], clicks: [] };
  const log = { instances: [], edits: [] };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol,
    document,
    Blob: class { constructor(parts) { this.parts = parts; dl.blobs.push(this); } },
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
  // Records the page's history and every edit it applies.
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
  // Counts the page's own (trial) createMissingTarget calls.
  log.trials = 0;
  const createMissingTarget = M.createMissingTarget;
  M.createMissingTarget = function () { log.trials++; return createMissingTarget.apply(null, arguments); };
  for (const name of ['undo', 'redo']) {
    const orig = M[name];
    M[name] = function (h) { const r = orig(h); log.current = r.history; return r; };
  }
  const origCreate = document.createElement;
  document.createElement = tag => {
    const e = origCreate(tag);
    if (tag === 'a') e.click = () => { dl.clicks.push(e.download); };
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
  async function open(name, text) {
    els['file-input'].files = [{ name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) }];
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
  function groups() {
    return els['problems-list'].children.map(li => {
      const title = li.children.find(c => c.className === 'problem-title');
      const rows = li.children.find(c => c.className === 'problem-rows');
      const count = li.children.find(c => c.className === 'problem-count');
      const reason = li.children.find(c => c.className === 'problem-reason');
      const create = title.children.find(c => c.tagName === 'BUTTON') || null;
      return {
        li, title: title.children[0].textContent, create, count: count ? count.textContent : null,
        reason: reason ? reason.textContent : null,
        rows: rows.children.map(r => ({ text: r.children[0].textContent, button: r.children[1] }))
      };
    });
  }
  const msg = () => els.messages.textContent;
  const isError = () => els.messages.className === 'has-message is-error';
  const current = () => M.currentDoc(log.current);
  return { els, document, M, log, dl, settle, open, key, groups, msg, isError, current };
}

// ================================================================ page

test('T10 page: a file with connections to missing nodes opens and lists them, grouped by name (AC 7)', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  assert.strictEqual(p.msg(), 'Opened animals.json: 4 nodes, 7 connections. 3 connections go to nodes that are not in the file, so they are not drawn. Fix them in "Connections to missing nodes" before downloading.');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 7 connections (3 to missing nodes)');
  assert.strictEqual(p.els.problems.hidden, false);
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (3)');
  assert.strictEqual(p.els['problems-intro'].textContent, app.PROBLEMS_INTRO);
  const g = p.groups();
  assert.deepStrictEqual(g.map(x => x.title), ['No node called "Cat"', 'No node called "Ghost"']);
  assert.strictEqual(g[0].count, '2 connections go to it.');
  assert.strictEqual(g[1].count, null);
  assert.strictEqual(g[0].create.textContent, 'Create node');
  assert.strictEqual(g[0].create.getAttribute('aria-label'), 'Create node "Cat"');
  assert.deepStrictEqual(g[0].rows.map(r => r.text), ['From "Dog", labelled "chases"', 'From "Person", labelled "feeds"']);
  assert.deepStrictEqual(g[1].rows.map(r => r.text), ['From "Person", no label']);
  assert.strictEqual(g[0].rows[0].button.textContent, 'Remove connection');
  assert.strictEqual(g[0].rows[0].button.getAttribute('aria-label'), 'Remove connection from "Dog", labelled "chases", to "Cat"');
  assert.strictEqual(g[1].rows[0].button.getAttribute('aria-label'), 'Remove connection from "Person", no label, to "Ghost"');
  // Names are in <bdi> elements.
  assert.strictEqual(g[0].li.children[0].children[0].children[1].tagName, 'BDI');
  // The Download button is described while problems exist.
  assert.strictEqual(p.els['btn-download'].getAttribute('aria-describedby'), 'download-note');
  assert.strictEqual(p.els['download-note'].textContent, '3 connections to missing nodes must be fixed first.');
  // A file with none: the list is hidden.
  await p.open('clean.json', ANIMALS);
  assert.strictEqual(p.els.problems.hidden, true);
  assert.strictEqual(p.els['problems-list'].children.length, 0);
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  assert.strictEqual(p.els['btn-download'].getAttribute('aria-describedby'), null);
});

test('T10 page: a name that cannot be used for a node offers only "Remove connection"', async () => {
  const p = bootPage();
  const text = fileText([n('Cat'), n('Dog', [{ to: 'cat', label: '' }, { to: 'Cat', label: 'x' }])])
    .replace('"connections": []', '"connections": [{ "to": "#", "label": "" }]');
  await p.open('a.json', text);
  const g = p.groups();
  assert.deepStrictEqual(g.map(x => x.title), ['No node called ""', 'No node called "cat"']);
  for (const x of g) {
    assert.strictEqual(x.create, null, 'no Create button, not even a disabled one');
    assert.strictEqual(x.rows.length, 1);
  }
  assert.strictEqual(g[0].reason, 'The name is blank, so no node can be created for it. Remove the connection.');
  assert.strictEqual(g[1].reason, 'A node can\'t be called "cat" because there is already a node called "Cat". Remove the connection.');
});

test('T10 page: Create calls createMissingTarget, settles every connection to the name, and is undone in one step', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  const g = p.groups();
  g[0].create.focus();
  g[0].create.fire('click');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(p.log.edits)), [{ edit: 'createMissingTarget', args: ['Cat'] }]);
  assert.strictEqual(p.current().nodes.at(-1).name, 'Cat');
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "Cat". 2 connections now go to it. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(p.isError(), false);
  assert.strictEqual(p.els['problems-heading'].textContent, 'Connections to missing nodes (1)');
  assert.strictEqual(p.els['status-line'].textContent, '5 nodes, 7 connections (1 to a missing node)');
  const after = p.groups();
  assert.deepStrictEqual(after.map(x => x.title), ['No node called "Ghost"']);
  assert.strictEqual(p.document.activeElement, after[0].create, 'focus goes to the next group\'s first button');
  // The new node is drawn (a new drawing with 5 nodes).
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 5);
  // Undo with Ctrl+Z, from the page (focus on a button).
  const e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.current().nodes.length, 4);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid creating node "Cat". 3 connections still go to missing nodes.');
  assert.deepStrictEqual(p.groups().map(x => x.title), ['No node called "Cat"', 'No node called "Ghost"']);
  assert.strictEqual(p.document.activeElement, p.groups()[0].create, 'focus goes to the group that came back');
  // Redo.
  p.key('Z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid creating node "Cat". 1 connection still goes to a missing node.');
  assert.strictEqual(p.current().nodes.length, 5);
});

test('T10 page: Create that makes another name unusable says so', async () => {
  const p = bootPage();
  await p.open('a.json', fileText([n('Dog', [{ to: 'Cat', label: '' }, { to: 'cat', label: 'x' }])]));
  assert.deepStrictEqual(p.groups().map(x => !!x.create), [true, true]);
  p.groups()[0].create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "Cat". 1 connection now goes to it. "cat" can now only be removed, as a node called "Cat" exists. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  const g = p.groups();
  assert.strictEqual(g[0].create, null);
  assert.strictEqual(g[0].reason, 'A node can\'t be called "cat" because there is already a node called "Cat". Remove the connection.');
});

test('T10 page: Remove calls deleteConnection for that connection only; focus moves to the next Remove', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  const drawingsBefore = p.log.instances.length;
  const b = p.groups()[0].rows[0].button;
  b.focus();
  b.fire('click');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(p.log.edits)), [{ edit: 'deleteConnection', args: [{ from: 'Dog', to: 'Cat', label: 'chases' }] }]); // the page runs in another realm
  await p.settle();
  assert.strictEqual(p.msg(), 'Removed the connection from "Dog" to "Cat". 2 connections still go to missing nodes. Ctrl+Z undoes this.');
  const g = p.groups();
  assert.deepStrictEqual(g[0].rows.map(r => r.text), ['From "Person", labelled "feeds"']);
  assert.strictEqual(g[0].count, null);
  assert.strictEqual(p.document.activeElement, g[0].rows[0].button);
  assert.strictEqual(p.log.instances.length, drawingsBefore, 'nothing drawn changed, so the graph is not redrawn');
  // The last one in a group, which empties it: the next group's first button.
  g[0].rows[0].button.fire('click');
  assert.strictEqual(p.document.activeElement, p.groups()[0].create);
  assert.deepStrictEqual(p.groups().map(x => x.title), ['No node called "Ghost"']);
  // The last of all: focus goes to Download.
  p.groups()[0].rows[0].button.fire('click');
  assert.strictEqual(p.els.problems.hidden, true);
  assert.strictEqual(p.document.activeElement, p.els['btn-download']);
  await p.settle();
  assert.strictEqual(p.msg(), 'Removed the connection from "Person" to "Ghost". Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
});

test('T10 page: Download and Ctrl/Cmd+S are refused while problems are listed; then work; undo blocks saving again (AC 7, D6)', async () => {
  const p = bootPage({ platform: 'MacIntel' });
  await p.open('animals.json', fileText(animalsPlus([['Dog', 'Cat', 'chases']])));
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.clicks.length, 0);
  assert.strictEqual(p.isError(), true);
  assert.strictEqual(p.msg(), 'Couldn\'t download animals.json: 1 connection goes to a node that is not in the file. Create that node or remove the connection in "Connections to missing nodes".');
  assert.strictEqual(p.document.activeElement, p.els['problems-heading'], 'focus moves to the list');
  assert.ok(p.els['problems-heading'].scrolledIntoView > 0);
  const e = p.key('s', { metaKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 0);
  // Settle it, then Download works.
  p.groups()[0].create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "Cat". 1 connection now goes to it. Every connection now goes to a node in the file, so you can download it. Cmd+Z undoes this.');
  p.key('s', { metaKey: true });
  assert.deepStrictEqual(p.dl.clicks, ['animals.json']);
  assert.strictEqual(p.M.isUnsaved(p.log.current), false);
  await p.settle();
  assert.match(p.msg(), /^Downloaded animals\.json: 5 nodes, 5 connections\./);
  // Undo (focus on Download, not in the list): the problem is listed again and saving is blocked.
  p.key('z', { metaKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid creating node "Cat". 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.');
  assert.strictEqual(p.document.activeElement, p.els['btn-download'], 'focus stays outside the list');
  assert.strictEqual(p.M.isUnsaved(p.log.current), true);
  assert.deepStrictEqual(p.groups().map(x => x.title), ['No node called "Cat"']);
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.dl.clicks.length, 1, 'refused again');
});

test('T10 page: undo keys - nothing to undo, held key acts once, the file name box keeps its own undo', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  assert.strictEqual(p.isError(), false);
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to redo.');
  p.groups()[1].rows[0].button.fire('click');
  p.groups()[0].rows[0].button.fire('click');
  assert.strictEqual(p.log.current.at, 2);
  const held = p.key('z', { ctrlKey: true, repeat: true });
  assert.strictEqual(held.defaultPrevented, true);
  assert.strictEqual(p.log.current.at, 2, 'a held key does nothing more');
  p.key('z', { ctrlKey: true });
  assert.strictEqual(p.log.current.at, 1);
  // In the file name box the key is left to the box.
  p.els['file-name'].focus();
  const inBox = p.key('z', { ctrlKey: true });
  assert.strictEqual(inBox.defaultPrevented, false);
  assert.strictEqual(p.log.current.at, 1);
  // While composing, nothing happens.
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true, isComposing: true });
  assert.strictEqual(p.log.current.at, 1);
});

test('T10 page: undo inside the list keeps focus on the same button; a list rebuilt after download keeps focus', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  p.groups()[0].rows[0].button.fire('click'); // Dog -> Cat removed
  const feeds = p.groups()[0].rows[0].button;
  assert.strictEqual(p.document.activeElement, feeds);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Dog" to "Cat". 3 connections still go to missing nodes.');
  const g = p.groups();
  assert.strictEqual(g[0].rows.length, 2);
  assert.strictEqual(p.document.activeElement, g[0].rows[1].button, 'still on the Remove for Person -> Cat');
  // Redo removes nothing that is focused: focus stays.
  p.key('z', { ctrlKey: true, shiftKey: true });
  assert.strictEqual(p.document.activeElement, p.groups()[0].rows[0].button);
});

test('T10 page: if the graph can\'t be drawn after Create, undo or redo, the change is not made and the message says so', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  // Drawing any graph with the node "Cat" fails inside the layout's stop callback.
  p.log.restoreThrowsFor = ids => ids.includes('nCat');
  const create = p.groups()[0].create;
  create.focus();
  create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), app.changeFailedMessage());
  assert.strictEqual(p.msg(), 'Couldn\'t make that change. Something went wrong while drawing the graph. The current graph has not changed.');
  assert.strictEqual(p.isError(), true);
  // (log.current is the edit's result, which the page did not keep.)
  assert.deepStrictEqual(p.groups().map(x => x.title), ['No node called "Cat"', 'No node called "Ghost"']);
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 7 connections (3 to missing nodes)');
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 4, 'the previous graph is drawn again');
  assert.strictEqual(p.log.instances.at(-1).edges.length, 4);
  assert.strictEqual(p.document.activeElement, p.groups()[0].create, 'focus stays on the same button');
  // The history the page uses is the one from before: undo has nothing to undo.
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  // Redo that fails: Create works while drawing works, then undo; redo with drawing broken.
  p.log.restoreThrowsFor = null;
  p.groups()[0].create.fire('click');
  assert.strictEqual(p.current().nodes.length, 5);
  p.key('z', { ctrlKey: true });
  assert.strictEqual(p.current().nodes.length, 4);
  p.log.restoreThrowsFor = ids => ids.includes('nCat');
  p.key('Z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), app.changeFailedMessage());
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 7 connections (3 to missing nodes)', 'redo not made');
  assert.strictEqual(p.log.instances.at(-1).nodes.length, 4);
  // Once drawing works again, redo still works (the step is still there).
  p.log.restoreThrowsFor = null;
  p.key('Z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid creating node "Cat". 1 connection still goes to a missing node.');
});

test('T10 page: the reason a name is remove-only is worked out once until the node names change', async () => {
  // 1,000 nodes, each with a connection to its own name in lower case
  // (a clash, so remove-only), plus one name that can be created.
  const nodes = [];
  for (let i = 0; i < 1000; i++) nodes.push(n('N' + i, [{ to: 'n' + i, label: '' }]));
  nodes[0].connections.push({ to: 'Ghost', label: '' });
  const p = bootPage();
  await p.open('many.json', fileText(nodes));
  assert.strictEqual(p.groups().length, 1001);
  assert.strictEqual(p.log.trials, 1000, 'one trial per remove-only name');
  p.groups()[5].rows[0].button.fire('click'); // Remove: node names unchanged
  assert.strictEqual(p.groups().length, 1000);
  assert.strictEqual(p.log.trials, 1000, 'Remove runs no trial again');
  p.key('z', { ctrlKey: true }); // undo Remove: names unchanged
  assert.strictEqual(p.groups().length, 1001);
  assert.strictEqual(p.log.trials, 1000);
  const ghost = p.groups().find(g => g.title === 'No node called "Ghost"');
  ghost.create.fire('click'); // Create: the node names change
  assert.strictEqual(p.log.trials, 2000);
  assert.strictEqual(p.groups()[0].reason, 'A node can\'t be called "n0" because there is already a node called "N0". Remove the connection.');
});

test('T10 page: undo keys do nothing while a file is opening, so "Opening…" stays', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  p.groups()[0].rows[0].button.fire('click');
  const at = p.log.current.at;
  let release;
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(r => { release = r; }) }];
  p.els['file-input'].fire('change');
  const opening = p.msg();
  assert.match(opening, /^Opening slow\.json/);
  const e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.log.current.at, at, 'nothing undone');
  assert.strictEqual(p.msg(), opening);
  release(ANIMALS);
  await p.settle();
  assert.match(p.msg(), /^Opened slow\.json/);
});

test('T10 page: names show as text, never as HTML', async () => {
  const p = bootPage();
  const evil = '<img src=x onerror=alert(1)>';
  await p.open('a.json', fileText([n('<b>Dog</b>', [{ to: evil, label: '<i>x</i>' }])]));
  const g = p.groups();
  assert.strictEqual(g[0].title, 'No node called "' + evil + '"');
  assert.strictEqual(g[0].rows[0].text, 'From "<b>Dog</b>", labelled "<i>x</i>"');
  g[0].create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Created node "<img src=x onerror=alert(1)>". 1 connection now goes to it. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
});

test('T10 page: New hides the list', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.els.problems.hidden, true);
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
});

// ================================================================ markup and style

// Updated in Task 13: "Nothing selected." and the node's details come
// before the problems section.
test('T10: index.html has the problems section in the panel, hidden, after "Nothing selected."', () => {
  const panel = HTML.match(/<section id="panel"[\s\S]*?<\/main>/)[0];
  assert.match(panel, /<section id="problems" aria-labelledby="problems-heading" hidden>\s*<h3 id="problems-heading" tabindex="-1">Connections to missing nodes<\/h3>\s*<p id="problems-intro"><\/p>\s*<ul id="problems-list"><\/ul>\s*<\/section>/);
  assert.ok(panel.indexOf('id="panel-heading"') < panel.indexOf('id="problems"'));
  assert.ok(panel.indexOf('id="panel-empty"') < panel.indexOf('id="problems"'));
  assert.ok(panel.indexOf('id="node-details"') < panel.indexOf('id="problems"'));
  assert.match(HTML, /<span id="download-note" hidden><\/span>/);
});

test('T10: style.css - status line wraps; the list scrolls with room for the focus ring', () => {
  const rule = sel => {
    const i = CSS.indexOf(sel + ' {');
    assert.ok(i >= 0, sel);
    return CSS.slice(i, CSS.indexOf('}', i));
  };
  assert.match(rule('#status-line'), /white-space:\s*normal/);
  assert.doesNotMatch(rule('#status-line'), /text-overflow/);
  const list = rule('#problems-list');
  assert.match(list, /max-height:\s*min\(28rem, 55vh\)/);
  assert.match(list, /overflow:\s*auto/);
  assert.match(list, /padding:\s*6px/);
  assert.match(CSS, /#problems-list \{\s*max-height:\s*min\(22rem, 55vh\);/);
  // Tabbing keeps a scrolled-to button's ring off the list's edge.
  assert.match(list, /scroll-padding:\s*8px/);
  assert.match(rule('#problems .file-text'), /white-space:\s*pre-wrap/);
  assert.match(rule('#problems'), /background:\s*#fff8c5/);
  assert.match(rule('#problems'), /border-left:\s*4px solid #9a6700/);
  // Compact groups: buttons in the list are smaller but at least 2.25rem tall.
  assert.match(rule('#problems-list button'), /min-height:\s*2\.25rem/);
  // Every window scroll area keeps a focus ring off its edge when tabbing.
  assert.match(rule('#panel'), /scroll-padding:\s*8px/);
  // Wide and tall: the panel is a grid and the problems box shares its rows
  // (subgrid), so the box always holds its list and the list takes the spare
  // height. Its floor (6rem) is at most one group's height, so the list is never
  // taller than its content; there is no fixed min(14rem, 35vh) floor any more.
  const tall = CSS.slice(CSS.indexOf('@media (min-width: 48rem) and (min-height: 35rem)'), CSS.indexOf('@media (min-width: 48rem) and (max-height: 34.999rem)'));
  assert.ok(tall.length > 0);
  assert.match(tall, /@supports \(grid-template-rows: subgrid\)/);
  assert.match(tall, /#panel \{[^}]*display:\s*grid;[^}]*align-content:\s*start/);
  assert.match(tall, /#panel > #problems:not\(\[hidden\]\) \{[^}]*grid-row:\s*span 3;[^}]*display:\s*grid;[^}]*grid-template-rows:\s*subgrid/);
  assert.match(tall, /#problems > #problems-list \{[^}]*min-height:\s*6rem;[^}]*max-height:\s*none/);
  assert.doesNotMatch(CSS, /min\(14rem, 35vh\)/);
  // Wide but short: the panel scrolls and the list keeps about the panel's
  // visible height (at least 10rem; max-height only, so never taller than its content).
  const short = CSS.slice(CSS.indexOf('@media (min-width: 48rem) and (max-height: 34.999rem)'), CSS.indexOf('@media (max-width: 47.999rem)'));
  assert.match(short, /#problems-list \{[^}]*max-height:\s*max\(10rem, 100dvh - 10rem\)/);
  assert.doesNotMatch(short, /min-height/);
});

test('T10 fix 3: style.css - the hidden attribute always hides the problems box, on every width', () => {
  assert.match(CSS, /#problems\[hidden\] \{\s*display:\s*none;\s*\}/);
  // Every rule that gives the problems box itself a display other than none
  // must either be weaker than #problems[hidden] (just "#problems") or skip a
  // hidden box with :not([hidden]). Node can't apply CSS, so check the text.
  const rules = [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  let found = 0;
  for (const [, selText, body] of rules) {
    const display = body.match(/(?:^|;)\s*display:\s*([^;]+)/);
    if (!display || display[1].trim() === 'none') continue;
    for (const sel of selText.split(',').map(x => x.trim())) {
      const last = sel.split(/[\s>+~]+/).pop();
      if (!/#problems(?![-\w])/.test(last)) continue;
      found++;
      assert.ok(sel === '#problems' || last.includes(':not([hidden])'), 'hidden must win over: ' + sel);
    }
  }
  assert.ok(found >= 1, 'the wide rule that shows the box as a grid was checked');
});

test('T10 fix 2: shortcut keys - another Latin letter in the S or Z position never counts, accented or not', () => {
  const save = (key, code) => app.isSaveShortcut({ ctrlKey: true, key, code });
  const undo = (key, code, extra) => app.undoShortcut(Object.assign({ ctrlKey: true, key, code, target: { tagName: 'BUTTON' } }, extra || {}));
  for (const key of ['é', 'É', 'ş', 'Ş', 'ß', 'ž', 'ø', 'ñ', 'ł', 'ə', 'ı', 'f']) {
    assert.strictEqual(save(key, 'KeyS'), false, 'save ' + key);
    assert.strictEqual(undo(key, 'KeyZ'), null, 'undo ' + key);
    assert.strictEqual(undo(key.toUpperCase().slice(0, 1), 'KeyZ', { shiftKey: true }), null, 'redo ' + key);
  }
  // Non-Latin letters in the right position still count.
  for (const [key, script] of [['я', 'Cyrillic'], ['ζ', 'Greek'], ['ז', 'Hebrew'], ['ظ', 'Arabic'], ['ზ', 'Georgian'], ['զ', 'Armenian'], ['ซ', 'Thai']]) {
    assert.strictEqual(undo(key, 'KeyZ'), 'undo', script);
    assert.strictEqual(save(key, 'KeyS'), true, script);
  }
  // The letters themselves still count wherever they are.
  assert.strictEqual(undo('z', 'KeyY'), 'undo');
  assert.strictEqual(save('S', 'Semicolon'), true);
});

test('T10 fix 2: if the previous graph can\'t be drawn again either, the message does not say the graph is unchanged', async () => {
  assert.strictEqual(app.changeFailedMessage(true), 'Couldn\'t make that change. Something went wrong while drawing the graph.');
  assert.strictEqual(app.drawFailedMessage('a.json', true), 'Couldn\'t open a.json. Something went wrong while drawing the graph.');
  assert.strictEqual(app.changeFailedMessage(), 'Couldn\'t make that change. Something went wrong while drawing the graph. The current graph has not changed.');
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  // Every graph with "Dog" fails: both the edited one and the previous one.
  p.log.restoreThrowsFor = ids => ids.includes('nDog');
  p.groups()[0].create.fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), app.changeFailedMessage(true));
  assert.strictEqual(p.isError(), true);
  // The page keeps the previous history.
  p.log.restoreThrowsFor = null;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  // The same when opening a file: no graph can be drawn, old or new.
  p.log.restoreThrowsFor = () => true;
  await p.open('other.json', MISSING_TEXT);
  assert.strictEqual(p.msg(), app.drawFailedMessage('other.json', true));
  assert.strictEqual(p.isError(), true);
});

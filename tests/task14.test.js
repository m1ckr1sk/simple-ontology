'use strict';

// Task 14 tests: adding and editing nodes, with undo and redo. The pure
// helpers (carryName, startPositions, easing, the name checks and all the
// wording); the markup and styles; and app.js run against a stand-in DOM
// and a stand-in Cytoscape (as in task13.test.js, plus double-taps, the
// positions nodes are added at, the layouts run, and a controllable
// animation frame and clock): renaming (AC 4), a refused name (AC 6), the
// "New node" form, smart undo in the boxes, F2, applying typing before
// other actions (flushPanel), the glide after an edit, and putting things
// back when drawing fails.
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

// ================================================================ pure helpers

test('T14: carryName - a rename edit or redo maps old to new, undo maps back; anything else unchanged', () => {
  const step = { edit: 'renameNode', info: { changed: true, oldName: 'Animal', name: 'Creature' } };
  assert.strictEqual(app.carryName('Animal', step, 'edit'), 'Creature');
  assert.strictEqual(app.carryName('Animal', step, 'redo'), 'Creature');
  assert.strictEqual(app.carryName('Creature', step, 'undo'), 'Animal');
  assert.strictEqual(app.carryName('Creature', step, 'edit'), 'Creature', 'already the new name');
  assert.strictEqual(app.carryName('Animal', step, 'undo'), 'Animal');
  assert.strictEqual(app.carryName('Dog', step, 'edit'), 'Dog');
  assert.strictEqual(app.carryName(null, step, 'edit'), null);
  assert.strictEqual(app.carryName('Animal', { edit: 'addNode', info: { name: 'Animal' } }, 'edit'), 'Animal');
  assert.strictEqual(app.carryName('Animal', null, 'edit'), 'Animal');
  assert.strictEqual(app.carryName('Animal', { edit: 'renameNode', info: { changed: false, oldName: 'Animal', name: 'Animal' } }, 'edit'), 'Animal');
  assert.strictEqual(app.carryName('Animal', { edit: 'renameNode' }, 'edit'), 'Animal', 'no info: unchanged');
});

test('T14: startPositions - known positions kept; new nodes at the click, else between neighbours, else the centre', () => {
  const doc = { nodes: [n('A', [['B']]), n('B'), n('C', [['A'], ['B']]), n('D'), n('E')] };
  const els = app.docToElements(doc, null, () => 10);
  const known = new Map([['A', { x: 0, y: 0 }], ['B', { x: 100, y: 50 }]]);
  const centre = { x: 500, y: 500 };
  let p = app.startPositions(els, known, null, centre);
  assert.deepStrictEqual(p.get('nA'), { x: 0, y: 0 });
  assert.deepStrictEqual(p.get('nB'), { x: 100, y: 50 });
  assert.deepStrictEqual(p.get('nC'), { x: 50, y: 25 }, 'the average of its known neighbours (first new node: no offset)');
  const d = p.get('nD');
  const e = p.get('nE');
  assert.ok(Math.hypot(d.x - 500, d.y - 500) > 1 && Math.hypot(d.x - 500, d.y - 500) < 40, 'near the centre, a little off');
  assert.ok(Math.hypot(e.x - d.x, e.y - d.y) > 5, 'new nodes do not start on top of each other');
  assert.deepStrictEqual(app.startPositions(els, known, null, centre), p, 'deterministic');
  // A double-click point wins for new nodes.
  p = app.startPositions(els, known, { x: -300, y: 40 }, centre);
  assert.deepStrictEqual(p.get('nC'), { x: -300, y: 40 });
  assert.deepStrictEqual(p.get('nA'), { x: 0, y: 0 });
  // Odd input never throws; a missing centre is the origin.
  assert.deepStrictEqual(app.startPositions(null, null, null, null).size, 0);
  assert.deepStrictEqual(app.startPositions(app.docToElements({ nodes: [n('X')] }, null), null, null, null).get('nX'), { x: 0, y: 0 });
});

test('T14: easeInOut and tweenView - ends exact, eased in the middle, straight lines on screen', () => {
  assert.strictEqual(app.easeInOut(0), 0);
  assert.strictEqual(app.easeInOut(1), 1);
  assert.strictEqual(app.easeInOut(0.5), 0.5);
  assert.ok(app.easeInOut(0.1) < 0.1 && app.easeInOut(0.9) > 0.9, 'slow at both ends');
  let last = -1;
  for (let t = 0; t <= 1.0001; t += 0.05) { const v = app.easeInOut(t); assert.ok(v >= last); last = v; }
  assert.strictEqual(app.easeInOut(-3), 0);
  assert.strictEqual(app.easeInOut(7), 1);
  assert.strictEqual(app.easeInOut(NaN), 1);
  const from = { zoom: 1, pan: { x: 0, y: 0 } };
  const to = { zoom: 2, pan: { x: 100, y: -50 } };
  assert.deepStrictEqual(app.tweenView(from, to, 0), from);
  assert.deepStrictEqual(app.tweenView(from, to, 1), to);
  assert.deepStrictEqual(app.tweenView(from, to, 0.5), { zoom: 1.5, pan: { x: 50, y: -25 } });
  assert.deepStrictEqual(app.tweenView(from, to, 2), to, 'clamped');
});

test('T14: inputText - a one-line box shows a name without its line breaks', () => {
  assert.strictEqual(app.inputText('A\nB\r\nC'), 'ABC');
  assert.strictEqual(app.inputText('Dog'), 'Dog');
});

test('T14: nameFieldError - the model\'s checks, the page\'s shorter wording (AC 6)', () => {
  const doc = animalsDoc();
  assert.strictEqual(app.nameFieldError(doc, 'Cat', null), null);
  assert.deepStrictEqual(app.nameFieldError(doc, 'dog', null), {
    code: 'duplicate', otherName: 'Dog',
    message: 'There is already a node called "Dog". Names must differ by more than capital letters or spaces. The node isn\'t added until the name is fixed. Escape cancels.'
  });
  assert.strictEqual(app.nameFieldError(doc, '  DOG ', 'Animal').message,
    'There is already a node called "Dog". Names must differ by more than capital letters or spaces. Until this is fixed, the node keeps the name "Animal". Escape puts it back.');
  assert.strictEqual(app.nameFieldError(doc, '   ', null).message,
    'Type a name. It can\'t be blank or only spaces. The node isn\'t added until the name is fixed. Escape cancels.');
  assert.strictEqual(app.nameFieldError(doc, '', 'Dog').code, 'blank');
  assert.strictEqual(app.nameFieldError(doc, 'bad\uD800', null).message,
    'This name contains a broken character, so it can\'t be saved. Retype the name. The node isn\'t added until the name is fixed. Escape cancels.');
  // A node may keep its name, or change only its case or spacing.
  assert.strictEqual(app.nameFieldError(doc, 'Dog', 'Dog'), null);
  assert.strictEqual(app.nameFieldError(doc, ' Dog ', 'Dog'), null);
  assert.strictEqual(app.nameFieldError(doc, 'DOG', 'Dog'), null);
  assert.strictEqual(app.nameFieldError(doc, 'Creature', 'Animal'), null);
  // An unknown error code keeps the model's own message.
  assert.strictEqual(app.fieldError({ code: 'odd', message: 'Odd.' }, null).message, 'Odd. The node isn\'t added until the name is fixed. Escape cancels.');
  assert.strictEqual(app.fieldError(null, 'A').code, 'other');
});

test('T14: wording - added, renamed (AC 4), described', () => {
  assert.strictEqual(app.addedMessage('Cat', 0, 0, [], 'Ctrl'), 'Added node "Cat". Ctrl+Z undoes this.');
  assert.strictEqual(app.addedMessage('Cat', 2, 1, [], 'Cmd'),
    'Added node "Cat". 2 connections that went to a missing node now go to it. 1 connection still goes to a missing node. Cmd+Z undoes this.');
  assert.strictEqual(app.addedMessage('Cat', 1, 0, [], 'Ctrl'),
    'Added node "Cat". 1 connection that went to a missing node now goes to it. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
  assert.strictEqual(app.addedMessage('Cat', 1, 1, ['cat'], 'Ctrl'),
    'Added node "Cat". 1 connection that went to a missing node now goes to it. "cat" can now only be removed, as a node called "Cat" exists. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.match(app.addedMessage('Cat', 0, 3, ['cat', 'CAT'], 'Ctrl'), /^Added node "Cat"\. 2 other missing names can now only be removed, as they clash with "Cat"\. 3 connections still go to missing nodes\./);
  const ac4 = { oldName: 'Animal', name: 'Creature', updated: 2, settled: 0, merged: 0 };
  assert.strictEqual(app.renamedMessage(ac4, 0, 0, 'Ctrl'), 'Renamed "Animal" to "Creature". 2 connections to it were updated. Ctrl+Z undoes this.');
  assert.strictEqual(app.renamedMessage({ oldName: 'A', name: 'B', updated: 0, settled: 0, merged: 0 }, 0, 0, 'Ctrl'), 'Renamed "A" to "B". Ctrl+Z undoes this.');
  assert.strictEqual(app.renamedMessage({ oldName: 'A', name: 'Cat', updated: 1, settled: 1, merged: 1 }, 1, 0, 'Ctrl'),
    'Renamed "A" to "Cat". 1 connection to it was updated. 1 connection that went to a missing node called "Cat" now goes to it.' +
    ' 1 connection became an exact repeat of another and was removed. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
  assert.strictEqual(app.renamedMessage({ oldName: 'A', name: 'Cat', updated: 3, settled: 2, merged: 2 }, 3, 1, 'Ctrl'),
    'Renamed "A" to "Cat". 3 connections to it were updated. 2 connections that went to a missing node called "Cat" now go to it.' +
    ' 2 connections became exact repeats of others and were removed. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(app.describedMessage('Dog', 'A dog.', 'Ctrl'), 'Changed the description of "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(app.describedMessage('Dog', '', 'Ctrl'), 'Removed the description of "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(app.addedMessage('x'.repeat(50), 0, 0, [], 'Ctrl'), 'Added node "' + 'x'.repeat(40) + '\u2026". Ctrl+Z undoes this.', 'names cut at 40');
  assert.strictEqual(app.addedMessage('a\u202Eb', 0, 0, [], 'Ctrl'), 'Added node "ab". Ctrl+Z undoes this.', 'bidi controls removed');
});

test('T14: wording - dropped typing, Download waiting for the name, undo and redo', () => {
  const dup = { code: 'duplicate', otherName: 'Dog' };
  assert.strictEqual(app.pendingDroppedMessage(dup), 'No node was added: there is already a node called "Dog".');
  assert.strictEqual(app.pendingDroppedMessage({ code: 'blank' }), null);
  assert.strictEqual(app.pendingDroppedMessage({ code: 'unencodable' }), 'No node was added, because the name has a broken character.');
  assert.strictEqual(app.renameDroppedMessage('Animal', dup), 'The name of "Animal" wasn\'t changed: there is already a node called "Dog".');
  assert.strictEqual(app.renameDroppedMessage('Animal', { code: 'blank' }), 'The name of "Animal" wasn\'t changed, because the box was left empty.');
  assert.strictEqual(app.renameDroppedMessage('Animal', { code: 'unencodable' }), 'The name of "Animal" wasn\'t changed, because the new name has a broken character.');
  assert.strictEqual(app.nameFirstMessage('Animal'), 'Fix the node\'s name first, or press Escape in the Name box to put back "Animal".');
  assert.strictEqual(app.nameFirstMessage(null), 'Fix the new node\'s name first, or press Escape to cancel adding it.');
  const add = { edit: 'addNode', info: { name: 'Cat' } };
  const ren = { edit: 'renameNode', info: { oldName: 'Animal', name: 'Creature' } };
  const des = { edit: 'setDescription', info: { name: 'Dog' } };
  assert.strictEqual(app.undoMessage('undo', add, 0, 0), 'Undid adding node "Cat".');
  assert.strictEqual(app.undoMessage('redo', add, 0, 0), 'Redid adding node "Cat".');
  assert.strictEqual(app.undoMessage('undo', ren, 0, 0), 'Undid renaming "Animal" to "Creature".');
  assert.strictEqual(app.undoMessage('redo', ren, 0, 0), 'Redid renaming "Animal" to "Creature".');
  assert.strictEqual(app.undoMessage('undo', des, 0, 0), 'Undid the change to the description of "Dog".');
  assert.strictEqual(app.undoMessage('redo', des, 0, 0), 'Redid the change to the description of "Dog".');
  // The missing-node sentences still follow.
  assert.strictEqual(app.undoMessage('undo', { edit: 'addNode', info: { name: 'Cat' } }, 0, 2),
    'Undid adding node "Cat". 2 connections go to missing nodes again, so the file can\'t be downloaded until they are fixed.');
  assert.strictEqual(app.undoMessage('undo', { edit: 'renameNode', info: {} }, 0, 0), 'Undid the last change.', 'no names: the general wording');
});

test('T14: undoKeyKind - the undo keys wherever they go; undoShortcut still leaves text fields alone', () => {
  const k = extra => Object.assign({ key: 'z', code: 'KeyZ', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: { tagName: 'INPUT', type: 'text' } }, extra);
  assert.strictEqual(app.undoKeyKind(k({ ctrlKey: true })), 'undo');
  assert.strictEqual(app.undoKeyKind(k({ metaKey: true, shiftKey: true })), 'redo');
  assert.strictEqual(app.undoKeyKind(k({ ctrlKey: true, target: { tagName: 'TEXTAREA' } })), 'undo');
  assert.strictEqual(app.undoShortcut(k({ ctrlKey: true })), null);
  assert.strictEqual(app.undoKeyKind(k({ ctrlKey: true, altKey: true })), null);
  assert.strictEqual(app.undoKeyKind(k({ ctrlKey: true, isComposing: true })), null);
  assert.strictEqual(app.undoKeyKind(k({ ctrlKey: true, key: 'y', code: 'KeyY' })), null, 'Ctrl+Y is not taken');
  assert.strictEqual(app.undoKeyKind(k({})), null);
  assert.strictEqual(app.undoKeyKind(null), null);
  assert.strictEqual(app.undoKeyKind({ ctrlKey: true, get key() { throw new Error('x'); } }), null, 'never throws');
});

// ================================================================ markup and styles

test('T14: markup - "+ Node" in its own toolbar group after the file group, never inside the layout group', () => {
  const header = HTML.match(/<header\b[\s\S]*?<\/header>/)[0];
  assert.match(header, /<div class="toolbar-group" id="group-edit">\s*<button type="button" id="btn-add-node" title="Add a node\. You type its name in the panel\.">\+ Node<\/button>\s*<\/div>/);
  assert.ok(header.indexOf('id="group-file"') < header.indexOf('id="group-edit"'));
  assert.ok(header.indexOf('id="group-edit"') < header.indexOf('id="group-layout"'));
  assert.doesNotMatch(header.match(/<button[^>]*id="btn-add-node"[^>]*>/)[0], /aria-keyshortcuts|disabled|hidden/, 'no shortcut; never disabled');
  assert.doesNotMatch(header.match(/<div class="toolbar-group" id="group-edit">/)[0], /hidden/, 'shown on an empty graph');
});

test('T14: markup - the node form: labelled Name box, error and hint, New node heading and buttons, Description box', () => {
  const details = HTML.match(/<div id="node-details" hidden>[\s\S]*?\n {6}<\/div>/)[0];
  assert.match(details, /<h3 id="new-node-heading" hidden>New node<\/h3>/);
  assert.match(details, /<label for="node-name">Name<\/label>\s*<input type="text" id="node-name" dir="auto" autocomplete="off" spellcheck="false" enterkeyhint="done" aria-describedby="node-name-error node-name-hint">/);
  assert.match(details, /<p id="node-name-error" class="field-error" aria-live="polite"><\/p>/);
  assert.match(details, /<p id="node-name-hint" class="field-hint">Press Enter to rename\. Escape puts back the current name\.<\/p>/);
  assert.match(details, /<div id="new-node-actions" hidden>\s*<button type="button" id="btn-add-confirm">Add node<\/button>\s*<button type="button" id="btn-add-cancel">Cancel<\/button>\s*<\/div>/);
  assert.match(details, /<div id="node-description-field">\s*<label for="node-description">Description<\/label>\s*<textarea id="node-description" dir="auto" rows="4" aria-describedby="node-description-hint"><\/textarea>\s*<p id="node-description-hint" class="field-hint">Applied when you leave this box\. Enter starts a new line\.<\/p>\s*<\/div>/);
  assert.doesNotMatch(details, /placeholder|<form|disabled/, 'no placeholder; no form to submit; Add node never disabled');
  assert.ok(details.indexOf('id="node-fields"') < details.indexOf('id="node-connections"'), 'the fields before the connection lists');
  assert.match(HTML, /<p class="graph-empty-hint">To start from scratch, press \+ Node or double-click here\.<\/p>/);
  assert.match(HTML, /<p id="graph-keys">Arrow keys: move between nodes\. Enter: select\. F2: edit the name\. Delete: delete the selected connection, or the selected node if no connection is selected\. Escape: clear selection\.<\/p>/);
});

test('T14: style.css - the error is shown by more than colour; boxes, hints and the busy "+ Node"', () => {
  assert.match(CSS, /#node-name\[aria-invalid="true"\]\s*\{\s*border:\s*2px solid #cf222e;\s*padding:\s*calc\(0\.5rem - 1px\);/);
  assert.match(CSS, /@media \(forced-colors: active\)\s*\{\s*#node-name\[aria-invalid="true"\]\s*\{\s*border-width:\s*3px;/);
  assert.match(CSS, /\.field-error:empty\s*\{\s*display:\s*none;/);
  assert.match(CSS, /\.field-hint\s*\{[^}]*color:\s*var\(--text-secondary\);/);
  assert.match(CSS, /#node-description\s*\{[^}]*field-sizing:\s*content;[^}]*resize:\s*vertical;/);
  assert.match(CSS, /#node-name:focus,\s*#node-description:focus\s*\{\s*outline:\s*3px solid var\(--focus\);/);
  assert.match(CSS, /#btn-add-node\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*default;/);
  for (const sel of ['#new-node-heading', '#new-node-actions', '#node-description-field', '#node-connections']) {
    assert.match(CSS, new RegExp(sel + '\\[hidden\\]'), sel + ' hides with the attribute');
  }
});

test('T14: names, errors and messages are written as text only', () => {
  for (const name of ['showNameError', 'writeNameBox', 'writeDescBox', 'showFormMode', 'renderPanel', 'applyName', 'applyPendingName', 'applyDescription', 'flushPanel']) {
    const start = APP_SRC.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const body = APP_SRC.slice(start, APP_SRC.indexOf('\n  }\n', start));
    assert.doesNotMatch(body, /innerHTML|outerHTML|insertAdjacentHTML/, name);
  }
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
  ctx.confirm = () => true; // Task 16: OK is pressed when asked about unsaved edits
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

// ================================================================ AC 4: rename

test('T14 page: AC 4 by keyboard - rename Animal to Creature with Enter updates both connections; one Ctrl+Z reverses all', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  assert.strictEqual(nameBox(p).value, 'Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  assert.strictEqual(p.cyNow().node('Creature').length, 0, 'nothing applied while typing');
  const before = p.log.instances.length;
  const e = p.key('Enter');
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Renamed "Animal" to "Creature". 2 connections to it were updated. Ctrl+Z undoes this.');
  assert.ok(p.log.instances.length > before, 'redrawn');
  assert.deepStrictEqual(p.names().sort(), ['Creature', 'Dog', 'Living thing', 'Person']);
  assert.deepStrictEqual(edgeIds(p), ['e["Creature","Living thing","is a"]', 'e["Dog","Creature","is a"]', 'e["Person","Creature","is a"]', 'e["Person","Dog","owns"]']);
  // The selection, the panel and focus follow the node.
  assert.strictEqual(p.cyNow().node('Creature').arr[0].classSet.has('sel'), true);
  assert.strictEqual(nameBox(p).value, 'Creature');
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from Creature');
  assert.strictEqual(p.els['selection-note'].textContent.indexOf('Selected: Creature'), 0);
  assert.ok(p.document.activeElement === nameBox(p), 'focus stays in the Name box');
  assert.deepStrictEqual(nameBox(p).selection, [8, 8], 'caret at the end');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  // One undo, from outside the boxes, reverses all of it.
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Animal" to "Creature".');
  assert.deepStrictEqual(edgeIds(p), ['e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]', 'e["Person","Dog","owns"]']);
  assert.strictEqual(nameBox(p).value, 'Animal', 'still selected, under its old name');
  assert.strictEqual(p.cyNow().node('Animal').arr[0].classSet.has('sel'), true);
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid renaming "Animal" to "Creature".');
  assert.strictEqual(nameBox(p).value, 'Creature');
});

test('T14 page: AC 4 by mouse - leaving the box applies the rename; a click on a node while typing applies it first', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.leave('node-name', p.els['btn-download']);
  await p.settle();
  assert.match(p.msg(), /^Renamed "Animal" to "Creature"\. 2 connections to it were updated\./);
  // The canvas does not take focus: a tap on another node applies the typing first.
  nameBox(p).focus();
  p.type('node-name', 'Being');
  const inst = p.cyNow();
  const count = p.log.instances.length;
  p.tapNode('Dog');
  assert.strictEqual(p.log.instances.length, count, 'nothing redrawn inside the tap handler');
  assert.strictEqual(inst.destroyed, undefined);
  await p.settle();
  assert.match(p.msg(), /^Renamed "Creature" to "Being"\./);
  assert.strictEqual(nameBox(p).value, 'Dog', 'then the tapped node is selected');
  // A tap on the renamed node itself follows it to its new name.
  p.tapNode('Being');
  nameBox(p).focus();
  p.type('node-name', 'Thing');
  p.tapNode('Being');
  await p.settle();
  assert.strictEqual(nameBox(p).value, 'Thing', 'the tapped node, under its new name');
  assert.ok(p.cyNow().node('Thing').arr[0].classSet.has('sel'));
});

test('T14 page: a press on the graph that takes focus from the box (Chrome) - the tap applies the typing, then selects', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  // The press blurs the box before Cytoscape sees the click.
  p.docEvent('pointerdown', { pointerType: 'mouse', target: p.els.graph });
  const count = p.log.instances.length;
  p.leave('node-name');
  await p.settle();
  assert.strictEqual(p.log.instances.length, count, 'nothing applied or redrawn during the press');
  p.docEvent('pointerup', { pointerType: 'mouse', target: p.els.graph });
  p.tapNode('Dog');
  await p.settle();
  assert.match(p.msg(), /^Renamed "Animal" to "Creature"\./);
  assert.strictEqual(nameBox(p).value, 'Dog', 'the tapped node is selected');
  // A press that is not a tap (a pan) applies once it is released.
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.docEvent('pointerdown', { pointerType: 'mouse', target: p.els.graph });
  p.leave('node-name');
  p.docEvent('pointerup', { pointerType: 'mouse', target: p.els.graph });
  await p.settle();
  assert.match(p.msg(), /^Renamed "Dog" to "Hound"\./);
  // A press elsewhere still applies on the blur itself.
  nameBox(p).focus();
  p.type('node-name', 'Dog');
  p.docEvent('pointerdown', { pointerType: 'mouse', target: p.els['btn-download'] });
  p.leave('node-name', p.els['btn-download']);
  await p.settle();
  assert.match(p.msg(), /^Renamed "Hound" to "Dog"\./);
  p.docEvent('pointerup', { pointerType: 'mouse' });
  // A tap on a connection selects nothing; the release applies the typing.
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.docEvent('pointerdown', { pointerType: 'mouse', target: p.els.graph });
  p.leave('node-name');
  p.docEvent('pointerup', { pointerType: 'mouse', target: p.els.graph });
  p.cyNow().emit('tap', p.cyNow().cy.getElementById('e["Person","Dog","owns"]'));
  await p.settle();
  assert.match(p.msg(), /^Renamed "Dog" to "Hound"\./);
  assert.strictEqual(nameBox(p).value, 'Hound', 'still selected, the box clean');
});

test('T14 page: leaving the window (Alt+Tab) keeps typing unapplied; a same or trimmed name changes nothing', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.document.focused = false;
  p.leave('node-name', null);
  assert.strictEqual(p.cyNow().node('Hound').length, 0, 'not applied');
  assert.strictEqual(nameBox(p).value, 'Hound', 'kept');
  p.document.focused = true;
  // The same name with spaces: written back, no message, no step.
  const msg = p.msg();
  p.type('node-name', '  Dog ');
  nameBox(p).focus();
  p.key('Enter');
  assert.strictEqual(nameBox(p).value, 'Dog');
  assert.strictEqual(p.msg(), msg);
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  // Only the case changes: allowed.
  nameBox(p).focus();
  p.type('node-name', 'DOG');
  p.key('Enter');
  await p.settle();
  assert.match(p.msg(), /^Renamed "Dog" to "DOG"\./);
});

// ================================================================ AC 6: refused names

test('T14 page: AC 6 - adding "dog" when "Dog" exists is refused beside the field and nothing changes', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const msg = p.msg();
  const instances = p.log.instances.length;
  p.els['btn-add-node'].fire('click');
  assert.ok(p.document.activeElement === nameBox(p));
  p.type('node-name', 'dog');
  assert.strictEqual(errorText(p), '', 'no error while typing');
  p.key('Enter');
  assert.strictEqual(errorText(p), '\u26A0 There is already a node called "Dog". Names must differ by more than capital letters or spaces. The node isn\'t added until the name is fixed. Escape cancels.');
  assert.strictEqual(p.els['node-name-error'].children[0].getAttribute('aria-hidden'), 'true', 'the sign is not read out');
  assert.strictEqual(nameBox(p).getAttribute('aria-invalid'), 'true');
  assert.strictEqual(nameBox(p).value, 'dog', 'the typed text stays');
  assert.strictEqual(p.log.instances.length, instances, 'nothing redrawn');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  assert.strictEqual(p.msg(), msg, 'nothing in the message line (the error says itself)');
  assert.ok(p.document.activeElement === nameBox(p));
  // The error follows the typing and goes as soon as the name can be used.
  p.type('node-name', 'do');
  assert.strictEqual(errorText(p), '');
  assert.strictEqual(nameBox(p).getAttribute('aria-invalid'), null);
  p.type('node-name', 'dog');
  assert.strictEqual(errorText(p), '', 'never a new error while typing');
});

test('T14 page: a refused rename keeps the old name everywhere; Escape puts it back; moving on drops the typing with a message', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'dog');
  p.key('Enter');
  assert.match(errorText(p), /There is already a node called "Dog"\..*Until this is fixed, the node keeps the name "Animal"\. Escape puts it back\.$/);
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from Animal');
  assert.ok(p.cyNow().node('Animal').length === 1);
  // Leaving the box with the same refused text: shown already, nothing more.
  p.leave('node-name', p.els['btn-new']);
  assert.strictEqual(nameBox(p).value, 'dog');
  // A render (a description change) keeps the typed text and the error.
  nameBox(p).focus();
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(nameBox(p).value, 'Animal');
  assert.strictEqual(errorText(p), '');
  assert.strictEqual(p.els['node-details'].hidden, false, 'Escape in the box does not clear the selection');
  // Unchanged: Escape does nothing (and still leaves the selection).
  assert.strictEqual(p.key('Escape').defaultPrevented, false);
  assert.strictEqual(p.els['node-details'].hidden, false);
  // Choosing another node in the lists with an error showing: dropped, with a message.
  p.type('node-name', '   ');
  p.key('Enter');
  assert.match(errorText(p), /^\u26A0 Type a name\./);
  const dog = p.links().find(b => b.textContent === 'Dog');
  dog.fire('click');
  assert.strictEqual(p.msg(), '');
  await p.settle();
  assert.strictEqual(p.msg(), 'The name of "Animal" wasn\'t changed, because the box was left empty.');
  assert.strictEqual(p.els['messages'].className, 'has-message is-error');
  assert.strictEqual(nameBox(p).value, 'Dog');
  assert.strictEqual(errorText(p), '');
  assert.ok(p.cyNow().node('Animal').length === 1, 'Animal kept its name');
});

// ================================================================ the New node form

test('T14 page: "+ Node" opens the New node form; Enter adds the node once its name is valid', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['btn-add-node'].focus();
  p.els['btn-add-node'].fire('click');
  assert.strictEqual(p.els['new-node-heading'].hidden, false);
  assert.strictEqual(p.els['new-node-actions'].hidden, false);
  assert.strictEqual(p.els['node-description-field'].hidden, true, 'no description until the node exists');
  assert.strictEqual(p.els['node-connections'].hidden, true);
  assert.strictEqual(p.els['node-name-hint'].textContent, 'Type a name, then press Enter. Escape cancels.');
  assert.strictEqual(p.els['node-details'].hidden, false);
  assert.strictEqual(p.els['panel-empty'].hidden, true);
  assert.strictEqual(nameBox(p).value, '');
  assert.ok(p.document.activeElement === nameBox(p));
  assert.strictEqual(p.cyNow().node('Dog').arr[0].classSet.has('sel'), false, 'the selection is cleared');
  // Blank: Enter shows the blank error; nothing is created.
  p.key('Enter');
  assert.match(errorText(p), /^\u26A0 Type a name\. It can't be blank or only spaces\./);
  p.type('node-name', 'Cat');
  assert.strictEqual(errorText(p), '');
  const instances = p.log.instances.length;
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". Ctrl+Z undoes this.');
  assert.ok(p.log.instances.length > instances);
  assert.ok(p.cyNow().node('Cat').length === 1);
  assert.strictEqual(p.els['status-line'].textContent, '5 nodes, 4 connections');
  // It is selected and the form is now its edit form; focus stays in the Name box.
  assert.ok(p.cyNow().node('Cat').arr[0].classSet.has('sel'));
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(p.els['new-node-actions'].hidden, true);
  assert.strictEqual(p.els['node-description-field'].hidden, false);
  assert.strictEqual(p.els['node-name-hint'].textContent, 'Press Enter to rename. Escape puts back the current name.');
  assert.strictEqual(nameBox(p).value, 'Cat');
  assert.ok(p.document.activeElement === nameBox(p));
  assert.deepStrictEqual(nameBox(p).selection, [3, 3]);
  // Undo with focus in the Name box (not changed): undoes the add; focus goes to "+ Node".
  const u = p.key('z', { ctrlKey: true });
  assert.strictEqual(u.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid adding node "Cat".');
  assert.ok(p.cyNow().node('Cat').length === 0);
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.ok(p.document.activeElement === p.els['btn-add-node']);
  // Redo: back, and selected again.
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid adding node "Cat".');
  assert.ok(p.cyNow().node('Cat').arr[0].classSet.has('sel'));
  assert.strictEqual(nameBox(p).value, 'Cat');
});

test('T14 page: Escape or Cancel closes the form with nothing added, the earlier selection back and focus where it was', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['btn-add-node'].focus();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Ca');
  const msg = p.msg();
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.ok(p.document.activeElement === p.els['btn-add-node']);
  assert.strictEqual(nameBox(p).value, 'Dog', 'Dog selected again');
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(p.msg(), msg, 'no message');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  // Cancel: the press keeps focus in the box, so its blur does not act first.
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  const down = p.els['btn-add-cancel'].fire('mousedown');
  assert.strictEqual(down.defaultPrevented, true);
  p.els['btn-add-cancel'].fire('click');
  assert.ok(p.cyNow().node('Cat').length === 0, 'nothing added');
  assert.ok(p.document.activeElement === p.els['btn-add-node']);
  // Add node with a valid name.
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  assert.strictEqual(p.els['btn-add-confirm'].fire('mousedown').defaultPrevented, true);
  p.els['btn-add-confirm'].fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". Ctrl+Z undoes this.');
  assert.ok(p.document.activeElement === nameBox(p));
});

test('T14 page: leaving the form - blank stays open quietly, invalid shows its error, valid adds; a second "+ Node" keeps the text', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.els['btn-add-node'].fire('click');
  p.leave('node-name', p.els['btn-upload']);
  assert.strictEqual(p.els['new-node-heading'].hidden, false, 'still open');
  assert.strictEqual(errorText(p), '');
  nameBox(p).focus();
  p.type('node-name', 'DOG');
  p.leave('node-name', p.els['btn-upload']);
  assert.match(errorText(p), /already a node called "Dog"/);
  assert.strictEqual(p.els['new-node-heading'].hidden, false);
  // "+ Node" again: no second form; focus back in the box with the text kept.
  p.els['btn-add-node'].fire('click');
  assert.ok(p.document.activeElement === nameBox(p));
  assert.strictEqual(nameBox(p).value, 'DOG');
  // Focus moving to the form's own buttons applies nothing.
  p.type('node-name', 'Cat');
  p.leave('node-name', p.els['btn-add-confirm']);
  assert.ok(p.cyNow().node('Cat').length === 0);
  // From the buttons to elsewhere: applied.
  p.els['btn-add-confirm'].fire('blur', { relatedTarget: p.els['btn-new'] });
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". Ctrl+Z undoes this.');
});

test('T14 page: a click on the graph while the form is open - empty space, a node; with blank, valid and invalid names', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  // Blank, empty space: as Cancel, then the click clears the selection.
  p.els['btn-add-node'].fire('click');
  p.tapBackground();
  await p.settle();
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(p.els['node-details'].hidden, true);
  // Valid, empty space: added by the flush, then the click clears the selection.
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.tapBackground();
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". Ctrl+Z undoes this.');
  assert.ok(p.cyNow().node('Cat').length === 1);
  assert.strictEqual(p.els['node-details'].hidden, true);
  // Invalid, a node: closed with a message, the node selected.
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'cat');
  p.tapNode('Dog');
  await p.settle();
  assert.strictEqual(p.msg(), 'No node was added: there is already a node called "Cat".');
  assert.strictEqual(nameBox(p).value, 'Dog');
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(errorText(p), '');
  // Blank, a node: no message.
  p.els['btn-add-node'].fire('click');
  const msg = p.msg();
  p.tapNode('Person');
  await p.settle();
  assert.strictEqual(p.msg(), msg);
  assert.strictEqual(nameBox(p).value, 'Person');
});

test('T14 page: double-click on empty space opens the form at that point; on a node or by touch it does not', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  let inst = p.cyNow();
  inst.emit('dbltap', inst.node('Dog'), { position: { x: 1, y: 2 } });
  await p.settle();
  assert.strictEqual(p.els['new-node-heading'].hidden, true, 'a node: no form');
  p.docEvent('pointerdown', { pointerType: 'touch' });
  p.docEvent('pointerup', { pointerType: 'touch' });
  inst.emit('dbltap', undefined, { position: { x: 1, y: 2 } });
  await p.settle();
  assert.strictEqual(p.els['new-node-heading'].hidden, true, 'touch: no form');
  p.docEvent('pointerdown', { pointerType: 'mouse' });
  p.docEvent('pointerup', { pointerType: 'mouse' });
  inst.emit('dbltap', undefined, { position: { x: 700, y: -400 } });
  await p.settle();
  assert.strictEqual(p.els['new-node-heading'].hidden, false);
  assert.ok(p.document.activeElement === nameBox(p));
  // A second double-click moves where it starts.
  inst.emit('dbltap', undefined, { position: { x: 640, y: -420 } });
  await p.settle();
  p.type('node-name', 'Cat');
  p.key('Enter');
  await p.settle();
  inst = p.cyNow();
  const added = p.log.added.filter(list => list.some(d => d.data.id === 'nCat')).pop();
  assert.deepStrictEqual(plain(added.find(d => d.data.id === 'nCat').position), { x: 640, y: -420 }, 'starts where double-clicked');
  assert.deepStrictEqual(plain(added.find(d => d.data.id === 'nDog').position), { x: 100, y: 0 }, 'the others start where they were');
  // Cancel after a double-click: focus goes back to the graph.
  inst.emit('dbltap', undefined, { position: { x: 0, y: 0 } });
  await p.settle();
  p.key('Escape');
  assert.ok(p.document.activeElement === p.els.graph);
});

test('T14 page: on an empty page "+ Node" and a double-click work; the first node is added and drawn', async () => {
  const p = bootPage();
  assert.strictEqual(p.els['panel-empty'].textContent, 'Nothing selected. Press + Node to add a node.');
  assert.strictEqual(p.log.instances.length, 0, 'nothing drawn yet');
  p.els.graph.fire('dblclick', { pointerType: 'mouse' });
  assert.strictEqual(p.els['new-node-heading'].hidden, false);
  p.type('node-name', 'First');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "First". Ctrl+Z undoes this.');
  assert.ok(p.cyNow().node('First').length === 1);
  assert.strictEqual(p.els['graph-empty'].hidden, true);
  assert.strictEqual(p.els['status-line'].textContent, '1 node, 0 connections');
  assert.ok(p.cyNow().cy.zoom() <= 1, 'a first node is not drawn huge');
  // With nodes, the page's own dblclick is left to the graph.
  p.els.graph.fire('dblclick', { pointerType: 'mouse' });
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
});

test('T14 page: adding a node settles connections to a missing node and says so', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('A', [['Ghost', 'owns'], ['ghost', 'x']]), n('B', [['Ghost', 'likes']])]));
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Ghost');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Ghost". 2 connections that went to a missing node now go to it. "ghost" can now only be removed, as a node called "Ghost" exists. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(p.els['status-line'].textContent, '3 nodes, 3 connections (1 to a missing node)');
});

test('T14 page: New, Upload and the undo keys from outside the boxes close the form, adding nothing', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.strictEqual(nameBox(p).value, '');
  await p.open('animals.json', ANIMALS);
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  // A rename, then the form with a refused name: undo from outside drops the form, then undoes.
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  await p.settle();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'hound');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Dog" to "Hound".');
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
});

test('T14 page: "+ Node" does nothing while a file is opening (aria-disabled, never disabled)', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(() => {}) }];
  p.els['file-input'].fire('change');
  await p.settle();
  assert.strictEqual(p.els['btn-add-node'].getAttribute('aria-disabled'), 'true');
  assert.strictEqual(p.els['btn-add-node'].disabled, undefined);
  p.els['btn-add-node'].fire('click');
  assert.strictEqual(p.els['new-node-heading'].hidden, true);
  // Done opening: enabled again.
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.els['btn-add-node'].getAttribute('aria-disabled'), null);
});

// ================================================================ descriptions

test('T14 page: a description applies when the box is left, without redrawing; undo and redo; Ctrl+Enter applies', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  const box = p.els['node-description'];
  assert.strictEqual(box.value, 'A domesticated animal.');
  box.focus();
  p.type('node-description', 'A loyal pet.\nBarks.');
  const e = p.key('Enter');
  assert.strictEqual(e.defaultPrevented, false, 'Enter adds a line');
  const instances = p.log.instances.length;
  p.leave('node-description', p.els['btn-new']);
  assert.strictEqual(p.msg(), '');
  await p.settle();
  assert.strictEqual(p.msg(), 'Changed the description of "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(p.log.instances.length, instances, 'the graph is not redrawn');
  // The tip shows the new text.
  p.cyNow().emit('mouseover', p.cyNow().node('Dog'));
  await p.settle();
  assert.strictEqual(p.els['node-tip-desc'].textContent, 'A loyal pet.\nBarks.');
  // Empty: "Removed".
  box.focus();
  p.type('node-description', '');
  p.key('Enter', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Removed the description of "Dog". Ctrl+Z undoes this.');
  // Smart undo in the box (unchanged): undoes the edit, the box shows the text put back.
  const u = p.key('z', { ctrlKey: true });
  assert.strictEqual(u.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid the change to the description of "Dog".');
  assert.strictEqual(box.value, 'A loyal pet.\nBarks.');
  assert.ok(p.document.activeElement === box);
  assert.deepStrictEqual(box.selection, [19, 19]);
  // The same text again: no step, no message.
  const msg = p.msg();
  p.type('node-description', 'A loyal pet.\nBarks.');
  p.leave('node-description', p.els['btn-new']);
  assert.strictEqual(p.msg(), msg);
});

// ================================================================ smart undo

test('T14 page: smart undo - typing not yet applied keeps the box\'s own undo; otherwise the keys undo edits', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.key('Enter');
  await p.settle();
  p.type('node-name', 'Creatur');
  let e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, false, 'the browser\'s own text undo runs');
  assert.ok(p.cyNow().node('Creature').length === 1, 'no edit undone');
  p.type('node-name', 'Creature'); // the browser's undo put the text back
  e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Animal" to "Creature".');
  assert.strictEqual(nameBox(p).value, 'Animal');
  assert.ok(p.document.activeElement === nameBox(p), 'focus stays in the box');
  assert.deepStrictEqual(nameBox(p).selection, [6, 6]);
  e = p.key('Z', { ctrlKey: true, shiftKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(nameBox(p).value, 'Creature');
  // Held keys act once; nothing while composing.
  assert.strictEqual(p.key('z', { ctrlKey: true, repeat: true }).defaultPrevented, true);
  assert.strictEqual(nameBox(p).value, 'Creature');
  assert.strictEqual(p.key('z', { ctrlKey: true, isComposing: true }).defaultPrevented, false);
  // An error showing counts as typing.
  p.type('node-name', 'dog');
  p.key('Enter');
  assert.strictEqual(p.key('z', { ctrlKey: true }).defaultPrevented, false);
  // The file name box keeps its old behaviour.
  p.els['file-name'].focus();
  assert.strictEqual(p.key('z', { ctrlKey: true }).defaultPrevented, false);
});

test('T14 page: smart undo in the empty New node form undoes the last edit and keeps the form open', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  await p.settle();
  p.els['btn-add-node'].fire('click');
  let e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid renaming "Dog" to "Hound".');
  assert.strictEqual(p.els['new-node-heading'].hidden, false, 'the form stays open');
  assert.ok(p.document.activeElement === nameBox(p));
  // With text typed: the box's own undo.
  p.type('node-name', 'C');
  e = p.key('z', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, false);
});

test('T14 page: redoing an added node from the empty New node form keeps the form open, nothing selected', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.key('Enter');
  await p.settle();
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  p.els['btn-add-node'].fire('click');
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid adding node "Cat".');
  assert.strictEqual(p.els['new-node-heading'].hidden, false, 'the form stays open');
  assert.strictEqual(p.cyNow().node('Cat').arr[0].classSet.has('sel'), false);
});

test('T14 page: undoing a rename from the New node form, then Cancel, selects the node under its name now', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  await p.settle();
  p.els['btn-add-node'].fire('click');
  p.key('z', { ctrlKey: true });
  await p.settle();
  p.key('Escape');
  assert.strictEqual(nameBox(p).value, 'Dog', 'the earlier selection is back, under its old name');
});

// ================================================================ F2

test('T14 page: F2 on the graph selects the focused node and moves to its Name box, the name selected', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tabToGraph();
  p.key('ArrowRight'); // Person -> Dog
  const e = p.key('F2');
  assert.strictEqual(e.defaultPrevented, true);
  assert.ok(p.cyNow().node('Dog').arr[0].classSet.has('sel'));
  assert.ok(p.document.activeElement === nameBox(p));
  assert.strictEqual(nameBox(p).value, 'Dog');
  assert.deepStrictEqual(nameBox(p).selection, [0, 3], 'the name selected');
  // F2 in a text box, with a modifier, or while busy: nothing.
  assert.strictEqual(p.key('F2').defaultPrevented, false, 'in the Name box');
  p.els.graph.focus();
  assert.strictEqual(p.key('F2', { ctrlKey: true }).defaultPrevented, false);
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(() => {}) }];
  p.els['file-input'].fire('change');
  await p.settle();
  p.els.graph.focus();
  assert.strictEqual(p.key('F2').defaultPrevented, false, 'while a file is opening');
});

// ================================================================ Download and closing

test('T14 page: Download and Ctrl+S apply typing first; a name that can\'t be used stops the download', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  // Ctrl+S in the Name box: the rename is applied, then saved.
  const e = p.key('s', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.match(p.log.blobs.at(-1), /"name": "Creature"/);
  assert.match(p.msg(), /^Downloaded animals\.json/);
  // A refused name: nothing downloaded, the message says how to go on, the text stays.
  const blobs = p.log.blobs.length;
  p.type('node-name', 'dog');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.log.blobs.length, blobs);
  assert.strictEqual(p.msg(), 'Fix the node\'s name first, or press Escape in the Name box to put back "Creature".');
  assert.strictEqual(nameBox(p).value, 'dog');
  assert.match(errorText(p), /already a node called "Dog"/);
  assert.ok(p.document.activeElement === nameBox(p));
  // The New node form: empty, the download goes ahead (the form stays); with a bad name it waits.
  p.key('Escape');
  p.els['btn-add-node'].fire('click');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.log.blobs.length, blobs + 1);
  assert.strictEqual(p.els['new-node-heading'].hidden, false);
  p.type('node-name', 'DOG');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.log.blobs.length, blobs + 1);
  assert.strictEqual(p.msg(), 'Fix the new node\'s name first, or press Escape to cancel adding it.');
  // A valid one is added, then downloaded.
  p.type('node-name', 'Cat');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.log.blobs.length, blobs + 2);
  assert.match(p.log.blobs.at(-1), /"name": "Cat"/);
});

test('T14 page: closing the page applies the description and a usable name', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.document.focused = false; // the user switched away, then closes the tab
  p.els['node-description'].focus();
  p.type('node-description', 'Woof.');
  p.leave('node-description', null);
  for (const fn of p.winListeners.pagehide || []) fn({ type: 'pagehide' });
  await p.settle();
  assert.strictEqual(p.msg(), 'Changed the description of "Dog". Ctrl+Z undoes this.');
});

// ================================================================ drawing and the glide

test('T14 page: after an edit the new instance starts from the old positions (carried through a rename); Network uses randomize: false', async () => {
  const p = bootPage();
  await p.open('web.json', fileText([n('A', [['B', 'eats']]), n('B'), n('C', [['A', 'near']])]));
  const open = p.log.layouts.at(-1).opts;
  assert.strictEqual(open.name, 'fcose');
  assert.strictEqual(open.randomize, true, 'opening: the seeded spectral start');
  assert.deepStrictEqual(Array.from(p.log.added.at(-2), d => 'position' in d), [false, false, false], 'opening: no start positions');
  const old = { A: p.cyNow().posOf('A'), B: p.cyNow().posOf('B'), C: p.cyNow().posOf('C') };
  p.tapNode('A');
  nameBox(p).focus();
  p.type('node-name', 'Z');
  p.key('Enter');
  await p.settle();
  const L = p.log.layouts.at(-1);
  assert.strictEqual(L.opts.randomize, false, 'after an edit: from the current positions');
  assert.deepStrictEqual(L.startedAt.get('nZ'), old.A, 'the renamed node starts where it was');
  assert.deepStrictEqual(L.startedAt.get('nB'), old.B);
  assert.deepStrictEqual(L.startedAt.get('nC'), old.C);
  // Switching layout is not an edit: fresh again.
  p.els['layout-hierarchy'].checked = true;
  p.els['layout-network'].checked = false;
  p.els['layout-hierarchy'].fire('change');
  await p.settle();
  assert.strictEqual(p.log.layouts.at(-1).opts.name, 'dagre');
  assert.deepStrictEqual(Array.from(p.log.added.at(-2), d => 'position' in d), [false, false, false]);
});

test('T14 page: the glide - from the old positions and view to the new, eased over 300 ms, in animation frames', async () => {
  const p = bootPage({ animate: true });
  await p.open('animals.json', ANIMALS);
  const was = p.cyNow();
  const oldDog = was.posOf('Dog');
  const oldView = { zoom: was.cy.zoom(), pan: was.cy.pan() };
  p.log.positions.Dog = [400, 50]; // where the next layout puts Dog
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.log.positions.Hound = [400, 50];
  // Cytoscape's warnings (an edge whose ends pass through each other
  // mid-glide) are off only while the glide runs.
  const warnings = [];
  p.ctx.cytoscape.warnings = on => { warnings.push(on); };
  p.key('Enter');
  const inst = p.cyNow();
  assert.ok(inst !== was);
  assert.deepStrictEqual(warnings, [false]);
  assert.deepStrictEqual(inst.posOf('Hound'), oldDog, 'starts where Dog was');
  assert.strictEqual(inst.cy.zoom(), oldView.zoom);
  assert.ok(p.pendingFrames() >= 1, 'a frame is asked for');
  p.frame(0); // the first frame starts the clock
  assert.deepStrictEqual(inst.posOf('Hound'), oldDog);
  p.frame(16);
  const early = inst.posOf('Hound');
  assert.ok(early.x > oldDog.x && early.x < 400, 'moving: ' + early.x);
  p.frame(134); // half way: eased to the middle
  const mid = inst.posOf('Hound');
  assert.ok(Math.abs(mid.x - (oldDog.x + (400 - oldDog.x) / 2)) < 1, 'half way at 150 ms: ' + mid.x);
  p.frame(200); // past 300 ms
  assert.deepStrictEqual(inst.posOf('Hound'), { x: 400, y: 50 }, 'exactly at the end');
  assert.deepStrictEqual(warnings, [false, true], 'warnings back on');
  p.frame(16);
  assert.strictEqual(p.pendingFrames(), 0, 'no more frames');
});

test('T14 page: the glide ends at once for a slow first frame, for zoom keys and Fit, and when the graph is redrawn', async () => {
  const p = bootPage({ animate: true });
  await p.open('animals.json', ANIMALS);
  p.log.positions.Hound = [400, 50];
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  p.frame(0);
  p.frame(100); // 100 ms between the first two frames: a big graph
  assert.deepStrictEqual(p.cyNow().posOf('Hound'), { x: 400, y: 50 });
  assert.strictEqual(p.pendingFrames(), 0);
  // The first frame coming very late: jump.
  p.log.positions.Dog = [-400, 50];
  p.key('z', { ctrlKey: true });
  p.frame(500);
  assert.deepStrictEqual(p.cyNow().posOf('Dog'), { x: -400, y: 50 });
  // Fit during a glide: ends it first.
  p.log.positions.Hound = [0, 300];
  p.document.activeElement = p.document.body;
  p.key('Z', { ctrlKey: true, shiftKey: true });
  p.frame(0);
  p.key('0');
  assert.deepStrictEqual(p.cyNow().posOf('Hound'), { x: 0, y: 300 });
  assert.strictEqual(p.pendingFrames(), 0);
});

// The view moved, then Dog renamed Hound; with animate, the user then pans
// to 99,99 at that zoom during the glide.
async function renameWithUserView(animate, zoom) {
  const p = bootPage({ animate });
  await p.open('animals.json', ANIMALS);
  const inst0 = p.cyNow();
  inst0.emit('scrollzoom'); // the user has moved the view: a redraw keeps it
  inst0.cy.viewport({ zoom: 0.8, pan: { x: 10, y: 20 } });
  p.log.positions.Hound = [400, 50];
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  const inst = p.cyNow();
  if (animate) {
    p.frame(0);
    inst.emit('dragpan');
    inst.cy.viewport({ zoom, pan: { x: 99, y: 99 } });
    p.frame(16);
    p.frame(400);
  }
  return inst;
}

test('T14 page: a pan or zoom by the user during the glide keeps the user\'s view; the zoom limits come back', async () => {
  const limit = (await renameWithUserView(false)).cy.minZoom(); // as after a drawing with no glide
  const inst = await renameWithUserView(true, 0.7);
  assert.ok(limit < 0.7);
  assert.deepStrictEqual(inst.cy.pan(), { x: 99, y: 99 }, 'the user\'s view stays');
  assert.strictEqual(inst.cy.zoom(), 0.7);
  assert.strictEqual(inst.cy.minZoom(), limit, 'zoom limits as after a drawing');
  assert.deepStrictEqual(inst.posOf('Hound'), { x: 400, y: 50 }, 'the nodes still arrive');
  // Zoomed out past the limit mid-glide: brought back inside it.
  const far = await renameWithUserView(true, limit / 10);
  assert.strictEqual(far.cy.minZoom(), limit);
  assert.strictEqual(far.cy.zoom(), limit);
});

test('T14 page: no glide with reduced motion, nor for a description edit', async () => {
  const p = bootPage({ animate: true, reducedMotion: true });
  await p.open('animals.json', ANIMALS);
  p.log.positions.Hound = [400, 50];
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  assert.deepStrictEqual(p.cyNow().posOf('Hound'), { x: 400, y: 50 }, 'straight to the end');
  p.frame(16); // only the tip's frame, if any
  assert.strictEqual(p.pendingFrames(), 0);
  const q = bootPage({ animate: true });
  await q.open('animals.json', ANIMALS);
  q.tapNode('Dog');
  const count = q.log.instances.length;
  q.els['node-description'].focus();
  q.type('node-description', 'Woof');
  q.leave('node-description', q.els['btn-new']);
  assert.strictEqual(q.log.instances.length, count);
  q.frame(16);
  assert.strictEqual(q.pendingFrames(), 0);
});

test('T14 page: a node renamed off screen is brought into view when the view was moved', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst0 = p.cyNow();
  inst0.emit('scrollzoom');
  inst0.cy.viewport({ zoom: 1, pan: { x: 400, y: 300 } });
  p.log.positions.Hound = [3000, 0]; // far off to the right after the layout
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  await p.settle();
  const box = p.cyNow().node('Hound').renderedBoundingBox();
  assert.ok(box.x1 >= 0 && box.x2 <= 800, 'panned to show it: ' + JSON.stringify(box));
});

// ================================================================ failure recovery

test('T14 page: drawing fails after a rename - nothing changes, the typed name stays in the box', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.log.failLayout = 1;
  p.key('Enter');
  await p.settle();
  assert.match(p.msg(), /^Couldn't make that change\./);
  assert.ok(p.cyNow().node('Animal').length === 1, 'redrawn as before');
  assert.ok(p.cyNow().node('Animal').arr[0].classSet.has('sel'), 'still selected');
  assert.strictEqual(p.els['out-heading'].textContent, 'Connections from Animal');
  assert.ok(p.document.activeElement === nameBox(p));
  assert.strictEqual(nameBox(p).value, 'Creature', 'the typed name is kept, to try again');
  // Nothing was kept in the history: Escape puts back the stored name, and
  // then there is nothing to undo.
  p.key('Escape');
  assert.strictEqual(nameBox(p).value, 'Animal');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.', 'no step was kept');
  // Trying again works.
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.key('Enter');
  await p.settle();
  assert.match(p.msg(), /^Renamed "Animal" to "Creature"\./);
});

test('T14 page: drawing fails while Download applies the typing - nothing is saved and the failure message stays', async () => {
  for (const pending of [false, true]) {
    const p = bootPage();
    await p.open('animals.json', ANIMALS);
    p.tapNode('Animal');
    if (pending) p.els['btn-add-node'].fire('click');
    else nameBox(p).focus();
    p.type('node-name', 'Creature');
    p.log.failLayout = 1;
    p.els['btn-download'].fire('click');
    await p.settle();
    assert.match(p.msg(), /^Couldn't make that change\./);
    assert.strictEqual(p.log.blobs, undefined, 'nothing saved');
  }
});

test('T14 page: drawing fails after adding a node - the form comes back with its text; nothing is added', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.log.failLayout = 1;
  p.key('Enter');
  await p.settle();
  assert.match(p.msg(), /^Couldn't make that change\./);
  assert.ok(p.cyNow().node('Cat').length === 0);
  assert.strictEqual(p.els['new-node-heading'].hidden, false, 'the form is still open');
  assert.strictEqual(nameBox(p).value, 'Cat');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  // Trying again works.
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". Ctrl+Z undoes this.');
});

test('T14 page: drawing fails after undoing a rename - the renamed node stays, selected under its new name', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  p.type('node-name', 'Creature');
  p.key('Enter');
  await p.settle();
  p.log.failLayout = 1;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.match(p.msg(), /couldn't/i);
  assert.ok(p.cyNow().node('Creature').length === 1);
  assert.strictEqual(nameBox(p).value, 'Creature');
  assert.ok(p.cyNow().node('Creature').arr[0].classSet.has('sel'));
});

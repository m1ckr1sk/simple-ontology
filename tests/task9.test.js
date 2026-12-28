'use strict';

// Task 9 tests: Download. Model.saveOntology; the page helpers
// (checkFileName, isSaveShortcut, copyName, messages); and app.js run
// against a fake DOM with stand-ins for Blob, object URLs and <a download>:
// the download flow, the file name box, Ctrl/Cmd+S, and the Task 8
// follow-ups (a new Cytoscape instance per redraw, an error inside the
// layout's stop callback). Run from the repo root with: node --test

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
const { CONTEXT, asFile } = require('./helpers.js');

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
function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

// ================================================================ saveOntology

test('T9 model: saveOntology gives exactly the serialized text', () => {
  const doc = Model.parseOntology(ANIMALS).doc;
  const r = Model.saveOntology(doc);
  assert.deepStrictEqual(Object.keys(r).sort(), ['ok', 'text']);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.text, Model.serializeOntology(doc));
  assert.strictEqual(r.text, ANIMALS, 'AC 2: an unedited saved-format file comes back byte for byte');
  assert.strictEqual(Model.saveOntology({ nodes: [] }).text, Model.serializeOntology({ nodes: [] }));
});

test('T9 model: saveOntology refuses while connections go to missing nodes, with the count', () => {
  const doc = { nodes: [n('A', [{ to: 'Ghost', label: 'is a' }, { to: 'B', label: '' }, { to: 'Phantom', label: '' }]), n('B', [{ to: 'Ghost', label: 'x' }])] };
  const r = Model.saveOntology(doc);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.text, undefined);
  assert.strictEqual(r.error.code, 'missing-targets');
  assert.strictEqual(r.error.count, 3);
  assert.strictEqual(r.error.count, Model.findMissingTargets(doc).length);
  assert.strictEqual(typeof r.error.message, 'string');
  const one = Model.saveOntology({ nodes: [n('A', [{ to: 'Ghost', label: '' }])] });
  assert.strictEqual(one.error.count, 1);
});

test('T9 model: saveOntology never throws and never changes the doc', () => {
  const doc = deepFreeze(Model.parseOntology(ANIMALS).doc);
  const before = JSON.stringify(doc);
  Model.saveOntology(doc);
  assert.strictEqual(JSON.stringify(doc), before);
  for (const bad of [undefined, null, 42, 'text', {}, { nodes: null }, { nodes: [null] }, { nodes: [{ name: 'A' }] }]) {
    let r;
    assert.doesNotThrow(() => { r = Model.saveOntology(bad); }, JSON.stringify(bad));
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
    assert.strictEqual(r.error.code, 'write-failed', JSON.stringify(bad));
    assert.strictEqual(typeof r.error.message, 'string');
  }
});

test('T9 model: markSaved after saving clears the unsaved mark; undo then makes it unsaved again', () => {
  let h = Model.startHistory(Model.parseOntology(ANIMALS).doc);
  h = Model.applyEdit(h, 'renameNode', 'Animal', 'Creature').history;
  assert.strictEqual(Model.isUnsaved(h), true);
  assert.strictEqual(Model.saveOntology(Model.currentDoc(h)).ok, true);
  h = Model.markSaved(h);
  assert.strictEqual(Model.isUnsaved(h), false);
  h = Model.undo(h).history;
  assert.strictEqual(Model.isUnsaved(h), true);
});

// ================================================================ checkFileName

const KEEP = ', or press Escape to keep animals.json.';

test('T9 checkFileName: a usable name is trimmed, and .json is added only when missing', () => {
  assert.deepStrictEqual(app.checkFileName('animals.json', 'x.json'), { ok: true, name: 'animals.json', added: false });
  assert.deepStrictEqual(app.checkFileName('  my file.json  ', 'x.json'), { ok: true, name: 'my file.json', added: false });
  assert.deepStrictEqual(app.checkFileName('animals.JSON', 'x.json'), { ok: true, name: 'animals.JSON', added: false });
  assert.deepStrictEqual(app.checkFileName('animals', 'x.json'), { ok: true, name: 'animals.json', added: true });
  assert.deepStrictEqual(app.checkFileName('notes.txt', 'x.json'), { ok: true, name: 'notes.txt.json', added: true });
  assert.deepStrictEqual(app.checkFileName('a.json.bak', 'x.json'), { ok: true, name: 'a.json.bak.json', added: true });
  assert.deepStrictEqual(app.checkFileName('Été 🐕 日本.json', 'x.json'), { ok: true, name: 'Été 🐕 日本.json', added: false });
  assert.deepStrictEqual(app.checkFileName('.hidden.json', 'x.json'), { ok: true, name: '.hidden.json', added: false });
});

test('T9 checkFileName: empty', () => {
  for (const t of ['', '   ', '\t \n', undefined, null]) {
    const r = app.checkFileName(t, 'animals.json');
    assert.strictEqual(r.ok, false, JSON.stringify(t));
    assert.deepStrictEqual(r.error, { code: 'empty', message: 'The file name is empty. Type a name' + KEEP, reason: 'The file name is empty.' });
  }
});

test('T9 checkFileName: forbidden characters are listed once each, in typed order', () => {
  const r = app.checkFileName('a/b:c/d', 'animals.json');
  assert.deepStrictEqual(r.error, {
    code: 'bad-characters',
    message: 'File names can\'t contain these characters: / : Remove them' + KEEP,
    reason: 'File names can\'t contain these characters: / :'
  });
  assert.strictEqual(app.checkFileName('\\/:*?"<>|', 'animals.json').error.message,
    'File names can\'t contain these characters: \\ / : * ? " < > | Remove them' + KEEP);
  assert.strictEqual(app.checkFileName('x?y?z.json', 'animals.json').error.reason, 'File names can\'t contain these characters: ?');
});

test('T9 checkFileName: invisible control characters are named, not listed', () => {
  for (const ch of ['\u0000', '\u0007', '\u001F', '\u007F', '\u202A', '\u202E', '\u2066', '\u2069']) {
    const r = app.checkFileName('a' + ch + 'b.json', 'animals.json');
    assert.deepStrictEqual(r.error, {
      code: 'bad-characters',
      message: 'File names can\'t contain invisible control characters. Remove them' + KEEP,
      reason: 'File names can\'t contain invisible control characters.'
    }, JSON.stringify(ch));
  }
  // Both kinds.
  assert.strictEqual(app.checkFileName('a\u0001b<c', 'animals.json').error.message,
    'File names can\'t contain these characters: <, or invisible control characters. Remove them' + KEEP);
  // Characters that are fine.
  for (const ok of ['a\u200Bb', 'a\u00A0b', 'a\u0080b', 'a.b.c', 'a#b%c', 'a\u200Db']) {
    assert.strictEqual(app.checkFileName(ok, 'animals.json').ok, true, JSON.stringify(ok));
  }
});

test('T9 checkFileName: at most 200 characters (code points) including .json', () => {
  assert.strictEqual(app.checkFileName('a'.repeat(195) + '.json', 'animals.json').ok, true);
  assert.strictEqual(app.checkFileName('a'.repeat(195), 'animals.json').ok, true, '.json makes 200');
  assert.deepStrictEqual(app.checkFileName('a'.repeat(196), 'animals.json').error, {
    code: 'too-long',
    message: 'The file name is 201 characters long, and the limit is 200. Shorten it' + KEEP,
    reason: 'The file name is 201 characters long, and the limit is 200.'
  });
  assert.strictEqual(app.checkFileName('a'.repeat(235) + '.json', 'animals.json').error.message,
    'The file name is 240 characters long, and the limit is 200. Shorten it' + KEEP);
  assert.strictEqual(app.checkFileName('a'.repeat(1995) + '.json', 'animals.json').error.reason,
    'The file name is 2,000 characters long, and the limit is 200.');
  // Emoji count as one character each (code points, not UTF-16 units).
  assert.strictEqual(app.checkFileName('🐕'.repeat(195), 'animals.json').ok, true);
  assert.strictEqual(app.checkFileName('🐕'.repeat(196), 'animals.json').error.code, 'too-long');
});

test('T9 checkFileName: some text is needed before .json', () => {
  for (const t of ['.json', '   .json', '.JSON', ' .Json ']) {
    assert.deepStrictEqual(app.checkFileName(t, 'animals.json').error, {
      code: 'no-text',
      message: 'The file name needs some text before .json. Type a name' + KEEP,
      reason: 'The file name needs some text before .json.'
    }, JSON.stringify(t));
  }
  assert.strictEqual(app.checkFileName('\u00A0.json', 'animals.json').error.code, 'no-text');
  assert.strictEqual(app.checkFileName('json', 'animals.json').ok, true, 'becomes json.json');
});

test('T9 checkFileName: rules apply in order', () => {
  assert.strictEqual(app.checkFileName('/'.repeat(300), 'animals.json').error.code, 'bad-characters', 'characters before length');
  assert.strictEqual(app.checkFileName(':.json', 'animals.json').error.code, 'bad-characters', 'characters before no-text');
});

test('T9 checkFileName: a name in use with bidi controls is not offered for Escape; never throws', () => {
  assert.strictEqual(app.checkFileName('', 'a\u202Eb.json').error.message,
    'The file name is empty. Type a usable name.');
  assert.strictEqual(app.checkFileName('a\u202Eb', 'animals.json').error.code, 'bad-characters');
  for (const t of [{}, [], 42, Symbol.iterator.toString()]) assert.doesNotThrow(() => app.checkFileName(t, 'x.json'));
});

test('T9 checkFileName: when the name in use cannot be used itself, Escape is not offered', () => {
  const cases = [
    ['a:b.json', 'a/b', 'File names can\'t contain these characters: /'],
    ['a?b.json', '', 'The file name is empty.'],
    ['x"|<>*.json', 'a'.repeat(235), 'The file name is 240 characters long, and the limit is 200.'],
    ['b'.repeat(201) + '.json', '.json', 'The file name needs some text before .json.'],
    ['.json', ':', 'File names can\'t contain these characters: :'],
    ['a\u0001b.json', '', 'The file name is empty.'],
    ['a\u202Eb.json', '', 'The file name is empty.'],
  ];
  for (const [inUse, typed, reason] of cases) {
    const r = app.checkFileName(typed, inUse);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.reason, reason, JSON.stringify(inUse));
    assert.strictEqual(r.error.message, reason + ' Type a usable name.', JSON.stringify(inUse));
    assert.strictEqual(app.badNameDownloadMessage(r.error, inUse),
      'Couldn\'t download. ' + reason + ' Type a usable name in the file name box.', JSON.stringify(inUse));
  }
  // A usable typed name is still accepted.
  assert.deepStrictEqual(app.checkFileName('zoo', 'a:b.json'), { ok: true, name: 'zoo.json', added: true });
  // A name in use that is not a string: no Escape advice either.
  assert.strictEqual(app.checkFileName('', undefined).error.message, 'The file name is empty. Type a usable name.');
});

test('T9 fileNameBoxSize: length + 2, between 14 and 36', () => {
  assert.strictEqual(app.fileNameBoxSize(''), 14);
  assert.strictEqual(app.fileNameBoxSize('ontology.json'), 15);
  assert.strictEqual(app.fileNameBoxSize('x'.repeat(34)), 36);
  assert.strictEqual(app.fileNameBoxSize('x'.repeat(100)), 36);
  assert.strictEqual(app.fileNameBoxSize(undefined), 14);
});

// ================================================================ copyName and messages

test('T9 copyName: " (1)" goes before the extension, keeping its case', () => {
  assert.strictEqual(app.copyName('animals.json'), 'animals (1).json');
  assert.strictEqual(app.copyName('Big.JSON'), 'Big (1).JSON');
  assert.strictEqual(app.copyName('my file.v2.json'), 'my file.v2 (1).json');
  assert.strictEqual(app.copyName('noext'), 'noext (1)');
});

test('T9 messages: download wording', () => {
  const doc = Model.parseOntology(ANIMALS).doc;
  assert.strictEqual(app.downloadedMessage('animals.json', doc),
    'Downloaded animals.json: 4 nodes, 4 connections. If your downloads folder already has a file with that name,' +
    ' your browser may save this one as animals (1).json.');
  assert.strictEqual(app.downloadedMessage('Big.JSON', { nodes: [] }),
    'Downloaded Big.JSON: 0 nodes, 0 connections. If your downloads folder already has a file with that name,' +
    ' your browser may save this one as Big (1).JSON.');
  assert.strictEqual(app.downloadedMessage('a\u202Eb.json', { nodes: [] }).includes('\u202E'), false);
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 3),
    'Couldn\'t download animals.json: 3 connections go to nodes that are not in the file. Create those nodes or remove' +
    ' those connections in "Connections to missing nodes".'); // wording changed in Task 10
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 1),
    'Couldn\'t download animals.json: 1 connection goes to a node that is not in the file. Create that node or remove' +
    ' the connection in "Connections to missing nodes".');
  assert.match(app.missingTargetsDownloadMessage('a.json', 1234), /: 1,234 connections go/);
  assert.strictEqual(app.badNameDownloadMessage(app.checkFileName('', 'animals.json').error, 'animals.json'),
    'Couldn\'t download. The file name is empty. Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(app.badNameDownloadMessage(app.checkFileName('a/b', 'animals.json').error, 'animals.json'),
    'Couldn\'t download. File names can\'t contain these characters: / Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(app.downloadFailedMessage('animals.json'),
    'Couldn\'t download animals.json. The browser could not start the download. Try again.');
  assert.strictEqual(app.jsonAddedMessage('animals.json'),
    'File name set to animals.json. Saved files always end in .json so they can be uploaded again.');
});

test('T9 downloadTitle: Cmd on Apple platforms, Ctrl elsewhere', () => {
  for (const p of ['macOS', 'MacIntel', 'iPhone', 'iPad']) {
    assert.strictEqual(app.downloadTitle(p), 'Save a copy of this ontology to your computer (Cmd+S)', p);
  }
  for (const p of ['Windows', 'Win32', 'Linux x86_64', 'Android', '', undefined]) {
    assert.strictEqual(app.downloadTitle(p), 'Save a copy of this ontology to your computer (Ctrl+S)', String(p));
  }
});

// ================================================================ isSaveShortcut

test('T9 isSaveShortcut: Ctrl+S and Cmd+S, either case', () => {
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 's', code: 'KeyS' }), true);
  assert.strictEqual(app.isSaveShortcut({ metaKey: true, key: 's', code: 'KeyS' }), true);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'S', code: 'KeyS' }), true, 'Caps Lock');
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 's' }), true, 'no code');
  // Dvorak and others: the key that types "s" counts, wherever it is.
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 's', code: 'Semicolon' }), true);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'o', code: 'KeyS' }), false);
});

test('T9 isSaveShortcut: Shift, Alt and AltGr are left alone; no modifier is no shortcut', () => {
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, shiftKey: true, key: 'S', code: 'KeyS' }), false);
  assert.strictEqual(app.isSaveShortcut({ metaKey: true, shiftKey: true, key: 's', code: 'KeyS' }), false);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, altKey: true, key: 's', code: 'KeyS' }), false, 'AltGr on Windows');
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, altKey: true, key: 'ś', code: 'KeyS' }), false, 'Polish AltGr+S');
  assert.strictEqual(app.isSaveShortcut({ key: 's', code: 'KeyS' }), false);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'z', code: 'KeyZ' }), false);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'Control', code: 'ControlLeft' }), false);
});

test('T9 isSaveShortcut: a non-Latin layout uses the key position', () => {
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'ы', code: 'KeyS' }), true, 'Russian');
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'ς', code: 'KeyS' }), true, 'Greek');
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'ы', code: 'KeyD' }), false);
  // Only a single non-Latin letter falls back to the position (Task 10 fix).
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'Unidentified', code: 'KeyS' }), false);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: ';', code: 'KeyS' }), false, 'punctuation in the S position');
});

test('T9 isSaveShortcut: never while composing; never throws', () => {
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 's', code: 'KeyS', isComposing: true }), false);
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true, key: 'Process', code: 'KeyS', keyCode: 229 }), false);
  for (const e of [undefined, null, {}, 0, 's', { ctrlKey: true }, { ctrlKey: true, key: 5 }, { ctrlKey: true, key: null, code: 'KeyS' }]) {
    assert.doesNotThrow(() => app.isSaveShortcut(e));
  }
  assert.strictEqual(app.isSaveShortcut({ ctrlKey: true }), false);
  const throwing = { ctrlKey: true, get key() { throw new Error('x'); } };
  assert.strictEqual(app.isSaveShortcut(throwing), false);
});

// ================================================================ static

test('T9 html: Download after Upload, before the hidden file input; file name box', () => {
  const group = HTML.match(/<div class="toolbar-group" id="group-file">([\s\S]*?)<\/div>/)[1];
  const order = [...group.matchAll(/<(button|input)\b[^>]*\bid="([^"]+)"/g)].map(m => m[2]);
  assert.deepStrictEqual(order, ['btn-new', 'btn-upload', 'btn-download', 'file-input']);
  const btn = HTML.match(/<button\b[^>]*id="btn-download"[^>]*>([^<]*)<\/button>/);
  assert.strictEqual(btn[0], '<button type="button" id="btn-download" aria-keyshortcuts="Control+S Meta+S">Download</button>');
  assert.match(HTML, /<label for="file-name" class="visually-hidden">File name<\/label><input type="text" id="file-name" value="ontology\.json" spellcheck="false" autocomplete="off" autocapitalize="off" enterkeyhint="done" aria-describedby="unsaved-mark">/); // describedby: Task 16
  assert.doesNotMatch(HTML, /File: /);
});

test('T9 css: the file name box', () => {
  const rule = sel => {
    const m = CSS.match(new RegExp(sel.replace(/[[\]().*+?]/g, '\\$&') + '\\s*\\{([^}]*)\\}'));
    assert.ok(m, sel);
    return m[1];
  };
  const box = rule('#file-name');
  assert.match(box, /border:\s*1px solid var\(--button-border\)/);
  assert.match(box, /min-height:\s*2\.75rem/);
  assert.match(box, /max-width:\s*min\(24rem, 40vw\)/);
  assert.match(box, /text-overflow:\s*ellipsis/);
  assert.match(rule('#file-name:focus'), /outline:\s*3px solid var\(--focus\);\s*outline-offset:\s*2px/);
  assert.match(rule('#file-name[aria-invalid="true"]'), /border:\s*2px solid #cf222e/);
  assert.match(rule('#file-name:hover'), /border-color:\s*var\(--text\)/);
  const status = rule('#file-status');
  assert.doesNotMatch(status, /overflow|white-space|text-overflow/, 'the focus ring must not be clipped');
});

// ================================================================ fake DOM run

function measure8(s) { return Array.from(String(s)).length * 8; }

function fakeEl(id, doc) {
  const listeners = {};
  const attrs = {};
  const el = {
    id, textContent: '', hidden: false, title: '', className: '', value: '', files: null, size: 20,
    offsetHeight: 40, scrollTop: 0, style: {}, children: [], parentNode: null,
    get firstChild() { return this.children[0] || null; },
    appendChild(c) { this.children.push(c); c.parentNode = el; return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; },
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    focus() { doc.activeElement = el; },
    selection: null,
    setSelectionRange(a, b) { el.selection = [a, b]; },
    clicks: 0,
    click() { el.clicks++; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, ev) { for (const fn of listeners[type] || []) fn(ev || { type, target: el, preventDefault() {} }); },
    listeners, attrs
  };
  return el;
}

// A small stand-in for Cytoscape. The layout puts nodes in a row and calls
// stop before run() returns, as the real (unanimated) one does.
// log.restoreThrowsFor(ids) makes a removed collection's restore() throw,
// which happens inside the layout's stop callback.
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = { id: log.instances.length, nodes: [], edges: [], destroyed: false, handlers: {} };
    log.instances.push(inst);
    const pos = new Map();
    const wrap = e => ({ id: () => e.data.id, data: k => e.data[k], position: () => pos.get(e.data.id) || { x: 0, y: 0 } });
    const coll = arr => ({
      arr, length: arr.length,
      union(o) { return coll(arr.concat(o.arr)); }, addClass() { return this; }, removeClass() { return this; },
      map(fn) { return arr.map(e => fn(wrap(e))); },
      remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); inst.nodes = inst.nodes.filter(x => !arr.includes(x)); },
      layout(o) {
        return {
          run() {
            arr.filter(e => e.data.source === undefined).forEach((x, i) => pos.set(x.data.id, { x: i * 200, y: 0 }));
            if (o.stop) o.stop();
          }
        };
      }
    });
    const view = { min: 1e-50, max: 1e50 }; // Task 11
    const cy = {
      batch(fn) { fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (e.data.source !== undefined ? inst.edges : inst.nodes).push(e); },
      nodes() { return coll(inst.nodes); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges); },
      collection(defs) {
        return {
          length: defs.length,
          getElementById() { return { style() {} }; },
          restore() {
            if (log.restoreThrowsFor && log.restoreThrowsFor(inst.nodes.map(x => x.data.id))) throw new Error('restore failed');
            for (const d of defs) inst.edges.push(d);
          }
        };
      },
      on(type, fn) { (inst.handlers[type] = inst.handlers[type] || []).push(fn); },
      fit() {}, zoom(z) { return z === undefined ? 1 : cy; }, center() {}, resize() {},
      // Task 11: the view calls (zoom limits, pan, size) and the label classes.
      minZoom(v) { if (v === undefined) return view.min; view.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return view.max; view.max = v; return cy; },
      pan() { return { x: 0, y: 0 }; }, panBy() {}, viewport() {}, width() { return 800; }, height() { return 600; },
      destroy() { inst.destroyed = true; inst.nodes = []; inst.edges = []; inst.handlers = {}; }
    };
    inst.cy = cy;
    return cy;
  };
}

function bootPage(options) {
  const opts = options || {};
  const ids = ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'file-status', 'file-name', 'messages', 'open-notice',
    'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-empty', 'status-line', 'drop-overlay', 'panel', 'panel-empty', 'workspace'];
  const els = {};
  const docListeners = {};
  const dl = { blobs: [], urls: [], revoked: [], anchors: [], clicks: [], failClick: false, failUrl: false };
  const document = {
    title: 'ontology.json \u2013 Ontology graph editor',
    activeElement: null,
    getElementById: id => els[id] || null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    createElement: tag => {
      if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: measure8(s) }) }) };
      if (tag === 'a') {
        const a = { tagName: 'A', href: '', download: '', parentNode: null };
        a.click = () => {
          if (dl.failClick) throw new Error('blocked');
          dl.clicks.push({ href: a.href, download: a.download, inBody: a.parentNode === document.body });
        };
        dl.anchors.push(a);
        return a;
      }
      return { tagName: tag.toUpperCase(), textContent: '' };
    },
    body: {
      children: [],
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } }
    }
  };
  for (const id of ids) els[id] = fakeEl(id, document);
  els['open-notice'].hidden = true;
  els['drop-overlay'].hidden = true;
  els['file-name'].value = 'ontology.json';
  const timers = [];
  const log = { instances: [], histories: [] };
  class Blob {
    constructor(parts, o) { this.parts = parts; this.type = o && o.type; dl.blobs.push(this); }
  }
  const URL = {
    createObjectURL(b) {
      if (dl.failUrl) throw new Error('no URL');
      const u = 'blob:fake/' + dl.urls.length;
      dl.urls.push({ url: u, blob: b });
      return u;
    },
    revokeObjectURL(u) { dl.revoked.push(u); }
  };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error,
    document, Blob, URL,
    navigator: { platform: opts.platform || 'Win32', userAgentData: opts.uaPlatform ? { platform: opts.uaPlatform } : undefined },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  ctx.cytoscape = fakeCytoscape(log);
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  const M = ctx.OntologyModel;
  // Records every history the page starts and every one markSaved gives,
  // so tests can read the page's own history.
  const startHistory = M.startHistory;
  M.startHistory = function (doc, unsaved) {
    const h = startHistory(doc, unsaved);
    log.histories.push(h);
    log.current = h;
    return h;
  };
  const markSaved = M.markSaved;
  log.markSaved = 0;
  M.markSaved = function (h) {
    log.markSaved++;
    const r = markSaved(h);
    log.current = r;
    return r;
  };
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });

  // Runs due timers (not the 60 s revoke timers) and promise callbacks.
  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      if (due.length === 0) return;
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  function runRevokeTimers() {
    for (const t of timers) if (!t.done && t.ms === 60000) { t.done = true; t.fn(); }
  }
  function file(name, text) {
    return { name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) };
  }
  async function open(name, text) {
    els['file-input'].files = [file(name, text)];
    els['file-input'].fire('change');
    await settle();
  }
  // A keydown on the document, as from the element with focus.
  function key(k, extra) {
    const e = Object.assign({
      type: 'keydown', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  // Types text into the file name box (replacing what is there).
  function type(text) {
    els['file-name'].focus();
    els['file-name'].value = text;
    els['file-name'].fire('input', { type: 'input', target: els['file-name'] });
  }
  function blur() {
    document.activeElement = null;
    els['file-name'].fire('change', { type: 'change', target: els['file-name'] });
  }
  const view = () => ({
    msg: els.messages.textContent, error: els.messages.className === 'has-message is-error',
    box: els['file-name'].value, invalid: els['file-name'].getAttribute('aria-invalid'),
    tooltip: els['file-status'].title, title: document.title, graphLabel: els.graph.getAttribute('aria-label')
  });
  return { els, document, ctx, M, log, dl, timers, settle, runRevokeTimers, open, key, type, blur, view, docListeners };
}

const MISSING3 = fileText([n('A', [{ to: 'Ghost', label: 'is a' }, { to: 'Phantom', label: '' }]), n('B', [{ to: 'Ghost', label: 'x' }])]);

test('T9 page: start-up sets the Download tooltip for the platform and adds one keydown listener', () => {
  assert.strictEqual(bootPage().els['btn-download'].title, 'Save a copy of this ontology to your computer (Ctrl+S)');
  assert.strictEqual(bootPage({ platform: 'MacIntel' }).els['btn-download'].title, 'Save a copy of this ontology to your computer (Cmd+S)');
  assert.strictEqual(bootPage({ platform: 'Win32', uaPlatform: 'macOS' }).els['btn-download'].title, 'Save a copy of this ontology to your computer (Cmd+S)');
  const p = bootPage();
  assert.strictEqual(p.docListeners.keydown.length, 1);
  assert.strictEqual(p.els['btn-download'].getAttribute('disabled'), null);
  assert.strictEqual(p.els['btn-download'].getAttribute('aria-disabled'), null);
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.strictEqual(p.els['file-name'].size, 15);
  assert.strictEqual(p.els['file-status'].title, 'ontology.json');
  assert.strictEqual(p.els['file-name'].title, '', 'the box itself has no tooltip');
});

test('T9 page: Download hands the file text to the browser under the file name, then marks it saved', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.dl.blobs.length, 1);
  assert.strictEqual(p.dl.blobs[0].parts.length, 1);
  assert.strictEqual(p.dl.blobs[0].parts[0], ANIMALS, 'exactly the file text, no byte order mark');
  assert.strictEqual(p.dl.blobs[0].type, 'application/json');
  assert.deepStrictEqual(p.dl.clicks, [{ href: 'blob:fake/0', download: 'animals.json', inBody: true }]);
  assert.strictEqual(p.document.body.children.length, 0, 'the link is removed again');
  assert.deepStrictEqual(p.dl.revoked, [], 'the URL is kept for a while');
  const revoke = p.timers.filter(t => t.ms === 60000);
  assert.strictEqual(revoke.length, 1);
  p.runRevokeTimers();
  assert.deepStrictEqual(p.dl.revoked, ['blob:fake/0']);
  await p.settle();
  assert.strictEqual(p.view().msg, 'Downloaded animals.json: 4 nodes, 4 connections. If your downloads folder already has a file with that name, your browser may save this one as animals (1).json.');
  assert.strictEqual(p.view().error, false);
  assert.strictEqual(p.document.activeElement, p.els['btn-download'], 'focus stays');
  assert.strictEqual(p.log.markSaved, 1);
});

test('T9 page: a file opened with changes is unsaved until downloaded (AC 3: without the unknown fields)', async () => {
  const p = bootPage();
  const warn = JSON.stringify({ '@context': CONTEXT, nodes: [
    { '@id': '#A', '@type': 'Thing', name: 'A', description: '', color: 'red', connections: [{ to: '#B', label: 'is a' }, { to: '#B', label: 'is a' }] },
    { '@id': '#B', name: 'B', description: 'b', connections: [] }
  ] }, null, 2);
  await p.open('warn.json', warn);
  assert.strictEqual(p.M.isUnsaved(p.log.current), true);
  p.key('s', { ctrlKey: true });
  const text = p.dl.blobs[0].parts[0];
  assert.strictEqual(text, Model.serializeOntology(Model.parseOntology(warn).doc));
  const saved = JSON.parse(text);
  assert.deepStrictEqual(saved.nodes.map(x => Object.keys(x)), [['@id', 'name', 'description', 'connections'], ['@id', 'name', 'description', 'connections']]);
  assert.doesNotMatch(text, /color|Thing/);
  assert.strictEqual(saved.nodes[0].connections.length, 1);
  assert.strictEqual(p.M.isUnsaved(p.log.current), false, 'markSaved on the page history');
  await p.settle();
  assert.match(p.view().msg, /^Downloaded warn\.json: 2 nodes, 1 connection\./);
});

test('T9 page: an empty ontology downloads too', async () => {
  const p = bootPage();
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.blobs[0].parts[0], Model.serializeOntology({ nodes: [] }));
  assert.strictEqual(p.dl.clicks[0].download, 'ontology.json');
  assert.strictEqual(p.view().msg, 'Downloaded ontology.json: 0 nodes, 0 connections. If your downloads folder already has a file with that name, your browser may save this one as ontology (1).json.');
});

// Task 10: in the real page focus then moves to the problems list's heading
// (tests/task10.test.js); this stand-in page has no problems list.
test('T9 page: connections to missing nodes refuse the download; focus does not move', async () => {
  const p = bootPage();
  await p.open('missing.json', MISSING3);
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.blobs.length, 0);
  assert.strictEqual(p.dl.clicks.length, 0);
  assert.strictEqual(p.log.markSaved, 0);
  assert.strictEqual(p.view().msg, 'Couldn\'t download missing.json: 3 connections go to nodes that are not in the file. Create those nodes or remove those connections in "Connections to missing nodes".');
  assert.strictEqual(p.view().error, true);
  assert.strictEqual(p.document.activeElement, p.els['btn-download']);
  await p.open('one.json', fileText([n('A', [{ to: 'Ghost', label: '' }])]));
  p.key('s', { metaKey: true });
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t download one.json: 1 connection goes to a node that is not in the file. Create that node or remove the connection in "Connections to missing nodes".');
});

test('T9 page: if the browser cannot start the download, the file stays unsaved', async () => {
  for (const fail of ['failClick', 'failUrl']) {
    const p = bootPage();
    await p.open('extra.json', fileText([Object.assign(n('A'), { extra: 1 })]));
    p.dl[fail] = true;
    p.els['btn-download'].fire('click');
    await p.settle();
    assert.strictEqual(p.view().msg, 'Couldn\'t download extra.json. The browser could not start the download. Try again.', fail);
    assert.strictEqual(p.view().error, true);
    assert.strictEqual(p.log.markSaved, 0, fail);
    assert.strictEqual(p.M.isUnsaved(p.log.current), true, fail);
    assert.strictEqual(p.document.body.children.length, 0, fail + ': no link left behind');
  }
});

test('T9 page: if writing the text fails, nothing is downloaded', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.M.saveOntology = () => ({ ok: false, error: { code: 'write-failed', message: 'x' } });
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t download animals.json. Something went wrong while writing the file.');
  assert.strictEqual(p.view().error, true);
  assert.strictEqual(p.dl.clicks.length, 0);
  assert.strictEqual(p.log.markSaved, 0);
});

test('T9 page: Ctrl/Cmd+S always prevents the browser dialog; a held key downloads once', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const e1 = p.key('s', { ctrlKey: true });
  assert.strictEqual(e1.defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 1);
  const e2 = p.key('s', { ctrlKey: true, repeat: true });
  assert.strictEqual(e2.defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 1, 'repeat does nothing more');
  const e3 = p.key('S', { metaKey: true });
  assert.strictEqual(e3.defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 2);
  // Refused downloads still prevent the dialog.
  await p.open('missing.json', MISSING3);
  assert.strictEqual(p.key('s', { ctrlKey: true }).defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 2);
  // Ctrl+Shift+S, AltGr and plain S are left to the browser.
  for (const extra of [{ ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }, {}]) {
    assert.strictEqual(p.key('s', extra).defaultPrevented, false, JSON.stringify(extra));
  }
  // A Cyrillic layout: the S key.
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.key('ы', { ctrlKey: true, code: 'KeyS' }).defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 3);
});

// ---- the file name box

test('T9 page: renaming in the box (Enter or blur) changes the name, tooltip, title and graph label, and is not an edit', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const history = p.log.current;
  await p.settle();
  const msgBefore = p.view().msg;
  p.type('my file.json');
  assert.strictEqual(p.view().tooltip, 'animals.json', 'not on keystrokes');
  assert.strictEqual(p.els['file-name'].size, 14);
  const enter = p.key('Enter');
  assert.strictEqual(enter.defaultPrevented, false);
  assert.deepStrictEqual(p.view(), {
    msg: msgBefore, error: false, box: 'my file.json', invalid: null, tooltip: 'my file.json',
    title: 'my file.json \u2013 Ontology graph editor',
    graphLabel: 'Graph of my file.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.' // Task 12 wording
  });
  assert.strictEqual(p.document.activeElement, p.els['file-name'], 'focus stays');
  assert.strictEqual(p.log.current, history, 'no new history: not an edit');
  assert.strictEqual(p.M.isUnsaved(p.log.current), false);
  // The browser's change event after Enter does nothing more.
  p.els['file-name'].fire('change', { type: 'change', target: p.els['file-name'] });
  assert.strictEqual(p.timers.filter(t => !t.done).length, 0, 'no message');
  // Blur also commits, with the text trimmed.
  p.type('  other.json ');
  p.blur();
  assert.strictEqual(p.view().box, 'other.json');
  assert.strictEqual(p.view().tooltip, 'other.json');
  p.key('s', { ctrlKey: true });
  assert.strictEqual(p.dl.clicks.at(-1).download, 'other.json');
});

test('T9 page: .json is added with a message', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('notes.txt');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.view().box, 'notes.txt.json');
  assert.strictEqual(p.view().tooltip, 'notes.txt.json');
  assert.strictEqual(p.view().msg, 'File name set to notes.txt.json. Saved files always end in .json so they can be uploaded again.');
  assert.strictEqual(p.view().error, false);
  // An upper-case extension is kept, with no message.
  p.type('Big.JSON');
  p.blur();
  await p.settle();
  assert.strictEqual(p.view().box, 'Big.JSON');
  assert.strictEqual(p.view().msg, 'File name set to notes.txt.json. Saved files always end in .json so they can be uploaded again.');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.clicks.at(-1).download, 'Big.JSON');
  assert.match(p.view().msg, /may save this one as Big \(1\)\.JSON\.$/);
});

test('T9 page: an unusable name is refused, never fixed, and nothing changes; focus is not pulled back', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('a/b');
  p.blur();
  await p.settle();
  assert.deepStrictEqual(p.view(), {
    msg: 'File names can\'t contain these characters: / Remove them, or press Escape to keep animals.json.', error: true,
    box: 'a/b', invalid: 'true', tooltip: 'animals.json', title: 'animals.json \u2013 Ontology graph editor',
    graphLabel: 'Graph of animals.json, arranged as a hierarchy ranked by "is a": 4 nodes, 4 connections.' // Task 12 wording
  });
  assert.strictEqual(p.document.activeElement, null);
  // Fixing it clears the problem and its message.
  p.type('fixed');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.view().invalid, null);
  assert.strictEqual(p.view().box, 'fixed.json');
  assert.strictEqual(p.view().msg, 'File name set to fixed.json. Saved files always end in .json so they can be uploaded again.');
  // An empty box.
  p.type('   ');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.view().box, '', 'trimmed');
  assert.strictEqual(p.view().msg, 'The file name is empty. Type a name, or press Escape to keep fixed.json.');
  p.type('fixed.json');
  p.key('Enter');
  assert.strictEqual(p.view().msg, '', 'a usable name clears the file name problem');
  assert.strictEqual(p.view().invalid, null);
});

test('T9 page: Download with an unusable name is refused, and focus goes to the box with the caret at the end', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('');
  p.blur();
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.clicks.length, 0);
  assert.strictEqual(p.log.markSaved, 0);
  assert.strictEqual(p.view().msg, 'Couldn\'t download. The file name is empty. Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(p.view().error, true);
  assert.strictEqual(p.view().invalid, 'true');
  assert.strictEqual(p.document.activeElement, p.els['file-name']);
  p.type('a'.repeat(235) + '.json');
  p.key('s', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t download. The file name is 240 characters long, and the limit is 200. Fix the file name, or press Escape in it to keep animals.json.');
  assert.deepStrictEqual(p.els['file-name'].selection, [240, 240]);
  // Escape puts the name back and clears the problem; Download then works.
  const esc = p.key('Escape');
  assert.strictEqual(esc.defaultPrevented, true);
  assert.strictEqual(p.view().box, 'animals.json');
  assert.strictEqual(p.view().invalid, null);
  assert.strictEqual(p.view().msg, '');
  assert.strictEqual(p.document.activeElement, p.els['file-name'], 'focus stays in the box');
  p.key('s', { ctrlKey: true });
  assert.strictEqual(p.dl.clicks.at(-1).download, 'animals.json');
});

test('T9 page: Escape restores the name in use only when something changed', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  await p.settle();
  const msg = p.view().msg;
  p.els['file-name'].focus();
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, false, 'nothing changed: left alone');
  assert.strictEqual(p.view().msg, msg, 'an unrelated message stays');
  p.type('typing');
  assert.strictEqual(p.key('Escape').defaultPrevented, true);
  assert.strictEqual(p.view().box, 'animals.json');
  assert.strictEqual(p.view().msg, msg, 'not a file name problem: the message stays');
  // Escape elsewhere does nothing to the box.
  p.type('typing');
  p.els['btn-new'].focus();
  p.key('Escape');
  assert.strictEqual(p.view().box, 'typing');
});

test('T9 page: Ctrl+S in the box takes the typed name into use, then downloads under it', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('renamed');
  const e = p.key('s', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.at(-1).download, 'renamed.json');
  assert.strictEqual(p.view().box, 'renamed.json');
  assert.strictEqual(p.view().tooltip, 'renamed.json');
  await p.settle();
  assert.match(p.view().msg, /^Downloaded renamed\.json: 4 nodes, 4 connections\. .* renamed \(1\)\.json\.$/);
  assert.strictEqual(p.document.activeElement, p.els['file-name']);
});

test('T9 page: a render never overwrites typing in progress; opening a file always does', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('half-typed');
  await p.open('bad.json', '{');
  assert.strictEqual(p.view().box, 'half-typed', 'a refused file changes nothing');
  // Today every render other than an open follows a commit (Download). To
  // check render() itself, the user types while markSaved runs, just
  // before the page renders.
  const markSaved = p.M.markSaved;
  p.M.markSaved = h => { p.els['file-name'].value = 'typed meanwhile'; return markSaved(h); };
  p.els['btn-download'].fire('click');
  p.M.markSaved = markSaved;
  assert.strictEqual(p.dl.clicks.at(-1).download, 'half-typed.json');
  assert.strictEqual(p.view().box, 'typed meanwhile', 'render left the typing alone');
  assert.strictEqual(p.view().tooltip, 'half-typed.json');
  p.type('typing again');
  p.els['btn-download'].fire('click');
  p.type('more typing');
  // Opening another file replaces what was typed, and any problem marker.
  p.els['file-name'].setAttribute('aria-invalid', 'true');
  await p.open('other.json', fileText([n('X')]));
  assert.strictEqual(p.view().box, 'other.json');
  assert.strictEqual(p.view().invalid, null);
  assert.strictEqual(p.view().tooltip, 'other.json');
  assert.strictEqual(p.view().title, 'other.json \u2013 Ontology graph editor');
  p.type('x/y');
  p.blur();
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.view().box, 'ontology.json');
  assert.strictEqual(p.view().invalid, null);
  // Opening a file with the same name as the one in use still resets the box.
  await p.open('animals.json', ANIMALS);
  p.type('zzz');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.view().box, 'animals.json');
});

test('T9 page: the box size follows its text', async () => {
  const p = bootPage();
  p.type('x'.repeat(30));
  assert.strictEqual(p.els['file-name'].size, 32);
  p.type('x'.repeat(80));
  assert.strictEqual(p.els['file-name'].size, 36);
  await p.open('a.json', fileText([]));
  assert.strictEqual(p.els['file-name'].size, 14);
});

test('T9 page: an uploaded name is used as it is, and refused at download if it cannot be used', async () => {
  const p = bootPage();
  await p.open('a:b.json', ANIMALS);
  assert.strictEqual(p.view().box, 'a:b.json');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.clicks.length, 0);
  assert.strictEqual(p.view().msg, 'Couldn\'t download. File names can\'t contain these characters: : Type a usable name in the file name box.');
  assert.strictEqual(p.view().invalid, 'true');
  // Leaving the box unchanged shows nothing new.
  p.els['file-name'].focus();
  p.blur();
  await p.settle();
  assert.strictEqual(p.view().msg, 'Couldn\'t download. File names can\'t contain these characters: : Type a usable name in the file name box.');
  // A typed name that can't be used: no Escape advice.
  p.type('x*y');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.view().msg, 'File names can\'t contain these characters: * Type a usable name.');
  // Escape still puts back the name in use.
  assert.strictEqual(p.key('Escape').defaultPrevented, true);
  assert.strictEqual(p.view().box, 'a:b.json');
  // A usable name fixes it, and Download then works.
  p.type('ab');
  p.key('Enter');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.dl.clicks.length, 1);
});

test('T9 page: an uploaded name that cannot be used shows no problem until something is checked', async () => {
  const p = bootPage();
  await p.open('.json', ANIMALS);
  p.els['file-name'].focus();
  p.blur();
  assert.strictEqual(p.view().invalid, null, 'leaving the box unchanged checks nothing');
  p.type('');
  p.blur();
  await p.settle();
  assert.strictEqual(p.view().msg, 'The file name is empty. Type a usable name.');
});

test('T9 page: after a file opens, text committed or refused before is checked again when the box is left', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.type('zoo.json');
  p.blur();
  assert.strictEqual(p.view().title, 'zoo.json \u2013 Ontology graph editor');
  await p.open('animals.json', ANIMALS);
  p.type('zoo.json');
  p.blur();
  assert.strictEqual(p.view().title, 'zoo.json \u2013 Ontology graph editor', 'renamed again');
  assert.strictEqual(p.els['file-status'].title, 'zoo.json');
  // After New too, and for a refused name.
  p.type('a/b');
  p.blur();
  assert.strictEqual(p.view().invalid, 'true');
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.view().invalid, null);
  p.type('a/b');
  p.blur();
  await p.settle();
  assert.strictEqual(p.view().invalid, 'true', 'refused again');
  assert.strictEqual(p.view().msg, 'File names can\'t contain these characters: / Remove them, or press Escape to keep ontology.json.');
  // The name in use, left unchanged after opening, is not checked again.
  await p.open('animals.json', ANIMALS);
  await p.settle();
  const msg = p.view().msg;
  p.els['file-name'].focus();
  p.blur();
  await p.settle();
  assert.strictEqual(p.view().msg, msg);
});

test('T9 page: downloading after an undo-able open: unsaved clears, file name problems are not edits', async () => {
  const p = bootPage();
  await p.open('extra.json', fileText([Object.assign(n('A'), { extra: 1 })]));
  const h = p.log.current;
  assert.strictEqual(p.M.isUnsaved(h), true);
  p.type('x');
  p.key('Enter');
  assert.strictEqual(p.log.current, h, 'renaming the file is not an edit');
  assert.strictEqual(p.M.isUnsaved(p.log.current), true, 'and does not save');
  p.key('s', { ctrlKey: true });
  assert.strictEqual(p.M.isUnsaved(p.log.current), false);
});

test('T9 page: all writes to the message line go through showMessage or clearMessage', () => {
  const writes = APP_SRC.match(/el\.messages\.(textContent|className)\s*=/g) || [];
  // showMessage (3 text, 1 class) and clearMessage (1 text, 1 class).
  assert.strictEqual(writes.length, 6, writes.join('\n'));
  assert.doesNotMatch(APP_SRC, /innerHTML|outerHTML|insertAdjacentHTML/);
});

// ================================================================ Task 8 follow-ups

test('T9 graph: every full redraw destroys the old instance and makes a new one, with its resize listener', async () => {
  const p = bootPage();
  assert.strictEqual(p.log.instances.length, 0, 'still created only when needed');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.log.instances.length, 1);
  assert.strictEqual(p.log.instances[0].handlers.resize.length, 1);
  await p.open('other.json', fileText([n('X'), n('Y', [{ to: 'X', label: 'is a' }])]));
  assert.strictEqual(p.log.instances.length, 2);
  assert.strictEqual(p.log.instances[0].destroyed, true);
  assert.strictEqual(p.log.instances[1].destroyed, false);
  assert.strictEqual(p.log.instances[1].handlers.resize.length, 1, 'the new instance refits on resize too');
  assert.deepStrictEqual(p.log.instances[1].nodes.map(x => x.data.id), ['nX', 'nY']);
  // New: an empty graph, still created.
  p.els['btn-new'].fire('click');
  assert.strictEqual(p.log.instances.length, 3);
  assert.strictEqual(p.log.instances[1].destroyed, true);
  assert.deepStrictEqual(p.log.instances[2].nodes, []);
  // A download or a rename does not redraw.
  p.els['btn-download'].fire('click');
  p.type('z');
  p.key('Enter');
  assert.strictEqual(p.log.instances.length, 3);
});

test('T9 graph: an error inside the layout\'s stop callback puts the previous file back', async () => {
  const rejections = [];
  const onRejection = r => rejections.push(r);
  process.on('unhandledRejection', onRejection);
  try {
    const p = bootPage();
    p.log.restoreThrowsFor = ids => ids.includes('nBoom');
    await p.open('animals.json', ANIMALS);
    const before = p.view();
    const drawn = p.log.instances.at(-1).nodes.map(x => x.data.id);
    await p.open('boom.json', fileText([n('Boom', [{ to: 'Other', label: 'likes' }]), n('Other', [{ to: 'Boom', label: 'is a' }])]));
    const after = p.view();
    assert.strictEqual(after.msg, app.drawFailedMessage('boom.json'));
    assert.strictEqual(after.error, true);
    for (const k of ['box', 'tooltip', 'title', 'graphLabel']) assert.strictEqual(after[k], before[k], k);
    const cur = p.log.instances.at(-1);
    assert.strictEqual(cur.destroyed, false);
    assert.deepStrictEqual(cur.nodes.map(x => x.data.id), drawn, 'animals.json drawn again');
    assert.strictEqual(cur.edges.length, 4);
    assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null);
    // Download still gives animals.json.
    p.key('s', { ctrlKey: true });
    assert.strictEqual(p.dl.blobs.at(-1).parts[0], ANIMALS);
    assert.strictEqual(p.dl.clicks.at(-1).download, 'animals.json');
    await new Promise(res => setImmediate(res));
    assert.deepStrictEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('T9 graph: the edge style draws unrouted edges straight', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge').style;
  assert.strictEqual(edge['control-point-distances'], 0);
  assert.strictEqual(edge['curve-style'], 'unbundled-bezier');
});

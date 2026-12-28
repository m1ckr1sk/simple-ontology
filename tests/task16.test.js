'use strict';

// Task 16 tests: the "(unsaved)" mark and asking before unsaved edits are
// lost. The markup and styles; and app.js run against task15.test.js's
// stand-in DOM and Cytoscape (with the #unsaved-mark span added): the mark
// after an edit, undo, redo and download, a failed download, a file changed
// while opening, New and Upload asking (OK and Cancel), and beforeunload.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

// Reuses task15.test.js's page harness (makeDom, fakeCytoscape, bootPage)
// rather than a fourth copy of it.
const T15 = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const harness = T15.slice(T15.indexOf('function makeDom()'), T15.indexOf('const nameBox'))
  .replace("'file-name', 'messages',", "'file-name', 'unsaved-mark', 'messages',");
assert.ok(harness.includes("'unsaved-mark'"), 'task15.test.js harness changed: update the slice');
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate', harness + '\nreturn bootPage;')(
  vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);

const mark = p => p.els['unsaved-mark'].textContent;
const del = p => p.els['btn-delete-node'];

async function boot() {
  const p = bootPage();
  p.asked = [];
  p.answer = true;
  p.ctx.confirm = q => { p.asked.push(q); return p.answer; };
  await p.open('animals.json', ANIMALS);
  return p;
}

async function deleteNode(p, name) {
  p.tapNode(name);
  del(p).fire('click');
  await p.settle();
}

async function download(p) {
  p.els['btn-download'].fire('click');
  await p.settle();
}

function beforeunload(p) {
  const e = { type: 'beforeunload', defaultPrevented: false, returnValue: undefined, preventDefault() { this.defaultPrevented = true; } };
  for (const fn of p.winListeners.beforeunload || []) fn(e);
  return e;
}

const ASK_TAIL = ' Your unsaved changes to animals.json will be lost. To keep them, press Cancel, then Download.';

// ============================================================ markup, styles

test('T16 html: the mark follows the file name box, which it describes', () => {
  assert.match(HTML, /<input type="text" id="file-name"[^>]* aria-describedby="unsaved-mark"><span id="unsaved-mark"><\/span>\s*<\/div>/);
  assert.doesNotMatch(HTML.match(/<span id="unsaved-mark">/)[0], /aria-live|role=/);
});

test('T16 css: the mark sits beside the box in normal text colour and does not wrap', () => {
  assert.match(CSS, /#file-status\s*\{[^}]*display:\s*inline-flex;/);
  assert.match(CSS, /#unsaved-mark\s*\{[^}]*color:\s*var\(--text\);[^}]*white-space:\s*nowrap;/);
  assert.match(CSS, /#unsaved-mark:not\(:empty\)\s*\{\s*margin-left:\s*0\.5rem;/);
});

// ================================================================ the mark

test('T16 page: the mark and title follow edits, undo, redo and download', async () => {
  const p = await boot();
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
  await deleteNode(p, 'Dog');
  assert.strictEqual(mark(p), '(unsaved)');
  assert.strictEqual(p.document.title, 'animals.json (unsaved) \u2013 Ontology graph editor');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(mark(p), '', 'undo back to the opened state clears it');
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(mark(p), '(unsaved)', 'redo');
  await download(p);
  assert.strictEqual(mark(p), '', 'gone after a download');
  await deleteNode(p, 'Person');
  assert.strictEqual(mark(p), '(unsaved)', 'back after another edit');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(mark(p), '', 'undo to the downloaded step clears it');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(mark(p), '(unsaved)', 'undo past the downloaded step');
});

test('T16 page: a failed download keeps the mark', async () => {
  const p = await boot();
  await deleteNode(p, 'Dog');
  p.ctx.URL.createObjectURL = () => { throw new Error('no'); };
  await download(p);
  assert.match(p.msg(), /download/i);
  assert.strictEqual(mark(p), '(unsaved)');
});

test('T16 page: renaming the file does not count as an edit', async () => {
  const p = await boot();
  p.els['file-name'].value = 'zoo.json';
  p.els['file-name'].fire('change');
  await p.settle();
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
});

test('T16 page: a file the open-time checks changed opens with the mark; New starts saved', async () => {
  const p = await boot();
  const data = JSON.parse(ANIMALS);
  data.nodes[0].colour = 'red';
  await p.open('extra.json', JSON.stringify(data));
  assert.strictEqual(mark(p), '(unsaved)');
  assert.strictEqual(p.document.title, 'extra.json (unsaved) \u2013 Ontology graph editor');
  p.answer = true;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(mark(p), '');
});

// ================================================================ asking

test('T16 page: with no unsaved edits, New and Upload do not ask', async () => {
  const p = await boot();
  await p.open('animals.json', ANIMALS);
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.asked, []);
  assert.strictEqual(p.names().length, 0);
  const e = beforeunload(p);
  assert.strictEqual(e.defaultPrevented, false);
  assert.strictEqual(e.returnValue, undefined);
});

test('T16 page: New with unsaved edits asks; Cancel keeps the graph and message, OK starts a new one', async () => {
  const p = await boot();
  await deleteNode(p, 'Dog');
  const before = p.msg();
  p.els['btn-new'].focus();
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Start a new, empty ontology?' + ASK_TAIL]);
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Living thing', 'Person']);
  assert.strictEqual(p.msg(), before, 'no message');
  assert.strictEqual(mark(p), '(unsaved)');
  assert.ok(p.document.activeElement === p.els['btn-new'], 'focus stays');
  p.answer = true;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 2);
  assert.strictEqual(p.names().length, 0);
  assert.strictEqual(mark(p), '');
});

test('T16 page: Upload with unsaved edits asks after the file is chosen, naming it; Cancel keeps the graph', async () => {
  const p = await boot();
  await deleteNode(p, 'Dog');
  // A refused pick asks nothing.
  await p.open('notes.txt', 'x');
  assert.deepStrictEqual(p.asked, []);
  p.answer = false;
  await p.open('zoo\u202E.json', ANIMALS);
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + ASK_TAIL], 'bidi controls are removed from the name');
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), '(unsaved)');
  p.answer = true;
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 2);
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Dog', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), '');
});

test('T16 page: panel typing is applied before asking, so it counts', async () => {
  const p = await boot();
  p.tapNode('Dog');
  p.type('node-name', 'Hound');
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.ok(p.names().includes('Hound'));
  assert.strictEqual(mark(p), '(unsaved)');
});

test('T16 page: beforeunload warns only with unsaved edits', async () => {
  const p = await boot();
  assert.strictEqual(beforeunload(p).defaultPrevented, false);
  await deleteNode(p, 'Dog');
  const e = beforeunload(p);
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(e.returnValue, '');
  await download(p);
  assert.strictEqual(beforeunload(p).defaultPrevented, false);
  // Typing in the panel is applied first.
  p.tapNode('Person');
  p.type('node-name', 'Human');
  assert.strictEqual(beforeunload(p).defaultPrevented, true);
  assert.ok(p.names().includes('Human'));
});

// ================================================================ round 1

test('T16 page: an edit made while a file is opening is asked about; Cancel keeps it', async () => {
  const p = await boot();
  p.answer = false;
  p.tapNode('Dog');
  p.els['file-input'].files = [{ name: 'zoo.json', size: ANIMALS.length, text: () => Promise.resolve(ANIMALS) }];
  p.els['file-input'].fire('change');
  assert.deepStrictEqual(p.asked, [], 'saved when picked');
  p.type('node-name', 'Hound');
  p.key('Enter', { target: p.els['node-name'] });
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + ASK_TAIL]);
  assert.ok(p.names().includes('Hound'), 'the rename is kept');
  assert.strictEqual(mark(p), '(unsaved)');
  assert.strictEqual(p.document.title, 'animals.json (unsaved) \u2013 Ontology graph editor');
  assert.strictEqual(p.msg(), 'Did not open zoo.json. The current graph has not changed.');
  assert.strictEqual(p.els['graph-area'].getAttribute('aria-busy'), null, 'busy cleared after Cancel');
  // OK opens it.
  p.answer = true;
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 2);
  assert.ok(p.names().includes('Dog'));
  assert.strictEqual(mark(p), '');
});

test('T16 page: typing not yet applied while a file is opening counts; no edits since OK means no second question', async () => {
  const p = await boot();
  await deleteNode(p, 'Living thing');
  p.answer = true;
  p.tapNode('Dog');
  p.els['file-input'].files = [{ name: 'zoo.json', size: ANIMALS.length, text: () => Promise.resolve(ANIMALS) }];
  p.els['file-input'].fire('change');
  assert.strictEqual(p.asked.length, 1, 'asked once when picked');
  await p.settle();
  assert.strictEqual(p.asked.length, 1, 'not asked twice');
  assert.ok(p.names().includes('Living thing'), 'opened');
  p.answer = false;
  p.tapNode('Dog');
  p.els['file-input'].files = [{ name: 'zoo.json', size: ANIMALS.length, text: () => Promise.resolve(ANIMALS) }];
  p.els['file-input'].fire('change');
  p.type('node-name', 'Hound'); // no Enter
  await p.settle();
  assert.strictEqual(p.asked.length, 2);
  assert.ok(p.names().includes('Hound'), 'the typing was applied and kept');
  assert.strictEqual(mark(p), '(unsaved)');
});

test('T16 page: refused panel typing stays in its box with its error when New is cancelled', async () => {
  const p = await boot();
  await deleteNode(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(p.els['node-name'].value, 'Person');
  assert.notStrictEqual(p.els['node-name-error'].textContent, '');
  assert.deepStrictEqual(p.names().sort(), ['Dog', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), '(unsaved)');
});

test('T16 page: beforeunload still warns if applying typing throws', async () => {
  const p = await boot();
  await deleteNode(p, 'Dog');
  p.tapNode('Person');
  p.type('node-name', 'Human');
  p.M.applyEdit = () => { throw new Error('edit failed'); };
  const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  let thrown = null;
  try { for (const fn of p.winListeners.beforeunload) fn(e); } catch (err) { thrown = err; }
  assert.ok(thrown, 'applying the typing threw');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(e.returnValue, '');
});

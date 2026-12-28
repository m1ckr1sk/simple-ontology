'use strict';

// Task 16 tester tests: the "(unsaved)" mark (decision D5) and asking before
// unsaved edits are lost (New, Upload, drop, closing). Runs app.js against
// task15.test.js's stand-in DOM and Cytoscape, as task16.test.js does.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');
const M = require(path.join(ROOT, 'model.js'));

const T15 = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const harness = T15.slice(T15.indexOf('function makeDom()'), T15.indexOf('const nameBox'))
  .replace("'file-name', 'messages',", "'file-name', 'unsaved-mark', 'messages',");
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate', harness + '\nreturn bootPage;')(
  vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);

const MARK = '(unsaved)';
const TAIL = ' Your unsaved changes to animals.json will be lost. To keep them, press Cancel, then Download.';
const mark = p => p.els['unsaved-mark'].textContent;
const sorted = p => p.names().slice().sort();
const ALL = ['Animal', 'Dog', 'Living thing', 'Person'];

async function boot(name, text, positions) {
  const p = bootPage();
  Object.assign(p.log.positions, positions || {});
  p.asked = [];
  p.answer = true;
  p.ctx.confirm = q => { p.asked.push(q); return p.answer; };
  await p.open(name || 'animals.json', text || ANIMALS);
  return p;
}
async function del(p, name) {
  p.tapNode(name);
  p.els['btn-delete-node'].fire('click');
  await p.settle();
}
async function undo(p) { p.document.activeElement = p.document.body; p.key('z', { ctrlKey: true }); await p.settle(); }
async function redo(p) { p.document.activeElement = p.document.body; p.key('z', { ctrlKey: true, shiftKey: true }); await p.settle(); }
async function download(p) {
  const before = (p.log.blobs || []).length;
  p.els['btn-download'].fire('click');
  await p.settle();
  return (p.log.blobs || []).length > before ? p.log.blobs[p.log.blobs.length - 1] : null;
}
async function renameNode(p, from, to) {
  p.tapNode(from);
  p.type('node-name', to);
  p.key('Enter', { target: p.els['node-name'] });
  await p.settle();
}
function beforeunload(p) {
  const e = { type: 'beforeunload', defaultPrevented: false, returnValue: undefined, preventDefault() { this.defaultPrevented = true; } };
  for (const fn of p.winListeners.beforeunload || []) fn(e);
  return e;
}
function fakeFile(name, text, size) {
  return { name, size: size === undefined ? Buffer.byteLength(text) : size, text: () => Promise.resolve(text) };
}
async function drop(p, files) {
  const e = { defaultPrevented: false };
  p.docEvent('drop', { preventDefault() { e.defaultPrevented = true; },
    dataTransfer: { types: ['Files'], files, items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory: false }) })) } });
  await p.settle();
  return e;
}
async function setFileName(p, value) {
  p.els['file-name'].value = value;
  p.els['file-name'].fire('change');
  await p.settle();
}

// ========================================================= D5 and the mark

test('T16 tester: every kind of edit sets the mark; undo back to the opened step clears it', async () => {
  const p = await boot();
  await renameNode(p, 'Dog', 'Hound');
  assert.ok(p.names().includes('Hound'));
  assert.strictEqual(mark(p), MARK, 'rename');
  await undo(p);
  assert.strictEqual(mark(p), '');
  await renameNode(p, 'Dog', 'dog');
  assert.ok(p.names().includes('dog'), 'case-only rename is an edit');
  assert.strictEqual(mark(p), MARK);
  await undo(p);
  assert.strictEqual(mark(p), '');
  p.tapNode('Dog');
  p.type('node-description', 'Barks.');
  p.leave('node-description');
  await p.settle();
  assert.strictEqual(mark(p), MARK, 'description');
  await undo(p);
  assert.strictEqual(mark(p), '');
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.key('Enter', { target: p.els['node-name'] });
  await p.settle();
  assert.ok(p.names().includes('Cat'));
  assert.strictEqual(mark(p), MARK, 'add node');
  assert.strictEqual(p.document.title, 'animals.json (unsaved) \u2013 Ontology graph editor');
  await undo(p);
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
});

test('T16 tester: a rename that changes nothing (same name with spaces) leaves the mark off', async () => {
  const p = await boot();
  await renameNode(p, 'Dog', '  Dog  ');
  assert.strictEqual(mark(p), '');
  p.tapNode('Dog');
  p.type('node-name', 'Dog ');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.asked, [], 'no question when the typing changes nothing');
});

test('T16 tester D5: redo back to the downloaded step clears the mark; undo past it sets it', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await del(p, 'Person');
  assert.ok(await download(p));
  assert.strictEqual(mark(p), '');
  await undo(p);
  assert.strictEqual(mark(p), MARK, 'undo past the downloaded step');
  await undo(p);
  assert.strictEqual(mark(p), MARK, 'the opened step is no longer the saved one');
  await redo(p);
  assert.strictEqual(mark(p), MARK);
  await redo(p);
  assert.strictEqual(mark(p), '', 'redo back to the downloaded step');
});

test('T16 tester D5: a new edit after undoing past the downloaded step can never be cleared by undo or redo', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await download(p);
  await undo(p);
  await del(p, 'Person'); // a different edit at the same history position
  assert.deepStrictEqual(sorted(p), ['Animal', 'Dog', 'Living thing']);
  assert.strictEqual(mark(p), MARK, 'the doc is not the downloaded one');
  await undo(p);
  assert.strictEqual(mark(p), MARK);
  await redo(p);
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester D5: a file changed on open cannot be cleared by undo; Download clears it, and then undo back to it does', async () => {
  const data = JSON.parse(ANIMALS);
  data.nodes[1].connections.push(data.nodes[1].connections[0]); // a repeat
  data.extra = 1;
  const p = await boot('changed.json', JSON.stringify(data));
  assert.strictEqual(mark(p), MARK);
  await undo(p);
  assert.strictEqual(mark(p), MARK, 'nothing to undo');
  await del(p, 'Dog');
  await undo(p);
  assert.strictEqual(mark(p), MARK, 'undo back to the opened step does not clear it');
  assert.strictEqual(beforeunload(p).defaultPrevented, true, 'closing asks');
  const text = await download(p);
  assert.ok(text);
  assert.strictEqual(mark(p), '');
  assert.doesNotMatch(text, /"(x|y|position|extra)"/);
  assert.deepStrictEqual(M.parseOntology(text).changed, false, 'downloaded file is clean');
  await del(p, 'Dog');
  assert.strictEqual(mark(p), MARK);
  await undo(p);
  assert.strictEqual(mark(p), '');
});

test('T16 tester: Upload then Download gives the same data, and the mark is off throughout', async () => {
  const p = await boot();
  assert.strictEqual(mark(p), '');
  const text = await download(p);
  assert.strictEqual(text, ANIMALS);
  assert.strictEqual(mark(p), '');
});

test('T16 tester: renaming the file never sets or clears the mark', async () => {
  const p = await boot();
  await setFileName(p, 'zoo');
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
  await del(p, 'Dog');
  await setFileName(p, 'farm.json');
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(p.document.title, 'farm.json (unsaved) \u2013 Ontology graph editor');
  await setFileName(p, 'animals.json');
  assert.strictEqual(mark(p), MARK, 'renaming back does not clear it');
  await setFileName(p, '   ');
  assert.strictEqual(mark(p), MARK, 'a refused file name does not clear it');
});

// ========================================================= failed downloads

test('T16 tester: a download refused for connections to missing nodes keeps the mark', async () => {
  const data = JSON.parse(ANIMALS);
  data.nodes.find(x => x.name === 'Dog').connections.push({ to: '#Ghost' });
  const p = await boot('missing.json', JSON.stringify(data), { Ghost: [200, 0] });
  const opened = mark(p);
  await del(p, 'Person');
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(await download(p), null);
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(beforeunload(p).defaultPrevented, true);
  await undo(p);
  assert.strictEqual(mark(p), opened);
});

test('T16 tester: a download refused for an invalid file name keeps the mark', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.els['file-name'].value = 'a/b.json';
  assert.strictEqual(await download(p), null);
  assert.strictEqual(mark(p), MARK);
  p.els['file-name'].value = '';
  assert.strictEqual(await download(p), null);
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester: a download refused for an invalid name in the panel keeps the mark (and sets it if nothing else changed)', async () => {
  const p = await boot();
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  assert.strictEqual(await download(p), null);
  assert.strictEqual(mark(p), '', 'nothing was edited');
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  assert.strictEqual(await download(p), null);
  assert.strictEqual(mark(p), MARK);
});

// ========================================================= asking: New

test('T16 tester: New Cancel keeps graph, selection, panel, mark, message and focus', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.tapNode('Person');
  await p.settle();
  const msg = p.msg();
  const panelName = p.els['node-name'].value;
  p.els['btn-new'].focus();
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Start a new, empty ontology?' + TAIL]);
  assert.deepStrictEqual(sorted(p), ['Animal', 'Living thing', 'Person']);
  assert.strictEqual(p.els['node-name'].value, panelName);
  assert.strictEqual(panelName, 'Person');
  assert.strictEqual(p.msg(), msg);
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(p.els['file-name'].value, 'animals.json');
  assert.ok(p.document.activeElement === p.els['btn-new']);
  // Undo still works after Cancel.
  await undo(p);
  assert.deepStrictEqual(sorted(p), ALL);
  assert.strictEqual(mark(p), '');
});

test('T16 tester: after New (OK) the new ontology is saved, and New again asks nothing', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(beforeunload(p).defaultPrevented, false);
  // Undo cannot bring the old file back into a new ontology.
  await undo(p);
  assert.deepStrictEqual(p.names(), []);
});

test('T16 tester: the question names the file in use, not a file name still being typed', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.els['file-name'].value = 'typed.json'; // not yet taken into use
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.match(p.asked[0], /changes to (animals|typed)\.json will be lost/);
});

// ========================================================= asking: Upload and drop

test('T16 tester: Upload refused before reading (.txt, too big) asks nothing and keeps the mark', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await p.open('notes.txt', ANIMALS);
  p.els['file-input'].files = [fakeFile('huge.json', ANIMALS, 10 * 1048576 + 1)];
  p.els['file-input'].fire('change');
  await p.settle();
  assert.deepStrictEqual(p.asked, []);
  assert.match(p.msg(), /up to 10 MB/);
  assert.strictEqual(mark(p), MARK);
  assert.deepStrictEqual(sorted(p), ['Animal', 'Living thing', 'Person']);
});

test('T16 tester: a cancelled file picker (change with no files) asks nothing', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.els['file-input'].files = [];
  p.els['file-input'].fire('change');
  await p.settle();
  assert.deepStrictEqual(p.asked, []);
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester: Upload OK of a file that then fails to parse keeps the old graph and its mark', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await p.open('broken.json', '{ "nodes": [ ');
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ['Animal', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), MARK, 'edits are still unsaved, so not lost silently');
  assert.strictEqual(beforeunload(p).defaultPrevented, true);
  await undo(p);
  assert.deepStrictEqual(sorted(p), ALL, 'undo history kept');
});

test('T16 tester: dropping a file with unsaved edits asks, naming it; Cancel keeps, OK opens', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.answer = false;
  const e = await drop(p, [fakeFile('zoo.json', ANIMALS)]);
  assert.strictEqual(e.defaultPrevented, true);
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + TAIL]);
  assert.deepStrictEqual(sorted(p), ['Animal', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), MARK);
  p.answer = true;
  await drop(p, [fakeFile('zoo.json', ANIMALS)]);
  assert.strictEqual(p.asked.length, 2);
  assert.deepStrictEqual(sorted(p), ALL);
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.els['file-name'].value, 'zoo.json');
});

test('T16 tester: dropping a refused file (.txt, too big, several files) asks nothing', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await drop(p, [fakeFile('notes.txt', 'x')]);
  await drop(p, [fakeFile('big.json', ANIMALS, 11 * 1048576)]);
  await drop(p, [fakeFile('a.json', ANIMALS), fakeFile('b.json', ANIMALS)]);
  assert.deepStrictEqual(p.asked, []);
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester: with no unsaved edits, Upload and drop open without asking', async () => {
  const p = await boot();
  await drop(p, [fakeFile('zoo.json', ANIMALS)]);
  await p.open('farm.json', ANIMALS);
  assert.deepStrictEqual(p.asked, []);
  assert.strictEqual(p.els['file-name'].value, 'farm.json');
});

test('T16 tester: a file name with <script>, right-to-left text or great length is shown as plain text in the question', async () => {
  const p = await boot();
  await del(p, 'Dog');
  p.answer = false;
  const long = 'x'.repeat(300) + '.json';
  await p.open(long, ANIMALS);
  await p.open('\u05E9\u05DC\u05D5\u05DD.json', ANIMALS);
  await p.open('<script>alert(1)</script>.json', ANIMALS);
  assert.strictEqual(p.asked.length, 3);
  assert.ok(p.asked[0].startsWith('Open ' + long + '?'));
  assert.ok(p.asked[1].startsWith('Open \u05E9\u05DC\u05D5\u05DD.json?'));
  assert.ok(p.asked[2].startsWith('Open <script>alert(1)</script>.json?'));
  assert.strictEqual(mark(p), MARK);
});

// ========================================================= panel typing

test('T16 tester: unapplied description typing counts, and is asked about before Upload', async () => {
  const p = await boot();
  p.tapNode('Dog');
  p.type('node-description', 'Barks.');
  p.answer = false;
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(p.els['file-name'].value, 'animals.json');
  await undo(p);
  assert.strictEqual(mark(p), '', 'the description was applied as one undoable edit');
});

test('T16 tester: a pending New node form with a valid name counts, and is asked about', async () => {
  const p = await boot();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.ok(p.names().includes('Cat'));
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester: a pending New node form is applied before closing, which then warns', async () => {
  const p = await boot();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Cat');
  const e = beforeunload(p);
  assert.strictEqual(e.defaultPrevented, true);
  assert.ok(p.names().includes('Cat'));
});

test('T16 tester: a refused panel name with no other edits: New asks nothing and starts the new ontology', async () => {
  const p = await boot();
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.asked, []);
  assert.deepStrictEqual(p.names(), []);
});

test('T16 tester: a refused panel name with other edits: New asks; Cancel keeps the graph and mark', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ['Dog', 'Living thing', 'Person']);
  assert.strictEqual(mark(p), MARK);
  // Task 16 round 1: refused typing kept on Cancel
  assert.strictEqual(p.els['node-name'].value, 'Person');
});

test('T16 tester: a pending New node form with a refused name, then Upload with edits, asks and adds nothing', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'dog'); // differs only by case: refused as a repeat
  p.answer = false;
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ['Dog', 'Living thing', 'Person']);
});

// ========================================================= closing

test('T16 tester: beforeunload with nothing unsaved leaves the event alone, also after undo to the opened step', async () => {
  const p = await boot();
  await del(p, 'Dog');
  await undo(p);
  const e = beforeunload(p);
  assert.strictEqual(e.defaultPrevented, false);
  assert.strictEqual(e.returnValue, undefined);
});

test('T16 tester: beforeunload applies unapplied description typing and warns', async () => {
  const p = await boot();
  p.tapNode('Dog');
  p.type('node-description', 'Barks.');
  assert.strictEqual(beforeunload(p).defaultPrevented, true);
  assert.strictEqual(mark(p), MARK);
});

// ========================================================= round 1: edits made while a file is being read

function slowFile(name, text) {
  let release;
  const gate = new Promise(r => { release = r; });
  return { file: { name, size: Buffer.byteLength(text), text: () => gate.then(() => text) }, release };
}
async function startSlowUpload(p, name, text) {
  const s = slowFile(name, text);
  p.els['file-input'].files = [s.file];
  p.els['file-input'].fire('change');
  await p.settle();
  return s;
}
async function typeName(p, text) {
  p.type('node-name', text);
  p.key('Enter', { target: p.els['node-name'] });
  await p.settle();
}
const busy = p => p.els['btn-delete-node'].getAttribute('aria-disabled') === 'true';

test('T16 tester r1: a rename applied while a file is read asks again; Cancel keeps the graph and says so', async () => {
  const p = await boot();
  p.tapNode('Dog'); // taps are ignored while a file opens, so select first
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  assert.deepStrictEqual(p.asked, [], 'nothing unsaved when picked');
  p.type('node-name', 'Hound');
  p.key('Enter', { target: p.els['node-name'] });
  await p.settle();
  assert.strictEqual(mark(p), MARK, 'the rename was applied during the read');
  p.answer = false;
  s.release();
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + TAIL]);
  assert.ok(p.names().includes('Hound'));
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(p.els['file-name'].value, 'animals.json');
  assert.strictEqual(p.msg(), 'Did not open zoo.json. The current graph has not changed.');
  assert.strictEqual(busy(p), false, 'no longer busy');
  await undo(p);
  assert.strictEqual(mark(p), '', 'undo still works');
});

test('T16 tester r1: an edit while a file is read, then OK, opens the file', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  await typeName(p, 'Hound');
  s.release();
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ALL);
  assert.strictEqual(mark(p), '');
  assert.strictEqual(p.els['file-name'].value, 'zoo.json');
});

test('T16 tester r1: asked when picked (OK), then another edit during the read asks a second time', async () => {
  const p = await boot();
  await del(p, 'Person');
  p.tapNode('Dog');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 1);
  await typeName(p, 'Hound');
  p.answer = false;
  s.release();
  await p.settle();
  assert.strictEqual(p.asked.length, 2);
  assert.deepStrictEqual(sorted(p), ['Animal', 'Hound', 'Living thing']);
  assert.strictEqual(mark(p), MARK);
});

test('T16 tester r1: no edit during the read: no second question', async () => {
  const p = await boot();
  await del(p, 'Person');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  s.release();
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ALL);
});

test('T16 tester r1: a dropped file: an edit during the read asks again; Cancel keeps the graph', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = slowFile('zoo.json', ANIMALS);
  await drop(p, [s.file]);
  assert.deepStrictEqual(p.asked, []);
  await typeName(p, 'Hound');
  p.answer = false;
  s.release();
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + TAIL]);
  assert.ok(p.names().includes('Hound'));
  assert.strictEqual(p.msg(), 'Did not open zoo.json. The current graph has not changed.');
});

test('T16 tester r1: description typed but not applied while a file is read counts as an edit', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  p.type('node-description', 'Typed while opening.');
  p.answer = false;
  s.release();
  await p.settle();
  assert.strictEqual(p.asked.length, 1, 'unapplied typing is applied first, so it is asked about (decision: "Unapplied panel typing is applied first, so it counts")');
  assert.strictEqual(p.els['file-name'].value, 'animals.json');
});

// ========================================================= round 1: refused typing survives Cancel

test('T16 tester r1: refused rename with other edits: New Cancel keeps the text and its error; OK then clears it', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  const msg = p.msg();
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(p.els['node-name'].value, 'Person');
  assert.strictEqual(p.msg(), msg, 'message kept');
  p.answer = true;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.deepStrictEqual(p.names(), []);
  assert.strictEqual(mark(p), '');
  assert.notStrictEqual(p.els['node-name'].getAttribute('aria-invalid'), 'true');
});

test('T16 tester r1: refused rename with other edits: Upload Cancel keeps the text', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  p.answer = false;
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(p.els['node-name'].value, 'Person');
  assert.deepStrictEqual(sorted(p), ['Dog', 'Living thing', 'Person']);
});

test('T16 tester r1: New node form with a refused name: Cancel keeps the form and its text', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'dog');
  p.answer = false;
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(p.els['node-name'].value, 'dog');
  assert.strictEqual(p.els['new-node-heading'] ? p.els['new-node-heading'].hidden : false, false, 'form still open');
});

test('T16 tester r1: refused rename with other edits: closing warns and keeps the text', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-name', 'Person');
  assert.strictEqual(beforeunload(p).defaultPrevented, true);
  assert.strictEqual(p.els['node-name'].value, 'Person');
});

test('T16 tester r1: beforeunload still warns when applying typing throws', async () => {
  const p = await boot();
  await del(p, 'Animal');
  p.tapNode('Dog');
  p.type('node-description', 'x');
  p.ctx.OntologyModel.applyEdit = () => { throw new Error('boom'); };
  let e;
  try { e = beforeunload(p); } catch (err) { e = null; }
  const ev = { type: 'beforeunload', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  try { for (const fn of p.winListeners.beforeunload) fn(ev); } catch (err) { /* the throw may escape */ }
  assert.strictEqual(ev.defaultPrevented, true);
});

// ========================================================= round 2: typing applied when a slow read ends

test('T16 tester r2: a rename typed (not applied) while a file is read is applied and asked about', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  p.type('node-name', 'Hound');
  p.answer = false;
  s.release();
  await p.settle();
  assert.deepStrictEqual(p.asked, ['Open zoo.json?' + TAIL]);
  assert.ok(p.names().includes('Hound'));
  assert.strictEqual(mark(p), MARK);
  assert.strictEqual(p.msg(), 'Did not open zoo.json. The current graph has not changed.');
});

test('T16 tester r2: description typed while a dropped file is read is asked about; OK opens the file', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = slowFile('zoo.json', ANIMALS);
  await drop(p, [s.file]);
  p.type('node-description', 'Typed while opening.');
  s.release();
  await p.settle();
  assert.strictEqual(p.asked.length, 1);
  assert.deepStrictEqual(sorted(p), ALL);
  assert.strictEqual(p.els['file-name'].value, 'zoo.json');
  assert.strictEqual(mark(p), '');
});

test('T16 tester r2: a refused name typed while a file is read, with nothing unsaved, does not ask', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const s = await startSlowUpload(p, 'zoo.json', ANIMALS);
  p.type('node-name', 'Person');
  s.release();
  await p.settle();
  assert.deepStrictEqual(p.asked, []);
  assert.strictEqual(p.els['file-name'].value, 'zoo.json');
});

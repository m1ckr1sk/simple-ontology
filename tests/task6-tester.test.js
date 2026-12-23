'use strict';

// Task 6 (tester): undo, redo and the unsaved flag in the model.
// Written independently of tests/task6.test.js, from the spec wording:
//  - Editing intro: "every edit can be undone".
//  - Editing row "Undo and redo": "Covers all edits since the file opened".
//  - Checks row "A connection to a node that does not exist": "Settling a
//    problem is an edit and can be undone; undoing it lists the problem
//    again and blocks saving".
//  - Opening and saving files, unsaved bullet (and user decisions: unsaved
//    clears only via undo/redo back to the saved step; no limit; renaming the
//    file is not an edit).
//  - AC 4 and AC 5.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'model.js'));
const {
  parseOntology, serializeOntology, findMissingTargets, canSave, findConnection, findNodeIndex,
  startHistory, currentDoc, applyEdit, undo, redo, canUndo, canRedo, isUnsaved, markSaved
} = M;
const { asFile, CONTEXT } = require('./helpers.js');

const ANIMALS_TEXT = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

/* ------------------------------------------------------------- helpers */

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function open(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, 'file should open: ' + JSON.stringify(r.error));
  return r;
}

function fileText(nodes) { return JSON.stringify(asFile(nodes), null, 2); }

function n(name, connections, description) {
  return { name, description: description || '', connections: connections || [] };
}

// Applies an edit that must succeed and must make a new step.
function step(h, edit, ...args) {
  const r = applyEdit(h, edit, ...args);
  assert.strictEqual(r.ok, true, edit + ' should succeed: ' + JSON.stringify(r.error));
  assert.notStrictEqual(r.history, h, edit + ' should make a new step');
  return r;
}

function undone(h) {
  const r = undo(h);
  assert.notStrictEqual(r.step, null, 'expected something to undo');
  return r;
}

function redone(h) {
  const r = redo(h);
  assert.notStrictEqual(r.step, null, 'expected something to redo');
  return r;
}

// Every connection as "from -> to [label]", in file order.
function connList(doc) {
  const out = [];
  for (const nd of doc.nodes) for (const c of nd.connections) out.push(nd.name + ' -> ' + c.to + ' [' + c.label + ']');
  return out;
}

const ALLOWED_NODE_KEYS = ['@id', 'name', 'description', 'connections'];
const ALLOWED_CONN_KEYS = ['to', 'label'];

// A saved file has only the context, @id and data-model fields: no positions.
function assertOnlyModelFields(text) {
  const j = JSON.parse(text);
  assert.deepStrictEqual(Object.keys(j), ['@context', 'nodes']);
  assert.deepStrictEqual(j['@context'], CONTEXT);
  for (const nd of j.nodes) {
    for (const k of Object.keys(nd)) assert.ok(ALLOWED_NODE_KEYS.includes(k), 'unexpected node key ' + k);
    for (const c of nd.connections) for (const k of Object.keys(c)) assert.ok(ALLOWED_CONN_KEYS.includes(k), 'unexpected connection key ' + k);
  }
}

/* ------------------------------------------------------- AC 4 end-to-end */

test('AC 4 end-to-end: rename Animal to Creature updates Dog and Person, one undo gives back the original bytes', () => {
  const opened = open(ANIMALS_TEXT);
  assert.strictEqual(opened.changed, false);
  let h = startHistory(opened.doc, opened.changed);
  assert.strictEqual(isUnsaved(h), false);

  const r = step(h, 'renameNode', 'Animal', 'Creature');
  h = r.history;
  const doc = currentDoc(h);
  assert.strictEqual(findNodeIndex(doc, 'Animal'), -1);
  assert.strictEqual(findNodeIndex(doc, 'Creature'), 1);
  assert.ok(findConnection(doc, { from: 'Dog', to: 'Creature', label: 'is a' }));
  assert.ok(findConnection(doc, { from: 'Person', to: 'Creature', label: 'is a' }));
  assert.ok(findConnection(doc, { from: 'Creature', to: 'Living thing', label: 'is a' }));
  assert.strictEqual(r.info.updated, 2);
  const renamedText = serializeOntology(doc);
  assert.ok(renamedText.includes('"to": "#Creature"'));
  assert.ok(!renamedText.includes('#Animal'));
  assert.strictEqual(isUnsaved(h), true);
  assertOnlyModelFields(renamedText);

  // One undo reverses all of it.
  const u = undone(h);
  h = u.history;
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT);
  assert.strictEqual(currentDoc(h), opened.doc, 'undo returns the very doc that was opened');
  assert.strictEqual(canUndo(h), false, 'one undo is enough: nothing more to undo');
  assert.strictEqual(isUnsaved(h), false, 'back at the opened step clears unsaved');

  // Redo reapplies it exactly.
  h = redone(h).history;
  assert.strictEqual(serializeOntology(currentDoc(h)), renamedText);
  assert.strictEqual(isUnsaved(h), true);
});

test('AC 4: the renamed file re-opens to the same data (upload then download round-trip)', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'renameNode', 'Animal', 'Creature').history;
  const text = serializeOntology(currentDoc(h));
  const again = open(text);
  assert.strictEqual(again.changed, false);
  assert.deepStrictEqual(again.doc, currentDoc(h));
  assert.strictEqual(serializeOntology(again.doc), text);
});

/* ------------------------------------------------------- AC 5 end-to-end */

test('AC 5 end-to-end: delete Animal removes it and its three connections, one undo gives back the original bytes', () => {
  const opened = open(ANIMALS_TEXT);
  let h = startHistory(opened.doc);
  const before = connList(opened.doc);
  assert.strictEqual(before.length, 4);

  const r = step(h, 'deleteNode', 'Animal');
  h = r.history;
  const doc = currentDoc(h);
  assert.strictEqual(r.info.removed, 3);
  assert.deepStrictEqual(doc.nodes.map(x => x.name), ['Living thing', 'Dog', 'Person']);
  assert.deepStrictEqual(connList(doc), ['Person -> Dog [owns]']);
  const deletedText = serializeOntology(doc);
  assertOnlyModelFields(deletedText);

  const u = undone(h);
  h = u.history;
  assert.strictEqual(u.step.edit, 'deleteNode');
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT, 'node, three connections and their order are restored');
  assert.strictEqual(canUndo(h), false);
  assert.strictEqual(isUnsaved(h), false);

  h = redone(h).history;
  assert.strictEqual(serializeOntology(currentDoc(h)), deletedText);
});

/* ----------------------------------------- every edit is undone in one step */

// Each case starts from a file text and runs one edit; undo must give back
// the original bytes and redo the edited bytes.
const BASE = fileText([
  n('Living thing'),
  n('Animal', [{ to: 'Living thing', label: 'is a' }]),
  n('Dog', [{ to: 'Animal', label: 'is a' }, { to: 'Dog', label: 'chases' }]),
  n('Person', [{ to: 'Animal', label: 'is a' }, { to: 'Dog', label: 'owns' }, { to: 'Dog' }])
]);
const MISSING = fileText([
  n('Animal'),
  n('Dog', [{ to: 'Animal', label: 'is a' }, { to: 'Cat', label: 'chases' }]),
  n('Person', [{ to: 'Cat' }])
]);

const ONE_STEP_CASES = [
  ['addNode plain', BASE, 'addNode', ['Cat']],
  ['addNode with description', BASE, 'addNode', ['Cat', 'Purrs.\nSleeps.']],
  ['addNode with <script> name', BASE, 'addNode', ['<script>alert(1)</script>']],
  ['addNode with surrounding spaces (trimmed)', BASE, 'addNode', ['   Cat  ']],
  ['addNode with a 5,000 character name', BASE, 'addNode', ['x'.repeat(5000)]],
  ['addNode settling a missing target', MISSING, 'addNode', ['Cat']],
  ['renameNode', BASE, 'renameNode', ['Dog', 'Hound']],
  ['renameNode to another case of itself', BASE, 'renameNode', ['Dog', 'dog']],
  ['renameNode to <script>', BASE, 'renameNode', ['Dog', '<script>x</script>']],
  ['renameNode node with a self-loop', BASE, 'renameNode', ['Dog', 'Hound']],
  ['renameNode settling a missing target', MISSING, 'renameNode', ['Person', 'Cat']],
  ['setDescription', BASE, 'setDescription', ['Dog', 'Barks.']],
  ['setDescription to empty', fileText([n('A', [], 'old')]), 'setDescription', ['A', '']],
  ['deleteNode with a self-loop', BASE, 'deleteNode', ['Dog']],
  ['deleteNode with no connections', BASE, 'deleteNode', ['Living thing']],
  ['addConnection with label', BASE, 'addConnection', ['Living thing', 'Dog', 'includes']],
  ['addConnection without label', BASE, 'addConnection', ['Dog', 'Person']],
  ['addConnection self-loop', BASE, 'addConnection', ['Person', 'Person', 'knows']],
  ['addConnection loop back', BASE, 'addConnection', ['Living thing', 'Person', 'contains']],
  ['addConnection creating its target (create while connecting)', BASE, 'addConnection', ['Dog', 'Bone', 'chews', { createTarget: true }]],
  ['setConnectionLabel change', BASE, 'setConnectionLabel', [{ from: 'Person', to: 'Dog', label: 'owns' }, 'walks']],
  ['setConnectionLabel clear', BASE, 'setConnectionLabel', [{ from: 'Dog', to: 'Animal', label: 'is a' }, '   ']],
  ['setConnectionLabel add', BASE, 'setConnectionLabel', [{ from: 'Person', to: 'Dog' }, 'feeds']],
  ['setConnectionTarget', BASE, 'setConnectionTarget', [{ from: 'Person', to: 'Dog', label: 'owns' }, 'Animal']],
  ['setConnectionTarget creating target', BASE, 'setConnectionTarget', [{ from: 'Person', to: 'Dog', label: 'owns' }, 'Cat', { createTarget: true }]],
  ['setConnectionTarget settling a missing target', MISSING, 'setConnectionTarget', [{ from: 'Dog', to: 'Cat', label: 'chases' }, 'Person']],
  ['reverseConnection', BASE, 'reverseConnection', [{ from: 'Person', to: 'Dog', label: 'owns' }]],
  ['deleteConnection', BASE, 'deleteConnection', [{ from: 'Person', to: 'Animal', label: 'is a' }]],
  ['deleteConnection unlabelled', BASE, 'deleteConnection', [{ from: 'Person', to: 'Dog' }]],
  ['deleteConnection self-loop', BASE, 'deleteConnection', [{ from: 'Dog', to: 'Dog', label: 'chases' }]],
  ['deleteConnection = Remove connection for a missing target', MISSING, 'deleteConnection', [{ from: 'Person', to: 'Cat' }]],
  ['createMissingTarget = Create node', MISSING, 'createMissingTarget', ['Cat']]
];

for (const [title, text, edit, args] of ONE_STEP_CASES) {
  test('every edit can be undone in one step and redone: ' + title, () => {
    const opened = open(text);
    const original = serializeOntology(opened.doc);
    let h = startHistory(opened.doc);
    const r = step(h, edit, ...args);
    h = r.history;
    const edited = serializeOntology(currentDoc(h));
    assert.notStrictEqual(edited, original, 'the edit changed the file');
    assert.strictEqual(canUndo(h), true);
    assert.strictEqual(canRedo(h), false);

    const u = undone(h);
    assert.strictEqual(u.step.edit, edit);
    assert.deepStrictEqual(u.step.info, r.info, 'the undone step carries the edit\'s info');
    assert.strictEqual(serializeOntology(currentDoc(u.history)), original);
    assert.strictEqual(canUndo(u.history), false);
    assert.strictEqual(canRedo(u.history), true);
    assert.strictEqual(isUnsaved(u.history), false);

    const rd = redone(u.history);
    assert.strictEqual(rd.step.edit, edit);
    assert.deepStrictEqual(rd.step.info, r.info);
    assert.strictEqual(serializeOntology(currentDoc(rd.history)), edited);
    assert.strictEqual(canRedo(rd.history), false);
    assert.strictEqual(isUnsaved(rd.history), true);
    assertOnlyModelFields(edited);
    // The edited file reads back to the same data.
    assert.deepStrictEqual(open(edited).doc, currentDoc(rd.history));
  });
}

test('<script> name survives undo/redo as exact characters', () => {
  let h = startHistory(open(BASE).doc);
  h = step(h, 'renameNode', 'Dog', '<script>alert("x")</script>').history;
  h = undone(h).history;
  h = redone(h).history;
  assert.strictEqual(findNodeIndex(currentDoc(h), '<script>alert("x")</script>'), 2);
  const again = open(serializeOntology(currentDoc(h)));
  assert.strictEqual(again.doc.nodes[2].name, '<script>alert("x")</script>');
});

test('rename that merges repeats: one undo restores both copies', () => {
  // Person -> Dog [x] and Person -> Hound [x]; renaming Hound to Dog is refused
  // (duplicate) so instead rename a missing target into existence: Person
  // points to "Dog" and to missing "Cat" with the same label; renaming Dog to
  // Cat makes the two connections repeats, keeping the first.
  const text = fileText([
    n('Dog'),
    n('Person', [{ to: 'Dog', label: 'x' }, { to: 'Cat', label: 'x' }])
  ]);
  const original = serializeOntology(open(text).doc);
  let h = startHistory(open(text).doc);
  const r = step(h, 'renameNode', 'Dog', 'Cat');
  assert.strictEqual(r.info.merged, 1);
  assert.deepStrictEqual(connList(currentDoc(r.history)), ['Person -> Cat [x]']);
  h = undone(r.history).history;
  assert.strictEqual(serializeOntology(currentDoc(h)), original);
  assert.strictEqual(findMissingTargets(currentDoc(h)).length, 1);
});

/* --------------------------------------- refused and no-op edits add nothing */

test('refused edits add no step and leave the history as it was', () => {
  let h = startHistory(open(BASE).doc);
  h = step(h, 'addNode', 'Cat').history;
  h = undone(h).history; // there is a redo step that must survive
  const snap = JSON.stringify(h);
  const refusals = [
    ['addNode', ''],
    ['addNode', '   '],
    ['addNode', '\u200B'],
    ['addNode', 'dog'],
    ['addNode', ' DOG '],
    ['addNode', '\uD800'],
    ['renameNode', 'Dog', 'person'],
    ['renameNode', 'Dog', ''],
    ['renameNode', 'Nobody', 'X'],
    ['addConnection', 'Person', 'Dog', 'owns'],         // exact repeat
    ['addConnection', 'Person', 'Dog', '  owns '],      // repeat once trimmed
    ['addConnection', 'Person', 'Dog'],                 // repeat of the unlabelled one
    ['addConnection', 'Person', 'Ghost'],               // no createTarget
    ['addConnection', 'Ghost', 'Dog'],
    ['setConnectionLabel', { from: 'Person', to: 'Dog', label: 'owns' }, ''], // would repeat the unlabelled one
    ['setConnectionLabel', { from: 'Person', to: 'Dog', label: 'nope' }, 'x'],
    ['setConnectionTarget', { from: 'Person', to: 'Dog', label: 'nope' }, 'Animal'],
    ['reverseConnection', { from: 'Person', to: 'Ghost' }],
    ['deleteConnection', { from: 'Person', to: 'Dog', label: 'nope' }],
    ['deleteNode', 'Nobody'],
    ['deleteNode', 'dog'],
    ['createMissingTarget', 'Dog'],
    ['setDescription', 'Dog', 42]
  ];
  for (const [edit, ...args] of refusals) {
    const r = applyEdit(h, edit, ...args);
    assert.strictEqual(r.ok, false, edit + ' ' + JSON.stringify(args) + ' should be refused');
    assert.ok(r.error && typeof r.error.code === 'string' && typeof r.error.message === 'string');
    assert.strictEqual(r.history, undefined);
  }
  assert.strictEqual(JSON.stringify(h), snap);
  assert.strictEqual(canRedo(h), true, 'refused edits do not drop redo');
  assert.strictEqual(canUndo(h), false);
});

test('no-op edits return the same history object, keep redo and do not mark unsaved', () => {
  let h = startHistory(open(BASE).doc);
  h = step(h, 'addNode', 'Cat').history;
  h = undone(h).history;
  const noops = [
    ['renameNode', 'Dog', 'Dog'],
    ['renameNode', 'Dog', '  Dog  '],
    ['setDescription', 'Dog', ''],
    ['setConnectionLabel', { from: 'Person', to: 'Dog', label: 'owns' }, ' owns '],
    ['setConnectionTarget', { from: 'Person', to: 'Dog', label: 'owns' }, 'Dog'],
    ['reverseConnection', { from: 'Dog', to: 'Dog', label: 'chases' }]
  ];
  for (const [edit, ...args] of noops) {
    const r = applyEdit(h, edit, ...args);
    assert.strictEqual(r.ok, true, edit);
    assert.strictEqual(r.history, h, edit + ' should give the same history');
    assert.strictEqual(r.info.changed, false, edit);
  }
  assert.strictEqual(canRedo(h), true);
  assert.strictEqual(isUnsaved(h), false);
});

/* ---------------------------------------------------------- unsaved rules */

test('history starts empty and saved for opened files and for New', () => {
  for (const doc of [open(ANIMALS_TEXT).doc, { nodes: [] }]) {
    const h = startHistory(doc);
    assert.strictEqual(currentDoc(h), doc);
    assert.strictEqual(canUndo(h), false);
    assert.strictEqual(canRedo(h), false);
    assert.strictEqual(isUnsaved(h), false);
    assert.deepStrictEqual(undo(h), { history: h, step: null });
    assert.deepStrictEqual(redo(h), { history: h, step: null });
  }
});

test('opening another file starts a fresh history; the old one is untouched', () => {
  let a = startHistory(open(ANIMALS_TEXT).doc);
  a = step(a, 'addNode', 'Cat').history;
  const b = startHistory(open(BASE).doc);
  assert.strictEqual(canUndo(b), false);
  assert.strictEqual(isUnsaved(b), false);
  assert.strictEqual(canUndo(a), true);
});

test('add X then delete X stays unsaved (no content comparison); undo twice clears it', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'addNode', 'X').history;
  h = step(h, 'deleteNode', 'X').history;
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT, 'content equals the opened file');
  assert.strictEqual(isUnsaved(h), true, 'still unsaved: only undo/redo to the saved step clears it');
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), false);
});

test('rename A to B then back to A stays unsaved', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'renameNode', 'Dog', 'Hound').history;
  h = step(h, 'renameNode', 'Hound', 'Dog').history;
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT);
  assert.strictEqual(isUnsaved(h), true);
});

test('markSaved (download) in the middle: undo past it is unsaved, redo back clears it', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'addNode', 'A').history;
  h = step(h, 'addNode', 'B').history;
  assert.strictEqual(isUnsaved(h), true);
  h = markSaved(h);
  assert.strictEqual(isUnsaved(h), false);
  assert.strictEqual(canUndo(h), true, 'saving does not clear undo history');
  assert.strictEqual(markSaved(h), h, 'saving again changes nothing');
  h = step(h, 'addNode', 'C').history;
  assert.strictEqual(isUnsaved(h), true);
  h = undone(h).history;           // back at the saved step
  assert.strictEqual(isUnsaved(h), false);
  h = undone(h).history;           // before it
  assert.strictEqual(isUnsaved(h), true);
  h = undone(h).history;           // at the opened step, which is no longer the saved one
  assert.strictEqual(isUnsaved(h), true, 'the opened state is not the last saved state any more');
  h = redone(h).history;
  h = redone(h).history;
  assert.strictEqual(isUnsaved(h), false);
  h = redone(h).history;
  assert.strictEqual(isUnsaved(h), true);
});

test('save point in a dropped branch: unsaved stays true everywhere until markSaved', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'addNode', 'A').history;
  h = step(h, 'addNode', 'B').history;
  h = markSaved(h);                       // saved with A and B
  h = undone(h).history;                  // only A
  h = undone(h).history;                  // opened state
  h = step(h, 'addNode', 'A').history;    // new branch, same content as the saved step's parent
  h = step(h, 'addNode', 'B').history;    // same content as the saved step
  assert.strictEqual(serializeOntology(currentDoc(h)).includes('"B"'), true);
  assert.strictEqual(isUnsaved(h), true, 'content matches the save but it is a different step');
  assert.strictEqual(canRedo(h), false);
  while (canUndo(h)) { h = undo(h).history; assert.strictEqual(isUnsaved(h), true); }
  while (canRedo(h)) { h = redo(h).history; assert.strictEqual(isUnsaved(h), true); }
  h = markSaved(h);
  assert.strictEqual(isUnsaved(h), false);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = redo(h).history;
  assert.strictEqual(isUnsaved(h), false);
});

test('a new edit right at the saved step keeps the save reachable by undo', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'addNode', 'A').history;
  h = markSaved(h);
  h = step(h, 'addNode', 'B').history;
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), false);
  // New edit from the saved step drops only B.
  h = step(h, 'addNode', 'C').history;
  assert.strictEqual(isUnsaved(h), true);
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), false);
});

test('a file opened with changes starts unsaved; undo back to the opened step does not clear it', () => {
  const text = fileText([
    n('Dog', [{ to: 'Dog', label: 'x' }, { to: 'Dog', label: 'x' }]),   // repeat
    { name: 'Cat', description: '', connections: [], colour: 'red' }      // unknown field
  ]);
  const opened = open(text);
  assert.strictEqual(opened.changed, true);
  let h = startHistory(opened.doc, opened.changed);
  assert.strictEqual(isUnsaved(h), true);
  assert.strictEqual(canUndo(h), false, 'open-time fixes are not undoable steps');
  h = step(h, 'addNode', 'Bird').history;
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = markSaved(h);                      // the user downloads the cleaned file
  assert.strictEqual(isUnsaved(h), false);
  h = redone(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = undone(h).history;
  assert.strictEqual(isUnsaved(h), false);
});

test('startHistory: only a true second argument means unsaved', () => {
  const doc = { nodes: [] };
  assert.strictEqual(isUnsaved(startHistory(doc)), false);
  assert.strictEqual(isUnsaved(startHistory(doc, false)), false);
  assert.strictEqual(isUnsaved(startHistory(doc, true)), true);
});

test('labels with surrounding spaces and a changed @id make the file open unsaved', () => {
  const j = asFile([n('Dog', [{ to: 'Dog', label: '  x  ' }])]);
  const r1 = open(JSON.stringify(j, null, 2));
  assert.strictEqual(r1.changed, true);
  assert.strictEqual(isUnsaved(startHistory(r1.doc, r1.changed)), true);
  const j2 = asFile([n('Dog')]);
  j2.nodes[0]['@id'] = '#Wrong';
  const r2 = open(JSON.stringify(j2, null, 2));
  assert.strictEqual(r2.changed, true);
});

/* ------------------------------------------- missing targets: settle cycle */

test('missing target: Create node settles, undo lists it again and blocks saving, redo settles again', () => {
  const opened = open(MISSING);
  assert.strictEqual(opened.changed, false);
  let h = startHistory(opened.doc, opened.changed);
  assert.strictEqual(canSave(currentDoc(h)), false);
  const missing = findMissingTargets(currentDoc(h));
  assert.deepStrictEqual(missing.map(m => m.nodeName + '->' + m.to), ['Dog->Cat', 'Person->Cat']);

  const r = step(h, 'createMissingTarget', 'Cat');
  h = r.history;
  assert.strictEqual(r.info.settled, 2);
  assert.strictEqual(canSave(currentDoc(h)), true);
  assert.deepStrictEqual(findMissingTargets(currentDoc(h)), []);

  h = undone(h).history;
  assert.strictEqual(canSave(currentDoc(h)), false, 'undoing a settle blocks saving again');
  assert.deepStrictEqual(findMissingTargets(currentDoc(h)), missing, 'the same problems are listed again');
  assert.strictEqual(serializeOntology(currentDoc(h)), serializeOntology(opened.doc));

  h = redone(h).history;
  assert.strictEqual(canSave(currentDoc(h)), true);
});

test('missing target: Remove connection for each, then undo one at a time re-lists each', () => {
  let h = startHistory(open(MISSING).doc);
  h = step(h, 'deleteConnection', { from: 'Dog', to: 'Cat', label: 'chases' }).history;
  assert.strictEqual(canSave(currentDoc(h)), false, 'one still left');
  h = step(h, 'deleteConnection', { from: 'Person', to: 'Cat' }).history;
  assert.strictEqual(canSave(currentDoc(h)), true);
  h = undone(h).history;
  assert.deepStrictEqual(findMissingTargets(currentDoc(h)).map(m => m.nodeName), ['Person']);
  assert.strictEqual(canSave(currentDoc(h)), false);
  h = undone(h).history;
  assert.deepStrictEqual(findMissingTargets(currentDoc(h)).map(m => m.nodeName), ['Dog', 'Person']);
  // Order of connections restored too.
  assert.deepStrictEqual(connList(currentDoc(h)), connList(open(MISSING).doc));
});

test('missing target settled by add, rename or retarget: undo blocks saving again', () => {
  const settles = [
    ['addNode', 'Cat'],
    ['addNode', '  Cat  '],
    ['renameNode', 'Animal', 'Cat'],
    ['addConnection', 'Animal', 'Cat', '', { createTarget: true }],
    ['setConnectionTarget', { from: 'Person', to: 'Cat' }, 'Cat', { createTarget: true }]
  ];
  for (const [edit, ...args] of settles) {
    let h = startHistory(open(MISSING).doc);
    h = step(h, edit, ...args).history;
    assert.strictEqual(canSave(currentDoc(h)), true, edit + ' should settle Cat');
    h = undone(h).history;
    assert.strictEqual(canSave(currentDoc(h)), false, edit + ' undo should block saving');
    assert.strictEqual(findMissingTargets(currentDoc(h)).length, 2, edit);
  }
});

test('a settle that cannot create (clashing name) offers only removal; that removal is undoable', () => {
  const text = fileText([n('cat'), n('Dog', [{ to: 'Cat', label: 'chases' }])]);
  let h = startHistory(open(text).doc);
  const m = findMissingTargets(currentDoc(h));
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].canCreate, false);
  const refused = applyEdit(h, 'createMissingTarget', 'Cat');
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(canUndo(h), false);
  h = step(h, 'deleteConnection', { from: 'Dog', to: 'Cat', label: 'chases' }).history;
  assert.strictEqual(canSave(currentDoc(h)), true);
  h = undone(h).history;
  assert.strictEqual(canSave(currentDoc(h)), false);
});

test('deleting the only node a connection pointed to does not create a missing target; undo restores', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'deleteNode', 'Dog').history;
  assert.strictEqual(canSave(currentDoc(h)), true);
  h = undone(h).history;
  assert.strictEqual(canSave(currentDoc(h)), true);
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT);
});

/* ---------------------------------------------- held selection mapping */

// The page's mapping, written from TASKS.md: after undo, map step.info.name
// back to oldName (and refs from connection back to previous); after redo,
// the other way. Then check with findNodeIndex / findConnection.
function mapName(held, step, direction) {
  const info = step.info;
  if (info.oldName === undefined) return held;
  const from = direction === 'undo' ? info.name : info.oldName;
  const to = direction === 'undo' ? info.oldName : info.name;
  return held === from ? to : held;
}

function mapRef(held, step, direction) {
  const info = step.info;
  if (info.previous && info.connection) {
    const a = direction === 'undo' ? info.connection : info.previous;
    const b = direction === 'undo' ? info.previous : info.connection;
    if (held.from === a.from && held.to === a.to && (held.label || '') === (a.label || '')) return { ...b };
    return held;
  }
  if (info.oldName !== undefined) {
    return { from: mapName(held.from, step, direction), to: mapName(held.to, step, direction), label: held.label };
  }
  return held;
}

test('held node selection follows a rename across undo and redo via oldName/name', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'renameNode', 'Animal', 'Creature').history;
  let held = 'Creature';
  let heldRef = { from: 'Dog', to: 'Creature', label: 'is a' };
  const u = undone(h);
  assert.strictEqual(u.step.info.oldName, 'Animal');
  assert.strictEqual(u.step.info.name, 'Creature');
  held = mapName(held, u.step, 'undo');
  heldRef = mapRef(heldRef, u.step, 'undo');
  assert.strictEqual(held, 'Animal');
  assert.strictEqual(findNodeIndex(currentDoc(u.history), held), 1);
  assert.ok(findConnection(currentDoc(u.history), heldRef));
  const rd = redone(u.history);
  held = mapName(held, rd.step, 'redo');
  heldRef = mapRef(heldRef, rd.step, 'redo');
  assert.strictEqual(findNodeIndex(currentDoc(rd.history), held), 1);
  assert.ok(findConnection(currentDoc(rd.history), heldRef));
});

test('held selection of a renamed node whose name was trimmed maps exactly', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  const r = step(h, 'renameNode', 'Dog', '  Hound  ');
  assert.strictEqual(r.info.name, 'Hound');
  const u = undone(r.history);
  assert.strictEqual(findNodeIndex(currentDoc(u.history), mapName('Hound', u.step, 'undo')), 2);
});

const REF_EDITS = [
  ['setConnectionLabel', { from: 'Person', to: 'Dog', label: 'owns' }, ['walks']],
  ['setConnectionLabel', { from: 'Dog', to: 'Animal', label: 'is a' }, ['']],
  ['setConnectionLabel', { from: 'Person', to: 'Dog' }, ['  feeds ']],
  ['setConnectionTarget', { from: 'Person', to: 'Dog', label: 'owns' }, ['Living thing']],
  ['setConnectionTarget', { from: 'Person', to: 'Dog', label: 'owns' }, ['Cat', { createTarget: true }]],
  ['reverseConnection', { from: 'Person', to: 'Dog', label: 'owns' }, []],
  ['reverseConnection', { from: 'Animal', to: 'Living thing', label: 'is a' }, []]
];

for (const [edit, ref, extra] of REF_EDITS) {
  test('held connection selection follows ' + edit + ' ' + JSON.stringify(extra) + ' across undo and redo', () => {
    let h = startHistory(open(BASE).doc);
    const r = step(h, edit, ref, ...extra);
    let held = { ...r.info.connection };
    assert.ok(findConnection(currentDoc(r.history), held), 'info.connection finds the edited connection');
    const u = undone(r.history);
    held = mapRef(held, u.step, 'undo');
    const at = findConnection(currentDoc(u.history), held);
    assert.ok(at, 'mapped ref found after undo');
    assert.deepStrictEqual(at, findConnection(currentDoc(u.history), ref), 'it is the original connection');
    const rd = redone(u.history);
    held = mapRef(held, rd.step, 'redo');
    assert.ok(findConnection(currentDoc(rd.history), held), 'mapped ref found after redo');
  });
}

test('deleteNode info is enough to reselect the node after undo', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  const r = step(h, 'deleteNode', 'Animal');
  const u = undone(r.history);
  assert.strictEqual(findNodeIndex(currentDoc(u.history), u.step.info.name), u.step.info.index);
});

test('deleteConnection info is enough to reselect the connection after undo', () => {
  let h = startHistory(open(BASE).doc);
  const r = step(h, 'deleteConnection', { from: 'Person', to: 'Dog' });
  const u = undone(r.history);
  const at = findConnection(currentDoc(u.history), u.step.info.connection);
  assert.ok(at);
  assert.strictEqual(at.index, u.step.info.index);
});

test('addConnection with createTarget info names the created node; undo removes both in one step', () => {
  let h = startHistory(open(BASE).doc);
  const r = step(h, 'addConnection', 'Dog', 'Bone', 'chews', { createTarget: true });
  assert.strictEqual(r.info.created, 'Bone');
  const u = undone(r.history);
  assert.strictEqual(findNodeIndex(currentDoc(u.history), 'Bone'), -1);
  assert.strictEqual(findConnection(currentDoc(u.history), r.info.connection), null);
  assert.strictEqual(canUndo(u.history), false);
});

/* ------------------------------------- random sequences vs reference model */

function rng(seed) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

const RAW = {
  addNode: M.addNode, renameNode: M.renameNode, setDescription: M.setDescription, deleteNode: M.deleteNode,
  addConnection: M.addConnection, setConnectionLabel: M.setConnectionLabel, setConnectionTarget: M.setConnectionTarget,
  reverseConnection: M.reverseConnection, deleteConnection: M.deleteConnection, createMissingTarget: M.createMissingTarget
};

function randomAction(rnd, doc) {
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const names = doc.nodes.map(x => x.name);
  const nameOrJunk = () => (names.length && rnd() < 0.85) ? pick(names) : pick(['', ' ', 'zz', 'DOG', '<script>', 'Ghost']);
  const newName = () => pick(['A', 'b', 'Cat', 'cat', ' Cat ', '<script>', 'Ghost', 'n' + Math.floor(rnd() * 30), '', '日本', 'x'.repeat(300)]);
  const conns = [];
  doc.nodes.forEach(nd => nd.connections.forEach(c => conns.push({ from: nd.name, to: c.to, label: c.label })));
  const connOrJunk = () => (conns.length && rnd() < 0.9) ? { ...pick(conns) } : { from: 'Ghost', to: 'x' };
  const label = () => pick(['', 'is a', 'owns', ' owns ', 'knows', '   ']);
  const r = rnd();
  if (r < 0.10) return ['undo'];
  if (r < 0.17) return ['redo'];
  if (r < 0.20) return ['save'];
  const edit = pick(Object.keys(RAW));
  switch (edit) {
    case 'addNode': return [edit, newName()];
    case 'renameNode': return [edit, nameOrJunk(), newName()];
    case 'setDescription': return [edit, nameOrJunk(), pick(['', 'd', 'line\r\nbreak', 'd2'])];
    case 'deleteNode': return [edit, nameOrJunk()];
    case 'addConnection': return [edit, nameOrJunk(), rnd() < 0.8 ? nameOrJunk() : newName(), label(), rnd() < 0.3 ? { createTarget: true } : undefined];
    case 'setConnectionLabel': return [edit, connOrJunk(), label()];
    case 'setConnectionTarget': return [edit, connOrJunk(), rnd() < 0.8 ? nameOrJunk() : newName(), rnd() < 0.3 ? { createTarget: true } : undefined];
    case 'reverseConnection': return [edit, connOrJunk()];
    case 'deleteConnection': return [edit, connOrJunk()];
    case 'createMissingTarget': {
      const m = findMissingTargets(doc);
      return [edit, m.length && rnd() < 0.8 ? m[0].to : 'Ghost'];
    }
  }
}

for (const [seed, startText, len] of [[1, ANIMALS_TEXT, 3000], [7, MISSING, 3000], [42, BASE, 3000], [99, fileText([]), 2000], [2024, ANIMALS_TEXT, 2000]]) {
  test('random mixed sequence (seed ' + seed + ', ' + len + ' actions) matches a list-plus-position reference', () => {
    const rnd = rng(seed);
    const opened = open(startText);
    let h = startHistory(opened.doc, opened.changed);
    // Reference: a list of { doc, token, step } and a position; saved is a token.
    let list = [{ doc: opened.doc, token: {}, step: null }];
    let pos = 0;
    let savedToken = opened.changed ? null : list[0].token;
    let counts = { edits: 0, refused: 0, noop: 0, undo: 0, redo: 0, save: 0 };

    for (let i = 0; i < len; i++) {
      const [action, ...args] = randomAction(rnd, list[pos].doc);
      if (action === 'undo') {
        const r = undo(h);
        if (pos === 0) { assert.strictEqual(r.step, null); assert.strictEqual(r.history, h); }
        else { assert.deepStrictEqual(r.step, list[pos].step); pos--; counts.undo++; }
        h = r.history;
      } else if (action === 'redo') {
        const r = redo(h);
        if (pos === list.length - 1) { assert.strictEqual(r.step, null); assert.strictEqual(r.history, h); }
        else { pos++; assert.deepStrictEqual(r.step, list[pos].step); counts.redo++; }
        h = r.history;
      } else if (action === 'save') {
        h = markSaved(h);
        savedToken = list[pos].token;
        counts.save++;
      } else {
        const expected = RAW[action](list[pos].doc, ...args);
        const r = applyEdit(h, action, ...args);
        assert.strictEqual(r.ok, expected.ok, action + ' ' + JSON.stringify(args));
        if (!r.ok) {
          assert.deepStrictEqual(r.error, expected.error);
          counts.refused++;
        } else if (expected.doc === list[pos].doc) {
          assert.strictEqual(r.history, h, 'no-op ' + action + ' must return same history');
          counts.noop++;
        } else {
          assert.deepStrictEqual(r.info, expected.info);
          assert.deepStrictEqual(currentDoc(r.history), expected.doc);
          list = list.slice(0, pos + 1);
          list.push({ doc: expected.doc, token: {}, step: { edit: action, info: expected.info } });
          pos++;
          h = r.history;
          counts.edits++;
        }
      }
      assert.deepStrictEqual(currentDoc(h), list[pos].doc, 'doc at action ' + i);
      assert.strictEqual(canUndo(h), pos > 0, 'canUndo at ' + i);
      assert.strictEqual(canRedo(h), pos < list.length - 1, 'canRedo at ' + i);
      assert.strictEqual(isUnsaved(h), list[pos].token !== savedToken, 'isUnsaved at ' + i);
    }
    // Make sure the sequence actually exercised everything.
    for (const k of Object.keys(counts)) assert.ok(counts[k] > 0, 'sequence had no ' + k + ': ' + JSON.stringify(counts));

    // Undo everything: back to the opened bytes.
    while (canUndo(h)) h = undo(h).history;
    assert.strictEqual(serializeOntology(currentDoc(h)), serializeOntology(opened.doc));
    // Redo everything: every doc on the way is the reference's.
    let k = 0;
    while (canRedo(h)) { h = redo(h).history; k++; assert.deepStrictEqual(currentDoc(h), list[k].doc); }
    assert.strictEqual(k, list.length - 1);
  });
}

/* --------------------------------------------------------------- no limit */

test('no limit: 5,000 edits can all be undone back to the opened file, then all redone', () => {
  const opened = open(ANIMALS_TEXT);
  let h = startHistory(opened.doc);
  for (let i = 0; i < 5000; i++) {
    h = applyEdit(h, 'setDescription', 'Dog', 'version ' + i).history;
  }
  let undos = 0;
  while (canUndo(h)) { h = undo(h).history; undos++; }
  assert.strictEqual(undos, 5000);
  assert.strictEqual(serializeOntology(currentDoc(h)), ANIMALS_TEXT);
  assert.strictEqual(isUnsaved(h), false);
  let redos = 0;
  while (canRedo(h)) { h = redo(h).history; redos++; }
  assert.strictEqual(redos, 5000);
  assert.strictEqual(currentDoc(h).nodes[2].description, 'version 4999');
});

/* ---------------------------------------------------------- immutability */

test('deep-frozen docs and histories: every operation works and nothing old changes', () => {
  const doc = deepFreeze(open(MISSING).doc);
  let h = deepFreeze(startHistory(doc, true));
  const snaps = [];
  const ops = [
    (x) => applyEdit(x, 'addNode', 'Bird').history,
    (x) => applyEdit(x, 'renameNode', 'Dog', 'Hound').history,
    (x) => applyEdit(x, 'setDescription', 'Hound', 'Woof').history,
    (x) => applyEdit(x, 'addConnection', 'Hound', 'Hound', 'chases').history,
    (x) => applyEdit(x, 'setConnectionLabel', { from: 'Hound', to: 'Animal', label: 'is a' }, 'kind of').history,
    (x) => applyEdit(x, 'setConnectionTarget', { from: 'Hound', to: 'Animal', label: 'kind of' }, 'Bird').history,
    (x) => applyEdit(x, 'reverseConnection', { from: 'Hound', to: 'Bird', label: 'kind of' }).history,
    (x) => applyEdit(x, 'createMissingTarget', 'Cat').history,
    (x) => applyEdit(x, 'deleteConnection', { from: 'Person', to: 'Cat' }).history,
    (x) => applyEdit(x, 'deleteNode', 'Hound').history,
    (x) => markSaved(x),
    (x) => undo(x).history,
    (x) => undo(x).history,
    (x) => redo(x).history,
    (x) => applyEdit(x, 'addNode', 'Branch').history,
    (x) => undo(x).history
  ];
  for (const op of ops) {
    snaps.push([h, JSON.stringify(h)]);
    const next = op(h);
    assert.ok(next, 'operation returned a history');
    h = deepFreeze(next);
  }
  for (const [old, s] of snaps) assert.strictEqual(JSON.stringify(old), s, 'an old history changed');
  assert.strictEqual(JSON.stringify(doc), JSON.stringify(open(MISSING).doc));
});

test('a doc taken from the history is unaffected by later edits', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  const d0 = currentDoc(h);
  const s0 = JSON.stringify(d0);
  h = step(h, 'deleteNode', 'Animal').history;
  h = step(h, 'renameNode', 'Dog', 'Hound').history;
  assert.strictEqual(JSON.stringify(d0), s0);
});

/* -------------------------------------------------------- odd arguments */

test('odd history arguments never throw and are refused or harmless', () => {
  const odd = [undefined, null, 0, 1, '', 'x', true, [], {}, () => {}, Symbol('s'),
    { docs: [], steps: [], at: 0, savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [null], at: 1, savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [null], at: -1, savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [null], at: 0.5, savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [], at: 0, savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [null], at: '0', savedAt: 0 },
    { docs: [{ nodes: [] }], steps: [null], at: 0 }];
  for (const x of odd) {
    const label = typeof x === 'symbol' ? 'symbol' : (typeof x === 'function' ? 'function' : JSON.stringify(x));
    assert.doesNotThrow(() => {
      const r = applyEdit(x, 'addNode', 'A');
      assert.strictEqual(r.ok, false, label);
      assert.strictEqual(r.error.code, 'not-history', label);
      assert.strictEqual(currentDoc(x), null, label);
      assert.strictEqual(canUndo(x), false, label);
      assert.strictEqual(canRedo(x), false, label);
      assert.strictEqual(isUnsaved(x), false, label);
      assert.deepStrictEqual(undo(x), { history: x, step: null }, label);
      assert.deepStrictEqual(redo(x), { history: x, step: null }, label);
      assert.strictEqual(markSaved(x), x, label);
    }, label);
  }
});

test('a history whose fields come from its prototype does not throw', () => {
  const x = Object.create({ docs: [{ nodes: [] }], steps: [null], at: 0, savedAt: 0 });
  assert.doesNotThrow(() => {
    applyEdit(x, 'addNode', 'A'); currentDoc(x); undo(x); redo(x); markSaved(x); isUnsaved(x);
  });
});

test('history-shaped objects holding a non-doc are refused, not thrown on', () => {
  const forged = [
    { docs: [null], steps: [null], at: 0, savedAt: 0 },
    { docs: [{}], steps: [null], at: 0, savedAt: 0 },
    { docs: [{ nodes: 'x' }], steps: [null], at: 0, savedAt: 0 }
  ];
  for (const f of forged) {
    let r;
    assert.doesNotThrow(() => { r = applyEdit(f, 'addNode', 'A'); }, JSON.stringify(f));
    assert.strictEqual(r.ok, false, JSON.stringify(f));
  }
});

test('odd edit names are refused with unknown-edit and never throw', () => {
  const h = startHistory(open(ANIMALS_TEXT).doc);
  const names = [undefined, null, 1, {}, [], '', 'AddNode', 'addnode', ' addNode', 'undo', 'redo', 'markSaved',
    'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'parseOntology', 'serializeOntology',
    'findMissingTargets', 'connectionLabels', 'startHistory', Symbol('addNode')];
  for (const name of names) {
    const label = typeof name === 'symbol' ? 'symbol' : JSON.stringify(name);
    let r;
    assert.doesNotThrow(() => { r = applyEdit(h, name, 'A'); }, label);
    assert.strictEqual(r.ok, false, label);
    assert.strictEqual(r.error.code, 'unknown-edit', label);
    assert.strictEqual(typeof r.error.message, 'string');
  }
  assert.strictEqual(canUndo(h), false);
});

test('odd edit arguments through applyEdit never throw and add no step', () => {
  const h = startHistory(open(BASE).doc);
  const oddVals = [undefined, null, 0, NaN, true, '', ' ', [], {}, { from: 1 }, { from: 'Dog' }, { from: 'Dog', to: 'Dog', label: null },
    Object.create(null), '\uD800', 'x'.repeat(100000), Symbol('s'), () => {}];
  for (const edit of Object.keys(RAW)) {
    for (const a of oddVals) {
      for (const b of oddVals.slice(0, 8)) {
        let r;
        const label = edit + ' ' + String(typeof a === 'symbol' ? 'sym' : typeof a) + '/' + String(typeof b === 'symbol' ? 'sym' : typeof b);
        assert.doesNotThrow(() => { r = applyEdit(h, edit, a, b, a); }, label);
        assert.strictEqual(typeof r.ok, 'boolean', label);
        if (r.ok) {
          // Only successful edits may add a step, and they must then be undoable.
          if (r.history !== h) assert.strictEqual(serializeOntology(currentDoc(undo(r.history).history)), serializeOntology(currentDoc(h)), label);
        } else {
          assert.strictEqual(typeof r.error.code, 'string', label);
        }
      }
    }
  }
});

test('extra arguments to undo, redo, markSaved and the readers are ignored', () => {
  let h = startHistory(open(ANIMALS_TEXT).doc);
  h = step(h, 'addNode', 'A').history;
  const u = undo(h, 5, 'x');
  assert.strictEqual(canUndo(u.history), false);
  const r = redo(u.history, -1);
  assert.strictEqual(findNodeIndex(currentDoc(r.history, 3), 'A'), 4);
  assert.strictEqual(isUnsaved(markSaved(r.history, false)), false);
});

/* ------------------------------------------- round-trip after a session */

test('upload, edit session with undo/redo, download, upload: same data and no positions', () => {
  const opened = open(ANIMALS_TEXT);
  let h = startHistory(opened.doc);
  h = step(h, 'addNode', 'Cat', 'Meows.').history;
  h = step(h, 'addConnection', 'Cat', 'Animal', 'is a').history;
  h = step(h, 'addConnection', 'Person', 'Person', 'knows').history;
  h = step(h, 'addConnection', 'Cat', 'Dog').history;
  h = undone(h).history;
  h = step(h, 'renameNode', 'Living thing', 'Life').history;
  h = undone(h).history;
  h = redone(h).history;
  const text = serializeOntology(currentDoc(h));
  h = markSaved(h);
  assert.strictEqual(isUnsaved(h), false);
  assertOnlyModelFields(text);
  assert.ok(!/"x"|"y"|position/.test(text));
  const again = open(text);
  assert.strictEqual(again.changed, false);
  assert.deepStrictEqual(again.doc, currentDoc(h));
  assert.strictEqual(serializeOntology(again.doc), text, 'byte-identical after re-upload');
});

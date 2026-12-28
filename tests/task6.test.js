'use strict';

// Task 6: undo, redo and the unsaved flag in the model. State is read only
// through the history accessors (currentDoc, canUndo, canRedo, isUnsaved).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'model.js'));
const {
  parseOntology, serializeOntology, findMissingTargets, canSave, findConnection,
  startHistory, currentDoc, applyEdit, undo, redo, canUndo, canRedo, isUnsaved, markSaved
} = M;
const { asFile } = require('./helpers.js');

const ANIMALS_TEXT = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function parsed(text) {
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, JSON.stringify(r.error));
  return r;
}

function animals() { return parsed(ANIMALS_TEXT).doc; }

function node(name, connections, description) {
  return { name, description: description || '', connections: connections || [] };
}

// Animals plus Dog -> "Cat" (chases), where Cat is missing.
function withMissing() {
  const r = parsed(JSON.stringify(asFile([
    node('Animal'),
    node('Dog', [{ to: 'Animal', label: 'is a' }, { to: 'Cat', label: 'chases' }])
  ])));
  return r.doc;
}

function applied(history, edit, ...args) {
  const r = applyEdit(history, edit, ...args);
  assert.strictEqual(r.ok, true, JSON.stringify(r.error));
  return r.history;
}

/* ------------------------------------------------------------ AC 4, AC 5 */

test('AC4: rename Animal to Creature, undo once: name and incoming connections restored', () => {
  const doc = animals();
  let h = startHistory(doc);
  h = applied(h, 'renameNode', 'Animal', 'Creature');
  assert.strictEqual(currentDoc(h).nodes[1].name, 'Creature');
  assert.strictEqual(currentDoc(h).nodes[2].connections[0].to, 'Creature');
  const after = currentDoc(h);
  const u = undo(h);
  assert.strictEqual(u.step.edit, 'renameNode');
  assert.strictEqual(u.step.info.oldName, 'Animal');
  assert.strictEqual(u.step.info.name, 'Creature');
  const back = currentDoc(u.history);
  assert.deepStrictEqual(back, doc);
  assert.strictEqual(serializeOntology(back), serializeOntology(doc));
  assert.strictEqual(serializeOntology(back), ANIMALS_TEXT);
  assert.strictEqual(back.nodes[2].connections[0].to, 'Animal');
  assert.strictEqual(back.nodes[3].connections[0].to, 'Animal');
  const r = redo(u.history);
  assert.strictEqual(r.step, u.step);
  assert.deepStrictEqual(currentDoc(r.history), after);
});

test('AC5: delete Animal, undo once: node, its connections and the order restored', () => {
  const doc = animals();
  let h = startHistory(doc);
  h = applied(h, 'deleteNode', 'Animal');
  const after = currentDoc(h);
  assert.strictEqual(after.nodes.length, 3);
  const u = undo(h);
  const back = currentDoc(u.history);
  assert.strictEqual(back.nodes[1].name, 'Animal');
  assert.deepStrictEqual(back.nodes[1].connections, [{ to: 'Living thing', label: 'is a' }]);
  assert.deepStrictEqual(back.nodes[2].connections, [{ to: 'Animal', label: 'is a' }]);
  assert.deepStrictEqual(back.nodes[3].connections,
    [{ to: 'Animal', label: 'is a' }, { to: 'Dog', label: 'owns' }]);
  assert.deepStrictEqual(back, doc);
  assert.strictEqual(serializeOntology(back), ANIMALS_TEXT);
  const r = redo(u.history);
  assert.strictEqual(r.step.edit, 'deleteNode');
  assert.deepStrictEqual(currentDoc(r.history), after);
});

/* ------------------------------------------------------ every edit kind */

const CASES = [
  { edit: 'addNode', doc: animals, args: ['Cat', 'Purrs.'] },
  { edit: 'renameNode', doc: animals, args: ['Dog', 'Hound'] },
  { edit: 'setDescription', doc: animals, args: ['Dog', 'A good dog.'] },
  { edit: 'deleteNode', doc: animals, args: ['Dog'] },
  { edit: 'addConnection', doc: animals, args: ['Dog', 'Person', 'likes'] },
  { edit: 'addConnection', name: 'addConnection with createTarget', doc: animals,
    args: ['Dog', 'Cat', 'chases', { createTarget: true }], nodesAfter: 5 },
  { edit: 'setConnectionLabel', doc: animals, args: [{ from: 'Person', to: 'Dog', label: 'owns' }, 'walks'] },
  { edit: 'setConnectionTarget', doc: animals, args: [{ from: 'Person', to: 'Dog', label: 'owns' }, 'Animal'] },
  { edit: 'setConnectionTarget', name: 'setConnectionTarget with createTarget', doc: animals,
    args: [{ from: 'Person', to: 'Dog', label: 'owns' }, 'Cat', { createTarget: true }], nodesAfter: 5 },
  { edit: 'reverseConnection', doc: animals, args: [{ from: 'Person', to: 'Dog', label: 'owns' }] },
  { edit: 'deleteConnection', doc: animals, args: [{ from: 'Person', to: 'Dog', label: 'owns' }] },
  { edit: 'createMissingTarget', doc: withMissing, args: ['Cat'], missing: true },
  { edit: 'deleteConnection', name: 'deleteConnection of a missing target', doc: withMissing,
    args: [{ from: 'Dog', to: 'Cat', label: 'chases' }], missing: true }
];

for (const c of CASES) {
  test('every edit: ' + (c.name || c.edit) + ' is one step: apply, undo, redo', () => {
    const doc = deepFreeze(c.doc());
    const h0 = deepFreeze(startHistory(doc));
    const before = serializeOntology(doc);
    if (c.missing) assert.strictEqual(canSave(doc), false);
    const r = applyEdit(h0, c.edit, ...c.args);
    assert.strictEqual(r.ok, true, JSON.stringify(r.error));
    assert.strictEqual(r.info.changed, true);
    const h1 = r.history;
    const after = currentDoc(h1);
    assert.notDeepStrictEqual(after, doc);
    if (c.nodesAfter) assert.strictEqual(after.nodes.length, c.nodesAfter);
    if (c.missing) assert.strictEqual(canSave(after), true);
    assert.strictEqual(canUndo(h1), true);
    assert.strictEqual(canRedo(h1), false);

    const u = undo(h1);
    assert.deepStrictEqual(u.step, { edit: c.edit, info: r.info });
    assert.deepStrictEqual(currentDoc(u.history), doc);
    assert.strictEqual(canUndo(u.history), false);
    assert.strictEqual(canRedo(u.history), true);
    if (c.missing) {
      // Undoing a settle lists the problem again and blocks saving.
      assert.strictEqual(canSave(currentDoc(u.history)), false);
      assert.deepStrictEqual(findMissingTargets(currentDoc(u.history)).map((m) => m.to), ['Cat']);
    } else {
      assert.strictEqual(serializeOntology(currentDoc(u.history)), before);
    }

    const rd = redo(u.history);
    assert.deepStrictEqual(rd.step, { edit: c.edit, info: r.info });
    assert.deepStrictEqual(currentDoc(rd.history), after);
    assert.strictEqual(canRedo(rd.history), false);
  });
}

test('every doc-editing function from Tasks 4 and 5 is covered by the table', () => {
  const names = new Set(CASES.map((c) => c.edit));
  for (const n of ['addNode', 'renameNode', 'setDescription', 'deleteNode', 'addConnection',
    'setConnectionLabel', 'setConnectionTarget', 'reverseConnection', 'deleteConnection', 'createMissingTarget']) {
    assert.ok(names.has(n), n);
  }
});

test('the step info lets a held connection ref be mapped across undo and redo', () => {
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  let h = startHistory(animals());
  const r = applyEdit(h, 'setConnectionLabel', owns, 'walks');
  h = r.history;
  assert.ok(findConnection(currentDoc(h), r.info.connection));
  const u = undo(h);
  assert.ok(findConnection(currentDoc(u.history), u.step.info.previous));
  assert.strictEqual(findConnection(currentDoc(u.history), u.step.info.connection), null);
});

/* ------------------------------------------------ refused and no-op edits */

test('refused edits add nothing to the history and return the edit\'s own error', () => {
  const h0 = startHistory(animals());
  const h1 = applied(h0, 'setDescription', 'Dog', 'x');
  for (const h of [h0, h1]) {
    const refusals = [
      ['addNode', 'dog'],
      ['renameNode', 'Person', ' DOG '],
      ['deleteNode', 'Nobody'],
      ['setConnectionLabel', { from: 'Person', to: 'Dog', label: 'stale' }, 'x'],
      ['deleteConnection', { from: 'Dog', to: 'Person', label: '' }],
      ['createMissingTarget', 'Cat']
    ];
    for (const [edit, ...args] of refusals) {
      const direct = M[edit](currentDoc(h), ...args);
      assert.strictEqual(direct.ok, false, edit);
      const r = applyEdit(h, edit, ...args);
      assert.deepStrictEqual(r, direct, edit);
      assert.strictEqual(r.history, undefined, edit);
    }
  }
});

test('no-op edits return the identical history and add no step', () => {
  const selfLoop = parsed(JSON.stringify(asFile([node('A', [{ to: 'A', label: 'is' }], 'Same.')]))).doc;
  const docs = { animals: animals(), selfLoop };
  const noops = [
    ['animals', 'renameNode', 'Dog', 'Dog'],
    ['animals', 'setDescription', 'Dog', 'A domesticated animal.'],
    ['animals', 'setConnectionLabel', { from: 'Person', to: 'Dog', label: 'owns' }, ' owns '],
    ['selfLoop', 'reverseConnection', { from: 'A', to: 'A', label: 'is' }],
    ['selfLoop', 'setDescription', 'A', 'Same.']
  ];
  for (const [which, edit, ...args] of noops) {
    for (const h of [startHistory(docs[which]), undo(applied(startHistory(docs[which]), 'addNode', 'Z')).history]) {
      const r = applyEdit(h, edit, ...args);
      assert.strictEqual(r.ok, true, edit);
      assert.strictEqual(r.info.changed, false, edit);
      assert.strictEqual(r.history, h, edit);
      assert.strictEqual(canUndo(r.history), canUndo(h));
      assert.strictEqual(canRedo(r.history), canRedo(h), 'a no-op keeps redo');
    }
  }
});

test('a new edit after undo clears redo', () => {
  let h = startHistory(animals());
  h = applied(h, 'addNode', 'A');
  h = applied(h, 'addNode', 'B');
  h = undo(h).history;
  assert.strictEqual(canRedo(h), true);
  h = applied(h, 'addNode', 'C');
  assert.strictEqual(canRedo(h), false);
  assert.strictEqual(redo(h).step, null);
  assert.deepStrictEqual(currentDoc(h).nodes.slice(4).map((n) => n.name), ['A', 'C']);
  h = undo(undo(h).history).history;
  assert.deepStrictEqual(currentDoc(h), animals());
  assert.strictEqual(canUndo(h), false);
});

/* ------------------------------------------------------- start and saved */

test('startHistory: nothing to undo or redo, and not unsaved', () => {
  for (const doc of [animals(), { nodes: [] }]) {
    const h = startHistory(doc);
    assert.strictEqual(currentDoc(h), doc);
    assert.strictEqual(canUndo(h), false);
    assert.strictEqual(canRedo(h), false);
    assert.strictEqual(isUnsaved(h), false);
  }
});

test('a file opened with changes starts unsaved and stays so after edit then undo', () => {
  const texts = [
    JSON.stringify(asFile([node('A', [{ to: 'A', label: 'x' }, { to: 'A', label: 'x' }])])),
    JSON.stringify(asFile([Object.assign(node('A'), { colour: 'red' })]))
  ];
  for (const text of texts) {
    const r = parsed(text);
    assert.strictEqual(r.changed, true);
    let h = startHistory(r.doc, r.changed);
    assert.strictEqual(isUnsaved(h), true);
    assert.strictEqual(canUndo(h), false);
    h = applied(h, 'addNode', 'B');
    assert.strictEqual(isUnsaved(h), true);
    h = undo(h).history;
    assert.strictEqual(isUnsaved(h), true);
    h = markSaved(h);
    assert.strictEqual(isUnsaved(h), false);
  }
  const clean = parsed(ANIMALS_TEXT);
  assert.strictEqual(clean.changed, false);
  assert.strictEqual(isUnsaved(startHistory(clean.doc, clean.changed)), false);
});

test('unsaved: clears only when undo or redo returns to the saved step', () => {
  let h = startHistory(animals());
  h = applied(h, 'addNode', 'A');
  assert.strictEqual(isUnsaved(h), true);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), false);
  h = redo(h).history;
  assert.strictEqual(isUnsaved(h), true);
  const saved = markSaved(h);
  assert.notStrictEqual(saved, h);
  assert.strictEqual(isUnsaved(h), true, 'markSaved does not change its input');
  h = saved;
  assert.strictEqual(isUnsaved(h), false);
  assert.strictEqual(markSaved(h), h, 'already saved gives the same history');
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = redo(h).history;
  assert.strictEqual(isUnsaved(h), false);

  // Undo past the save, then a new edit: the saved step is gone for good.
  h = undo(h).history;
  h = applied(h, 'addNode', 'B');
  assert.strictEqual(isUnsaved(h), true);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = redo(h).history;
  assert.strictEqual(isUnsaved(h), true);

  // Same content again by new edits does not clear it.
  let g = startHistory(animals());
  g = applied(g, 'addNode', 'X');
  g = applied(g, 'deleteNode', 'X');
  assert.deepStrictEqual(currentDoc(g), animals());
  assert.strictEqual(isUnsaved(g), true);
});

test('a new edit after the saved step keeps the saved step reachable by undo', () => {
  let h = markSaved(applied(startHistory(animals()), 'addNode', 'A'));
  h = applied(h, 'addNode', 'B');
  assert.strictEqual(isUnsaved(h), true);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), false);
});

test('dropping the redo branch keeps a saved step below the current one', () => {
  let h = markSaved(applied(startHistory(animals()), 'addNode', 'A')); // saved at step 1
  h = applied(h, 'addNode', 'B');
  h = applied(h, 'addNode', 'C'); // step 3
  h = undo(h).history; // step 2
  h = applied(h, 'addNode', 'D'); // drops step 3
  assert.strictEqual(canRedo(h), false);
  assert.strictEqual(isUnsaved(h), true);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), true);
  h = undo(h).history;
  assert.strictEqual(isUnsaved(h), false);
  assert.deepStrictEqual(currentDoc(h).nodes.slice(4).map((n) => n.name), ['A']);
});

test('a history from startHistory with no usable doc is refused, not thrown on', () => {
  for (const bad of [undefined, null, {}, { nodes: 'x' }]) {
    const h = startHistory(bad);
    assert.strictEqual(currentDoc(h), null);
    const r = applyEdit(h, 'addNode', 'A');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.code, 'not-history');
    assert.strictEqual(canUndo(h), false);
    assert.strictEqual(isUnsaved(h), false);
  }
});

/* ------------------------------------------------------------ edge cases */

test('undo at the start and redo at the end give step null and the same history', () => {
  const h0 = startHistory(animals());
  assert.deepStrictEqual(undo(h0), { history: h0, step: null });
  assert.deepStrictEqual(redo(h0), { history: h0, step: null });
  assert.strictEqual(undo(h0).history, h0);
  const h1 = applied(h0, 'addNode', 'A');
  assert.strictEqual(redo(h1).history, h1);
  assert.strictEqual(redo(h1).step, null);
  const back = undo(h1).history;
  assert.strictEqual(undo(back).history, back);
  assert.strictEqual(undo(back).step, null);
});

test('unknown edit names are refused with unknown-edit', () => {
  const h = startHistory(animals());
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'parseOntology',
    'connectionLabels', 'findConnection', 'applyEdit', '', 42, null, undefined, {}, Symbol('x')]) {
    const r = applyEdit(h, name, 'X');
    assert.strictEqual(r.ok, false, String(name));
    assert.strictEqual(r.error.code, 'unknown-edit', String(name));
    assert.strictEqual(typeof r.error.message, 'string');
  }
  assert.strictEqual(canUndo(h), false);
});

test('odd history arguments do not throw', () => {
  for (const bad of [undefined, null, 5, 'h', [], {}, { docs: [], steps: [], at: 0, savedAt: 0 }]) {
    assert.strictEqual(applyEdit(bad, 'addNode', 'A').ok, false);
    assert.deepStrictEqual(undo(bad), { history: bad, step: null });
    assert.deepStrictEqual(redo(bad), { history: bad, step: null });
    assert.strictEqual(canUndo(bad), false);
    assert.strictEqual(canRedo(bad), false);
    assert.strictEqual(isUnsaved(bad), false);
    assert.strictEqual(markSaved(bad), bad);
    assert.strictEqual(currentDoc(bad), null);
  }
});

test('nothing is mutated: frozen docs and histories, and old histories keep their docs', () => {
  const doc = deepFreeze(animals());
  const seen = [];
  let h = deepFreeze(startHistory(doc));
  const remember = (x) => { deepFreeze(x); seen.push({ h: x, text: serializeOntology(currentDoc(x)), undo: canUndo(x), redo: canRedo(x), unsaved: isUnsaved(x) }); return x; };
  remember(h);
  const script = [
    () => applyEdit(h, 'addNode', 'Cat').history,
    () => applyEdit(h, 'addConnection', 'Cat', 'Dog', 'fears').history,
    () => markSaved(h),
    () => applyEdit(h, 'renameNode', 'Dog', 'Hound').history,
    () => undo(h).history,
    () => undo(h).history,
    () => redo(h).history,
    () => applyEdit(h, 'setConnectionTarget', { from: 'Person', to: 'Dog', label: 'owns' }, 'Bird', { createTarget: true }).history,
    () => applyEdit(h, 'reverseConnection', { from: 'Person', to: 'Bird', label: 'owns' }).history,
    () => undo(h).history,
    () => applyEdit(h, 'setConnectionLabel', { from: 'Person', to: 'Bird', label: 'owns' }, 'has').history,
    () => applyEdit(h, 'deleteNode', 'Animal').history,
    () => undo(h).history,
    () => undo(h).history,
    () => redo(h).history,
    () => applyEdit(h, 'setDescription', 'Cat', 'Purrs.').history,
    () => applyEdit(h, 'deleteConnection', { from: 'Cat', to: 'Dog', label: 'fears' }).history
  ];
  for (const step of script) {
    h = step();
    assert.ok(h);
    remember(h);
  }
  assert.deepStrictEqual(currentDoc(seen[0].h), animals());
  for (const s of seen) {
    assert.strictEqual(serializeOntology(currentDoc(s.h)), s.text);
    assert.strictEqual(canUndo(s.h), s.undo);
    assert.strictEqual(canRedo(s.h), s.redo);
    assert.strictEqual(isUnsaved(s.h), s.unsaved);
  }
});

/* ------------------------------------------------------------ performance */

test('performance: 2,000 edits on a 500-node file, then undo all and redo all', () => {
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push(node('Node ' + i, [
      { to: 'Node ' + ((i + 1) % 500), label: 'is a' },
      { to: 'Node ' + ((i * 7) % 500), label: i % 3 ? 'part of' : '' }
    ], 'Description ' + i));
  }
  const doc = parsed(JSON.stringify(asFile(nodes))).doc;
  const start = Date.now();
  let h = startHistory(doc);
  for (let k = 0; k < 2000; k++) {
    const i = k % 500;
    const r = applyEdit(h, 'setDescription', 'Node ' + i, 'Edit ' + k);
    assert.strictEqual(r.ok, true);
    h = r.history;
  }
  const last = currentDoc(h);
  let n = 0;
  while (canUndo(h)) { h = undo(h).history; n++; }
  assert.strictEqual(n, 2000);
  assert.strictEqual(currentDoc(h), doc);
  while (canRedo(h)) h = redo(h).history;
  assert.strictEqual(currentDoc(h), last);
  assert.strictEqual(currentDoc(h).nodes[499].description, 'Edit 1999');
  const ms = Date.now() - start;
  assert.ok(ms < 2000, 'took ' + ms + ' ms');
});

'use strict';

// Task 15 tester's regression tests: deleting a node. Model edits and their
// undo and redo (AC 5, loops, repeats with and without labels, connections
// to missing nodes, names that differ by case or spaces, <script> and very
// long names, the last node, round trips with no positions), and app.js
// against the stand-in page from task15.test.js for what was checked in the
// browser: a mouse-selected node and the Delete key, typing applied first,
// the problems list after a delete, and keys on panel controls.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile, randomDocs } = require('./helpers.js');

const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
const fileText = nodes => JSON.stringify(asFile(nodes), null, 2);
const open = text => { const r = Model.parseOntology(text); assert.ok(r.ok, JSON.stringify(r.error)); return r.doc; };
const save = doc => { const r = Model.saveOntology(doc); assert.ok(r.ok, JSON.stringify(r.error)); return r.text; };
function edit(h, kind, ...args) {
  const r = Model.applyEdit(h, kind, ...args);
  assert.ok(r.ok, kind + ': ' + JSON.stringify(r.error));
  return r;
}
const conns = doc => doc.nodes.flatMap(x => x.connections.map(c => [x.name, c.to, c.label || '']));

// ================================================================ model

test('T15 tester: AC 5 - deleting Animal removes it and its 3 connections; one undo gives back the exact file; redo again', () => {
  const h0 = Model.startHistory(open(ANIMALS));
  const r = edit(h0, 'deleteNode', 'Animal');
  assert.strictEqual(r.info.removed, 3);
  const doc = Model.currentDoc(r.history);
  assert.deepStrictEqual(doc.nodes.map(x => x.name), ['Living thing', 'Dog', 'Person']);
  assert.deepStrictEqual(conns(doc), [['Person', 'Dog', 'owns']]);
  const u = Model.undo(r.history);
  assert.strictEqual(u.step.edit, 'deleteNode');
  assert.strictEqual(save(Model.currentDoc(u.history)), ANIMALS, 'byte for byte');
  assert.strictEqual(Model.undo(u.history).step, null, 'the delete was one step');
  const re = Model.redo(u.history);
  assert.strictEqual(save(Model.currentDoc(re.history)), save(doc));
  assert.doesNotMatch(save(doc), /"(x|y|position|positions|pinned)"\s*:/, 'no positions saved');
});

test('T15 tester: self-loops are counted once each, with and without labels; other nodes keep their own loops', () => {
  const text = fileText([n('Snake', [['Snake', 'eats'], ['Snake'], ['Egg', 'lays'], ['Egg']]), n('Egg', [['Snake', 'hatches into'], ['Egg']]), n('Lone')]);
  const h = Model.startHistory(open(text));
  const r = edit(h, 'deleteNode', 'Snake');
  assert.strictEqual(r.info.removed, 5);
  assert.deepStrictEqual(conns(Model.currentDoc(r.history)), [['Egg', 'Egg', '']]);
  assert.strictEqual(save(Model.currentDoc(Model.undo(r.history).history)), save(open(text)));
  const lone = edit(h, 'deleteNode', 'Lone');
  assert.strictEqual(lone.info.removed, 0);
  assert.strictEqual(app.deletedMessage('Lone', lone.info.removed, 0, 0, 'Ctrl'), 'Deleted node "Lone". It had no connections. Ctrl+Z undoes this.');
});

test('T15 tester: the name must match exactly - case or spaces apart is "not found"; a connection to "animal" (missing) is not removed', () => {
  const doc = open(fileText([n('Animal'), n('Dog', [['animal', 'is a'], ['Animal', 'is a']])]));
  const h = Model.startHistory(doc);
  for (const bad of ['animal', ' Animal', 'Animal ', 'ANIMAL', '', '   ']) {
    const r = Model.applyEdit(h, 'deleteNode', bad);
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
  }
  const r = edit(h, 'deleteNode', 'Animal');
  assert.strictEqual(r.info.removed, 1);
  assert.deepStrictEqual(conns(Model.currentDoc(r.history)), [['Dog', 'animal', 'is a']]);
});

test('T15 tester: connections to missing nodes - the deleted node\'s own ones go; a name blocked by the deleted node becomes creatable', () => {
  const text = fileText([n('A', [['Ghost', 'haunts'], ['Phantom']]), n('B', [['Ghost']]), n('Dog'), n('Person', [['dog', 'owns'], ['Dog', 'walks']]), n('C')]);
  const doc = open(text);
  assert.strictEqual(Model.findMissingTargets(doc).length, 4);
  const h = Model.startHistory(doc);
  const a = edit(h, 'deleteNode', 'A');
  assert.strictEqual(a.info.removed, 2);
  assert.deepStrictEqual(Model.findMissingTargets(Model.currentDoc(a.history)).map(m => m.to), ['Ghost', 'dog']);
  const dogBefore = Model.findMissingTargets(doc).find(m => m.to === 'dog');
  assert.strictEqual(dogBefore.canCreate, false);
  const d = edit(h, 'deleteNode', 'Dog');
  assert.strictEqual(d.info.removed, 1);
  assert.strictEqual(Model.findMissingTargets(Model.currentDoc(d.history)).find(m => m.to === 'dog').canCreate, true);
  assert.strictEqual(Model.findMissingTargets(Model.currentDoc(Model.undo(d.history).history)).find(m => m.to === 'dog').canCreate, false);
  // Create Ghost from the problems list, then delete it: the two connections to it go with it.
  const c = edit(h, 'createMissingTarget', 'Ghost');
  const g = edit(c.history, 'deleteNode', 'Ghost');
  assert.strictEqual(g.info.removed, 2);
  const two = Model.undo(Model.undo(g.history).history).history;
  assert.deepStrictEqual(Model.currentDoc(two), doc, 'two undos: Ghost missing again with both rows');
});

test('T15 tester: <script> and very long names are deleted like any other; the message keeps them as text', () => {
  const evil = '<script>alert(1)</script>';
  const long = 'L'.repeat(300);
  const h = Model.startHistory(open(fileText([n(evil, [[long, 'is <b>']]), n(long)])));
  const r = edit(h, 'deleteNode', evil);
  assert.strictEqual(r.info.removed, 1);
  assert.match(app.deletedMessage(evil, 1, 0, 0, 'Ctrl'), /^Deleted node "<script>alert\(1\)<\/script>" and 1 connection to or from it\./);
  const r2 = edit(h, 'deleteNode', long);
  assert.strictEqual(r2.info.removed, 1);
  const m = app.deletedMessage(long, 1, 0, 0, 'Ctrl');
  assert.ok(m.length < 200, 'a very long name is shortened in the message');
  assert.match(m, /…" and 1 connection to or from it\. Ctrl\+Z undoes this\.$/);
});

test('T15 tester: deleting the last node leaves an empty graph that saves, reopens and undoes', () => {
  const text = fileText([n('Solo', [['Solo', 'self']], 'Only one.')]);
  const h = Model.startHistory(open(text));
  const r = edit(h, 'deleteNode', 'Solo');
  assert.strictEqual(r.info.removed, 1);
  const empty = Model.currentDoc(r.history);
  assert.deepStrictEqual(empty.nodes, []);
  assert.deepStrictEqual(open(save(empty)).nodes, []);
  assert.strictEqual(save(Model.currentDoc(Model.undo(r.history).history)), save(open(text)));
});

test('T15 tester: rename, delete, undo, undo, redo, redo walk the steps in order', () => {
  const h0 = Model.startHistory(open(ANIMALS));
  const a = edit(h0, 'renameNode', 'Dog', 'Hound');
  const b = edit(a.history, 'deleteNode', 'Hound');
  assert.strictEqual(b.info.removed, 2);
  let u = Model.undo(b.history);
  assert.ok(Model.currentDoc(u.history).nodes.some(x => x.name === 'Hound'));
  u = Model.undo(u.history);
  assert.strictEqual(save(Model.currentDoc(u.history)), ANIMALS);
  let re = Model.redo(u.history);
  assert.strictEqual(re.step.edit, 'renameNode');
  re = Model.redo(re.history);
  assert.strictEqual(re.step.edit, 'deleteNode');
  assert.deepStrictEqual(Model.currentDoc(re.history), Model.currentDoc(b.history));
  // A delete after an undo drops the redo.
  const c = edit(Model.undo(b.history).history, 'deleteNode', 'Person');
  assert.strictEqual(Model.redo(c.history).step, null);
});

test('T15 tester: every node of 200 random docs - delete takes exactly the connections touching it, and undo restores the doc', () => {
  for (const doc of randomDocs()) {
    const h = Model.startHistory(doc);
    const start = Model.currentDoc(h);
    for (const node of start.nodes) {
      const r = edit(h, 'deleteNode', node.name);
      const after = Model.currentDoc(r.history);
      const touching = conns(start).filter(([f, t]) => f === node.name || t === node.name).length;
      assert.strictEqual(r.info.removed, touching);
      assert.strictEqual(conns(after).length, conns(start).length - touching);
      assert.ok(conns(after).every(([f, t]) => f !== node.name && t !== node.name));
      assert.deepStrictEqual(after.nodes.map(x => x.name), start.nodes.map(x => x.name).filter(x => x !== node.name));
      assert.deepStrictEqual(Model.currentDoc(Model.undo(r.history).history), start);
    }
  }
});

// ================================================================ the page

// shortcut: borrows the stand-in page from task15.test.js (makeDom to just
// before `const nameBox`) instead of copying it; copy it here if that file
// changes shape.
const T15_SRC = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate',
  T15_SRC.slice(T15_SRC.indexOf('function makeDom()'), T15_SRC.indexOf('const nameBox')) + '\nreturn bootPage;'
)(vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);
const edgeIds = p => p.cyNow().edges.map(e => e.data.id).sort();
const del = p => p.els['btn-delete-node'];
const ANIMAL_EDGES = ['e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]', 'e["Person","Dog","owns"]'];

// Found in Chrome and Edge: clicking a node leaves focus on the page body
// (the graph does not take focus on a click), so "Select it and press
// Delete" (spec, Editing table) did nothing and said nothing.
test('T15 tester: a node selected with the mouse is deleted by Delete, with focus still on the page (spec: "Select it and press Delete")', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.document.activeElement = p.document.body;
  p.tapNode('Animal');
  assert.ok(p.document.activeElement === p.document.body, 'a click leaves focus on the page, as in the browsers');
  p.key('Delete', { target: p.document.body });
  await p.settle();
  assert.match(p.msg(), /^Deleted node "Animal" and 3 connections to or from it\./);
  assert.deepStrictEqual(edgeIds(p), ['e["Person","Dog","owns"]']);
});

test('T15 tester: a refused name is dropped, the node deleted under its own name, and one undo brings it back with no error', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  p.els['node-name'].focus();
  p.type('node-name', 'person');
  p.leave('node-name', p.els['node-description']);
  del(p).focus();
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Dog" and 2 connections to or from it. Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Living thing', 'Person']);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid deleting node "Dog" and 2 connections.');
  assert.strictEqual(p.els['node-name'].value, 'Dog');
  assert.strictEqual(p.els['node-name-error'].textContent, '');
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.', 'the refused name made no step');
});

test('T15 tester: a description typed but not applied is applied first - two undo steps', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  p.els['node-description'].focus();
  p.type('node-description', 'Changed text');
  del(p).fire('click');
  await p.settle();
  assert.match(p.msg(), /^Deleted node "Animal" and 3 connections/);
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.els['node-description'].value, 'Changed text');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid the change to the description of "Animal".');
});

test('T15 tester: deleting Dog makes "dog" creatable in the problems list, with no missing-node sentence; undo blocks it again', async () => {
  const p = bootPage();
  await p.open('missing.json', fileText([n('A', [['Ghost', 'haunts'], ['Phantom']]), n('Dog'), n('Person', [['dog', 'owns'], ['Dog', 'walks']])]));
  const creates = () => {
    const out = [];
    (function walk(e) { if (e.tagName === 'BUTTON' && e.textContent === 'Create node') out.push(e.getAttribute('aria-label')); (e.children || []).forEach(walk); })(p.els['problems-list']);
    return out;
  };
  assert.ok(!creates().some(x => /"dog"/.test(x)));
  p.tapNode('Dog');
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Dog" and 1 connection to or from it. Ctrl+Z undoes this.');
  assert.ok(creates().some(x => /"dog"/.test(x)), JSON.stringify(creates()));
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.ok(!creates().some(x => /"dog"/.test(x)));
  p.tapNode('A');
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "A" and 2 connections to or from it. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
});

test('T15 tester: Delete and Backspace on panel buttons and in the file-name box never delete the node', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  for (const id of ['btn-delete-node', 'btn-add-node', 'file-name', 'panel-heading', 'node-name', 'node-description']) {
    p.els[id].focus();
    for (const k of ['Delete', 'Backspace']) p.key(k, { target: p.els[id] });
  }
  await p.settle();
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
  assert.doesNotMatch(p.msg(), /^Deleted/);
});

test('T15 tester: loops - the page says 5 connections and one undo brings all five back', async () => {
  const p = bootPage();
  await p.open('loops.json', fileText([n('Snake', [['Snake', 'eats'], ['Snake'], ['Egg', 'lays'], ['Egg']]), n('Egg', [['Snake', 'hatches into']])]));
  p.tapNode('Snake');
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Snake" and 5 connections to or from it. Ctrl+Z undoes this.');
  assert.strictEqual(p.els['status-line'].textContent, '1 node, 0 connections');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid deleting node "Snake" and 5 connections.');
  assert.strictEqual(edgeIds(p).length, 5);
});

test('T15 tester (fix 1): on the page - Delete again after the last node went says how to select; while a file opens nothing happens', async () => {
  const p = bootPage();
  await p.open('solo.json', fileText([n('Solo')]));
  p.document.activeElement = p.document.body;
  p.tapNode('Solo');
  p.key('Delete', { target: p.document.body });
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Solo". It had no connections. Ctrl+Z undoes this.');
  // Task 15 round 2: page key only acts with a selection.
  const again = p.key('Delete', { target: p.document.body });
  await p.settle();
  assert.strictEqual(again.defaultPrevented, false);
  assert.strictEqual(p.msg(), 'Deleted node "Solo". It had no connections. Ctrl+Z undoes this.');
  p.key('z', { ctrlKey: true });
  await p.settle();
  p.document.activeElement = p.document.body;
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(() => {}) }];
  p.els['file-input'].fire('change');
  await p.settle();
  const e = p.key('Backspace', { target: p.document.body });
  await p.settle();
  assert.strictEqual(e.defaultPrevented, false);
  assert.deepStrictEqual(p.names(), ['Solo'], 'nothing deleted while opening');
});

test('T15 tester (fix 1): Delete on a select or radio in the toolbar never deletes the selected node', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  for (const id of ['rank-label', 'layout-hierarchy', 'layout-network', 'btn-zoom-in']) {
    p.els[id].focus();
    p.key('Delete', { target: p.els[id] });
    p.key('Backspace', { target: p.els[id] });
  }
  await p.settle();
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
});

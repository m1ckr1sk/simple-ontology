'use strict';

// Task 17 tester: regression tests for adding, editing and deleting
// connections in the panel, run against task15.test.js's stand-in DOM and
// Cytoscape (the same harness task17.test.js uses, with the connection form).
// Some tests here describe bugs found in the browser; they fail until fixed.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const { asFile } = require('./helpers.js');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections) {
  return { name, description: '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
const fileText = nodes => JSON.stringify(asFile(nodes), null, 2);
const ref = (from, to, label) => ({ from, to, label });

// ---------------------------------------------------------------- harness

const T15 = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const FORM = `
  for (const [id, tag] of [['btn-add-conn', 'button'], ['conn-form', 'div'], ['conn-form-heading', 'h4'], ['conn-label', 'input'],
    ['conn-label-hint', 'p'], ['conn-label-error', 'p'], ['conn-target', 'input'], ['conn-target-hint', 'p'], ['conn-target-error', 'p'],
    ['conn-add-actions', 'div'], ['btn-conn-add', 'button'], ['btn-conn-cancel', 'button'], ['conn-edit-actions', 'div'],
    ['btn-conn-reverse', 'button'], ['btn-conn-delete', 'button'], ['btn-conn-done', 'button'], ['conn-reverse-hint', 'p'],
    ['conn-reverse-error', 'p'], ['conn-labels', 'datalist'], ['conn-targets', 'datalist']]) { byId[id] = node(tag); byId[id].id = id; }
  byId['conn-label'].type = 'text';
  byId['conn-target'].type = 'text';
  put('conn-add-actions', ['btn-conn-add', 'btn-conn-cancel']);
  put('conn-edit-actions', ['btn-conn-reverse', 'btn-conn-delete', 'btn-conn-done', 'conn-reverse-hint', 'conn-reverse-error']);
  put('conn-form', ['conn-form-heading', 'conn-label', 'conn-label-hint', 'conn-label-error', 'conn-target', 'conn-target-hint',
    'conn-target-error', 'conn-add-actions', 'conn-edit-actions', 'conn-labels', 'conn-targets']);
  const ncKids = byId['node-connections'].children;
  ncKids.splice(ncKids.indexOf(byId['out-none']) + 1, 0, byId['btn-add-conn'], byId['conn-form']);
  byId['btn-add-conn'].parentNode = byId['conn-form'].parentNode = byId['node-connections'];
  byId['conn-form'].hidden = true;
  byId['file-name'].value = 'ontology.json';`;
const harness = T15.slice(T15.indexOf('function makeDom()'), T15.indexOf('const nameBox'))
  .replace("\n  byId['file-name'].value = 'ontology.json';", FORM);
assert.ok(harness.includes("'conn-form'"), 'task15.test.js harness changed: update the slice');
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate', harness + '\nreturn bootPage;')(
  vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);

const E = (p, id) => p.els[id];
const edgeIds = p => p.cyNow().edges.map(e => e.data.id);
const outRows = p => E(p, 'out-list').children.map(li => li.children[0].textContent);
const editBtn = (p, list, i) => E(p, list).children[i].children[1];
const editBtnNamed = (p, name) => {
  for (const list of ['out-list', 'in-list']) {
    for (const li of E(p, list).children) {
      const b = li.children[1];
      if (b && b.getAttribute('aria-label') === name) return b;
    }
  }
  return null;
};
const edgeTap = (p, from, to, label) => p.cyNow().emit('tap', p.cyNow().cy.getElementById('e' + JSON.stringify([from, to, label])));
const undo = p => { p.document.activeElement = p.document.body; p.key('z', { ctrlKey: true }); };
const redo = p => { p.document.activeElement = p.document.body; p.key('z', { ctrlKey: true, shiftKey: true }); };

async function boot(text) {
  const p = bootPage();
  await p.open('a.json', text || ANIMALS);
  return p;
}
function openAdd(p, node) {
  p.tapNode(node);
  E(p, 'btn-add-conn').fire('click');
}
function typeConn(p, label, target) {
  if (label !== null) p.type('conn-label', label);
  if (target !== null) p.type('conn-target', target);
}
function enterIn(p, box) {
  p.document.activeElement = E(p, box);
  p.key('Enter');
}

// ---------------------------------------------------------------- connection rules

test('T17 tester: labels are trimmed and a label of only spaces is blank, so both give exact repeats', async () => {
  const p = await boot(fileText([n('Dog', [['Animal', 'is a'], ['Living thing']]), n('Animal'), n('Living thing')]));
  openAdd(p, 'Dog');
  typeConn(p, '   is a   ', ' Animal ');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.match(E(p, 'conn-label-error').textContent, /"Dog" already has a connection to "Animal" labelled "is a"\./);
  p.key('Escape');
  openAdd(p, 'Dog');
  typeConn(p, '    ', 'Living thing');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.match(E(p, 'conn-label-error').textContent, /"Dog" already has a connection to "Living thing" with no label\./);
  assert.strictEqual(edgeIds(p).length, 2, 'nothing added');
});

test('T17 tester: a label differing only by case is not an exact repeat; an added label is stored trimmed', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, '  IS A ', 'Animal');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Dog" to "Animal" labelled "IS A". Ctrl+Z undoes this.');
  assert.ok(edgeIds(p).includes('e["Dog","Animal","IS A"]'));
});

test('T17 tester: a target typed with other capitals and spaces connects to the existing node; no node is created', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, 'near', '  living THING ');
  assert.strictEqual(E(p, 'btn-conn-add').textContent, 'Add connection');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Dog" to "Living thing" labelled "near". Ctrl+Z undoes this.');
  assert.strictEqual(p.names().length, 4);
});

test('T17 tester: a new target with a broken character is refused beside Connects to', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, 'x', 'Bad\uD800');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.strictEqual(E(p, 'conn-target-error').textContent,
    '\u26A0 This name contains a broken character, so no node can be created with it. Retype the name, or pick a node from the list.');
  assert.ok(p.document.activeElement === E(p, 'conn-target'));
  assert.strictEqual(p.names().length, 4);
});

test('T17 tester: a repeat loop is refused; a loop and a missing-target connection hide Reverse', async () => {
  const p = await boot(fileText([n('A', [['A', 'self'], ['Ghost']])]));
  openAdd(p, 'A');
  typeConn(p, 'self', 'A');
  enterIn(p, 'conn-target');
  await p.settle();
  assert.match(E(p, 'conn-label-error').textContent, /"A" already has a connection to "A" labelled "self"\./);
  p.key('Escape');
  editBtnNamed(p, 'Edit the connection "self" to this node').fire('click');
  assert.strictEqual(E(p, 'btn-conn-reverse').hidden, true);
  editBtnNamed(p, 'Edit the connection with no label to Ghost').fire('click');
  assert.strictEqual(E(p, 'btn-conn-reverse').hidden, true);
  assert.strictEqual(E(p, 'conn-reverse-hint').textContent, 'Can\'t be reversed until "Ghost" exists.');
  assert.strictEqual(E(p, 'conn-target-hint').textContent,
    'There is no node called "Ghost". Type an existing node, or press Enter to create "Ghost".');
});

test('T17 tester: AC 12 - <script> labels and names stay text in suggestions, rows and messages', async () => {
  const S = '<script>window.__pwned=1</script>';
  const p = await boot(fileText([n('A', [['B', S]]), n('B'), n(S)]));
  openAdd(p, 'A');
  assert.ok(E(p, 'conn-labels').children.some(o => o.value === S), 'suggested as a value');
  assert.ok(E(p, 'conn-targets').children.some(o => o.value === S));
  typeConn(p, S + ' 2', S);
  enterIn(p, 'conn-target');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "A" to "' + S + '" labelled "' + S + ' 2". Ctrl+Z undoes this.');
  assert.ok(outRows(p).some(r => r.includes(S + ' 2')));
});

// ---------------------------------------------------------------- Delete key

test('T17 tester: Delete never acts in the connection boxes or on a row\'s Edit button; it does on Done', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  for (const id of ['conn-label', 'conn-target']) {
    E(p, id).focus();
    assert.strictEqual(p.key('Delete').defaultPrevented, false, id);
    assert.strictEqual(p.key('Backspace').defaultPrevented, false, id);
  }
  const b = editBtn(p, 'in-list', 0);
  b.focus();
  assert.strictEqual(p.key('Delete').defaultPrevented, false, 'row Edit button');
  assert.strictEqual(edgeIds(p).length, 4);
  E(p, 'btn-conn-done').focus();
  assert.strictEqual(p.key('Delete').defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted the connection from "Dog" to "Animal" labelled "is a". Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Dog', 'Living thing', 'Person'], 'only the connection');
});

test('T17 tester: after a line click, Delete removes the connection, the next Delete the node; undo brings back and reselects', async () => {
  const p = await boot();
  edgeTap(p, 'Person', 'Dog', 'owns');
  await p.settle();
  p.document.activeElement = p.document.body;
  p.key('Delete');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted the connection from "Person" to "Dog" labelled "owns". Ctrl+Z undoes this.');
  p.document.activeElement = p.document.body;
  p.key('Delete');
  await p.settle();
  assert.match(p.msg(), /^Deleted node "Person"/);
  undo(p);
  await p.settle();
  undo(p);
  await p.settle();
  assert.ok(edgeIds(p).includes('e["Person","Dog","owns"]'));
  assert.strictEqual(E(p, 'conn-form').hidden, false, 'the connection is selected again');
  assert.strictEqual(E(p, 'conn-label').value, 'owns');
});

// ---------------------------------------------------------------- held connection through renames

test('T17 tester: renaming either end while a connection is held keeps it held through undo and redo', async () => {
  const p = await boot();
  p.tapNode('Animal');
  editBtnNamed(p, 'Edit the connection "is a" from Dog').fire('click');
  p.type('node-name', 'Beast');
  enterIn(p, 'node-name');
  await p.settle();
  assert.strictEqual(E(p, 'conn-target').value, 'Beast');
  assert.strictEqual(E(p, 'conn-form').hidden, false);
  undo(p);
  await p.settle();
  assert.strictEqual(E(p, 'conn-target').value, 'Animal');
  assert.strictEqual(E(p, 'conn-form').hidden, false);
  redo(p);
  await p.settle();
  assert.strictEqual(E(p, 'conn-target').value, 'Beast');
  assert.deepStrictEqual(app.carryConnection(ref('Dog', 'Dog', 'x'),
    { edit: 'renameNode', info: { changed: true, oldName: 'Dog', name: 'Hound' } }, 'edit'), ref('Hound', 'Hound', 'x'));
});

test('T17 tester: undoing a problems-list "Remove connection" selects that connection (developer departure)', () => {
  const del = { edit: 'deleteConnection', info: { changed: true, connection: ref('Dog', 'Ghost', '') } };
  assert.deepStrictEqual(app.carryConnection(null, del, 'undo'), ref('Dog', 'Ghost', ''));
  assert.deepStrictEqual(app.carryConnection(ref('A', 'B', 'x'), del, 'undo'), ref('Dog', 'Ghost', ''));
});

// ---------------------------------------------------------------- leaving and refusals

test('T17 tester: leaving the Edit form with a refused label says so and keeps the old label; Ctrl+S waits for it', async () => {
  const p = await boot(fileText([n('A', [['B', 'x'], ['B', 'y']]), n('B'), n('C')]));
  p.tapNode('A');
  editBtn(p, 'out-list', 0).fire('click');
  p.type('conn-label', 'y');
  enterIn(p, 'conn-label');
  await p.settle();
  assert.match(E(p, 'conn-label-error').textContent, /Until this is fixed, the connection keeps the label "x"\. Escape puts it back\.$/);
  p.key('s', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Fix the connection\'s label first, or press Escape in the Label box to put back "x".');
  p.tapNode('C');
  await p.settle();
  assert.strictEqual(p.msg(), 'The label of the connection from "A" to "B" wasn\'t changed.');
  assert.ok(edgeIds(p).includes('e["A","B","x"]'));
});

// BUG (found in Chrome and Edge): pressing the same row's Edit button again
// closes the form without the flush, so a new target name typed in Connects
// to is dropped with no message (every other way of leaving says so).
test('T17 tester: closing the form with its Edit button drops a typed new target name with the usual message', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const b = editBtn(p, 'out-list', 0);
  b.fire('click');
  p.type('conn-target', 'Mammal');
  p.leave('conn-target', b);
  await p.settle();
  assert.strictEqual(E(p, 'conn-target').value, 'Mammal', 'kept while the form is open');
  b.fire('click');
  await p.settle();
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  assert.strictEqual(p.msg(), 'The connection from "Dog" still goes to "Animal": a new node is only created when you press Enter.');
  assert.strictEqual(p.names().length, 4);
});

// BUG (found in Chrome and Edge): Shift+Tab out of a changed Label box goes
// to the row's Edit button, but applying the label rebuilds the rows, so the
// button focus was going to is removed and focus is lost (to the page body
// in the browser). Focus should land on that row's new Edit button.
test('T17 tester: leaving a changed Label box for its row\'s Edit button keeps focus on that row', async () => {
  const p = await boot();
  p.tapNode('Dog');
  const b = editBtn(p, 'out-list', 0);
  b.fire('click');
  p.type('conn-label', 'kind of');
  p.leave('conn-label', b);
  await p.settle();
  assert.strictEqual(p.msg(), 'Changed the label of the connection from "Dog" to "Animal" from "is a" to "kind of". Ctrl+Z undoes this.');
  assert.ok(p.document.activeElement === editBtnNamed(p, 'Edit the connection "kind of" to Animal'),
    'focus on the row\'s Edit button, not ' + (p.document.activeElement.id || p.document.activeElement.tagName));
});

// ---------------------------------------------------------------- fix round 1

test('T17 tester: a press on the form\'s buttons, heading or hints keeps focus in the box; a press on a box does not', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  for (const id of ['conn-form-heading', 'conn-label-hint', 'btn-conn-add', 'btn-conn-cancel']) {
    const e = E(p, 'conn-form').fire('mousedown', { target: E(p, id) });
    assert.strictEqual(e.defaultPrevented, true, id);
  }
  assert.strictEqual(E(p, 'conn-form').fire('mousedown', { target: E(p, 'conn-target') }).defaultPrevented, false);
});

test('T17 tester: reviewer repro - delete a connection, open Add, Ctrl+Z in the empty Label box, tap a node: nothing is added', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  E(p, 'btn-conn-delete').fire('click');
  await p.settle();
  E(p, 'btn-add-conn').fire('click');
  E(p, 'conn-label').focus();
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Dog" to "Animal".');
  const before = edgeIds(p).slice().sort();
  p.tapNode('Person');
  await p.settle();
  assert.deepStrictEqual(edgeIds(p).slice().sort(), before, 'no connection added');
  assert.doesNotMatch(p.msg(), /^Added/);
});

test('T17 tester: moving from an unfinished Add (new name) to Download keeps it and Download says to finish it', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, 'x', 'Brandnew');
  p.leave('conn-target', E(p, 'btn-download'));
  await p.settle();
  assert.strictEqual(E(p, 'conn-form').hidden, false, 'not dropped on the way to Download');
  E(p, 'btn-download').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Finish adding the connection first: press Add node and connection, or press Escape to cancel it.');
  assert.ok(!p.names().includes('Brandnew'));
});

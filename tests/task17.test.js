'use strict';

// Task 17 tests: adding, editing and deleting connections in the panel.
// The pure helpers (carryConnection, resolvesToNode and the wording); the
// markup and styles; and app.js run against task15.test.js's stand-in DOM
// and Cytoscape, with the connection form added.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile } = require('./helpers.js');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections) {
  return { name, description: '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
const fileText = nodes => JSON.stringify(asFile(nodes), null, 2);

// ================================================================ helpers

const ref = (from, to, label) => ({ from, to, label });

test('T17: carryConnection - renames, label/target/direction changes, add and delete', () => {
  const r = ref('Dog', 'Animal', 'is a');
  const rename = { edit: 'renameNode', info: { changed: true, oldName: 'Dog', name: 'Hound' } };
  assert.deepStrictEqual(app.carryConnection(r, rename, 'edit'), ref('Hound', 'Animal', 'is a'));
  assert.deepStrictEqual(app.carryConnection(ref('Hound', 'Hound', ''), rename, 'undo'), ref('Dog', 'Dog', ''));
  assert.strictEqual(app.carryConnection(null, rename, 'edit'), null);
  const label = { edit: 'setConnectionLabel', info: { changed: true, previous: r, connection: ref('Dog', 'Animal', 'kind of') } };
  assert.deepStrictEqual(app.carryConnection(r, label, 'edit'), ref('Dog', 'Animal', 'kind of'));
  assert.deepStrictEqual(app.carryConnection(ref('Dog', 'Animal', 'kind of'), label, 'undo'), r);
  const other = ref('Person', 'Dog', 'owns');
  assert.strictEqual(app.carryConnection(other, label, 'edit'), other, 'another connection is left alone');
  const add = { edit: 'addConnection', info: { changed: true, connection: other } };
  assert.strictEqual(app.carryConnection(null, add, 'edit'), null, 'a plain add selects nothing');
  assert.deepStrictEqual(app.carryConnection(null, add, 'redo'), other, 'redo selects it');
  assert.strictEqual(app.carryConnection(other, add, 'undo'), null);
  const del = { edit: 'deleteConnection', info: { changed: true, connection: other } };
  assert.strictEqual(app.carryConnection(other, del, 'edit'), null);
  assert.deepStrictEqual(app.carryConnection(null, del, 'undo'), other, 'undoing a delete selects it');
  assert.strictEqual(app.carryConnection(r, del, 'redo'), r);
  assert.strictEqual(app.carryConnection(r, { edit: 'setConnectionLabel', info: { changed: false } }, 'edit'), r);
  assert.strictEqual(app.carryConnection(r, null, 'edit'), r);
});

test('T17: resolvesToNode - exact, then capitals and spacing', () => {
  const doc = { nodes: [n('Living thing'), n('Dog')] };
  assert.strictEqual(app.resolvesToNode(doc, 'Dog'), true);
  assert.strictEqual(app.resolvesToNode(doc, ' living THING '), true);
  assert.strictEqual(app.resolvesToNode(doc, 'Cat'), false);
  assert.strictEqual(app.resolvesToNode(doc, '  '), false);
});

test('T17: messages - add, create while connecting, label, reverse, target, delete', () => {
  const add = c => ({ changed: true, connection: c, index: 0 });
  assert.strictEqual(app.connAddedMessage(add(ref('Dog', 'Animal', 'is a')), 0, 0, [], 'Ctrl'),
    'Added a connection from "Dog" to "Animal" labelled "is a". Ctrl+Z undoes this.');
  assert.strictEqual(app.connAddedMessage(add(ref('Dog', 'Animal', '')), 0, 0, [], 'Ctrl'),
    'Added a connection from "Dog" to "Animal" with no label. Ctrl+Z undoes this.');
  assert.strictEqual(app.connAddedMessage(add(ref('Person', 'Person', 'knows')), 0, 0, [], 'Cmd'),
    'Added a connection from "Person" to itself labelled "knows". Cmd+Z undoes this.');
  const created = Object.assign(add(ref('Dog', 'Cat', 'chases')), { created: 'Cat', settled: 0 });
  assert.strictEqual(app.connAddedMessage(created, 0, 0, [], 'Ctrl'),
    'Added node "Cat" and a connection from "Dog" to it labelled "chases". Ctrl+Z undoes both.');
  const settling = Object.assign(add(ref('Dog', 'Cat', 'chases')), { created: 'Cat', settled: 2 });
  assert.strictEqual(app.connAddedMessage(settling, 2, 0, [], 'Ctrl'),
    'Added node "Cat" and a connection from "Dog" to it labelled "chases". 2 other connections that went to a missing node called "Cat" now go to it. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes all of this.');
  assert.strictEqual(app.connAddedMessage(created, 1, 1, ['cat'], 'Ctrl'),
    'Added node "Cat" and a connection from "Dog" to it labelled "chases". "cat" can now only be removed, as a node called "Cat" exists. Ctrl+Z undoes both.');

  const lab = (a, b) => ({ changed: true, previous: ref('Dog', 'Animal', a), connection: ref('Dog', 'Animal', b) });
  assert.strictEqual(app.connLabelMessage(lab('', 'is a'), 'Ctrl'), 'Labelled the connection from "Dog" to "Animal" "is a". Ctrl+Z undoes this.');
  assert.strictEqual(app.connLabelMessage(lab('is a', 'kind of'), 'Ctrl'),
    'Changed the label of the connection from "Dog" to "Animal" from "is a" to "kind of". Ctrl+Z undoes this.');
  assert.strictEqual(app.connLabelMessage(lab('is a', ''), 'Ctrl'), 'Removed the label "is a" from the connection from "Dog" to "Animal". Ctrl+Z undoes this.');

  assert.strictEqual(app.reversedMessage({ connection: ref('Dog', 'Person', 'owns') }, 'Ctrl'),
    'Reversed the connection labelled "owns": it now goes from "Dog" to "Person". Ctrl+Z undoes this.');
  assert.strictEqual(app.reversedMessage({ connection: ref('Dog', 'Person', '') }, 'Ctrl'),
    'Reversed the connection: it now goes from "Dog" to "Person". Ctrl+Z undoes this.');

  const tgt = (label, to, extra) => Object.assign({ changed: true, previous: ref('Dog', 'Animal', label), connection: ref('Dog', to, label) }, extra);
  assert.strictEqual(app.retargetMessage(tgt('is a', 'Mammal'), { before: 0, after: 0 }, 'Ctrl'),
    'The connection from "Dog" labelled "is a" now goes to "Mammal" instead of "Animal". Ctrl+Z undoes this.');
  assert.strictEqual(app.retargetMessage(tgt('', 'Mammal'), { before: 0, after: 0, showing: 'Dog' }, 'Ctrl'),
    'The connection from "Dog" with no label now goes to "Mammal" instead of "Animal". Now showing "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(app.retargetMessage(tgt('is a', 'Mammal', { created: 'Mammal', settled: 0 }), { before: 0, after: 0 }, 'Ctrl'),
    'Added node "Mammal". The connection from "Dog" labelled "is a" now goes to it instead of "Animal". Ctrl+Z undoes both.');
  const settle = { changed: true, previous: ref('Dog', 'Kat', 'is a'), connection: ref('Dog', 'Cat', 'is a') };
  assert.strictEqual(app.retargetMessage(settle, { wasMissing: true, before: 2, after: 1 }, 'Ctrl'),
    'The connection from "Dog" labelled "is a" now goes to "Cat" instead of the missing node "Kat". 1 connection still goes to a missing node. Ctrl+Z undoes this.');

  assert.strictEqual(app.connDeletedMessage(ref('Dog', 'Animal', 'is a'), 0, 0, 'Ctrl'),
    'Deleted the connection from "Dog" to "Animal" labelled "is a". Ctrl+Z undoes this.');
  assert.strictEqual(app.connDeletedMessage(ref('Dog', 'Ghost', ''), 1, 0, 'Ctrl'),
    'Deleted the connection from "Dog" to "Ghost" with no label. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
});

test('T17: undoMessage - connection edits', () => {
  const um = (edit, info, kind) => app.undoMessage(kind || 'undo', { edit, info: Object.assign({ changed: true }, info) }, 0, 0);
  assert.strictEqual(um('addConnection', { connection: ref('Dog', 'Animal', 'x') }), 'Undid adding the connection from "Dog" to "Animal".');
  assert.strictEqual(um('addConnection', { connection: ref('Dog', 'Cat', 'x'), created: 'Cat' }, 'redo'),
    'Redid adding node "Cat" and the connection from "Dog" to it.');
  assert.strictEqual(um('setConnectionLabel', { previous: ref('Dog', 'Animal', 'x') }), 'Undid the label change on the connection from "Dog" to "Animal".');
  assert.strictEqual(um('reverseConnection', { previous: ref('Dog', 'Person', 'x') }), 'Undid reversing the connection between "Dog" and "Person".');
  assert.strictEqual(um('setConnectionTarget', { previous: ref('Dog', 'Animal', 'x') }), 'Undid changing where the connection from "Dog" goes.');
  assert.strictEqual(um('setConnectionTarget', { previous: ref('Dog', 'Animal', 'x'), created: 'Mammal' }),
    'Undid changing where the connection from "Dog" goes, and adding node "Mammal".');
  assert.strictEqual(um('deleteConnection', { connection: ref('Dog', 'Animal', 'x') }), 'Undid removing the connection from "Dog" to "Animal".');
});

test('T17: connFieldError, reverseError, button names, announcement, footer note', () => {
  const repeat = Model.addConnection(Model.parseOntology(ANIMALS).doc, 'Dog', 'Animal', 'is a').error;
  assert.deepStrictEqual(app.connFieldError(repeat, null), { field: 'label',
    message: '"Dog" already has a connection to "Animal" labelled "is a". Give this one a different label, or connect to a different node.' });
  assert.strictEqual(app.connFieldError({ code: 'repeat-connection', field: 'label', from: 'Dog', to: 'Animal', label: '' }, null).message,
    '"Dog" already has a connection to "Animal" with no label. Give this one a label, or connect to a different node.');
  assert.deepStrictEqual(app.connFieldError({ code: 'blank-name', field: 'to' }, null),
    { field: 'target', message: 'Type the name of a node to connect to, or a new name to create one.' });
  assert.strictEqual(app.connFieldError({ code: 'blank-name', field: 'to' }, { to: 'Dog' }).message,
    'Type the name of a node to connect to. Escape puts back "Dog".');
  assert.strictEqual(app.connFieldError({ code: 'unencodable-name', field: 'to' }, null).message,
    'This name contains a broken character, so no node can be created with it. Retype the name, or pick a node from the list.');
  assert.strictEqual(app.connFieldError({ code: 'repeat-connection', field: 'label', from: 'Person', to: 'Dog', label: 'is a' }, { label: 'owns' }).message,
    '"Person" already has a connection to "Dog" labelled "is a". Give this one a different label, or connect to a different node. Until this is fixed, the connection keeps the label "owns". Escape puts it back.');
  assert.strictEqual(app.reverseError({ code: 'repeat-connection', from: 'Dog', to: 'Person', label: 'owns' }),
    'Can\'t reverse: "Dog" already has a connection to "Person" labelled "owns". Change this connection\'s label first, or delete one of them.');
  assert.strictEqual(app.editButtonLabel('from', 'is a', 'Animal', false), 'Edit the connection "is a" to Animal');
  assert.strictEqual(app.editButtonLabel('from', '', 'Animal', false), 'Edit the connection with no label to Animal');
  assert.strictEqual(app.editButtonLabel('to', 'owns', 'Person', false), 'Edit the connection "owns" from Person');
  assert.strictEqual(app.editButtonLabel('from', 'knows', 'Person', true), 'Edit the connection "knows" to this node');
  assert.strictEqual(app.connSelectedAnnouncement(ref('Person', 'Dog', 'owns')),
    'Selected the connection from Person to Dog, labelled owns. Edit it in the panel.');
  assert.strictEqual(app.connSelectedAnnouncement(ref('Person', 'Dog', '')),
    'Selected the connection from Person to Dog, with no label. Edit it in the panel.');
  assert.strictEqual(app.connNoteText(ref('Dog', 'Animal', 'is a')), 'Selected: Dog -> Animal (is a)');
  assert.strictEqual(app.connNoteText(ref('x'.repeat(41), 'Animal', '')), 'Selected: ' + 'x'.repeat(40) + '\u2026 -> Animal (no label)');
});

// ================================================================ markup

test('T17: markup - "+ Add connection" and the form under the "from" list; styles for the selection', () => {
  const conns = HTML.match(/<div id="node-connections">[\s\S]*?<h3 id="in-heading"/)[0];
  assert.match(conns, /<p id="out-none" class="conn-none" hidden>None\.<\/p>\s*<button type="button" id="btn-add-conn" title="Add a connection from this node">\+ Add connection<\/button>\s*<div id="conn-form" role="group" aria-labelledby="conn-form-heading" hidden>/);
  assert.match(conns, /<label for="conn-label">Label \(optional\)<\/label>\s*<input type="text" id="conn-label" list="conn-labels" dir="auto" autocomplete="off"[^>]*aria-describedby="conn-label-error conn-label-hint">/);
  assert.match(conns, /<label for="conn-target">Connects to<\/label>\s*<input type="text" id="conn-target" list="conn-targets" dir="auto" autocomplete="off"[^>]*aria-describedby="conn-target-error conn-target-hint">/);
  for (const id of ['conn-label-error', 'conn-target-error', 'conn-reverse-error']) assert.match(conns, new RegExp('<p id="' + id + '" class="field-error" aria-live="polite"></p>'));
  assert.match(conns, />Add connection<\/button>\s*<button type="button" id="btn-conn-cancel">Cancel<\/button>/);
  assert.match(conns, /id="btn-conn-reverse" aria-describedby="conn-reverse-error conn-reverse-hint">Reverse direction<\/button>\s*<button type="button" id="btn-conn-delete">Delete connection<\/button>\s*<button type="button" id="btn-conn-done">Done<\/button>/);
  assert.match(conns, /<datalist id="conn-labels"><\/datalist>\s*<datalist id="conn-targets"><\/datalist>/);
  assert.match(HTML, /Delete: delete the selected connection, or the selected node if no connection is selected\./);
  const sel = app.GRAPH_STYLE.find(r => r.selector === 'edge.csel').style;
  assert.deepStrictEqual(sel, { 'underlay-color': '#0b57d0', 'underlay-padding': 6, 'underlay-opacity': 0.35, 'z-index': 20 });
  assert.strictEqual(app.GRAPH_STYLE.find(r => r.selector === 'edge').style['text-events'], 'yes');
  assert.match(CSS, /\.conn-list li\.conn-selected\s*\{[^}]*border-inline-start:\s*4px solid[^}]*font-weight:\s*bold;/);
  assert.match(CSS, /#conn-form\[hidden\]/);
});

// ================================================================ the page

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
const inRows = p => E(p, 'in-list').children.map(li => li.children[0].textContent);
const editBtn = (p, list, i) => E(p, list).children[i].children[1];
const edgeTap = (p, from, to, label) => p.cyNow().emit('tap', p.cyNow().cy.getElementById('e' + JSON.stringify([from, to, label])));
const edgeClass = (p, from, to, label) => p.cyNow().edges.find(e => e.data.id === 'e' + JSON.stringify([from, to, label])).classSet;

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
const undo = p => { p.document.activeElement = p.document.body; p.key('z', { ctrlKey: true }); };

test('T17 page: add with a label (button) and without (Enter); last in the list; form closes, focus to "+ Add connection"; undo', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  assert.strictEqual(E(p, 'conn-form').hidden, false);
  assert.strictEqual(E(p, 'btn-add-conn').hidden, true);
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'New connection from Dog');
  assert.strictEqual(E(p, 'conn-edit-actions').hidden, true);
  assert.ok(p.document.activeElement === E(p, 'conn-label'));
  assert.strictEqual(E(p, 'conn-target-hint').textContent, 'Type the name of a node. A name that isn\'t in the file yet creates a new node.');
  typeConn(p, 'likes', 'person');
  E(p, 'btn-conn-add').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Dog" to "Person" labelled "likes". Ctrl+Z undoes this.');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal', 'likes -> Person']);
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  assert.ok(p.document.activeElement === E(p, 'btn-add-conn'));
  assert.ok(edgeIds(p).includes('e["Dog","Person","likes"]'));
  // Without a label, by Enter in Connects to.
  E(p, 'btn-add-conn').fire('click');
  assert.strictEqual(E(p, 'conn-label').value, '', 'a fresh form');
  typeConn(p, null, 'Living thing');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Dog" to "Living thing" with no label. Ctrl+Z undoes this.');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal', 'likes -> Person', '(no label) -> Living thing']);
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid adding the connection from "Dog" to "Living thing".');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal', 'likes -> Person']);
});

test('T17 page: label suggestions are the labels in the file; Enter in Label with no target moves to Connects to', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  assert.deepStrictEqual(E(p, 'conn-labels').children.map(o => o.value), ['is a', 'owns']);
  assert.deepStrictEqual(E(p, 'conn-targets').children.map(o => o.value), ['Living thing', 'Animal', 'Dog', 'Person']);
  assert.strictEqual(E(p, 'conn-label-hint').textContent, 'Pick a label already used in this file, or type a new one. Leave it blank for no label.');
  typeConn(p, 'owns', null);
  p.key('Enter');
  assert.ok(p.document.activeElement === E(p, 'conn-target'));
  assert.strictEqual(E(p, 'conn-target-error').textContent, '', 'no error');
  const q = await boot(fileText([n('A'), n('B')]));
  openAdd(q, 'A');
  assert.strictEqual(E(q, 'conn-label-hint').textContent, 'Type a label, or leave it blank for no label.');
});

test('T17 page: an exact repeat is refused beside Label; nothing changes', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, 'is a', 'Animal');
  p.document.activeElement = E(p, 'conn-target');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(E(p, 'conn-label-error').textContent,
    '\u26A0 "Dog" already has a connection to "Animal" labelled "is a". Give this one a different label, or connect to a different node.');
  assert.strictEqual(E(p, 'conn-label').getAttribute('aria-invalid'), 'true');
  assert.ok(p.document.activeElement === E(p, 'conn-label'), 'focus on the box with the error');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal']);
  // Typing clears the error.
  p.type('conn-label', 'is');
  assert.strictEqual(E(p, 'conn-label-error').textContent, '');
  // A blank target says what to type.
  p.type('conn-target', ' ');
  E(p, 'btn-conn-add').fire('click');
  assert.match(E(p, 'conn-target-error').textContent, /Type the name of a node to connect to, or a new name to create one\./);
});

test('T17 page: a self-loop is added and drawn; its Edit button is in the "from" list only', async () => {
  const p = await boot();
  openAdd(p, 'Person');
  typeConn(p, 'knows', 'Person');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Person" to itself labelled "knows". Ctrl+Z undoes this.');
  const loop = p.cyNow().edges.find(e => e.data.id === 'e["Person","Person","knows"]');
  assert.ok(loop && loop.data.source === loop.data.target, 'drawn as a loop');
  const outLast = E(p, 'out-list').children[2];
  assert.strictEqual(outLast.children[1].getAttribute('aria-label'), 'Edit the connection "knows" to this node');
  const inLoop = E(p, 'in-list').children.find(li => li.textContent.includes('this node'));
  assert.strictEqual(inLoop.children.length, 1, 'no Edit button on the loop in the "to" list');
});

test('T17 page: typing a new target creates the node and the connection; one undo removes both', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, 'chases', 'Cat');
  assert.strictEqual(E(p, 'btn-conn-add').textContent, 'Add node and connection');
  assert.strictEqual(E(p, 'conn-target-hint').textContent, 'There is no node called "Cat" yet. Adding creates it.');
  p.type('conn-target', 'animal');
  assert.strictEqual(E(p, 'btn-conn-add').textContent, 'Add connection');
  p.type('conn-target', 'Cat');
  E(p, 'btn-conn-add').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat" and a connection from "Dog" to it labelled "chases". Ctrl+Z undoes both.');
  assert.ok(p.names().includes('Cat'));
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid adding node "Cat" and the connection from "Dog" to it.');
  assert.ok(!p.names().includes('Cat'));
  assert.ok(!edgeIds(p).some(id => id.includes('Cat')));
});

test('T17 page: leaving the Add form adds only to an existing node; a new name is dropped with a message; blank silently', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, '', 'Anim');
  p.tapNode('Person');
  await p.settle();
  assert.strictEqual(p.msg(), 'No connection was added: there is no node called "Anim", and a new node is only created when you press Add node and connection.');
  assert.ok(!p.names().includes('Anim'));
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  openAdd(p, 'Dog');
  typeConn(p, 'x', 'Person');
  p.leave('conn-target', p.els['file-name']);
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Dog" to "Person" labelled "x". Ctrl+Z undoes this.');
  openAdd(p, 'Dog');
  typeConn(p, 'x', 'Person');
  p.tapNode('Animal');
  await p.settle();
  assert.strictEqual(p.msg(), 'No connection was added from "Dog".', 'a repeat is dropped');
  const msg = p.msg();
  openAdd(p, 'Dog');
  p.key('Escape');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  assert.ok(p.document.activeElement === E(p, 'btn-add-conn'));
  assert.strictEqual(p.msg(), msg, 'Escape drops silently');
});

test('T17 page: Edit selects the connection - row marked, form in Edit mode, focus in Label; pressed again it closes', async () => {
  const p = await boot();
  p.tapNode('Person');
  const b = editBtn(p, 'out-list', 1);
  assert.strictEqual(b.textContent, 'Edit');
  assert.strictEqual(b.getAttribute('aria-label'), 'Edit the connection "owns" to Dog');
  assert.strictEqual(b.getAttribute('aria-controls'), 'conn-form');
  b.focus();
  b.fire('click');
  assert.strictEqual(b.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(E(p, 'out-list').children[1].className, 'conn-selected');
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'Connection from Person');
  assert.strictEqual(E(p, 'conn-label').value, 'owns');
  assert.strictEqual(E(p, 'conn-target').value, 'Dog');
  assert.strictEqual(E(p, 'conn-add-actions').hidden, true);
  assert.strictEqual(E(p, 'conn-reverse-hint').textContent, 'Reverse makes it go from "Dog" to "Person".');
  assert.strictEqual(E(p, 'btn-conn-delete').title, 'Delete this connection only. Ctrl+Z puts it back.');
  assert.ok(p.document.activeElement === E(p, 'conn-label'));
  assert.ok(edgeClass(p, 'Person', 'Dog', 'owns').has('csel'), 'the line is marked');
  assert.ok(editBtn(p, 'out-list', 1) === b, 'the rows are not rebuilt');
  b.fire('click');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  assert.strictEqual(b.getAttribute('aria-expanded'), 'false');
  assert.ok(!edgeClass(p, 'Person', 'Dog', 'owns').has('csel'));
});

test('T17 page: change a label (Enter), clear it (leaving the box); each undoable; the selection follows', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  p.type('conn-label', 'kind of');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Changed the label of the connection from "Dog" to "Animal" from "is a" to "kind of". Ctrl+Z undoes this.');
  assert.deepStrictEqual(outRows(p), ['kind of -> Animal']);
  assert.strictEqual(E(p, 'out-list').children[0].className, 'conn-selected', 'still selected');
  p.type('conn-label', '');
  p.leave('conn-label', E(p, 'conn-target'));
  await p.settle();
  assert.strictEqual(p.msg(), 'Removed the label "kind of" from the connection from "Dog" to "Animal". Ctrl+Z undoes this.');
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid the label change on the connection from "Dog" to "Animal".');
  assert.strictEqual(E(p, 'conn-label').value, 'kind of', 'the box shows the value put back');
  undo(p);
  await p.settle();
  assert.deepStrictEqual(outRows(p), ['is a -> Animal']);
  // A repeat is refused beside Label, saying what it keeps.
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  p.type('conn-label', 'is a');
  p.type('conn-target', 'Animal');
  p.document.activeElement = E(p, 'conn-label');
  p.key('Enter');
  assert.strictEqual(E(p, 'conn-label-error').textContent, '', 'Person -> Dog "is a" is not a repeat');
});

test('T17 page: Reverse direction; refused when the reverse exists (beside the button); undo', async () => {
  const p = await boot();
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  E(p, 'btn-conn-reverse').focus();
  E(p, 'btn-conn-reverse').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Reversed the connection labelled "owns": it now goes from "Dog" to "Person". Ctrl+Z undoes this.');
  assert.deepStrictEqual(inRows(p), ['Dog owns'], 'Person keeps showing; now in its "to" list');
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'Connection from Dog');
  assert.ok(p.document.activeElement === E(p, 'btn-conn-reverse'), 'focus stays on Reverse');
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid reversing the connection between "Person" and "Dog".');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal', 'owns -> Dog']);
  const q = await boot(fileText([n('A', [['B', 'x']]), n('B', [['A', 'x']])]));
  q.tapNode('A');
  editBtn(q, 'out-list', 0).fire('click');
  E(q, 'btn-conn-reverse').fire('click');
  await q.settle();
  assert.strictEqual(E(q, 'conn-reverse-error').textContent,
    '\u26A0 Can\'t reverse: "B" already has a connection to "A" labelled "x". Change this connection\'s label first, or delete one of them.');
});

test('T17 page: change the target (Enter); from the target\'s panel it switches to the source; a new name only on Enter', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  p.type('conn-target', 'living thing');
  p.document.activeElement = E(p, 'conn-target');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'The connection from "Dog" labelled "is a" now goes to "Living thing" instead of "Animal". Ctrl+Z undoes this.');
  assert.deepStrictEqual(outRows(p), ['is a -> Living thing']);
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid changing where the connection from "Dog" goes.');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal']);
  // From Animal's "to" list: Dog's connection now leaves Animal.
  p.tapNode('Animal');
  editBtn(p, 'in-list', 0).fire('click');
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'Connection from Dog');
  p.type('conn-target', 'Person');
  p.document.activeElement = E(p, 'conn-target');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'The connection from "Dog" labelled "is a" now goes to "Person" instead of "Animal". Now showing "Dog". Ctrl+Z undoes this.');
  assert.strictEqual(p.els['node-name'].value, 'Dog');
  // A new name: kept on leaving with a hint, dropped when the panel moves on.
  p.type('conn-target', 'Mammal');
  assert.strictEqual(E(p, 'conn-target-hint').textContent, 'There is no node called "Mammal" yet. Press Enter to create it and connect to it.');
  p.leave('conn-target', E(p, 'btn-conn-done'));
  await p.settle();
  assert.strictEqual(E(p, 'conn-target').value, 'Mammal');
  assert.ok(!p.names().includes('Mammal'));
  p.tapNode('Animal');
  await p.settle();
  assert.strictEqual(p.msg(), 'The connection from "Dog" still goes to "Person": a new node is only created when you press Enter.');
  // Enter creates it: one step.
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  p.type('conn-target', 'Mammal');
  p.document.activeElement = E(p, 'conn-target');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Mammal". The connection from "Dog" labelled "is a" now goes to it instead of "Person". Ctrl+Z undoes both.');
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid changing where the connection from "Dog" goes, and adding node "Mammal".');
  assert.ok(!p.names().includes('Mammal'));
});

test('T17 page: a click on a line selects its connection, the node staying when it is an end; Escape steps back', async () => {
  const p = await boot();
  p.tabToGraph();
  p.tapNode('Dog');
  edgeTap(p, 'Person', 'Dog', 'owns');
  await p.settle();
  assert.strictEqual(p.els['node-name'].value, 'Dog', 'Dog is an end: it stays');
  assert.ok(edgeClass(p, 'Person', 'Dog', 'owns').has('csel'));
  assert.strictEqual(E(p, 'in-list').children[0].className, 'conn-selected');
  assert.strictEqual(p.els['graph-live'].textContent, 'Selected the connection from Person to Dog, labelled owns. Edit it in the panel.');
  p.els.graph.focus();
  p.key('Escape');
  assert.strictEqual(p.els['graph-live'].textContent, 'Connection deselected.');
  assert.ok(!edgeClass(p, 'Person', 'Dog', 'owns').has('csel'));
  assert.strictEqual(p.els['node-name'].value, 'Dog');
  p.key('Escape');
  assert.strictEqual(p.els['node-details'].hidden, true);
  edgeTap(p, 'Animal', 'Living thing', 'is a');
  assert.strictEqual(p.els['node-name'].value, 'Animal', 'nothing selected: the source shows');
});

test('T17 page: Delete deletes only the selected connection; the node stays; undo selects it again', async () => {
  const p = await boot();
  p.tabToGraph();
  p.tapNode('Person');
  edgeTap(p, 'Person', 'Dog', 'owns');
  p.els.graph.focus();
  const e = p.key('Delete');
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted the connection from "Person" to "Dog" labelled "owns". Ctrl+Z undoes this.');
  assert.deepStrictEqual(edgeIds(p), ['e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]']);
  assert.strictEqual(p.els['node-name'].value, 'Person', 'the node stays selected');
  assert.ok(p.document.activeElement === p.els.graph, 'focus stays');
  undo(p);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Person" to "Dog".');
  assert.ok(edgeClass(p, 'Person', 'Dog', 'owns').has('csel'), 'selected again');
  // The next Delete takes the connection, not the node.
  p.document.activeElement = p.document.body;
  p.key('Delete', { target: p.document.body });
  await p.settle();
  assert.ok(p.names().includes('Person'));
});

test('T17 page: "Delete connection" - focus to the Edit button now in that row, else "+ Add connection"', async () => {
  const p = await boot();
  p.tapNode('Person');
  editBtn(p, 'out-list', 0).fire('click');
  E(p, 'btn-conn-delete').focus();
  E(p, 'btn-conn-delete').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted the connection from "Person" to "Animal" labelled "is a". Ctrl+Z undoes this.');
  assert.ok(p.document.activeElement === editBtn(p, 'out-list', 0), 'the next row (owns)');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  editBtn(p, 'out-list', 0).fire('click');
  E(p, 'btn-conn-done').focus();
  p.key('Delete'); // a narrow exception: the form's own buttons
  await p.settle();
  assert.deepStrictEqual(outRows(p), []);
  assert.ok(p.document.activeElement === E(p, 'btn-add-conn'));
});

test('T17 page: a <script> label shows as text, in the row, the button name and the box', async () => {
  const p = await boot(fileText([n('A', [['B', '<script>alert(1)</script>']]), n('B')]));
  p.tapNode('A');
  assert.deepStrictEqual(outRows(p), ['<script>alert(1)</script> -> B']);
  assert.strictEqual(editBtn(p, 'out-list', 0).getAttribute('aria-label'), 'Edit the connection "<script>alert(1)</script>" to B');
  editBtn(p, 'out-list', 0).fire('click');
  assert.strictEqual(E(p, 'conn-label').value, '<script>alert(1)</script>');
  assert.deepStrictEqual(E(p, 'conn-labels').children.map(o => o.value), ['<script>alert(1)</script>']);
});

test('T17 page: a rename carries the selected connection; Done closes, focus to its Edit button; Download waits for a refused label', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  p.els['node-name'].focus();
  p.type('node-name', 'Hound');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'Connection from Hound');
  assert.strictEqual(E(p, 'out-list').children[0].className, 'conn-selected');
  E(p, 'btn-conn-done').fire('click');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  assert.ok(p.document.activeElement === editBtn(p, 'out-list', 0));
  // Download with a refused label: stops, says so, focus to the box.
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  p.type('conn-label', 'is a');
  p.key('Enter');
  await p.settle();
  p.type('conn-target', 'Animal');
  p.leave('conn-target', E(p, 'conn-label'));
  await p.settle();
  assert.strictEqual(E(p, 'conn-target-error').textContent, '\u26A0 "Person" already has a connection to "Animal" labelled "is a". ' +
    'Give this one a different label, or connect to a different node. Escape puts back "Hound".');
  assert.strictEqual(E(p, 'conn-target').getAttribute('aria-invalid'), 'true');
  p.key('s', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Fix the connection\'s target first, or press Escape in the Connects to box to put back "Hound".');
  assert.ok(p.document.activeElement === E(p, 'conn-target'));
  p.key('Escape');
  assert.strictEqual(E(p, 'conn-target').value, 'Hound');
  assert.strictEqual(E(p, 'conn-target-error').textContent, '');
});

test('T17 page: a connection to a missing node has an Edit button; Enter in Connects to creates it', async () => {
  const p = await boot(fileText([n('A', [['Cat', 'x']]), n('B')]));
  p.tapNode('A');
  editBtn(p, 'out-list', 0).fire('click');
  assert.strictEqual(E(p, 'conn-target').value, 'Cat');
  assert.strictEqual(E(p, 'conn-target-hint').textContent, 'There is no node called "Cat". Type an existing node, or press Enter to create "Cat".');
  assert.strictEqual(E(p, 'btn-conn-reverse').hidden, true);
  assert.strictEqual(E(p, 'conn-reverse-hint').textContent, 'Can\'t be reversed until "Cat" exists.');
  p.document.activeElement = E(p, 'conn-target');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.msg(), 'Added node "Cat". The connection from "A" labelled "x" now goes to it instead of the missing node "Cat". Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes both.');
  assert.ok(p.names().includes('Cat'));
});

test('T17 page: smart undo in the connection boxes; Ctrl+S waits for an unfinished Add', async () => {
  const p = await boot();
  p.tapNode('Dog');
  editBtn(p, 'out-list', 0).fire('click');
  p.type('conn-label', 'kind of');
  p.key('Enter');
  await p.settle();
  p.type('conn-label', 'kind of!');
  assert.strictEqual(p.key('z', { ctrlKey: true }).defaultPrevented, false, 'typing not applied: the box\'s own undo');
  p.type('conn-label', 'kind of');
  assert.strictEqual(p.key('z', { ctrlKey: true }).defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid the label change on the connection from "Dog" to "Animal".');
  assert.strictEqual(E(p, 'conn-label').value, 'is a');
  // Add form: a new name stops Ctrl+S; Escape cancels it.
  E(p, 'conn-label').focus();
  p.key('Escape');
  E(p, 'btn-add-conn').fire('click');
  typeConn(p, '', 'Cat');
  p.key('s', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Finish adding the connection first: press Add node and connection, or press Escape to cancel it.');
  assert.ok(p.document.activeElement === E(p, 'conn-target'));
  assert.strictEqual(E(p, 'conn-form').hidden, false, 'the form stays');
});

test('T17 page: with labels hidden by the zoom, the footer note names the selected connection', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.6; // connection labels hidden below about 0.667, names below about 0.571
  await p.open('a.json', ANIMALS);
  p.tapNode('Dog');
  assert.strictEqual(E(p, 'selection-note').textContent, 'Selected: Dog (details below the graph)');
  edgeTap(p, 'Dog', 'Animal', 'is a');
  assert.strictEqual(E(p, 'selection-note').textContent, 'Selected: Dog -> Animal (is a) (details below the graph)');
});

// ================================================================ fix round 1

test('T17 fix: undo with the Add form open never selects a connection; tapping a node then adds nothing', async () => {
  const p = await boot();
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  E(p, 'btn-conn-delete').fire('click');
  await p.settle();
  E(p, 'btn-add-conn').fire('click');
  p.key('z', { ctrlKey: true }); // in the empty Label box: undoes the delete
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Person" to "Dog".');
  assert.strictEqual(E(p, 'conn-form-heading').textContent, 'New connection from Person', 'still the Add form');
  assert.strictEqual(E(p, 'conn-label').value, '');
  p.tapNode('Animal');
  await p.settle();
  assert.strictEqual(p.cyNow().edges.length, 4, 'nothing added');
});

test('T17 fix: undoing a node delete selects that node, not a held connection; + Node after undo shows the new node', async () => {
  const p = await boot();
  p.tapNode('Dog');
  E(p, 'btn-delete-node').fire('click');
  await p.settle();
  p.tapNode('Person');
  editBtn(p, 'out-list', 0).fire('click'); // Person -> Animal held
  undo(p);
  await p.settle();
  assert.strictEqual(p.els['node-name'].value, 'Dog');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
  // Delete Person's "owns", + Node, Ctrl+Z in the empty Name box (undoing
  // the delete would select "owns" again), add Cat: the panel shows Cat.
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  E(p, 'btn-conn-delete').fire('click');
  await p.settle();
  p.els['btn-add-node'].fire('click');
  assert.ok(p.document.activeElement === p.els['node-name']);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid removing the connection from "Person" to "Dog".');
  // The New node form keeps nothing selected: no node or line is highlighted.
  assert.deepStrictEqual(p.cyNow().nodes.filter(x => x.classSet.has('sel')).map(x => x.data.name), []);
  assert.ok(p.cyNow().edges.every(x => !x.classSet.has('csel')));
  assert.doesNotMatch(p.els.graph.getAttribute('aria-label'), /Selected/);
  p.type('node-name', 'Cat');
  p.key('Enter');
  await p.settle();
  assert.strictEqual(p.els['node-name'].value, 'Cat');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
});

test('T17 fix: Download with an unfinished Add (blur to Download) asks to finish it; Reverse stops after a drop; Escape on the page announces', async () => {
  const p = await boot();
  openAdd(p, 'Dog');
  typeConn(p, '', 'Cat');
  p.leave('conn-target', p.els['btn-download']);
  assert.strictEqual(E(p, 'conn-form').hidden, false, 'not dropped by the blur');
  p.els['btn-download'].fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Finish adding the connection first: press Add node and connection, or press Escape to cancel it.');
  p.key('Escape', { target: E(p, 'conn-target') });
  p.tapNode('Person');
  editBtn(p, 'out-list', 1).fire('click');
  p.type('conn-target', 'Mammal');
  E(p, 'btn-conn-reverse').fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'The connection from "Person" still goes to "Dog": a new node is only created when you press Enter.');
  assert.deepStrictEqual(outRows(p), ['is a -> Animal', 'owns -> Dog'], 'not reversed');
  p.document.activeElement = p.document.body;
  p.key('Escape', { target: p.document.body });
  assert.strictEqual(p.els['graph-live'].textContent, 'Connection deselected.');
  assert.strictEqual(E(p, 'conn-form').hidden, true);
});

test('T17 fix: the form and Edit buttons keep focus on press (no blur first); Tab to another row keeps focus there', async () => {
  const p = await boot();
  p.tapNode('Person');
  editBtn(p, 'out-list', 0).fire('click');
  for (const b of [editBtn(p, 'out-list', 1), E(p, 'btn-conn-done'), E(p, 'conn-form-heading')]) {
    const ev = { target: b, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    (b.listeners.mousedown || []).forEach(fn => fn(ev));
    if (b !== editBtn(p, 'out-list', 1)) E(p, 'conn-form').listeners.mousedown.forEach(fn => fn(ev));
    assert.strictEqual(ev.defaultPrevented, true, b.id || 'Edit');
  }
  const lab = { target: E(p, 'conn-label'), defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  E(p, 'conn-form').listeners.mousedown.forEach(fn => fn(lab));
  assert.strictEqual(lab.defaultPrevented, false, 'a box takes focus');
  const caption = { target: { tagName: 'LABEL' }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  E(p, 'conn-form').listeners.mousedown.forEach(fn => fn(caption));
  assert.strictEqual(caption.defaultPrevented, true, 'a caption press is not a blur; its click focuses the box');
  // Leaving a changed Label for another row's Edit button: focus lands on that row.
  p.type('conn-label', 'kind of');
  const other = editBtn(p, 'out-list', 1);
  // As in a browser: during the blur nothing has focus yet.
  p.document.activeElement = p.document.body;
  E(p, 'conn-label').fire('blur', { relatedTarget: other });
  await p.settle();
  assert.match(p.msg(), /^Changed the label/);
  assert.ok(p.document.activeElement === editBtn(p, 'out-list', 1), 'the owns row\'s Edit button');
});

test('T17 fix: blockedSentence is shared by createdMessage and addedMessage', () => {
  assert.strictEqual(app.createdMessage('Cat', 1, 0, ['cat'], 'Ctrl'),
    'Created node "Cat". 1 connection now goes to it. "cat" can now only be removed, as a node called "Cat" exists. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
  assert.strictEqual(app.addedMessage('Cat', 0, 1, ['cat', 'CAT'], 'Ctrl'),
    'Added node "Cat". 2 other missing names can now only be removed, as they clash with "Cat". 1 connection still goes to a missing node. Ctrl+Z undoes this.');
});

test('T17 fix: leaving the Add form for a row (Shift+Tab) adds, and focus lands on that row', async () => {
  const p = await boot();
  openAdd(p, 'Person');
  typeConn(p, 'pal', 'Dog');
  const row = editBtn(p, 'out-list', 1); // owns -> Dog
  // As in a browser: during the blur nothing has focus yet.
  p.document.activeElement = p.document.body;
  E(p, 'conn-label').fire('blur', { relatedTarget: row });
  await p.settle();
  assert.strictEqual(p.msg(), 'Added a connection from "Person" to "Dog" labelled "pal". Ctrl+Z undoes this.');
  assert.ok(p.document.activeElement === editBtn(p, 'out-list', 1), 'the same row\'s rebuilt Edit button');
});

'use strict';

// Task 5: model edit rules for connections - add, create while connecting,
// change label, retarget, reverse, delete, "Create node" for a missing
// target, label suggestions and finding a connection by ref. Every input doc
// is deep-frozen, so any write to it throws (strict mode).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'model.js'));
const {
  parseOntology, serializeOntology, findMissingTargets, canSave, addNode, renameNode,
  addConnection, setConnectionLabel, setConnectionTarget, reverseConnection, deleteConnection,
  createMissingTarget, connectionLabels, findConnection
} = M;
const { randomDocs, asFile, CONTEXT } = require('./helpers.js');

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function node(name, extra) {
  return Object.assign({ name, description: '', connections: [] }, extra);
}

function doc(nodes) {
  return deepFreeze({ nodes });
}

function animals() {
  const r = parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'));
  assert.strictEqual(r.ok, true);
  return deepFreeze(r.doc);
}

function ok(r) {
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  return r;
}

// Checks a refusal and that the input is unchanged.
function refused(fn, d, code) {
  const before = JSON.stringify(d);
  const r = fn();
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.code, code, r.error.message);
  assert.strictEqual(typeof r.error.message, 'string');
  assert.strictEqual(JSON.stringify(d), before);
  return r.error;
}

function roundTrips(d) {
  const r = parseOntology(serializeOntology(d));
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.doc, JSON.parse(JSON.stringify(d)));
}

function conns(d, name) {
  return d.nodes.find((n) => n.name === name).connections;
}

const REPEAT_TAIL = '. Connections between the same two nodes need different labels.';

/* ------------------------------------------------------------------ add */

test('T5 add: with a label, it goes last and others are shared', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Dog', 'Person', 'likes'));
  assert.notStrictEqual(r.doc, d);
  assert.deepStrictEqual(conns(r.doc, 'Dog'), [{ to: 'Animal', label: 'is a' }, { to: 'Person', label: 'likes' }]);
  assert.deepStrictEqual(r.info, { changed: true, connection: { from: 'Dog', to: 'Person', label: 'likes' }, index: 1 });
  assert.strictEqual(r.doc.nodes[2].connections[0], d.nodes[2].connections[0]);
  for (const i of [0, 1, 3]) assert.strictEqual(r.doc.nodes[i], d.nodes[i]);
  roundTrips(r.doc);
});

test('T5 add: without a label, the label defaults to none', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Person', 'Living thing'));
  assert.deepStrictEqual(conns(r.doc, 'Person')[2], { to: 'Living thing', label: '' });
  assert.strictEqual(r.info.index, 2);
  assert.ok(!serializeOntology(r.doc).includes('"label": ""'));
  roundTrips(r.doc);
});

test('T5 add: labels are trimmed and a spaces-only label is stored as none', () => {
  const d = animals();
  assert.strictEqual(ok(addConnection(d, 'Dog', 'Person', '  likes \n')).info.connection.label, 'likes');
  const r = ok(addConnection(d, 'Dog', 'Person', '   '));
  assert.deepStrictEqual(conns(r.doc, 'Dog')[1], { to: 'Person', label: '' });
});

test('T5 add: "dog" resolves to "Dog", and surrounding spaces in the typed target are ignored', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Person', 'dog', 'walks'));
  assert.strictEqual(r.info.connection.to, 'Dog');
  assert.deepStrictEqual(conns(r.doc, 'Person')[2], { to: 'Dog', label: 'walks' });
  assert.strictEqual(ok(addConnection(d, 'Person', '  DOG ', 'walks')).info.connection.to, 'Dog');
  assert.strictEqual(r.info.created, undefined);
  assert.strictEqual(r.doc.nodes.length, 4);
});

test('T5 add: an exact match wins, so a node stored as " Dog " is found by typing " Dog " or "dog"', () => {
  const d = doc([node(' Dog '), node('Person')]);
  assert.strictEqual(ok(addConnection(d, 'Person', ' Dog ')).info.connection.to, ' Dog ');
  assert.strictEqual(ok(addConnection(d, 'Person', 'dog')).info.connection.to, ' Dog ');
  assert.strictEqual(canSave(ok(addConnection(d, 'Person', 'Dog')).doc), true);
});

test('T5 add: an unknown source, a non-text label or target, and a blank target are refused', () => {
  const d = animals();
  let e = refused(() => addConnection(d, 'Cat', 'Dog'), d, 'node-not-found');
  assert.strictEqual(e.field, 'from');
  assert.strictEqual(e.message, 'There is no node called "Cat". It may have been renamed or deleted.');
  e = refused(() => addConnection(d, 'Dog', 'Person', 5), d, 'wrong-type');
  assert.strictEqual(e.field, 'label');
  e = refused(() => addConnection(d, 'Dog', null), d, 'wrong-type');
  assert.strictEqual(e.field, 'to');
  for (const t of ['', '   ', '\u200B']) {
    e = refused(() => addConnection(d, 'Dog', t, '', { createTarget: true }), d, 'blank-name');
    assert.strictEqual(e.field, 'to');
    assert.strictEqual(e.message, 'Type the name of the node to connect to.');
  }
});

test('T5 add: the order of checks is source, label, target, repeat', () => {
  const d = animals();
  assert.strictEqual(addConnection(d, 'Cat', 5, 5).error.code, 'node-not-found');
  assert.strictEqual(addConnection(d, 'Dog', 5, 5).error.field, 'label');
  assert.strictEqual(addConnection(d, 'Dog', 5, 'x').error.field, 'to');
  assert.strictEqual(addConnection(d, 'Dog', 'Nowhere', 'is a').error.code, 'target-not-found');
});

/* -------------------------------------------------------------- repeats */

test('T5 repeats: add is refused, with and without a label', () => {
  const d = animals();
  let e = refused(() => addConnection(d, 'Dog', 'animal', ' is a '), d, 'repeat-connection');
  assert.strictEqual(e.message, '"Dog" already has a connection to "Animal" labelled "is a"' + REPEAT_TAIL);
  assert.strictEqual(e.field, 'label');
  assert.strictEqual(e.from, 'Dog');
  assert.strictEqual(e.to, 'Animal');
  assert.strictEqual(e.label, 'is a');

  const d2 = deepFreeze(ok(addConnection(d, 'Dog', 'Animal')).doc);
  e = refused(() => addConnection(d2, 'Dog', 'Animal', '  '), d2, 'repeat-connection');
  assert.strictEqual(e.message, '"Dog" already has a connection to "Animal" with no label' + REPEAT_TAIL);
  assert.strictEqual(e.label, '');
});

test('T5 repeats: a label change is refused', () => {
  const d = deepFreeze(ok(addConnection(animals(), 'Person', 'Animal', 'likes')).doc);
  const e = refused(() => setConnectionLabel(d, { from: 'Person', to: 'Animal', label: 'likes' }, ' is a'), d, 'repeat-connection');
  assert.strictEqual(e.message, '"Person" already has a connection to "Animal" labelled "is a"' + REPEAT_TAIL);
  assert.strictEqual(e.field, 'label');
});

test('T5 repeats: a retarget is refused', () => {
  const d = deepFreeze(ok(addConnection(animals(), 'Person', 'Animal', 'owns')).doc);
  const e = refused(() => setConnectionTarget(d, { from: 'Person', to: 'Animal', label: 'owns' }, 'dog'), d, 'repeat-connection');
  assert.strictEqual(e.message, '"Person" already has a connection to "Dog" labelled "owns"' + REPEAT_TAIL);
  assert.strictEqual(e.field, 'to');
  assert.strictEqual(e.to, 'Dog');
});

test('T5 repeats: a reverse is refused, with no field', () => {
  const d = deepFreeze(ok(addConnection(animals(), 'Animal', 'Dog', 'is a')).doc);
  const e = refused(() => reverseConnection(d, { from: 'Animal', to: 'Dog', label: 'is a' }), d, 'repeat-connection');
  assert.strictEqual(e.message, '"Dog" already has a connection to "Animal" labelled "is a"' + REPEAT_TAIL);
  assert.strictEqual(e.field, undefined);
  assert.ok(!('field' in e));
  assert.deepStrictEqual([e.from, e.to, e.label], ['Dog', 'Animal', 'is a']);
});

test('T5 repeats: a different label, or the same label to a different node, is allowed', () => {
  const d = animals();
  ok(addConnection(d, 'Dog', 'Animal', 'Is a'));
  ok(addConnection(d, 'Dog', 'Person', 'is a'));
});

/* ------------------------------------------------------------ self-loops */

test('T5 self-loops: add one, change its label, and reversing it is a no-op', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Person', 'person', 'knows'));
  assert.deepStrictEqual(r.info.connection, { from: 'Person', to: 'Person', label: 'knows' });
  const d2 = deepFreeze(r.doc);
  roundTrips(d2);
  const loop = { from: 'Person', to: 'Person', label: 'knows' };
  const r2 = ok(setConnectionLabel(d2, loop, 'trusts'));
  assert.deepStrictEqual(conns(r2.doc, 'Person')[2], { to: 'Person', label: 'trusts' });
  const r3 = ok(reverseConnection(d2, loop));
  assert.strictEqual(r3.doc, d2);
  assert.deepStrictEqual(r3.info, { changed: false, previous: loop, connection: loop, index: 2 });
});

/* --------------------------------------------------- create while connecting */

test('T5 createTarget: makes the node and the connection in one result', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Dog', '  Cat ', 'chases', { createTarget: true }));
  assert.deepStrictEqual(r.doc.nodes[4], { name: 'Cat', description: '', connections: [] });
  assert.deepStrictEqual(conns(r.doc, 'Dog')[1], { to: 'Cat', label: 'chases' });
  assert.deepStrictEqual(r.info, {
    changed: true, connection: { from: 'Dog', to: 'Cat', label: 'chases' }, index: 1,
    created: 'Cat', settled: 0, message: 'Created "Cat" and connected "Dog" to it.'
  });
  assert.strictEqual(canSave(r.doc), true);
  roundTrips(r.doc);
});

test('T5 createTarget: an unencodable name is refused', () => {
  const d = animals();
  const e = refused(() => addConnection(d, 'Dog', 'Ca\uD800t', '', { createTarget: true }), d, 'unencodable-name');
  assert.strictEqual(e.field, 'to');
});

test('T5 createTarget: against an existing nameKey, it connects without creating', () => {
  const d = animals();
  const r = ok(addConnection(d, 'Person', ' PERSON ', 'knows', { createTarget: true }));
  assert.strictEqual(r.doc.nodes.length, 4);
  assert.strictEqual(r.info.connection.to, 'Person');
  assert.strictEqual(r.info.created, undefined);
  assert.strictEqual(r.info.message, undefined);
});

test('T5 createTarget: settles existing dangling connections to the typed name', () => {
  const d = doc([
    node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] }),
    node('Bird', { connections: [{ to: 'Cat', label: 'fears' }, { to: 'cat', label: '' }] })
  ]);
  const r = ok(addConnection(d, 'Bird', 'Cat', 'sees', { createTarget: true }));
  assert.strictEqual(r.info.settled, 2);
  assert.strictEqual(r.info.message, 'Created "Cat" and connected "Bird" to it.' +
    ' 2 connections that pointed to a missing node now point to "Cat".');
  assert.deepStrictEqual(findMissingTargets(r.doc).map((m) => [m.to, m.canCreate]), [['cat', false]]);
  assert.strictEqual(r.doc.nodes[0], d.nodes[0]);
});

test('T5 createTarget: a dangling repeat of the new connection is refused', () => {
  const d = doc([node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] })]);
  refused(() => addConnection(d, 'Dog', 'Cat', 'chases', { createTarget: true }), d, 'repeat-connection');
});

test('T5 createTarget: with no flag, an unknown name gives target-not-found and the doc is unchanged', () => {
  const d = animals();
  for (const opts of [undefined, {}, { createTarget: false }, { createTarget: 'yes' }, null, 5]) {
    const e = refused(() => addConnection(d, 'Dog', ' Cat ', 'chases', opts), d, 'target-not-found');
    assert.strictEqual(e.message, 'There is no node called "Cat". Choose an existing node, or create a new node called "Cat".');
    assert.strictEqual(e.name, 'Cat');
    assert.strictEqual(e.canCreate, true);
    assert.strictEqual(e.field, 'to');
  }
  const u = refused(() => addConnection(d, 'Dog', 'C\uDC00'), d, 'target-not-found');
  assert.strictEqual(u.canCreate, false);
  assert.strictEqual(u.message, 'There is no node called "C\uDC00". A node can\'t be created with this name' +
    ' because it contains a broken character. Choose an existing node.');
  assert.ok(!u.message.includes('create a new node'));
  const ur = refused(() => setConnectionTarget(d, { from: 'Person', to: 'Dog', label: 'owns' }, ' C\uDC00 '), d, 'target-not-found');
  assert.strictEqual(ur.message, u.message);
  assert.strictEqual(ur.canCreate, false);
});

/* --------------------------------------------------------------- labels */

test('T5 labels: added, changed and cleared, each keeping its place', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  const r1 = ok(setConnectionLabel(d, owns, ' walks '));
  assert.deepStrictEqual(conns(r1.doc, 'Person'), [{ to: 'Animal', label: 'is a' }, { to: 'Dog', label: 'walks' }]);
  assert.deepStrictEqual(r1.info, { changed: true, previous: owns, connection: { from: 'Person', to: 'Dog', label: 'walks' }, index: 1 });
  assert.strictEqual(r1.doc.nodes[3].connections[0], d.nodes[3].connections[0]);

  const isA = { from: 'Person', to: 'Animal', label: 'is a' };
  const r2 = ok(setConnectionLabel(d, isA, '   '));
  assert.deepStrictEqual(conns(r2.doc, 'Person'), [{ to: 'Animal', label: '' }, { to: 'Dog', label: 'owns' }]);
  roundTrips(r2.doc);

  const d3 = deepFreeze(r2.doc);
  const r3 = ok(setConnectionLabel(d3, { from: 'Person', to: 'Animal' }, 'is a kind of'));
  assert.deepStrictEqual(conns(r3.doc, 'Person')[0], { to: 'Animal', label: 'is a kind of' });
});

test('T5 labels: the same label, or one that cleans to it, is a no-op returning the same doc', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  for (const l of ['owns', '  owns\t']) {
    const r = ok(setConnectionLabel(d, owns, l));
    assert.strictEqual(r.doc, d);
    assert.deepStrictEqual(r.info, { changed: false, previous: owns, connection: owns, index: 1 });
  }
  const d2 = deepFreeze(ok(setConnectionLabel(d, owns, '')).doc);
  assert.strictEqual(ok(setConnectionLabel(d2, { from: 'Person', to: 'Dog', label: undefined }, ' ')).doc, d2);
});

test('T5 labels: a non-text label is refused', () => {
  const d = animals();
  const e = refused(() => setConnectionLabel(d, { from: 'Person', to: 'Dog', label: 'owns' }, null), d, 'wrong-type');
  assert.strictEqual(e.field, 'label');
});

/* ------------------------------------------------------------- retarget */

test('T5 retarget: keeps its place and label', () => {
  const d = animals();
  const isA = { from: 'Person', to: 'Animal', label: 'is a' };
  const r = ok(setConnectionTarget(d, isA, 'living THING'));
  assert.deepStrictEqual(conns(r.doc, 'Person'), [{ to: 'Living thing', label: 'is a' }, { to: 'Dog', label: 'owns' }]);
  assert.deepStrictEqual(r.info, {
    changed: true, previous: isA, connection: { from: 'Person', to: 'Living thing', label: 'is a' }, index: 0
  });
  assert.strictEqual(r.doc.nodes[3].connections[1], d.nodes[3].connections[1]);
  roundTrips(r.doc);
});

test('T5 retarget: typing "dog" when the target is already "Dog" is a no-op', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  for (const t of ['dog', 'Dog', ' DOG ']) {
    const r = ok(setConnectionTarget(d, owns, t, { createTarget: true }));
    assert.strictEqual(r.doc, d);
    assert.deepStrictEqual(r.info, { changed: false, previous: owns, connection: owns, index: 1 });
  }
});

test('T5 retarget: can create a node, or refuses an unknown name without the flag', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  const e = refused(() => setConnectionTarget(d, owns, 'Cat'), d, 'target-not-found');
  assert.strictEqual(e.canCreate, true);
  const r = ok(setConnectionTarget(d, owns, ' Cat', { createTarget: true }));
  assert.deepStrictEqual(r.doc.nodes[4], { name: 'Cat', description: '', connections: [] });
  assert.deepStrictEqual(conns(r.doc, 'Person')[1], { to: 'Cat', label: 'owns' });
  assert.strictEqual(r.info.created, 'Cat');
  assert.strictEqual(r.info.settled, 0);
  assert.strictEqual(r.info.message, 'Created "Cat" and connected "Person" to it.');
  roundTrips(r.doc);
});

test('T5 retarget: settles a dangling connection', () => {
  const d = doc([node('Dog', { connections: [{ to: 'Mouse', label: 'chases' }, { to: 'Dog', label: '' }] }), node('Cat')]);
  assert.strictEqual(canSave(d), false);
  const r = ok(setConnectionTarget(d, { from: 'Dog', to: 'Mouse', label: 'chases' }, 'cat'));
  assert.deepStrictEqual(conns(r.doc, 'Dog'), [{ to: 'Cat', label: 'chases' }, { to: 'Dog', label: '' }]);
  assert.strictEqual(canSave(r.doc), true);

  // Creating the dangling name itself settles it, without counting it in `settled`.
  const r2 = ok(setConnectionTarget(d, { from: 'Dog', to: 'Mouse', label: 'chases' }, 'Mouse', { createTarget: true }));
  assert.strictEqual(r2.info.created, 'Mouse');
  assert.strictEqual(r2.info.settled, 0);
  assert.strictEqual(canSave(r2.doc), true);
});

test('T5 retarget: a dangling "cat" to a new "Cat" also settles a sibling pointing to missing "Cat"', () => {
  const d = doc([node('Dog', { connections: [{ to: 'cat', label: 'chases' }, { to: 'Cat', label: 'fears' }] })]);
  const r = ok(setConnectionTarget(d, { from: 'Dog', to: 'cat', label: 'chases' }, 'Cat', { createTarget: true }));
  assert.strictEqual(r.info.created, 'Cat');
  assert.strictEqual(r.info.settled, 1);
  assert.strictEqual(r.info.message, 'Created "Cat" and connected "Dog" to it.' +
    ' 1 connection that pointed to a missing node now points to "Cat".');
  assert.deepStrictEqual(conns(r.doc, 'Dog'), [{ to: 'Cat', label: 'chases' }, { to: 'Cat', label: 'fears' }]);
  assert.deepStrictEqual(findMissingTargets(r.doc), []);
  assert.strictEqual(canSave(r.doc), true);
  roundTrips(r.doc);
});

test('T5 retarget: createTarget with a name that matches an existing node by nameKey links to it', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  const r = ok(setConnectionTarget(d, owns, '  living THING ', { createTarget: true }));
  assert.strictEqual(r.doc.nodes.length, 4);
  assert.deepStrictEqual(conns(r.doc, 'Person')[1], { to: 'Living thing', label: 'owns' });
  assert.strictEqual(r.info.created, undefined);
  assert.strictEqual(r.info.settled, undefined);
  assert.strictEqual(r.info.message, undefined);
});

test('T5 retarget: blank and non-text targets are refused', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  assert.strictEqual(refused(() => setConnectionTarget(d, owns, '  '), d, 'blank-name').field, 'to');
  assert.strictEqual(refused(() => setConnectionTarget(d, owns, 3), d, 'wrong-type').field, 'to');
});

/* -------------------------------------------------------------- reverse */

test('T5 reverse: moves the connection last in the target, keeping its label', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  const r = ok(reverseConnection(d, owns));
  assert.deepStrictEqual(conns(r.doc, 'Person'), [{ to: 'Animal', label: 'is a' }]);
  assert.deepStrictEqual(conns(r.doc, 'Dog'), [{ to: 'Animal', label: 'is a' }, { to: 'Person', label: 'owns' }]);
  assert.deepStrictEqual(r.info, { changed: true, previous: owns, connection: { from: 'Dog', to: 'Person', label: 'owns' }, index: 1 });
  assert.strictEqual(r.doc.nodes[0], d.nodes[0]);
  assert.strictEqual(r.doc.nodes[1], d.nodes[1]);
  assert.strictEqual(r.doc.nodes[3].connections[0], d.nodes[3].connections[0]);
  roundTrips(r.doc);
});

test('T5 reverse: a dangling connection is refused', () => {
  const d = doc([node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] })]);
  const e = refused(() => reverseConnection(d, { from: 'Dog', to: 'Cat', label: 'chases' }), d, 'target-missing');
  assert.strictEqual(e.message, 'This connection can\'t be reversed because there is no node called "Cat".' +
    ' Create the node or remove the connection first.');
});

/* --------------------------------------------------------------- delete */

test('T5 delete: removes only that connection; other objects are shared', () => {
  const d = animals();
  const isA = { from: 'Person', to: 'Animal', label: 'is a' };
  const r = ok(deleteConnection(d, isA));
  assert.deepStrictEqual(conns(r.doc, 'Person'), [{ to: 'Dog', label: 'owns' }]);
  assert.deepStrictEqual(r.info, { changed: true, connection: isA, index: 0 });
  for (const i of [0, 1, 2]) assert.strictEqual(r.doc.nodes[i], d.nodes[i]);
  assert.strictEqual(r.doc.nodes[3].connections[0], d.nodes[3].connections[1]);
  assert.strictEqual(r.doc.nodes[3].name, 'Person');
  roundTrips(r.doc);
  refused(() => deleteConnection(deepFreeze(r.doc), isA), r.doc, 'connection-not-found');
});

test('T5 connection-not-found: bad or stale refs', () => {
  const d = animals();
  const refs = [null, 5, 'Dog', [], {}, { from: 'Dog', to: 'Animal' }, { from: 'Dog', to: 'Animal', label: null },
    { from: 'Dog', to: 'Animal', label: 'Is a' }, { from: 'dog', to: 'Animal', label: 'is a' }, { from: 'Dog', to: 5, label: 'is a' }];
  for (const ref of refs) {
    for (const fn of [() => deleteConnection(d, ref), () => reverseConnection(d, ref),
      () => setConnectionLabel(d, ref, 'x'), () => setConnectionTarget(d, ref, 'Person')]) {
      const e = refused(fn, d, 'connection-not-found');
      assert.strictEqual(e.message, 'That connection no longer exists. It may have been changed or deleted.');
    }
  }
});

/* ------------------------------------------------- connectionLabels/find */

test('T5 connectionLabels: first-seen order, exact dedupe, no blanks', () => {
  assert.deepStrictEqual(connectionLabels(animals()), ['is a', 'owns']);
  const d = doc([
    node('A', { connections: [{ to: 'B', label: 'part of' }, { to: 'A', label: '' }, { to: 'C', label: 'Is a' }] }),
    node('B', { connections: [{ to: 'A', label: 'is a' }, { to: 'C', label: 'part of' }] }),
    node('C', { connections: [{ to: 'A', label: 'Is a' }] })
  ]);
  assert.deepStrictEqual(connectionLabels(d), ['part of', 'Is a', 'is a']);
  assert.deepStrictEqual(connectionLabels(doc([])), []);
});

test('T5 findConnection: works before and after edits; after a rename the old ref gives null', () => {
  const d = animals();
  const owns = { from: 'Person', to: 'Dog', label: 'owns' };
  assert.deepStrictEqual(findConnection(d, owns), { nodeIndex: 3, index: 1 });
  assert.deepStrictEqual(findConnection(d, { from: 'Living thing', to: 'Dog' }), null);
  const r = ok(addConnection(d, 'Person', 'Living thing'));
  assert.deepStrictEqual(findConnection(r.doc, r.info.connection), { nodeIndex: 3, index: 2 });
  assert.deepStrictEqual(findConnection(r.doc, { from: 'Person', to: 'Living thing', label: undefined }), { nodeIndex: 3, index: 2 });
  const r2 = ok(setConnectionLabel(r.doc, owns, 'walks'));
  assert.strictEqual(findConnection(r2.doc, owns), null);
  assert.deepStrictEqual(findConnection(r2.doc, r2.info.connection), { nodeIndex: 3, index: 1 });
  const r3 = ok(renameNode(d, 'Dog', 'Hound'));
  assert.strictEqual(findConnection(r3.doc, owns), null);
  assert.deepStrictEqual(findConnection(r3.doc, { from: 'Person', to: 'Hound', label: 'owns' }), { nodeIndex: 3, index: 1 });
  for (const bad of [null, 1, 'x', {}, { from: 'Person', to: 'Dog', label: 7 }]) assert.strictEqual(findConnection(d, bad), null);
});

/* ------------------------------------------------- AC 7 and createMissingTarget */

test('T5 AC 7 (model half): settle " Cat ", "cat" and "#" with Create node and Remove connection', () => {
  const text = JSON.stringify(asFile([
    node('Dog', { connections: [{ to: ' Cat ', label: 'chases' }, { to: 'cat', label: '' }, { to: '', label: 'x' }] })
  ]));
  assert.ok(text.includes('"#"'));
  const p = parseOntology(text);
  assert.strictEqual(p.ok, true);
  const d = deepFreeze(p.doc);
  assert.strictEqual(canSave(d), false);
  assert.deepStrictEqual(findMissingTargets(d).map((m) => [m.to, m.canCreate]), [[' Cat ', true], ['cat', true], ['', false]]);

  const r1 = ok(createMissingTarget(d, ' Cat '));
  assert.strictEqual(r1.doc.nodes[1].name, ' Cat ');
  assert.deepStrictEqual(r1.info, {
    changed: true, name: ' Cat ', index: 1, settled: 1,
    message: 'Created " Cat ". 1 connection that pointed to a missing node now points to " Cat ".'
  });
  const d1 = deepFreeze(r1.doc);
  assert.deepStrictEqual(findMissingTargets(d1).map((m) => [m.to, m.canCreate]), [['cat', false], ['', false]]);
  const e = refused(() => createMissingTarget(d1, 'cat'), d1, 'cannot-create');
  assert.strictEqual(e.reason, 'duplicate');
  assert.strictEqual(e.otherName, ' Cat ');
  assert.strictEqual(e.message, 'A node called "cat" can\'t be created because there is already a node called " Cat ".' +
    ' Remove the connection, or rename " Cat " to match it exactly.');
  const eb = refused(() => createMissingTarget(d1, ''), d1, 'cannot-create');
  assert.strictEqual(eb.reason, 'blank');
  assert.strictEqual(eb.message, 'A node can\'t be created for this connection because its target name is blank. Remove the connection instead.');

  const r2 = ok(deleteConnection(d1, { from: 'Dog', to: 'cat' }));
  assert.strictEqual(canSave(r2.doc), false);
  const r3 = ok(deleteConnection(deepFreeze(r2.doc), { from: 'Dog', to: '', label: 'x' }));
  assert.strictEqual(canSave(r3.doc), true);
  assert.deepStrictEqual(r3.doc.nodes[0].connections, [{ to: ' Cat ', label: 'chases' }]);
  roundTrips(r3.doc);
});

test('T5 createMissingTarget: not-missing and unencodable', () => {
  const d = doc([node('Dog', { connections: [{ to: 'Dog', label: '' }] })]);
  for (const name of ['Dog', 'Cat', 'dog', null, 5]) {
    const e = refused(() => createMissingTarget(d, name), d, 'not-missing');
    if (typeof name === 'string') {
      assert.strictEqual(e.message, 'Nothing needs settling for "' + name + '": no connection points to a missing node with that name.');
    } else {
      assert.strictEqual(e.message, 'The name of the missing node must be text.');
    }
  }
  const u = doc([node('Dog', { connections: [{ to: 'C\uD800', label: '' }] })]);
  const e = refused(() => createMissingTarget(u, 'C\uD800'), u, 'cannot-create');
  assert.strictEqual(e.reason, 'unencodable');
  assert.strictEqual(e.message, 'A node can\'t be created for this connection because its target name contains a broken character. Remove the connection instead.');
});

test('T5 createMissingTarget: settles every connection to the exact name, and none to near misses', () => {
  const d = doc([
    node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] }),
    node('Bird', { connections: [{ to: 'Cat', label: '' }, { to: 'Cat ', label: '' }] })
  ]);
  const r = ok(createMissingTarget(d, 'Cat'));
  assert.strictEqual(r.info.settled, 2);
  assert.strictEqual(r.info.index, 2);
  assert.strictEqual(r.info.message, 'Created "Cat". 2 connections that pointed to a missing node now point to "Cat".');
  for (let i = 0; i < 2; i++) assert.strictEqual(r.doc.nodes[i], d.nodes[i]);
  assert.deepStrictEqual(findMissingTargets(r.doc).map((m) => [m.to, m.canCreate]), [['Cat ', false]]);
});

/* -------------------------------------------- canCreate agreement */

function assertAgreement(d) {
  for (const m of findMissingTargets(d)) {
    const r = createMissingTarget(d, m.to);
    assert.strictEqual(r.ok, m.canCreate, JSON.stringify(m.to) + ': ' + (r.ok ? 'ok' : r.error.message));
    if (!r.ok) assert.strictEqual(r.error.code, 'cannot-create');
  }
}

test('T5 canCreate agreement: edge cases', () => {
  const edge = [
    doc([node('Dog', { connections: [{ to: '', label: '' }, { to: ' ', label: '' }, { to: '\u200B', label: '' }] })]),
    doc([node('Dog', { connections: [{ to: 'Cat', label: '' }, { to: 'cat', label: '' }, { to: ' Cat ', label: '' }] })]),
    doc([node('Cat'), node('Dog', { connections: [{ to: 'cat', label: '' }, { to: ' Cat ', label: '' }, { to: 'CAT', label: '' }] })]),
    doc([node('Dog', { connections: [{ to: 'Ca\uD800t', label: '' }, { to: '\uDC00', label: '' }] })]),
    doc([node('Stra\u00DFe'), node('Dog', { connections: [{ to: 'STRASSE', label: '' }, { to: 'Cafe\u0301', label: '' }] }), node('Caf\u00E9')])
  ];
  for (const d of edge) assertAgreement(d);
  // From file text: "#" and "#%20" decode to blank names.
  const p = parseOntology(JSON.stringify({ '@context': CONTEXT, nodes: [
    { '@id': '#Dog', name: 'Dog', description: '', connections: [{ to: '#' }, { to: '#%20' }, { to: '#%20Cat%20' }, { to: '#cat' }] }
  ] }));
  assert.strictEqual(p.ok, true);
  assertAgreement(deepFreeze(p.doc));
});

// Seeded random docs with dangling connections added to near-miss names.
function danglingDocs() {
  let seed = 98765;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const extras = ['', ' ', 'Cat', 'cat', ' Cat ', 'CAT', 'x\uD800', '\u200B', 'Stra\u00DFe', 'STRASSE'];
  return randomDocs().map((d) => {
    const names = d.nodes.map((n) => n.name);
    const pool = extras.concat(names.map((n) => n.toUpperCase()), names.map((n) => ' ' + n));
    return deepFreeze({
      nodes: d.nodes.map((n) => {
        const cs = n.connections.slice();
        const k = Math.floor(rnd() * 3);
        for (let i = 0; i < k; i++) {
          const to = pool[Math.floor(rnd() * pool.length)];
          const label = rnd() < 0.5 ? '' : 'l' + Math.floor(rnd() * 2);
          if (!cs.some((c) => c.to === to && c.label === label)) cs.push({ to, label });
        }
        return { name: n.name, description: n.description, connections: cs };
      })
    });
  });
}

test('T5 canCreate agreement: randomised docs', () => {
  let checked = 0;
  for (const d of danglingDocs()) {
    assertAgreement(d);
    checked += findMissingTargets(d).length;
  }
  assert.ok(checked > 100, 'checked ' + checked);
});

/* ------------------------------------------------------- never throws */

test('T5 never throws: every function with odd arguments', () => {
  const d = animals();
  const thrower = { toString() { throw new Error('boom'); } };
  const values = [undefined, null, 0, 42, NaN, true, '', ' ', 'Dog', 'dog', 'Cat', '\uD800', 'a\uDC00', {}, [], thrower,
    Symbol('s'), { from: 'Dog' }, { from: 'Dog', to: 'Animal' }, { from: 'Dog', to: 'Animal', label: 'is a' },
    { from: 'Person', to: 'Person', label: undefined }, { from: null, to: null, label: null }, { createTarget: true }];
  const fns = [
    (a, b, c) => addConnection(d, a, b, c),
    (a, b, c) => addConnection(d, 'Dog', a, b, c),
    (a, b, c) => addConnection(d, 'Dog', 'Cat', a, b),
    (a, b) => setConnectionLabel(d, a, b),
    (a, b, c) => setConnectionTarget(d, a, b, c),
    (a, b) => setConnectionTarget(d, { from: 'Dog', to: 'Animal', label: 'is a' }, a, b),
    (a) => reverseConnection(d, a),
    (a) => deleteConnection(d, a),
    (a) => createMissingTarget(d, a)
  ];
  for (const a of values) {
    const f = findConnection(d, a);
    assert.ok(f === null || (typeof f.nodeIndex === 'number' && typeof f.index === 'number'));
  }
  for (const fn of fns) {
    for (const a of values) {
      for (const b of values) {
        const r = fn(a, b, { createTarget: true });
        assert.strictEqual(typeof r.ok, 'boolean');
        if (!r.ok) assert.strictEqual(typeof r.error.message, 'string');
        fn(a, b);
      }
    }
  }
  assert.deepStrictEqual(connectionLabels(d), ['is a', 'owns']);
});

/* --------------------------------------------- immutability and invariant */

function missingCount(d) {
  return findMissingTargets(d).length;
}

test('T5 invariant: over seeded random edits, missing targets never go up, and a saveable doc round-trips', () => {
  let seed = 4242;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const typed = ['Cat', 'cat', ' Cat ', '', '  ', 'x\uD800', 'NEW', 'new one', 'Stra\u00DFe', 'STRASSE'];
  const labels = ['', ' ', 'is a', 'Is a', ' owns ', 'l0', 'l1'];
  let saved = 0;
  let edits = 0;
  for (const start of danglingDocs()) {
    let d = start;
    for (let step = 0; step < 15; step++) {
      const all = [];
      d.nodes.forEach((n) => n.connections.forEach((c) => all.push({ from: n.name, to: c.to, label: c.label })));
      const nodeNames = d.nodes.map((n) => n.name);
      const target = () => (rnd() < 0.5 && nodeNames.length ? (rnd() < 0.5 ? pick(nodeNames) : pick(nodeNames).toLowerCase()) : pick(typed));
      const ref = () => (all.length && rnd() < 0.9 ? pick(all) : { from: 'zz', to: 'zz' });
      const opts = { createTarget: rnd() < 0.5 };
      const missing = findMissingTargets(d);
      let r;
      switch (Math.floor(rnd() * 7)) {
        case 0: r = addConnection(d, nodeNames.length ? pick(nodeNames) : 'zz', target(), pick(labels), opts); break;
        case 1: r = setConnectionLabel(d, ref(), pick(labels)); break;
        case 2: r = setConnectionTarget(d, ref(), target(), opts); break;
        case 3: r = reverseConnection(d, ref()); break;
        case 4: r = deleteConnection(d, ref()); break;
        case 5: r = createMissingTarget(d, missing.length ? pick(missing).to : 'zz'); break;
        default: r = addNode(d, pick(typed)); break;
      }
      assert.strictEqual(typeof r.ok, 'boolean');
      const before = missingCount(d);
      if (r.ok) {
        if (!r.info.changed) assert.strictEqual(r.doc, d);
        // No repeats appear in any list.
        for (const n of r.doc.nodes) {
          const keys = n.connections.map((c) => JSON.stringify([c.to, c.label]));
          assert.strictEqual(new Set(keys).size, keys.length);
        }
        assert.ok(missingCount(r.doc) <= before, 'missing went up');
        if (r.doc !== d) edits++;
        d = deepFreeze(r.doc);
      }
      if (canSave(d)) {
        roundTrips(d);
        saved++;
      }
    }
  }
  assert.ok(edits > 500, 'edits ' + edits);
  assert.ok(saved > 100, 'saved ' + saved);
});

test('T5 immutability: edits on deep-frozen random docs share untouched nodes and connections', () => {
  for (const start of danglingDocs()) {
    const d = start;
    d.nodes.forEach((n, i) => {
      n.connections.forEach((c, j) => {
        const ref = { from: n.name, to: c.to, label: c.label };
        for (const r of [deleteConnection(d, ref), setConnectionLabel(d, ref, c.label + 'z')]) {
          if (!r.ok) continue;
          for (let k = 0; k < d.nodes.length; k++) {
            if (k !== i) assert.strictEqual(r.doc.nodes[k], d.nodes[k]);
          }
          const kept = r.doc.nodes[i].connections;
          n.connections.forEach((other, m) => { if (m !== j) assert.ok(kept.includes(other)); });
        }
      });
    });
  }
});

'use strict';

// Task 5 (tester's independent tests): model edit rules for connections.
// Written from SPEC.md (simple-ontology-specification.md): "Connection rules",
// Editing rows "Add a connection", "Create while connecting", "Edit a
// connection", "Delete a connection", Checks row "A connection to a node that
// does not exist", the name rule, and AC 7 (model half). Every input doc is
// deep-frozen, so any write to it throws in strict mode.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'model.js'));
const { CONTEXT } = require('./helpers.js');

/* ---------------------------------------------------------------- helpers */

function freeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) freeze(v[k]);
  }
  return v;
}

function N(name, connections = [], description = '') {
  return { name, description, connections: connections.map(([to, label = '']) => ({ to, label })) };
}

function D(...nodes) { return freeze({ nodes }); }

function animals() {
  const r = M.parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'));
  assert.equal(r.ok, true);
  return freeze(r.doc);
}

function ok(r) {
  assert.equal(r.ok, true, r.ok ? '' : JSON.stringify(r.error));
  return r;
}

// A refusal: right code, a text message, and the input unchanged.
function no(r, d, code, before) {
  assert.equal(r.ok, false, 'expected a refusal, got ok');
  assert.equal(r.error.code, code, r.error.message);
  assert.equal(typeof r.error.message, 'string');
  assert.ok(r.error.message.length > 0);
  if (before !== undefined) assert.equal(JSON.stringify(d), before);
  return r.error;
}

function conns(d, name) {
  return d.nodes.find((n) => n.name === name).connections;
}

function pairs(d, name) {
  return conns(d, name).map((c) => [c.to, c.label]);
}

function missing(d) {
  return M.findMissingTargets(d).map((m) => [m.nodeName, m.to, m.label, m.canCreate]);
}

// Save, then open again: no warnings, nothing changed, same doc.
function roundTrip(d) {
  const text = M.serializeOntology(d);
  const r = M.parseOntology(text);
  assert.equal(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.changed, false);
  assert.deepEqual(r.doc, JSON.parse(JSON.stringify(d)));
  assert.equal(M.serializeOntology(r.doc), text);
  return text;
}

function noRepeats(d) {
  for (const n of d.nodes) {
    const seen = new Set();
    for (const c of n.connections) {
      const k = JSON.stringify([c.to, c.label]);
      assert.ok(!seen.has(k), 'exact repeat in ' + JSON.stringify(n.name) + ': ' + k);
      seen.add(k);
    }
  }
}

function fromFile(nodes) {
  const text = JSON.stringify({ '@context': CONTEXT, nodes });
  const r = M.parseOntology(text);
  assert.equal(r.ok, true, r.ok ? '' : r.error.message);
  return r;
}

/* ------------------------------------------------- Add a connection */

test('T5x add: animals file, Dog "chases" Person goes last, others shared, round trips', () => {
  const d = animals();
  const before = JSON.stringify(d);
  const r = ok(M.addConnection(d, 'Dog', 'Person', 'chases'));
  assert.equal(JSON.stringify(d), before);
  assert.notEqual(r.doc, d);
  assert.deepEqual(pairs(r.doc, 'Dog'), [['Animal', 'is a'], ['Person', 'chases']]);
  assert.equal(r.info.changed, true);
  assert.deepEqual(r.info.connection, { from: 'Dog', to: 'Person', label: 'chases' });
  assert.equal(r.info.index, 1);
  assert.equal(r.info.created, undefined);
  // Unchanged nodes and connection objects are shared.
  for (const name of ['Living thing', 'Animal', 'Person']) {
    const i = d.nodes.findIndex((n) => n.name === name);
    assert.equal(r.doc.nodes[i], d.nodes[i]);
  }
  assert.equal(conns(r.doc, 'Dog')[0], conns(d, 'Dog')[0]);
  assert.equal(r.doc.nodes.length, 4);
  const text = roundTrip(r.doc);
  assert.ok(text.includes('        { "to": "#Animal", "label": "is a" },\n        { "to": "#Person", "label": "chases" }\n'));
});

test('T5x add: no label, undefined label, "" and spaces-only all store no label and save without "label"', () => {
  for (const label of [undefined, '', '   ', '\t \n']) {
    const d = D(N('A'), N('B'));
    const r = ok(label === undefined ? M.addConnection(d, 'A', 'B') : M.addConnection(d, 'A', 'B', label));
    assert.deepEqual(conns(r.doc, 'A'), [{ to: 'B', label: '' }]);
    const text = roundTrip(r.doc);
    assert.ok(text.includes('"connections": [{ "to": "#B" }]'), text);
  }
});

test('T5x add: label spaces at the ends are removed, inner spaces kept', () => {
  const d = D(N('A'), N('B'));
  const r = ok(M.addConnection(d, 'A', 'B', '  part   of  '));
  assert.deepEqual(conns(r.doc, 'A'), [{ to: 'B', label: 'part   of' }]);
  assert.equal(r.info.connection.label, 'part   of');
});

test('T5x add: several connections between the same two nodes with different labels; exact repeat refused', () => {
  let d = D(N('A'), N('B'));
  d = freeze(ok(M.addConnection(d, 'A', 'B', 'x')).doc);
  d = freeze(ok(M.addConnection(d, 'A', 'B', 'X')).doc); // labels compared exactly
  d = freeze(ok(M.addConnection(d, 'A', 'B')).doc);
  const before = JSON.stringify(d);
  const e1 = no(M.addConnection(d, 'A', 'B', 'x'), d, 'repeat-connection', before);
  assert.equal(e1.field, 'label');
  const e2 = no(M.addConnection(d, 'A', 'B', '  x  '), d, 'repeat-connection', before);
  assert.equal(e2.label, 'x');
  no(M.addConnection(d, 'A', 'B', ''), d, 'repeat-connection', before);
  no(M.addConnection(d, 'A', 'b', ' '), d, 'repeat-connection', before); // loose target + blank label
  // Same label the other way is not a repeat (different source).
  ok(M.addConnection(d, 'B', 'A', 'x'));
  noRepeats(d);
});

test('T5x add: self-loops and loops allowed (Person "knows" Person, A->B->A)', () => {
  const d = animals();
  const r = ok(M.addConnection(d, 'Person', 'Person', 'knows'));
  assert.deepEqual(conns(r.doc, 'Person').at(-1), { to: 'Person', label: 'knows' });
  const r2 = ok(M.addConnection(freeze(r.doc), 'Person', 'person', ''));
  assert.deepEqual(conns(r2.doc, 'Person').at(-1), { to: 'Person', label: '' });
  no(M.addConnection(freeze(r2.doc), 'Person', 'Person', 'knows'), r2.doc, 'repeat-connection');
  const r3 = ok(M.addConnection(d, 'Living thing', 'Dog', 'includes'));
  assert.equal(M.canSave(r3.doc), true);
  roundTrip(r2.doc);
  roundTrip(r3.doc);
});

test('T5x add: check order is source, label, target, repeat', () => {
  const d = D(N('A', [['B', 'x']]), N('B'));
  const before = JSON.stringify(d);
  // bad source beats everything
  let e = no(M.addConnection(d, 'Nope', '', 5), d, 'node-not-found', before);
  assert.equal(e.field, 'from');
  // source is matched exactly, not loosely
  e = no(M.addConnection(d, 'a', 'B', 'y'), d, 'node-not-found', before);
  assert.equal(e.field, 'from');
  // bad label beats bad target
  e = no(M.addConnection(d, 'A', '', 5), d, 'wrong-type', before);
  assert.equal(e.field, 'label');
  e = no(M.addConnection(d, 'A', 'B', null), d, 'wrong-type', before);
  assert.equal(e.field, 'label');
  // bad target beats repeat
  e = no(M.addConnection(d, 'A', '   ', 'x'), d, 'blank-name', before);
  assert.equal(e.field, 'to');
  e = no(M.addConnection(d, 'A', 7, 'x'), d, 'wrong-type', before);
  assert.equal(e.field, 'to');
  e = no(M.addConnection(d, 'A', 'Zed', 'x'), d, 'target-not-found', before);
  assert.equal(e.field, 'to');
  e = no(M.addConnection(d, 'A', 'B', 'x'), d, 'repeat-connection', before);
  assert.equal(e.field, 'label');
});

test('T5x add: blank targets include invisible-only text', () => {
  const d = D(N('A'));
  for (const t of ['', '   ', '\u200B', '\u00AD', ' \u200B\u2060 ', '\uFEFF', '\u200D']) {
    for (const createTarget of [false, true]) {
      const e = no(M.addConnection(d, 'A', t, '', { createTarget }), d, 'blank-name', JSON.stringify(d));
      assert.equal(e.field, 'to', JSON.stringify(t));
    }
  }
});

/* -------------------------------------------- loose target matching */

test('T5x match: case, spaces, NFC, invisible characters and full case folding find the one existing node', () => {
  const d = D(N('A'), N('Dog'), N('Stra\u00DFe'), N('Caf\u00E9'), N('MASSE'), N('\u03A3\u03BF\u03C6\u03AF\u03B1'));
  const cases = [
    ['dog', 'Dog'], ['DOG', 'Dog'], ['  dog  ', 'Dog'], ['D\u200Bog', 'Dog'], ['Do\u00ADg', 'Dog'],
    ['\u2060Dog\uFEFF', 'Dog'], ['STRASSE', 'Stra\u00DFe'], ['strasse', 'Stra\u00DFe'], ['STRA\u1E9EE', 'Stra\u00DFe'],
    ['Cafe\u0301', 'Caf\u00E9'], ['CAFE\u0301', 'Caf\u00E9'], ['ma\u00DFe', 'MASSE'],
    ['\u03C3\u03BF\u03C6\u03AF\u03B1', '\u03A3\u03BF\u03C6\u03AF\u03B1']
  ];
  for (const [typed, stored] of cases) {
    for (const createTarget of [false, true]) {
      const r = ok(M.addConnection(d, 'A', typed, '', { createTarget }));
      assert.equal(r.doc.nodes.length, d.nodes.length, 'no node created for ' + JSON.stringify(typed));
      assert.deepEqual(conns(r.doc, 'A'), [{ to: stored, label: '' }], JSON.stringify(typed));
      assert.equal(r.info.connection.to, stored);
      assert.equal(M.canSave(r.doc), true);
      roundTrip(r.doc);
    }
  }
});

test('T5x match: kept joiners and variation selectors do not loosely match (Dog\\u200D is not Dog)', () => {
  const d = D(N('A'), N('Dog'));
  const e = no(M.addConnection(d, 'A', 'Dog\u200D'), d, 'target-not-found', JSON.stringify(d));
  assert.equal(e.name, 'Dog\u200D');
  assert.equal(e.canCreate, true);
  const r = ok(M.addConnection(d, 'A', 'Dog\u200D', '', { createTarget: true }));
  assert.equal(r.doc.nodes.at(-1).name, 'Dog\u200D');
  roundTrip(r.doc);
});

test('T5x match: an exact stored name with spaces wins; a stored " Dog " is still reached by "dog"', () => {
  const p = fromFile([
    { '@id': '#A', name: 'A', description: '', connections: [] },
    { '@id': '#%20Dog%20', name: ' Dog ', description: '', connections: [] }
  ]);
  assert.deepEqual(p.warnings, []);
  const d = freeze(p.doc);
  for (const typed of [' Dog ', 'Dog', 'dog', '  DOG']) {
    const r = ok(M.addConnection(d, 'A', typed));
    assert.deepEqual(conns(r.doc, 'A'), [{ to: ' Dog ', label: '' }], JSON.stringify(typed));
    roundTrip(r.doc);
  }
});

test('T5x match: an ambiguous loose match cannot arise from a valid doc (file and addNode refuse it)', () => {
  // The user decision is "loose match only when there is exactly one match".
  // Two nodes with the same nameKey are refused on open and on add, so a
  // typed name can never loosely match two nodes in a valid doc.
  const r = M.parseOntology(JSON.stringify({ '@context': CONTEXT, nodes: [
    { '@id': '#Dog', name: 'Dog', description: '', connections: [] },
    { '@id': '#DOG', name: 'DOG', description: '', connections: [] }
  ] }));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'duplicate-name');
  const d = D(N('Dog'));
  for (const n of ['dog', ' DOG ', 'D\u200Bog', 'do\u00ADg']) assert.equal(M.addNode(d, n).ok, false);
  // Kept joiners make visually similar but distinct keys: each resolves to itself only.
  const d2 = D(N('A'), N('Dog'), N('Dog\u200D'));
  assert.equal(conns(ok(M.addConnection(d2, 'A', 'dog')).doc, 'A')[0].to, 'Dog');
  assert.equal(conns(ok(M.addConnection(d2, 'A', 'dog\u200D')).doc, 'A')[0].to, 'Dog\u200D');
});

/* -------------------------------------------- Create while connecting */

test('T5x create: new target and connection in one step; node goes last; name trimmed but otherwise exact', () => {
  const d = animals();
  const before = JSON.stringify(d);
  const r = ok(M.addConnection(d, 'Dog', '  Cat  ', 'chases', { createTarget: true }));
  assert.equal(JSON.stringify(d), before);
  assert.equal(r.doc.nodes.length, 5);
  assert.deepEqual(r.doc.nodes[4], { name: 'Cat', description: '', connections: [] });
  assert.deepEqual(pairs(r.doc, 'Dog'), [['Animal', 'is a'], ['Cat', 'chases']]);
  assert.equal(r.info.created, 'Cat');
  assert.equal(r.info.settled, 0);
  assert.equal(typeof r.info.message, 'string');
  assert.equal(M.canSave(r.doc), true);
  roundTrip(r.doc);
});

test('T5x create: self-reference while creating is impossible; source unknown is refused before creating', () => {
  const d = D(N('A'));
  const before = JSON.stringify(d);
  no(M.addConnection(d, 'B', 'B', '', { createTarget: true }), d, 'node-not-found', before);
});

test('T5x create: <script>, very long and odd names are created as typed and round trip', () => {
  const long = 'Long'.repeat(2500); // 10,000 characters
  for (const name of ['<script>alert(1)</script>', long, '__proto__', 'constructor', 'a/b?c#d%20', '\u{1F415} dog', 'x"y\\z']) {
    const d = D(N('A'));
    const r = ok(M.addConnection(d, 'A', name, '<b>rel</b>', { createTarget: true }));
    assert.equal(r.doc.nodes[1].name, name);
    assert.deepEqual(conns(r.doc, 'A'), [{ to: name, label: '<b>rel</b>' }]);
    roundTrip(r.doc);
  }
  // Messages about a long name stay short but the error keeps the full name.
  const d = D(N('A'));
  const e = no(M.addConnection(d, 'A', long), d, 'target-not-found');
  assert.equal(e.name, long);
  assert.ok(e.message.length < 300, 'message length ' + e.message.length);
});

test('T5x create: unencodable target refused with field "to"; target-not-found says canCreate false', () => {
  const d = D(N('A'));
  const before = JSON.stringify(d);
  for (const t of ['C\uD800', '\uDC00x', 'a\uD83D']) {
    const e = no(M.addConnection(d, 'A', t), d, 'target-not-found', before);
    assert.equal(e.canCreate, false);
    const e2 = no(M.addConnection(d, 'A', t, '', { createTarget: true }), d, 'unencodable-name', before);
    assert.equal(e2.field, 'to');
  }
});

test('T5x create: target-not-found canCreate agrees with what createTarget does', () => {
  const d = D(N('A', [['ghost']]), N('B'));
  for (const t of ['Cat', ' Cat ', 'x\uD800', '<script>', 'ghost', 'GHOST']) {
    const r1 = M.addConnection(d, 'A', t, 'l');
    assert.equal(r1.ok, false);
    const r2 = M.addConnection(d, 'A', t, 'l', { createTarget: true });
    assert.equal(r2.ok, r1.error.canCreate, JSON.stringify(t));
  }
});

test('T5x create: createTarget must be exactly true', () => {
  const d = D(N('A'));
  for (const opt of [undefined, null, {}, { createTarget: 1 }, { createTarget: 'yes' }, true]) {
    no(M.addConnection(d, 'A', 'Cat', '', opt), d, 'target-not-found');
  }
});

test('T5x create: creating a name with dangling connections settles them, and missing targets never increase', () => {
  const d = D(N('A', [['Cat', 'x'], ['cat', 'y']]), N('B', [['Cat']]));
  assert.deepEqual(missing(d), [['A', 'Cat', 'x', true], ['A', 'cat', 'y', true], ['B', 'Cat', '', true]]);
  const r = ok(M.addConnection(d, 'B', 'Cat', 'z', { createTarget: true }));
  assert.equal(r.info.created, 'Cat');
  assert.equal(r.info.settled, 2);
  assert.match(r.info.message, /2 connections/);
  assert.deepEqual(missing(r.doc), [['A', 'cat', 'y', false]]);
  // Typed "Cat" when a dangling "Cat" with that exact label is already on the source: refused as a repeat.
  const e = no(M.addConnection(d, 'A', 'Cat', 'x', { createTarget: true }), d, 'repeat-connection');
  assert.equal(e.field, 'label');
});

/* --------------------------------------------------- Edit a connection */

test('T5x label: add, change and clear keep the connection\'s place', () => {
  const d = D(N('A', [['B', 'one'], ['B'], ['C', 'three']]), N('B'), N('C'));
  let r = ok(M.setConnectionLabel(d, { from: 'A', to: 'B', label: '' }, '  two '));
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'one'], ['B', 'two'], ['C', 'three']]);
  assert.equal(r.info.index, 1);
  assert.deepEqual(r.info.previous, { from: 'A', to: 'B', label: '' });
  assert.deepEqual(r.info.connection, { from: 'A', to: 'B', label: 'two' });
  assert.equal(conns(r.doc, 'A')[0], conns(d, 'A')[0]);
  assert.equal(conns(r.doc, 'A')[2], conns(d, 'A')[2]);
  assert.equal(r.doc.nodes[1], d.nodes[1]);
  r = ok(M.setConnectionLabel(d, { from: 'A', to: 'B', label: 'one' }, 'uno'));
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'uno'], ['B', ''], ['C', 'three']]);
  r = ok(M.setConnectionLabel(d, { from: 'A', to: 'C', label: 'three' }, '   '));
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'one'], ['B', ''], ['C', '']]);
  roundTrip(r.doc);
});

test('T5x label: no-ops return the same doc object and changed false', () => {
  const d = D(N('A', [['B', 'x'], ['B']]), N('B'));
  for (const [ref, label] of [
    [{ from: 'A', to: 'B', label: 'x' }, 'x'],
    [{ from: 'A', to: 'B', label: 'x' }, '  x\t'],
    [{ from: 'A', to: 'B' }, ''],
    [{ from: 'A', to: 'B', label: '' }, '    ']
  ]) {
    const r = ok(M.setConnectionLabel(d, ref, label));
    assert.equal(r.doc, d);
    assert.equal(r.info.changed, false);
  }
});

test('T5x label: change to a label that makes an exact repeat is refused; case differences are allowed', () => {
  const d = D(N('A', [['B', 'x'], ['B', 'y'], ['B']]), N('B'));
  const before = JSON.stringify(d);
  let e = no(M.setConnectionLabel(d, { from: 'A', to: 'B', label: 'y' }, 'x'), d, 'repeat-connection', before);
  assert.equal(e.field, 'label');
  e = no(M.setConnectionLabel(d, { from: 'A', to: 'B', label: 'x' }, '  '), d, 'repeat-connection', before);
  assert.equal(e.field, 'label');
  ok(M.setConnectionLabel(d, { from: 'A', to: 'B', label: 'y' }, 'X'));
});

test('T5x label: label on a self-loop and on a dangling connection', () => {
  const d = D(N('A', [['A', 'self'], ['Ghost', 'g']]));
  const r = ok(M.setConnectionLabel(d, { from: 'A', to: 'A', label: 'self' }, 'knows'));
  assert.deepEqual(pairs(r.doc, 'A'), [['A', 'knows'], ['Ghost', 'g']]);
  const r2 = ok(M.setConnectionLabel(d, { from: 'A', to: 'Ghost', label: 'g' }, 'h'));
  assert.deepEqual(missing(r2.doc), [['A', 'Ghost', 'h', true]]);
});

test('T5x target: change keeps place and label; loose match stores exact name', () => {
  const d = animals();
  const ref = { from: 'Person', to: 'Animal', label: 'is a' };
  const r = ok(M.setConnectionTarget(d, ref, ' living THING '));
  assert.deepEqual(pairs(r.doc, 'Person'), [['Living thing', 'is a'], ['Dog', 'owns']]);
  assert.equal(r.info.index, 0);
  assert.deepEqual(r.info.connection, { from: 'Person', to: 'Living thing', label: 'is a' });
  assert.equal(conns(r.doc, 'Person')[1], conns(d, 'Person')[1]);
  roundTrip(r.doc);
});

test('T5x target: same resolved target is a no-op returning the same doc, even with createTarget', () => {
  const d = animals();
  for (const t of ['Animal', 'animal', '  ANIMAL ', 'Ani\u200Bmal']) {
    for (const createTarget of [false, true]) {
      const r = ok(M.setConnectionTarget(d, { from: 'Dog', to: 'Animal', label: 'is a' }, t, { createTarget }));
      assert.equal(r.doc, d, JSON.stringify(t));
      assert.equal(r.info.changed, false);
    }
  }
});

test('T5x target: retarget making an exact repeat is refused with field "to"', () => {
  const d = D(N('A', [['B', 'x'], ['C', 'x'], ['C']]), N('B'), N('C'));
  const before = JSON.stringify(d);
  let e = no(M.setConnectionTarget(d, { from: 'A', to: 'B', label: 'x' }, 'c'), d, 'repeat-connection', before);
  assert.equal(e.field, 'to');
  assert.equal(e.to, 'C');
  // Retargeting a connection to its own target is a no-op, not a repeat.
  assert.equal(ok(M.setConnectionTarget(d, { from: 'A', to: 'C' }, 'C')).doc, d);
  // Moving the unlabelled C connection to B is fine (B has only "x").
  const r = ok(M.setConnectionTarget(d, { from: 'A', to: 'C' }, 'B'));
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'x'], ['C', 'x'], ['B', '']]);
});

test('T5x target: unknown target without flag gives target-not-found; with flag creates last and keeps place', () => {
  const d = D(N('A', [['B', 'x'], ['B', 'y']]), N('B'));
  const before = JSON.stringify(d);
  const e = no(M.setConnectionTarget(d, { from: 'A', to: 'B', label: 'x' }, ' Cat '), d, 'target-not-found', before);
  assert.equal(e.name, 'Cat');
  assert.equal(e.canCreate, true);
  assert.equal(e.field, 'to');
  const r = ok(M.setConnectionTarget(d, { from: 'A', to: 'B', label: 'x' }, ' Cat ', { createTarget: true }));
  assert.deepEqual(r.doc.nodes.map((n) => n.name), ['A', 'B', 'Cat']);
  assert.deepEqual(pairs(r.doc, 'A'), [['Cat', 'x'], ['B', 'y']]);
  assert.equal(r.info.created, 'Cat');
  assert.equal(r.info.index, 0);
  roundTrip(r.doc);
  const e2 = no(M.setConnectionTarget(d, { from: 'A', to: 'B', label: 'x' }, '\uD800', { createTarget: true }), d, 'unencodable-name', before);
  assert.equal(e2.field, 'to');
  const e3 = no(M.setConnectionTarget(d, { from: 'A', to: 'B', label: 'x' }, ' \u200B ', { createTarget: true }), d, 'blank-name', before);
  assert.equal(e3.field, 'to');
});

test('T5x target: retarget a dangling connection settles it (to existing, loosely, or created)', () => {
  const d = D(N('A', [['dog', 'x'], ['Ghost', 'y']]), N('Dog'));
  assert.deepEqual(missing(d), [['A', 'dog', 'x', false], ['A', 'Ghost', 'y', true]]);
  // "dog" is dangling (no exact match); typing "dog" resolves loosely to "Dog".
  const r = ok(M.setConnectionTarget(d, { from: 'A', to: 'dog', label: 'x' }, 'dog'));
  assert.equal(r.info.changed, true);
  assert.deepEqual(pairs(r.doc, 'A'), [['Dog', 'x'], ['Ghost', 'y']]);
  // Retarget "Ghost" to "Ghost" with create: creates it; the connection stays in place.
  const r2 = ok(M.setConnectionTarget(freeze(r.doc), { from: 'A', to: 'Ghost', label: 'y' }, 'Ghost', { createTarget: true }));
  assert.equal(r2.info.created, 'Ghost');
  assert.equal(r2.info.settled, 0);
  assert.deepEqual(pairs(r2.doc, 'A'), [['Dog', 'x'], ['Ghost', 'y']]);
  assert.equal(M.canSave(r2.doc), true);
  roundTrip(r2.doc);
  // Without the flag, "Ghost" to "Ghost" is not a silent no-op that leaves it dangling.
  const r3 = M.setConnectionTarget(d, { from: 'A', to: 'Ghost', label: 'y' }, 'Ghost');
  assert.equal(r3.ok, false);
  assert.equal(r3.error.code, 'target-not-found');
});

test('T5x reverse: goes last in the new source, keeps label, old place removed', () => {
  const d = animals();
  const r = ok(M.reverseConnection(d, { from: 'Person', to: 'Animal', label: 'is a' }));
  assert.deepEqual(pairs(r.doc, 'Person'), [['Dog', 'owns']]);
  assert.deepEqual(pairs(r.doc, 'Animal'), [['Living thing', 'is a'], ['Person', 'is a']]);
  assert.deepEqual(r.info.connection, { from: 'Animal', to: 'Person', label: 'is a' });
  assert.equal(r.info.index, 1);
  assert.equal(r.info.changed, true);
  const li = d.nodes.findIndex((n) => n.name === 'Living thing');
  assert.equal(r.doc.nodes[li], d.nodes[li]);
  assert.equal(conns(r.doc, 'Person')[0], conns(d, 'Person')[1]);
  roundTrip(r.doc);
  // Reverse back: goes last in Person, not back at position 0.
  const r2 = ok(M.reverseConnection(freeze(r.doc), r.info.connection));
  assert.deepEqual(pairs(r2.doc, 'Person'), [['Dog', 'owns'], ['Animal', 'is a']]);
});

test('T5x reverse: unlabelled; existing reverse with same label refused; different label allowed', () => {
  const d = D(N('A', [['B'], ['B', 'x']]), N('B', [['A', 'x']]));
  const before = JSON.stringify(d);
  no(M.reverseConnection(d, { from: 'A', to: 'B', label: 'x' }), d, 'repeat-connection', before);
  const r = ok(M.reverseConnection(d, { from: 'A', to: 'B' }));
  assert.deepEqual(pairs(r.doc, 'B'), [['A', 'x'], ['A', '']]);
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'x']]);
  noRepeats(r.doc);
});

test('T5x reverse: self-loop is a no-op (same doc); dangling gives target-missing', () => {
  const d = D(N('A', [['A', 'knows'], ['Ghost', 'g'], ['a']]));
  const r = ok(M.reverseConnection(d, { from: 'A', to: 'A', label: 'knows' }));
  assert.equal(r.doc, d);
  assert.equal(r.info.changed, false);
  const before = JSON.stringify(d);
  let e = no(M.reverseConnection(d, { from: 'A', to: 'Ghost', label: 'g' }), d, 'target-missing', before);
  assert.equal(e.name, 'Ghost');
  // "a" is a dangling target (no exact match) even though "A" exists loosely.
  e = no(M.reverseConnection(d, { from: 'A', to: 'a' }), d, 'target-missing', before);
});

/* ------------------------------------------------- Delete a connection */

test('T5x delete: removes only that connection, including one of several between the same nodes', () => {
  const d = D(N('A', [['B', 'x'], ['B'], ['A', 'self'], ['B', 'y']]), N('B', [['A', 'x']]));
  const r = ok(M.deleteConnection(d, { from: 'A', to: 'B' }));
  assert.deepEqual(pairs(r.doc, 'A'), [['B', 'x'], ['A', 'self'], ['B', 'y']]);
  assert.equal(r.doc.nodes[1], d.nodes[1]);
  assert.equal(r.doc.nodes.length, 2);
  assert.equal(r.info.index, 1);
  const r2 = ok(M.deleteConnection(d, { from: 'A', to: 'A', label: 'self' }));
  assert.deepEqual(pairs(r2.doc, 'A'), [['B', 'x'], ['B', ''], ['B', 'y']]);
  // Deleting again with the same ref fails: it is gone.
  no(M.deleteConnection(freeze(r2.doc), { from: 'A', to: 'A', label: 'self' }), r2.doc, 'connection-not-found');
});

test('T5x refs: matched exactly (from, to, label); loose or trimmed refs are not found', () => {
  const d = D(N('A', [['B', 'x']]), N('B'));
  const before = JSON.stringify(d);
  for (const ref of [
    { from: 'a', to: 'B', label: 'x' }, { from: 'A', to: 'b', label: 'x' }, { from: 'A', to: 'B', label: ' x' },
    { from: 'A', to: 'B', label: 'X' }, { from: 'A', to: 'B' }, { from: 'A', to: 'B', label: null },
    null, undefined, 'A', [], { from: 'A' }
  ]) {
    assert.equal(M.findConnection(d, ref), null, JSON.stringify(ref));
    no(M.deleteConnection(d, ref), d, 'connection-not-found', before);
    no(M.setConnectionLabel(d, ref, 'y'), d, 'connection-not-found', before);
    no(M.setConnectionTarget(d, ref, 'A'), d, 'connection-not-found', before);
    no(M.reverseConnection(d, ref), d, 'connection-not-found', before);
  }
  assert.deepEqual(M.findConnection(d, { from: 'A', to: 'B', label: 'x', extra: 1 }), { nodeIndex: 0, index: 0 });
});

test('T5x refs: a held ref stays valid across other edits and after undo (returning to the earlier doc)', () => {
  const d0 = animals();
  const ref = { from: 'Person', to: 'Dog', label: 'owns' };
  const d1 = freeze(ok(M.addConnection(d0, 'Dog', 'Person', 'likes')).doc);
  const d2 = freeze(ok(M.reverseConnection(d1, { from: 'Person', to: 'Animal', label: 'is a' })).doc);
  assert.deepEqual(M.findConnection(d2, ref), { nodeIndex: 3, index: 0 });
  const d3 = freeze(ok(M.deleteConnection(d2, ref)).doc);
  assert.equal(M.findConnection(d3, ref), null);
  // "Undo" = keeping the earlier doc: the ref still works on it.
  assert.deepEqual(M.findConnection(d2, ref), { nodeIndex: 3, index: 0 });
  ok(M.setConnectionLabel(d2, ref, 'keeps'));
});

/* ------------------------------------------------------ label suggestions */

test('T5x labels: suggestions are used labels, first-seen order, exact dedupe, no blanks', () => {
  assert.deepEqual(M.connectionLabels(animals()), ['is a', 'owns']);
  assert.deepEqual(M.connectionLabels(D()), []);
  const d = D(N('Z', [['A', 'owns'], ['A'], ['A', 'Owns']]), N('A', [['Z', 'is a'], ['Z', 'owns'], ['A', '<script>']]));
  assert.deepEqual(M.connectionLabels(d), ['owns', 'Owns', 'is a', '<script>']);
  // Includes labels on dangling connections too.
  assert.deepEqual(M.connectionLabels(D(N('A', [['Ghost', 'haunts']]))), ['haunts']);
  // After an edit, a new label appears last; a cleared one disappears.
  const r = ok(M.addConnection(d, 'A', 'A', 'new'));
  assert.deepEqual(M.connectionLabels(r.doc), ['owns', 'Owns', 'is a', '<script>', 'new']);
  // (Clearing "Owns" would repeat Z's unlabelled connection to A, so it is refused.)
  no(M.setConnectionLabel(d, { from: 'Z', to: 'A', label: 'Owns' }, ''), d, 'repeat-connection');
  const r2 = ok(M.setConnectionLabel(d, { from: 'Z', to: 'A', label: 'Owns' }, 'is a'));
  assert.deepEqual(M.connectionLabels(r2.doc), ['owns', 'is a', '<script>']);
  const r3 = ok(M.deleteConnection(d, { from: 'A', to: 'A', label: '<script>' }));
  assert.deepEqual(M.connectionLabels(r3.doc), ['owns', 'Owns', 'is a']);
});

/* ------------------------------------- AC 7 and missing targets (model half) */

function ac7Doc() {
  const p = fromFile([
    { '@id': '#Dog', name: 'Dog', description: 'A dog.', connections: [
      { to: '#%20Cat%20', label: 'chases' }, { to: '#cat' }, { to: '#', label: 'x' }, { to: '#Dog', label: 'self' }
    ] }
  ]);
  assert.deepEqual(p.warnings, []); // missing targets are not warnings
  return freeze(p.doc);
}

test('T5x AC 7: file with missing targets " Cat ", "cat", "#" opens, lists them, offers create vs remove-only', () => {
  const d = ac7Doc();
  assert.equal(M.canSave(d), false);
  assert.deepEqual(missing(d), [
    ['Dog', ' Cat ', 'chases', true], ['Dog', 'cat', '', true], ['Dog', '', 'x', false]
  ]);
  const e = no(M.createMissingTarget(d, ''), d, 'cannot-create');
  assert.equal(e.reason, 'blank');
});

test('T5x AC 7: Create " Cat " (exact, untrimmed), then "cat" becomes remove-only, then remove the rest -> saveable', () => {
  const d = ac7Doc();
  const r1 = ok(M.createMissingTarget(d, ' Cat '));
  assert.equal(r1.doc.nodes.at(-1).name, ' Cat ');
  assert.equal(r1.info.settled, 1);
  assert.equal(r1.info.index, 1);
  const d1 = freeze(r1.doc);
  assert.deepEqual(missing(d1), [['Dog', 'cat', '', false], ['Dog', '', 'x', false]]);
  const e = no(M.createMissingTarget(d1, 'cat'), d1, 'cannot-create', JSON.stringify(d1));
  assert.equal(e.reason, 'duplicate');
  assert.equal(e.otherName, ' Cat ');
  assert.equal(M.canSave(d1), false);
  const d2 = freeze(ok(M.deleteConnection(d1, { from: 'Dog', to: 'cat' })).doc);
  assert.equal(M.canSave(d2), false);
  const d3 = freeze(ok(M.deleteConnection(d2, { from: 'Dog', to: '', label: 'x' })).doc);
  assert.equal(M.canSave(d3), true);
  assert.deepEqual(pairs(d3, 'Dog'), [[' Cat ', 'chases'], ['Dog', 'self']]);
  const text = roundTrip(d3);
  assert.ok(text.includes('"@id": "#%20Cat%20"'));
  // "Undo" back to d1 lists the problems again and blocks saving.
  assert.equal(M.canSave(d1), false);
  assert.equal(M.findMissingTargets(d1).length, 2);
});

test('T5x AC 7: Create "cat" first instead; then " Cat " becomes remove-only', () => {
  const d = ac7Doc();
  const d1 = freeze(ok(M.createMissingTarget(d, 'cat')).doc);
  assert.deepEqual(missing(d1), [['Dog', ' Cat ', 'chases', false], ['Dog', '', 'x', false]]);
  const e = no(M.createMissingTarget(d1, ' Cat '), d1, 'cannot-create');
  assert.equal(e.otherName, 'cat');
  // Retargeting the " Cat " connection to the existing node also settles it.
  const d2 = freeze(ok(M.setConnectionTarget(d1, { from: 'Dog', to: ' Cat ', label: 'chases' }, ' Cat ')).doc);
  assert.deepEqual(pairs(d2, 'Dog')[0], ['cat', 'chases']);
  const d3 = freeze(ok(M.deleteConnection(d2, { from: 'Dog', to: '', label: 'x' })).doc);
  assert.equal(M.canSave(d3), true);
  roundTrip(d3);
});

test('T5x createMissingTarget: errors and agreement with findMissingTargets', () => {
  const d = D(N('A', [['Ghost'], ['a'], ['  '], ['\u200B'], ['x\uD800'], ['A']]));
  let e = no(M.createMissingTarget(d, 'A'), d, 'not-missing'); // exists
  e = no(M.createMissingTarget(d, 'Nobody'), d, 'not-missing'); // nothing points to it
  e = no(M.createMissingTarget(d, 'ghost'), d, 'not-missing'); // must be exact text
  e = no(M.createMissingTarget(d, ' Ghost'), d, 'not-missing');
  e = no(M.createMissingTarget(d, 'a'), d, 'cannot-create');
  assert.equal(e.reason, 'duplicate');
  assert.equal(e.otherName, 'A');
  e = no(M.createMissingTarget(d, '  '), d, 'cannot-create');
  assert.equal(e.reason, 'blank');
  e = no(M.createMissingTarget(d, '\u200B'), d, 'cannot-create');
  assert.equal(e.reason, 'blank');
  e = no(M.createMissingTarget(d, 'x\uD800'), d, 'cannot-create');
  assert.equal(e.reason, 'unencodable');
  for (const m of M.findMissingTargets(d)) {
    assert.equal(M.createMissingTarget(d, m.to).ok, m.canCreate, JSON.stringify(m.to));
  }
  const r = ok(M.createMissingTarget(d, 'Ghost'));
  assert.deepEqual(r.doc.nodes.at(-1), { name: 'Ghost', description: '', connections: [] });
  assert.equal(r.doc.nodes[0], d.nodes[0]);
});

test('T5x createMissingTarget: ß/SS and NFC clashes are duplicates, so remove-only', () => {
  const d = D(N('Stra\u00DFe', [['STRASSE'], ['Cafe\u0301'], ['Caf\u00E9 ']]), N('Caf\u00E9'));
  assert.deepEqual(missing(d).map((m) => m[3]), [false, false, false]);
  for (const t of ['STRASSE', 'Cafe\u0301', 'Caf\u00E9 ']) {
    const e = no(M.createMissingTarget(d, t), d, 'cannot-create');
    assert.equal(e.reason, 'duplicate');
  }
});

/* --------------------------------------------- invariants (seeded fuzz) */

function rng(seed) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

test('T5x invariants: random connection edits never add a missing target or an exact repeat, never change input, and round trip', () => {
  const rnd = rng(4242);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const names = ['A', 'B', ' Cat ', 'Stra\u00DFe', 'Caf\u00E9', '<script>'];
  const typed = ['a', 'b', 'cat', ' Cat ', 'CAT', 'STRASSE', 'Cafe\u0301', 'C\u200Bafé', 'New', 'new ', 'Ghost', 'ghost', '', ' ', '\u200B', 'x\uD800', '<SCRIPT>'];
  const labels = ['', ' ', 'is a', ' is a ', 'IS A', 'owns', '<b>'];
  let done = 0;
  for (let round = 0; round < 60; round++) {
    let d = freeze({ nodes: names.slice(0, 2 + Math.floor(rnd() * 4)).map((n) => N(n)) });
    // Start with some dangling connections, as a file could have.
    d = freeze({ nodes: d.nodes.map((n, i) => i === 0 ? N(n.name, [['Ghost', 'g'], ['ghost'], ['']]) : n) });
    for (let step = 0; step < 40; step++) {
      const before = JSON.stringify(d);
      const missBefore = M.findMissingTargets(d);
      const nodeNames = d.nodes.map((n) => n.name);
      const all = [];
      d.nodes.forEach((n) => n.connections.forEach((c) => all.push({ from: n.name, to: c.to, label: c.label })));
      const op = Math.floor(rnd() * 7);
      const opt = { createTarget: rnd() < 0.5 };
      let r;
      if (op === 0 || all.length === 0) r = M.addConnection(d, pick(nodeNames), pick(typed.concat(nodeNames)), pick(labels), opt);
      else if (op === 1) r = M.setConnectionLabel(d, pick(all), pick(labels));
      else if (op === 2) r = M.setConnectionTarget(d, pick(all), pick(typed.concat(nodeNames)), opt);
      else if (op === 3) r = M.reverseConnection(d, pick(all));
      else if (op === 4) r = M.deleteConnection(d, pick(all));
      else if (op === 5 && missBefore.length) r = M.createMissingTarget(d, pick(missBefore).to);
      else r = M.addConnection(d, pick(nodeNames), pick(nodeNames), pick(labels));
      assert.equal(JSON.stringify(d), before, 'input changed');
      assert.equal(typeof r.ok, 'boolean');
      if (!r.ok) { assert.equal(typeof r.error.code, 'string'); continue; }
      done++;
      if (r.info.changed === false) assert.equal(r.doc, d);
      const after = r.doc;
      noRepeats(after);
      // No new missing target: every missing `to` after was missing before, and the count does not grow.
      const missAfter = M.findMissingTargets(after);
      const beforeTos = new Set(missBefore.map((m) => m.to));
      for (const m of missAfter) assert.ok(beforeTos.has(m.to), 'new missing target ' + JSON.stringify(m.to));
      assert.ok(missAfter.length <= missBefore.length);
      // Names stay unique by nameKey and nodes are only ever added last.
      const keys = after.nodes.map((n) => M.nameKey(n.name));
      assert.equal(new Set(keys).size, keys.length);
      for (let i = 0; i < d.nodes.length; i++) assert.equal(after.nodes[i].name, d.nodes[i].name);
      // Labels are stored trimmed.
      for (const n of after.nodes) for (const c of n.connections) assert.equal(c.label, c.label.trim());
      if (M.canSave(after)) roundTrip(after);
      d = freeze(after);
    }
  }
  assert.ok(done > 500, 'only ' + done + ' successful edits');
});

test('T5x never throws: odd arguments to every new function', () => {
  const d = animals();
  const odd = [undefined, null, 0, 1, '', 'Dog', [], {}, { from: 'Dog' }, { from: 'Dog', to: 'Animal', label: 'is a' }, Symbol('s'), () => 1, NaN];
  for (const a of odd) {
    for (const b of odd) {
      for (const f of [
        () => M.addConnection(d, a, b), () => M.addConnection(d, 'Dog', a, b), () => M.addConnection(d, 'Dog', 'Cat', '', a),
        () => M.setConnectionLabel(d, a, b), () => M.setConnectionTarget(d, a, b), () => M.setConnectionTarget(d, a, 'Cat', b),
        () => M.reverseConnection(d, a), () => M.deleteConnection(d, a), () => M.createMissingTarget(d, a), () => M.findConnection(d, a)
      ]) {
        let r;
        assert.doesNotThrow(() => { r = f(); });
        if (r && typeof r === 'object' && 'ok' in r && !r.ok) assert.equal(typeof r.error.message, 'string');
      }
    }
  }
});

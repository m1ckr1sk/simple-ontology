'use strict';

// Task 4 tester's tests: model edit rules for nodes, checked against the
// spec's wording and against an independent reference model written here
// from the spec (not from model.js). Every input doc is deep-frozen.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'model.js'));
const {
  parseOntology, serializeOntology, findMissingTargets, canSave,
  checkNodeName, addNode, renameNode, setDescription, deleteNode, incomingConnections, findNodeIndex
} = M;
const { randomDocs } = require('./helpers.js');

/* ------------------------------------------------------------- helpers */

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const N = (name, connections = [], description = '') => ({ name, description, connections });
const C = (to, label = '') => ({ to, label });
const doc = (nodes) => deepFreeze({ nodes });
const names = (d) => d.nodes.map((n) => n.name);

function animals() {
  const r = parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.warnings, []);
  return deepFreeze(r.doc);
}

function ok(r) {
  assert.strictEqual(r.ok, true, r.ok ? '' : JSON.stringify(r.error));
  return r;
}

function refusedWith(r, d, before, code) {
  assert.strictEqual(r.ok, false, 'expected refusal ' + code);
  assert.strictEqual(r.error.code, code, r.error.message);
  assert.strictEqual(typeof r.error.message, 'string');
  assert.ok(r.error.message.length > 0);
  assert.ok(!('doc' in r));
  assert.strictEqual(JSON.stringify(d), before, 'input changed by a refused edit');
  return r.error;
}

// Save then reopen: same doc, no warnings, and saving again gives the same text.
function roundTrips(d) {
  const text = serializeOntology(d);
  const r = parseOntology(text);
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.changed, false);
  assert.deepStrictEqual(r.doc, clone(d));
  assert.strictEqual(serializeOntology(r.doc), text);
  assert.ok(!/"(x|y|position|positions)"\s*:/.test(text), 'no positions saved');
}

const missingKeys = (d) => findMissingTargets(d).map((m) => JSON.stringify([m.nodeName, m.to, m.label])).sort();

// Structural invariants of a valid doc.
function assertValidDoc(d) {
  const keys = new Set();
  for (const n of d.nodes) {
    assert.deepStrictEqual(Object.keys(n).sort(), ['connections', 'description', 'name']);
    assert.strictEqual(typeof n.name, 'string');
    assert.strictEqual(typeof n.description, 'string');
    assert.ok(M.isEncodableName(n.name));
    const k = M.nameKey(n.name);
    assert.notStrictEqual(k, '');
    assert.ok(!keys.has(k), 'duplicate name key ' + JSON.stringify(n.name));
    keys.add(k);
    const seen = new Set();
    for (const c of n.connections) {
      assert.deepStrictEqual(Object.keys(c).sort(), ['label', 'to']);
      const ck = JSON.stringify([c.to, c.label]);
      assert.ok(!seen.has(ck), 'exact repeat in ' + JSON.stringify(n.name));
      seen.add(ck);
    }
  }
}

/* ----------------------------------------------- independent reference */

// Written from the spec: names unique ignoring full Unicode case (so "ß"
// matches "SS"), surrounding spaces, invisible formatting characters and NFC; entered names trimmed; rename updates every exact `to`, then drops
// exact repeats keeping the first; delete removes the node and every
// connection to or from it.
const ref = {
  // Invisible characters dropped, except joiners (U+200C, U+200D), variation
  // selectors (U+FE00-FE0F, U+E0100-E01EF) and tags (U+E0020-E007F); then
  // spaces trimmed; then a full case match (lower, upper, lower, so "ẞ" ->
  // "ß" -> "SS" -> "ss" and final sigma -> sigma).
  key: (s) => s.replace(/\p{Default_Ignorable_Code_Point}/gu,
    (ch) => (/^[\u200C\u200D\uFE00-\uFE0F\u{E0020}-\u{E007F}\u{E0100}-\u{E01EF}]$/u.test(ch) ? ch : ''))
    .trim().normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC')
    // Only spaces and invisible characters (kept ones included): blank.
    .replace(/^[\s\u200C\u200D\uFE00-\uFE0F\u{E0020}-\u{E007F}\u{E0100}-\u{E01EF}]*$/u, ''),
  encodable(s) { try { encodeURIComponent(s); return true; } catch (e) { return false; } },
  valid(d, name, skipIndex) {
    if (typeof name !== 'string') return 'wrong-type';
    if (ref.key(name) === '') return 'blank-name';
    if (!ref.encodable(name)) return 'unencodable-name';
    for (let i = 0; i < d.nodes.length; i++) {
      if (i !== skipIndex && ref.key(d.nodes[i].name) === ref.key(name)) return 'duplicate-name';
    }
    return null;
  },
  pointing(d, name) { let n = 0; for (const x of d.nodes) for (const c of x.connections) if (c.to === name) n++; return n; },
  add(d, name, desc = '') {
    const t = typeof name === 'string' ? name.trim() : name;
    const err = ref.valid(d, t, -1);
    if (err) return { err };
    return { doc: { nodes: clone(d.nodes).concat([N(t, [], desc.replace(/\r\n?/g, '\n'))]) }, settled: ref.pointing(d, t) };
  },
  rename(d, oldName, newName) {
    const idx = d.nodes.findIndex((n) => n.name === oldName);
    if (idx < 0) return { err: 'node-not-found' };
    const t = typeof newName === 'string' ? newName.trim() : newName;
    if (newName === oldName || t === oldName) return { same: true };
    const err = ref.valid(d, t, idx);
    if (err) return { err };
    let updated = 0; let merged = 0;
    const settled = ref.pointing(d, t);
    const nodes = d.nodes.map((n, i) => {
      let touched = false;
      let conns = n.connections.map((c) => (c.to === oldName ? (touched = true, updated++, C(t, c.label)) : clone(c)));
      if (touched) {
        const seen = new Set();
        conns = conns.filter((c) => { const k = c.to + '\u0000' + c.label; if (seen.has(k)) { merged++; return false; } seen.add(k); return true; });
      }
      return N(i === idx ? t : n.name, conns, n.description);
    });
    return { doc: { nodes }, updated, settled, merged };
  },
  remove(d, name) {
    const idx = d.nodes.findIndex((n) => n.name === name);
    if (idx < 0) return { err: 'node-not-found' };
    let removed = d.nodes[idx].connections.length;
    const nodes = [];
    d.nodes.forEach((n, i) => {
      if (i === idx) return;
      const kept = n.connections.filter((c) => c.to !== name);
      removed += n.connections.length - kept.length;
      nodes.push(N(n.name, clone(kept), n.description));
    });
    return { doc: { nodes }, removed, index: idx };
  },
  describe(d, name, text) {
    const idx = d.nodes.findIndex((n) => n.name === name);
    if (idx < 0) return { err: 'node-not-found' };
    if (typeof text !== 'string') return { err: 'wrong-type' };
    const t = text.replace(/\r\n?/g, '\n');
    if (t === d.nodes[idx].description.replace(/\r\n?/g, '\n')) return { same: true };
    const nodes = clone(d.nodes);
    nodes[idx].description = t;
    return { doc: { nodes } };
  }
};

/* =========================================== acceptance criteria 4-6 */

test('AC 4 (model): rename Animal to Creature updates Dog and Person, saves and reopens to the same doc', () => {
  const d = animals();
  const r = ok(renameNode(d, 'Animal', 'Creature'));
  assert.deepStrictEqual(clone(r.doc), {
    nodes: [
      N('Living thing', [], 'Anything that is or was alive.'),
      N('Creature', [C('Living thing', 'is a')], 'A living thing that eats and moves.'),
      N('Dog', [C('Creature', 'is a')], 'A domesticated animal.'),
      N('Person', [C('Creature', 'is a'), C('Dog', 'owns')], 'A human being.')
    ]
  });
  assert.strictEqual(r.info.updated, 2);
  assert.strictEqual(findNodeIndex(r.doc, 'Animal'), -1);
  assert.deepStrictEqual(incomingConnections(r.doc, 'Creature').map((c) => c.from), ['Dog', 'Person']);
  roundTrips(r.doc);
  const text = serializeOntology(r.doc);
  assert.ok(text.includes('"@id": "#Creature"'));
  assert.strictEqual((text.match(/"to": "#Creature"/g) || []).length, 2);
  assert.ok(!text.includes('Animal"'), 'no reference to the old name remains');
  // Renaming back gives the original exactly (model half of "undo reverses all of it").
  const back = ok(renameNode(r.doc, 'Creature', 'Animal'));
  assert.deepStrictEqual(back.doc, clone(d));
  assert.strictEqual(serializeOntology(back.doc), fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8').replace(/\r\n/g, '\n'));
});

test('AC 5 (model): delete Animal removes the node and its three connections and reports 3', () => {
  const d = animals();
  const r = ok(deleteNode(d, 'Animal'));
  assert.deepStrictEqual(clone(r.doc), {
    nodes: [
      N('Living thing', [], 'Anything that is or was alive.'),
      N('Dog', [], 'A domesticated animal.'),
      N('Person', [C('Dog', 'owns')], 'A human being.')
    ]
  });
  assert.strictEqual(r.info.removed, 3);
  assert.match(r.info.message, /\b3\b/);
  assert.strictEqual(r.info.message, 'Deleted "Animal" and its 3 connections.');
  assert.strictEqual(canSave(r.doc), true);
  roundTrips(r.doc);
});

test('AC 6 (model): adding "dog" when "Dog" exists is refused with a clear message and nothing changes', () => {
  const d = animals();
  const before = JSON.stringify(d);
  for (const name of ['dog', 'DOG', ' dog ', '\u00A0dOg\u3000', 'Dog', '\tdog\n']) {
    const e = refusedWith(addNode(d, name), d, before, 'duplicate-name');
    assert.strictEqual(e.field, 'name');
    assert.strictEqual(e.otherName, 'Dog');
    assert.ok(e.message.includes('"Dog"'), 'message names the clashing node: ' + e.message);
    assert.match(e.message, /already/);
  }
  assert.deepStrictEqual(names(d), ['Living thing', 'Animal', 'Dog', 'Person']);
});

/* ===================================================== names */

test('names: case, Unicode spaces (NBSP, ideographic space) and NFC variants clash on add and rename', () => {
  const d = doc([N('Caf\u00e9'), N('Big Cat'), N('Other')]);
  const before = JSON.stringify(d);
  const clashes = ['caf\u00e9', 'CAF\u00c9', 'Cafe\u0301', 'CAFE\u0301', '\u00A0Caf\u00e9', 'Caf\u00e9\u3000', '\uFEFFcaf\u00e9', 'big cat', '\u2003BIG CAT\u2003'];
  for (const n of clashes) {
    refusedWith(addNode(d, n), d, before, 'duplicate-name');
    refusedWith(renameNode(d, 'Other', n), d, before, 'duplicate-name');
    assert.strictEqual(checkNodeName(d, n).code, 'duplicate-name', JSON.stringify(n));
  }
  // Inner spaces are part of the name: "Big  Cat" and "BigCat" are different names.
  ok(addNode(d, 'Big  Cat'));
  ok(addNode(d, 'BigCat'));
});

test('names: added names are trimmed of Unicode spaces at both ends, inner spaces kept', () => {
  const d = doc([]);
  const r = ok(addNode(d, '\u00A0\u3000 Living  thing \t\u3000'));
  assert.strictEqual(r.doc.nodes[0].name, 'Living  thing');
  assert.strictEqual(r.info.name, 'Living  thing');
  const r2 = ok(renameNode(r.doc, 'Living  thing', '\u3000Life\u00A0'));
  assert.strictEqual(r2.doc.nodes[0].name, 'Life');
});

test('names: blank in every form is refused for add and rename with field "name"', () => {
  const d = animals();
  const before = JSON.stringify(d);
  for (const n of ['', ' ', '\u00A0', '\u3000', '\t\n\r ', '\u2028', '\uFEFF']) {
    assert.strictEqual(refusedWith(addNode(d, n), d, before, 'blank-name').field, 'name');
    assert.strictEqual(refusedWith(renameNode(d, 'Dog', n), d, before, 'blank-name').field, 'name');
  }
});

test('names: renaming to its own case variant changes it; to itself padded with any spaces is a no-op', () => {
  const d = animals();
  for (const v of ['DOG', 'dOg', 'dog']) {
    const r = ok(renameNode(d, 'Dog', v));
    assert.strictEqual(r.info.changed, true);
    assert.strictEqual(r.doc.nodes[2].name, v);
    assert.deepStrictEqual(r.doc.nodes[3].connections[1], C(v, 'owns'));
    roundTrips(r.doc);
  }
  for (const v of ['Dog', ' Dog', 'Dog ', '\u00A0Dog\u3000', '\tDog\n']) {
    const r = ok(renameNode(d, 'Dog', v));
    assert.strictEqual(r.doc, d, JSON.stringify(v));
    assert.deepStrictEqual(r.info, { changed: false, oldName: 'Dog', name: 'Dog', updated: 0, settled: 0, merged: 0 });
  }
  // Padded case variant: trimmed, then a real change.
  const r = ok(renameNode(d, 'Dog', '  DOG  '));
  assert.strictEqual(r.doc.nodes[2].name, 'DOG');
});

test('names: a node may be renamed to another NFC form of its own name, updating connections', () => {
  const d = doc([N('Cafe\u0301'), N('X', [C('Cafe\u0301', 'at')])]);
  const r = ok(renameNode(d, 'Cafe\u0301', 'Caf\u00e9'));
  assert.deepStrictEqual(names(r.doc), ['Caf\u00e9', 'X']);
  assert.deepStrictEqual(r.doc.nodes[1].connections, [C('Caf\u00e9', 'at')]);
  roundTrips(r.doc);
});

test('names: a node stored with surrounding spaces (as "Create node" may make) is handled by exact name', () => {
  const d = doc([N(' Cat '), N('Dog', [C(' Cat ', 'chases'), C('Cat', 'likes')])]);
  // "Cat" (a missing target) clashes with " Cat " ignoring spaces.
  const before = JSON.stringify(d);
  const e = refusedWith(addNode(d, 'cat'), d, before, 'duplicate-name');
  assert.strictEqual(e.otherName, ' Cat ');
  assert.ok(e.message.includes('" Cat "'));
  refusedWith(setDescription(d, 'Cat', 'x'), d, before, 'node-not-found');
  refusedWith(deleteNode(d, 'Cat'), d, before, 'node-not-found');
  assert.deepStrictEqual(incomingConnections(d, ' Cat '), [{ from: 'Dog', to: ' Cat ', label: 'chases' }]);
  assert.strictEqual(ok(setDescription(d, ' Cat ', 'Small.')).doc.nodes[0].description, 'Small.');
  // Deleting " Cat " removes only the exact connection; "Cat" stays a missing target.
  const del = ok(deleteNode(d, ' Cat '));
  assert.strictEqual(del.info.removed, 1);
  assert.deepStrictEqual(del.doc.nodes, [N('Dog', [C('Cat', 'likes')])]);
  // Renaming " Cat " to "Cat" updates its connection and settles the missing "Cat".
  const ren = ok(renameNode(d, ' Cat ', 'Cat'));
  assert.deepStrictEqual(ren.doc.nodes, [N('Cat'), N('Dog', [C('Cat', 'chases'), C('Cat', 'likes')])]);
  assert.strictEqual(ren.info.updated, 1);
  assert.strictEqual(ren.info.settled, 1);
  assert.strictEqual(canSave(ren.doc), true);
  roundTrips(ren.doc);
});

test('names: <script>, __proto__, constructor, toString, emoji and very long names work and are kept exactly', () => {
  const long = 'L'.repeat(10000);
  const emoji = '\uD83D\uDC15\u200D\uD83E\uDDBA Dog \uD83D\uDC08';
  const special = ['<script>alert(1)</script>', '__proto__', 'constructor', 'toString', 'valueOf', 'prototype', emoji, long, '"quoted"', 'a\\b', '%41', '#Dog', 'a/b?c=d&e'];
  let d = doc([N('Hub')]);
  for (const s of special) {
    const r = ok(addNode(d, s, s));
    assert.strictEqual(r.doc.nodes[r.info.index].name, s);
    assert.strictEqual(r.doc.nodes[r.info.index].description, s);
    d = deepFreeze(r.doc);
  }
  // Connect every special node to Hub and Hub to every special node, through renames.
  const linked = deepFreeze({ nodes: d.nodes.map((n) => (n.name === 'Hub' ? N('Hub', special.map((s) => C(s, s))) : N(n.name, [C('Hub', 'to hub')], n.description))) });
  roundTrips(linked);
  let cur = linked;
  special.forEach((s, i) => {
    const r = ok(renameNode(cur, s, s + ' v2'));
    assert.strictEqual(r.info.updated, 1);
    cur = deepFreeze(r.doc);
    assert.deepStrictEqual(incomingConnections(cur, s + ' v2'), [{ from: 'Hub', to: s + ' v2', label: s }]);
  });
  roundTrips(cur);
  const del = ok(deleteNode(cur, 'Hub'));
  assert.strictEqual(del.info.removed, special.length * 2);
  // Messages are cut, so a very long name does not flood the panel; emoji are not split.
  const e = addNode(cur, long.toLowerCase());
  assert.strictEqual(e.ok, true); // 'l...' differs from 'L... v2'
  const dup = addNode(linked, long.toLowerCase());
  assert.strictEqual(dup.error.code, 'duplicate-name');
  assert.ok(dup.error.message.length < 400, 'message length ' + dup.error.message.length);
  const emojiName = '\uD83D\uDC15'.repeat(60);
  const ed = ok(addNode(doc([]), emojiName));
  const dupE = addNode(ed.doc, emojiName);
  assert.ok(M.isEncodableName(dupE.error.message), 'message has no broken emoji');
  const delMsg = ok(deleteNode(ed.doc, emojiName)).info.message;
  assert.ok(M.isEncodableName(delMsg));
});

test('names: unencodable names (unpaired surrogates) are refused everywhere a name is entered', () => {
  const d = animals();
  const before = JSON.stringify(d);
  for (const n of ['\uD800', '\uDFFF', 'a\uD83Db', 'x\uDC15', ' \uD800 ', 'Dog\uD800']) {
    const e1 = refusedWith(addNode(d, n), d, before, 'unencodable-name');
    assert.strictEqual(e1.field, 'name');
    refusedWith(renameNode(d, 'Dog', n), d, before, 'unencodable-name');
    assert.strictEqual(checkNodeName(d, n).code, 'unencodable-name');
  }
  // A valid surrogate pair is fine.
  ok(addNode(d, '\uD83D\uDC08'));
  // Unknown old names that are unencodable do not throw.
  refusedWith(renameNode(d, '\uD800', 'X'), d, before, 'node-not-found');
  refusedWith(deleteNode(d, '\uD800'), d, before, 'node-not-found');
  refusedWith(setDescription(d, '\uD800', 'X'), d, before, 'node-not-found');
});

test('names: wrong types never throw', () => {
  const d = animals();
  const before = JSON.stringify(d);
  for (const v of [undefined, null, 1, true, {}, [], ['Dog'], new String('Cat'), Symbol('s')]) {
    let r;
    assert.doesNotThrow(() => { r = addNode(d, v); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => { r = renameNode(d, 'Dog', v); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => { r = renameNode(d, v, 'Cat'); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => { r = deleteNode(d, v); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => { r = setDescription(d, v, 'x'); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => { r = setDescription(d, 'Dog', v); });
    assert.strictEqual(r.ok, false);
    assert.doesNotThrow(() => incomingConnections(d, v));
    assert.strictEqual(findNodeIndex(d, v), -1);
  }
  assert.strictEqual(JSON.stringify(d), before);
});

/* ===================================================== rename */

test('rename: chains A->B->C equal A->C, and A->B->A restores the doc', () => {
  const d = doc([N('A', [C('A', 'self'), C('B0', 'x')]), N('B0', [C('A', 'y'), C('A', '')]), N('Z', [C('A', 'y')])]);
  const ab = ok(renameNode(d, 'A', 'B'));
  const bc = ok(renameNode(ab.doc, 'B', 'C'));
  const ac = ok(renameNode(d, 'A', 'C'));
  assert.deepStrictEqual(bc.doc, ac.doc);
  const ba = ok(renameNode(ab.doc, 'B', 'A'));
  assert.deepStrictEqual(ba.doc, clone(d));
  // The old name is now free; a new node may take it.
  const re = ok(addNode(ab.doc, 'a'));
  assert.strictEqual(re.info.settled, 0);
  // Renaming the old name again fails: it no longer exists.
  assert.strictEqual(renameNode(ab.doc, 'A', 'D').error.code, 'node-not-found');
});

test('rename: swap two names through a temporary name', () => {
  const d = doc([N('X', [C('Y', 'r')]), N('Y', [C('X', 's')])]);
  let r = ok(renameNode(d, 'X', 'tmp')).doc;
  r = ok(renameNode(r, 'Y', 'X')).doc;
  r = ok(renameNode(r, 'tmp', 'Y')).doc;
  assert.deepStrictEqual(r.nodes, [N('Y', [C('X', 'r')]), N('X', [C('Y', 's')])]);
});

test('rename: several nodes pointing in with several labels and a self-loop', () => {
  const d = doc([
    N('A', [C('B', 'x'), C('B', 'y'), C('B'), C('C', 'x')]),
    N('B', [C('B', 'self'), C('A', 'z'), C('B', 'self2')]),
    N('C', [C('B', 'x')]),
    N('D', [C('A', 'x')])
  ]);
  const r = ok(renameNode(d, 'B', 'Bee'));
  assert.deepStrictEqual(r.doc.nodes, [
    N('A', [C('Bee', 'x'), C('Bee', 'y'), C('Bee'), C('C', 'x')]),
    N('Bee', [C('Bee', 'self'), C('A', 'z'), C('Bee', 'self2')]),
    N('C', [C('Bee', 'x')]),
    N('D', [C('A', 'x')])
  ]);
  assert.deepStrictEqual(r.info, { changed: true, oldName: 'B', name: 'Bee', updated: 6, settled: 0, merged: 0 });
  assert.strictEqual(r.doc.nodes[3], d.nodes[3], 'untouched node shared');
  assert.strictEqual(r.doc.nodes[0].connections[3], d.nodes[0].connections[3], 'untouched connection shared');
  assert.strictEqual(r.doc.nodes[1].connections[1], d.nodes[1].connections[1]);
  assert.strictEqual(r.doc.nodes[1].description, d.nodes[1].description);
  assert.deepStrictEqual(incomingConnections(r.doc, 'Bee').map((c) => c.from + ':' + c.label), ['A:x', 'A:y', 'A:', 'Bee:self', 'Bee:self2', 'C:x']);
  roundTrips(r.doc);
});

test('rename: onto a missing target settles it (and only exact matches), and says so', () => {
  const d = doc([
    N('Dog', [C('Cat', 'chases'), C('cat', 'sees'), C(' Cat', 'hears')]),
    N('Kitten'),
    N('Bird', [C('Cat', 'fears'), C('Cat', '')])
  ]);
  const beforeMissing = missingKeys(d);
  const r = ok(renameNode(d, 'Kitten', ' Cat '));
  assert.strictEqual(r.info.name, 'Cat');
  assert.strictEqual(r.info.settled, 3);
  assert.strictEqual(r.info.message, '3 connections that pointed to a missing node now point to "Cat".');
  const after = missingKeys(r.doc);
  assert.deepStrictEqual(after, beforeMissing.filter((k) => JSON.parse(k)[1] !== 'Cat'));
  const left = findMissingTargets(r.doc);
  assert.deepStrictEqual(left.map((m) => [m.to, m.canCreate]), [['cat', false], [' Cat', false]]);
  assert.strictEqual(r.doc.nodes[0], d.nodes[0], 'nodes whose connections did not change are shared');
});

test('rename: the merge case keeps the first copy, wherever it was, and only in rewritten lists', () => {
  // New copy comes first: the original object is kept.
  let d = doc([N('X', [C('New', 'is a'), C('Old', 'is a'), C('Old', 'part of')]), N('Old')]);
  let r = ok(renameNode(d, 'Old', 'New'));
  assert.deepStrictEqual(r.doc.nodes[0].connections, [C('New', 'is a'), C('New', 'part of')]);
  assert.strictEqual(r.doc.nodes[0].connections[0], d.nodes[0].connections[0]);
  assert.deepStrictEqual([r.info.updated, r.info.settled, r.info.merged], [2, 1, 1]);
  // Unlabelled connections merge too.
  d = doc([N('X', [C('Old'), C('New')]), N('Old')]);
  r = ok(renameNode(d, 'Old', 'New'));
  assert.deepStrictEqual(r.doc.nodes[0].connections, [C('New')]);
  // A self-loop on a node renamed onto a missing target that it also points at.
  d = doc([N('P', [C('Q', 'knows'), C('P', 'knows'), C('P', 'likes')])]);
  r = ok(renameNode(d, 'P', 'Q'));
  assert.deepStrictEqual(r.doc.nodes, [N('Q', [C('Q', 'knows'), C('Q', 'likes')])]);
  assert.deepStrictEqual([r.info.updated, r.info.settled, r.info.merged], [2, 1, 1]);
  assert.strictEqual(canSave(r.doc), true);
  roundTrips(r.doc);
  // Merges in several nodes are counted together.
  d = doc([N('A', [C('Old', 'r'), C('New', 'r')]), N('B', [C('New', 'r'), C('Old', 'r')]), N('C', [C('New', 'r')]), N('Old')]);
  r = ok(renameNode(d, 'Old', 'New'));
  assert.strictEqual(r.info.merged, 2);
  assert.strictEqual(r.info.settled, 3);
  assert.strictEqual(r.doc.nodes[2], d.nodes[2]);
  assertValidDoc(r.doc);
  roundTrips(r.doc);
});

test('rename: an unknown node, or one differing only by case or spaces, is not found', () => {
  const d = animals();
  const before = JSON.stringify(d);
  for (const n of ['dog', ' Dog', 'Dog ', 'Cat', '', 'Dog\u00A0']) {
    const e = refusedWith(renameNode(d, n, 'Hound'), d, before, 'node-not-found');
    assert.strictEqual(e.name, n);
  }
});

/* ===================================================== delete */

test('delete: a node with no connections, with a self-loop, with own missing targets, and with labelled incoming', () => {
  let d = doc([N('A'), N('B', [C('C')]), N('C')]);
  let r = ok(deleteNode(d, 'A'));
  assert.deepStrictEqual(r.info, { changed: true, name: 'A', index: 0, removed: 0, message: 'Deleted "A". It had no connections.' });
  assert.strictEqual(r.doc.nodes[0], d.nodes[1]);
  assert.strictEqual(r.doc.nodes[1], d.nodes[2]);

  d = doc([N('P', [C('P', 'knows'), C('P', 'likes'), C('Q', 'x')]), N('Q', [C('P', 'a'), C('P', 'b'), C('P'), C('Q', 'self')])]);
  r = ok(deleteNode(d, 'P'));
  assert.strictEqual(r.info.removed, 6);
  assert.deepStrictEqual(r.doc.nodes, [N('Q', [C('Q', 'self')])]);
  assert.strictEqual(r.doc.nodes[0].connections[0], d.nodes[1].connections[3]);
  assert.strictEqual(r.info.message, 'Deleted "P" and its 6 connections.');

  d = doc([N('A', [C('Ghost'), C('ghost', 'x'), C('B')]), N('B', [C('Ghost', 'y'), C('A')])]);
  const before = missingKeys(d);
  r = ok(deleteNode(d, 'A'));
  assert.strictEqual(r.info.removed, 4);
  assert.deepStrictEqual(missingKeys(r.doc), before.filter((k) => JSON.parse(k)[0] !== 'A'));
  assert.strictEqual(r.info.index, 0);
});

test('delete: every node one by one, in several orders; removed counts sum to every connection once', () => {
  const base = doc([
    N('A', [C('B', 'x'), C('A', 'self'), C('Ghost')]),
    N('B', [C('A', 'y'), C('C', 'x'), C('C', 'y')]),
    N('C', [C('A'), C('B'), C('C')]),
    N('D')
  ]);
  const total = base.nodes.reduce((s, n) => s + n.connections.length, 0);
  const orders = [['A', 'B', 'C', 'D'], ['D', 'C', 'B', 'A'], ['B', 'D', 'A', 'C'], ['C', 'A', 'D', 'B']];
  for (const order of orders) {
    let cur = base;
    let sum = 0;
    const missingBefore = new Set(missingKeys(base));
    for (const name of order) {
      const r = ok(deleteNode(cur, name));
      const expect = ref.remove(cur, name);
      assert.deepStrictEqual(clone(r.doc), expect.doc);
      assert.strictEqual(r.info.removed, expect.removed);
      sum += r.info.removed;
      cur = deepFreeze(r.doc);
      for (const k of missingKeys(cur)) assert.ok(missingBefore.has(k), 'delete added missing target ' + k);
      roundTrips(cur);
    }
    assert.deepStrictEqual(cur, { nodes: [] });
    assert.strictEqual(sum, total, order.join(''));
    assert.ok(serializeOntology(cur).includes('"nodes": []'));
  }
});

test('delete: the deleted name is free again, and re-adding it does not bring connections back', () => {
  const d = animals();
  const r = ok(deleteNode(d, 'Animal'));
  const again = ok(addNode(r.doc, 'animal'));
  assert.strictEqual(again.info.settled, 0);
  assert.deepStrictEqual(incomingConnections(again.doc, 'animal'), []);
  assert.strictEqual(refusedWith(deleteNode(r.doc, 'Animal'), r.doc, JSON.stringify(r.doc), 'node-not-found').name, 'Animal');
});

/* ===================================================== descriptions */

test('descriptions: CRLF and lone CR become LF; U+2028, tabs, spaces, empty and very long text are kept', () => {
  const d = animals();
  const cases = [
    ['a\r\nb', 'a\nb'],
    ['a\rb', 'a\nb'],
    ['a\r\r\nb\n\rc', 'a\n\nb\n\nc'],
    ['line\u2028sep\u2029para', 'line\u2028sep\u2029para'],
    ['\tTabbed\tvalue\t', '\tTabbed\tvalue\t'],
    ['   padded   ', '   padded   '],
    ['\n\nleading and trailing\n\n', '\n\nleading and trailing\n\n'],
    ['', ''],
    ['<script>alert(1)</script> & "quotes" \\ \u0000', '<script>alert(1)</script> & "quotes" \\ \u0000'],
    ['x'.repeat(200000) + '\r\n' + '\uD83D\uDC15'.repeat(1000), 'x'.repeat(200000) + '\n' + '\uD83D\uDC15'.repeat(1000)]
  ];
  for (const [input, stored] of cases) {
    const r = ok(setDescription(d, 'Dog', input));
    assert.strictEqual(r.doc.nodes[2].description, stored);
    assert.strictEqual(r.info.changed, true);
    assert.strictEqual(r.doc.nodes[2].name, 'Dog');
    assert.strictEqual(r.doc.nodes[2].connections, d.nodes[2].connections);
    for (const i of [0, 1, 3]) assert.strictEqual(r.doc.nodes[i], d.nodes[i]);
    roundTrips(r.doc);
    // Setting the same text again is a no-op returning the same doc.
    const again = ok(setDescription(r.doc, 'Dog', input));
    assert.strictEqual(again.doc, r.doc);
    assert.strictEqual(again.info.changed, false);
  }
  // addNode applies the same line-ending rule.
  assert.strictEqual(ok(addNode(d, 'Cat', 'a\r\nb\rc\u2028d\t')).doc.nodes[4].description, 'a\nb\nc\u2028d\t');
  assert.strictEqual(ok(addNode(d, 'Cat', undefined)).doc.nodes[4].description, '');
  assert.strictEqual(addNode(d, 'Cat', null).ok, false);
  assert.strictEqual(addNode(d, 'Cat', null).error.field, 'description');
});

/* ===================================================== incoming */

test('incoming: matches a scan of every stored connection, and nodes store nothing extra', () => {
  const d = doc([N('A', [C('B', 'x'), C('A', 'self')]), N('B', [C('A', 'y'), C('B'), C('Ghost')]), N('C', [C('A', 'x'), C('A', 'y')])]);
  assert.deepStrictEqual(incomingConnections(d, 'A'), [
    { from: 'A', to: 'A', label: 'self' }, { from: 'B', to: 'A', label: 'y' }, { from: 'C', to: 'A', label: 'x' }, { from: 'C', to: 'A', label: 'y' }
  ]);
  assert.deepStrictEqual(incomingConnections(d, 'C'), []);
  assert.deepStrictEqual(incomingConnections(d, 'Ghost'), []);
  // Returned list is fresh: changing it does not touch the doc.
  const list = incomingConnections(d, 'A');
  list.push({});
  list[0].label = 'changed';
  assert.strictEqual(incomingConnections(d, 'A')[0].label, 'self');
});

/* ===================================================== reference-model fuzz */

function rng(seed) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

test('fuzz: random edit sequences on the 200 seeded docs match the reference model, keep inputs frozen, and save cleanly', () => {
  const rnd = rng(4242);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const pool = ['STRA\u1E9EE', 'Ne\u200Dw', 'New\u200B\uFE0F', 'New\uFE0F', '\u200D', ' \u200B\uFE0F ', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', 'Ne\u200Bw', 'NEW\uFE0F', '\u00ADnew', 'STRASSE', 'stra\u00DFe', 'Stra\u00DFe', '\u039F\u0394\u039F\u03A3', '\u03BF\u03B4\u03BF\u03C2', '\u200B', '\u00AD \u2060', '\u0131', 'I', 'New', 'new', ' New ', '\u00A0NEW', 'Ghost', 'ghost', ' Ghost', '<script>', '__proto__', 'constructor', '\uD83D\uDC15', '', '  ', '\uD800', 'Cafe\u0301', 'Caf\u00e9', 'x'.repeat(300)];
  let edits = 0; let changes = 0;
  const seen = { add: 0, rename: 0, describe: 0, remove: 0, settled: 0, merged: 0, refused: 0, same: 0 };
  for (const raw of randomDocs()) {
    // Add some missing targets so settling and merging happen.
    const start = clone(raw);
    if (start.nodes.length) {
      start.nodes[0].connections.push(C('Ghost', 'g'), C('ghost', 'g'));
      start.nodes[start.nodes.length - 1].connections.push(C('New', ''), C('Stra\u00DFe', 's'));
      if (rnd() < 0.5) start.nodes.push(N(pick(['STRASSE', '\u03BF\u03B4\u03BF\u03C2', 'Zero\u200Bwidth', 'i']), [C('Ne\u200Bw', 'z')]));
      for (const n of start.nodes) {
        const s = new Set();
        n.connections = n.connections.filter((c) => { const k = JSON.stringify([c.to, c.label]); if (s.has(k)) return false; s.add(k); return true; });
      }
    }
    let cur = deepFreeze(start);
    for (let step = 0; step < 12; step++) {
      const existing = names(cur);
      const nameArg = () => (existing.length && rnd() < 0.5
        ? pick([(s) => s, (s) => s.toUpperCase(), (s) => ' ' + s + ' ', (s) => s.toLowerCase()])(pick(existing))
        : pick(pool));
      const target = () => (existing.length && rnd() < 0.85 ? pick(existing) : pick(pool));
      const snapshot = JSON.stringify(cur);
      const missingBefore = missingKeys(cur);
      const kind = pick(['add', 'rename', 'rename', 'describe', 'remove']);
      let r; let e; let a; let b;
      if (kind === 'add') { a = nameArg(); b = pick(['', 'd\r\ne', '\u2028']); r = addNode(cur, a, b); e = ref.add(cur, a, b); }
      if (kind === 'rename') { a = target(); b = nameArg(); r = renameNode(cur, a, b); e = ref.rename(cur, a, b); }
      if (kind === 'describe') { a = target(); b = pick(['', 'x', 'a\r\nb', cur.nodes.length ? cur.nodes[0].description : '']); r = setDescription(cur, a, b); e = ref.describe(cur, a, b); }
      if (kind === 'remove') { a = target(); r = deleteNode(cur, a); e = ref.remove(cur, a); }
      edits++;
      const ctx = kind + ' ' + JSON.stringify([a, b]);
      assert.strictEqual(JSON.stringify(cur), snapshot, 'input changed: ' + ctx);
      if (e.err) {
        assert.strictEqual(r.ok, false, ctx);
        assert.strictEqual(r.error.code, e.err, ctx);
        seen.refused++;
        continue;
      }
      assert.strictEqual(r.ok, true, ctx + ' ' + (r.ok ? '' : r.error.code));
      if (e.same) {
        assert.strictEqual(r.doc, cur, ctx);
        assert.strictEqual(r.info.changed, false, ctx);
        seen.same++;
        continue;
      }
      assert.strictEqual(r.info.changed, true, ctx);
      assert.deepStrictEqual(clone(r.doc), e.doc, ctx);
      seen[kind]++;
      changes++;
      // Sharing: any node equal in value to an input node at a matching position is the same object.
      const byName = new Map(cur.nodes.map((n) => [n.name, n]));
      for (const n of r.doc.nodes) {
        const old = byName.get(n.name);
        if (old && JSON.stringify(old) === JSON.stringify(n)) assert.strictEqual(n, old, 'unchanged node not shared: ' + ctx);
      }
      // Missing targets change only as the edit should.
      const after = missingKeys(r.doc);
      if (kind === 'add') {
        assert.strictEqual(r.info.settled, e.settled);
        assert.deepStrictEqual(after, missingBefore.filter((k) => JSON.parse(k)[1] !== r.info.name), ctx);
        if (e.settled) seen.settled++;
      }
      if (kind === 'rename') {
        assert.deepStrictEqual([r.info.updated, r.info.settled, r.info.merged], [e.updated, e.settled, e.merged], ctx);
        const expected = missingBefore.map((k) => JSON.parse(k)).filter((m) => m[1] !== r.info.name)
          .map((m) => JSON.stringify([m[0] === a ? r.info.name : m[0], m[1], m[2]])).sort();
        assert.deepStrictEqual(after, expected, ctx);
        if (e.settled) seen.settled++;
        if (e.merged) seen.merged++;
      }
      if (kind === 'remove') {
        assert.strictEqual(r.info.removed, e.removed, ctx);
        assert.strictEqual(r.info.index, e.index, ctx);
        for (const k of after) assert.ok(missingBefore.includes(k), 'delete added a missing target: ' + ctx);
      }
      assertValidDoc(r.doc);
      roundTrips(r.doc);
      cur = deepFreeze(r.doc);
    }
  }
  // The fuzz must actually exercise every path.
  for (const k of Object.keys(seen)) assert.ok(seen[k] > 0, 'fuzz never hit ' + k + ' ' + JSON.stringify(seen));
  assert.ok(edits > 2000 && changes > 800, JSON.stringify({ edits, changes, seen }));
});

/* ===================================================== speed */

function bigDoc() {
  const rnd = rng(500);
  const nodes = [];
  for (let i = 0; i < 500; i++) nodes.push(N('Concept ' + i, [], 'Description of concept ' + i));
  let count = 0;
  while (count < 1000) {
    const from = Math.floor(rnd() * 500);
    const to = Math.floor(rnd() * 500);
    const label = ['is a', 'part of', 'has', ''][Math.floor(rnd() * 4)];
    const conns = nodes[from].connections;
    if (conns.some((c) => c.to === 'Concept ' + to && c.label === label)) continue;
    conns.push(C('Concept ' + to, label));
    count++;
  }
  return deepFreeze({ nodes });
}

test('speed: each node edit on a 500-node, 1,000-connection doc takes well under 50 ms', () => {
  const d = bigDoc();
  assert.strictEqual(d.nodes.reduce((s, n) => s + n.connections.length, 0), 1000);
  const time = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };
  // Warm up, then take the worst of many runs. The whole pass is tried up
  // to 3 times and the best pass counts, so one pause from other programs
  // on the machine doesn't fail it; a real slowdown fails every pass.
  for (let i = 0; i < 5; i++) { addNode(d, 'Warm'); renameNode(d, 'Concept 1', 'W'); deleteNode(d, 'Concept 1'); }
  const pass = () => {
    const worst = { add: 0, rename: 0, describe: 0, remove: 0, check: 0, incoming: 0 };
    for (let i = 0; i < 100; i++) {
      const name = 'Concept ' + (i * 5);
      worst.add = Math.max(worst.add, time(() => ok(addNode(d, 'Brand new ' + i))));
      worst.check = Math.max(worst.check, time(() => checkNodeName(d, 'concept ' + i)));
      worst.rename = Math.max(worst.rename, time(() => ok(renameNode(d, name, 'Renamed ' + i))));
      worst.describe = Math.max(worst.describe, time(() => ok(setDescription(d, name, 'text ' + i))));
      worst.remove = Math.max(worst.remove, time(() => ok(deleteNode(d, name))));
      worst.incoming = Math.max(worst.incoming, time(() => incomingConnections(d, name)));
    }
    return worst;
  };
  let worst;
  for (let attempt = 0; attempt < 3; attempt++) {
    worst = pass();
    if (Object.keys(worst).every(k => worst[k] < 50)) break;
  }
  for (const k of Object.keys(worst)) assert.ok(worst[k] < 50, k + ' took ' + worst[k].toFixed(2) + ' ms');
  // A chain of 500 renames and then deleting every node stays quick (best of 3).
  let t = Infinity;
  for (let attempt = 0; attempt < 3 && t >= 2000; attempt++) {
    t = Math.min(t, time(() => {
      let cur = d;
      for (let i = 0; i < 500; i++) cur = renameNode(cur, 'Concept ' + i, 'C' + i).doc;
      for (let i = 0; i < 500; i++) cur = deleteNode(cur, 'C' + i).doc;
      assert.deepStrictEqual(cur.nodes, []);
    }));
  }
  assert.ok(t < 2000, '1,000 edits took ' + t.toFixed(0) + ' ms');
});

/* ===================================================== round 2: invisible characters and full case */

test('names (round 2): invisible characters and full case matching make names clash on add, rename and open', () => {
  const d = doc([N('Dog'), N('STRASSE'), N('\u039F\u0394\u039F\u03A3'), N('Other')]);
  const before = JSON.stringify(d);
  const clashes = [
    ['Dog\u200B', 'Dog'], ['\u200BDog', 'Dog'], ['Do\u00ADg', 'Dog'], ['\u2060Dog', 'Dog'],
    ['\uFEFFdog', 'Dog'], [' \u200B dog \u200B ', 'Dog'],
    ['stra\u00DFe', 'STRASSE'], ['Stra\u00DFe', 'STRASSE'], ['strasse', 'STRASSE'],
    ['\u03BF\u03B4\u03BF\u03C2', '\u039F\u0394\u039F\u03A3'], ['\u03BF\u03B4\u03BF\u03C3', '\u039F\u0394\u039F\u03A3']
  ];
  for (const [n, other] of clashes) {
    assert.strictEqual(refusedWith(addNode(d, n), d, before, 'duplicate-name').otherName, other, JSON.stringify(n));
    assert.strictEqual(refusedWith(renameNode(d, 'Other', n), d, before, 'duplicate-name').otherName, other, JSON.stringify(n));
  }
  // Only invisible characters and spaces: blank.
  for (const n of ['\u200B', '\u00AD', '\u2060\uFEFF', ' \u200B\u200C\u200D ', '\uFE0F', ' \u200B\u3164 ', '\u3164']) {
    refusedWith(addNode(d, n), d, before, 'blank-name');
    refusedWith(renameNode(d, 'Dog', n), d, before, 'blank-name');
  }
  // Joiners and variation selectors are kept: these no longer clash with "Dog".
  for (const n of ['D\u200Cog', 'D\u200Dog', 'Dog\uFE0F']) {
    assert.strictEqual(ok(addNode(d, n)).doc.nodes[4].name, n.trim(), JSON.stringify(n));
  }
  // A node may take its own name with invisible characters or another case form.
  const r = ok(renameNode(d, 'STRASSE', 'Stra\u00DFe'));
  assert.strictEqual(r.doc.nodes[1].name, 'Stra\u00DFe');
  // Names are still stored exactly as typed (only surrounding spaces trimmed), and matching of `to` stays exact.
  const z = ok(addNode(doc([N('A', [C('Cat\u200B', 'x'), C('Cat', 'y')])]), ' Cat\u200B '));
  assert.strictEqual(z.doc.nodes[1].name, 'Cat\u200B');
  assert.strictEqual(z.info.settled, 1);
  assert.deepStrictEqual(findMissingTargets(z.doc).map((m) => [m.to, m.canCreate]), [['Cat', false]]);
  roundTrips(z.doc);
  assert.ok(serializeOntology(z.doc).includes('"@id": "#Cat%E2%80%8B"'));
});

test('names (round 2): a file with "Dog" and "Dog\\u200B", or "STRASSE" and "Stra\u00DFe", is refused as a duplicate', () => {
  const { asFile } = require('./helpers.js');
  for (const [a, b] of [['Dog', 'Dog\u200B'], ['Dog', '\u00ADdog'], ['STRASSE', 'stra\u00DFe'], ['\u039F\u0394\u039F\u03A3', '\u03BF\u03B4\u03BF\u03C2']]) {
    const r = parseOntology(JSON.stringify(asFile([N(a), N(b)])));
    assert.strictEqual(r.ok, false, JSON.stringify([a, b]));
    assert.strictEqual(r.error.code, 'duplicate-name');
    assert.strictEqual(r.error.nodeIndex, 1);
    assert.strictEqual(r.error.otherNodeIndex, 0);
  }
  const blank = parseOntology(JSON.stringify(asFile([N('\u200B')])));
  assert.strictEqual(blank.ok, false);
  assert.strictEqual(blank.error.code, 'blank-name');
  // Distinct names still open: skin tones are not invisible.
  assert.strictEqual(parseOntology(JSON.stringify(asFile([N('\u{1F44D}'), N('\u{1F44D}\u{1F3FB}')]))).ok, true);
});

test('rename (round 2): stored " Dog " given " Dog " is a no-op; a different padding trims', () => {
  const d = doc([N(' Dog '), N('Cat', [C(' Dog ', 'fears')])]);
  const same = ok(renameNode(d, ' Dog ', ' Dog '));
  assert.strictEqual(same.doc, d);
  assert.deepStrictEqual(same.info, { changed: false, oldName: ' Dog ', name: ' Dog ', updated: 0, settled: 0, merged: 0 });
  const r = ok(renameNode(d, ' Dog ', '  Dog  '));
  assert.deepStrictEqual(r.doc.nodes, [N('Dog'), N('Cat', [C('Dog', 'fears')])]);
});

test('rename (round 2): a repeat inside the renamed node\'s own list counts updated 1, settled 1, merged 1', () => {
  const d = doc([N('A', [C('B', 'r'), C('A', 'r')])]);
  const r = ok(renameNode(d, 'A', 'B'));
  assert.deepStrictEqual(r.doc.nodes, [N('B', [C('B', 'r')])]);
  assert.strictEqual(r.doc.nodes[0].connections[0], d.nodes[0].connections[0]);
  assert.deepStrictEqual([r.info.updated, r.info.settled, r.info.merged], [1, 1, 1]);
  const e = ref.rename(d, 'A', 'B');
  assert.deepStrictEqual([e.updated, e.settled, e.merged], [1, 1, 1]);
  assert.strictEqual(canSave(r.doc), true);
  roundTrips(r.doc);
});

/* ===================================================== round 3: kept joiners, variation selectors and tags */

const ENGLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
const SCOTLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
const PEOPLE = '\u{1F468}\u{1F469}\u{1F467}';
const FA_ZWNJ = '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645';
const FA_PLAIN = '\u0645\u06CC\u062E\u0648\u0627\u0647\u0645';

test('names (round 3): capital sharp S matches ß and SS on add, rename and open', () => {
  const { asFile } = require('./helpers.js');
  for (const stored of ['STRASSE', 'stra\u00DFe', 'STRA\u1E9EE']) {
    const d = doc([N(stored), N('Other')]);
    const before = JSON.stringify(d);
    for (const n of ['STRA\u1E9EE', 'stra\u00DFe', 'Strasse', ' STRA\u1E9EE\u200B ']) {
      assert.strictEqual(refusedWith(addNode(d, n), d, before, 'duplicate-name').otherName, stored, JSON.stringify([stored, n]));
      assert.strictEqual(refusedWith(renameNode(d, 'Other', n), d, before, 'duplicate-name').otherName, stored);
    }
    // Its own other case forms are allowed.
    assert.strictEqual(ok(renameNode(d, stored, 'STRA\u1E9EE' === stored ? 'strasse' : 'STRA\u1E9EE')).info.changed, true);
  }
  const r = parseOntology(JSON.stringify(asFile([N('STRA\u1E9EE'), N('stra\u00DFe')])));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.code, 'duplicate-name');
});

test('names (round 3): flags, emoji families, heart with VS16, Persian ZWNJ and kanji variants stay distinct', () => {
  const { asFile } = require('./helpers.js');
  const pairs = [
    [ENGLAND, SCOTLAND], [FAMILY, PEOPLE], ['\u2764\uFE0F', '\u2764'], ['1\uFE0F\u20E3', '1\u20E3'],
    [FA_ZWNJ, FA_PLAIN], ['\u0915\u094D\u200D\u0937', '\u0915\u094D\u0937'], ['\u845B\u{E0100}', '\u845B'],
    ['Dog\u200D', 'Dog'], ['Dog\uFE0F', 'Dog'], ['D\u200Cog', 'Dog']
  ];
  for (const [a, b] of pairs) {
    const d = doc([N(a)]);
    const r = ok(addNode(d, b));
    assert.deepStrictEqual(names(r.doc), [a, b]);
    const opened = parseOntology(JSON.stringify(asFile([N(a, [C(b, 'x')]), N(b, [C(a, 'y')])])));
    assert.strictEqual(opened.ok, true, JSON.stringify([a, b]) + (opened.ok ? '' : opened.error.message));
    assert.deepStrictEqual(findMissingTargets(opened.doc), []);
    roundTrips(opened.doc);
    // Renaming between the two forms works and updates the connection.
    const ren = ok(renameNode(d, a, b));
    assert.strictEqual(ren.doc.nodes[0].name, b);
  }
});

test('names (round 3): kept characters mixed with stripped ones', () => {
  const d = doc([N('D\u200Dog'), N('Dog\uFE0F'), N('Dog'), N('Other')]);
  const before = JSON.stringify(d);
  // Stripped characters (U+200B, U+00AD, U+2060) are still ignored around kept ones.
  const clashes = [
    ['D\u200B\u200Dog', 'D\u200Dog'], ['D\u200D\u00ADog', 'D\u200Dog'], ['d\u2060\u200DOG', 'D\u200Dog'],
    ['Dog\u200B\uFE0F', 'Dog\uFE0F'], ['DOG\uFE0F\u200B', 'Dog\uFE0F'], ['\u200Bdog\u00AD', 'Dog']
  ];
  for (const [n, other] of clashes) {
    assert.strictEqual(refusedWith(addNode(d, n), d, before, 'duplicate-name').otherName, other, JSON.stringify(n));
    assert.strictEqual(refusedWith(renameNode(d, 'Other', n), d, before, 'duplicate-name').otherName, other, JSON.stringify(n));
  }
  // A different kept character, or a kept one in a different place, is a different name.
  for (const n of ['D\u200Cog', 'Do\u200Dg', 'Dog\uFE0E', 'Dog\u200D\uFE0F', '\uFE0FDog']) {
    ok(addNode(d, n));
  }
  // Only spaces and invisible characters, kept or stripped, in any mix: blank.
  for (const n of ['\u200D', '\uFE0E', '\u{E0067}', '\u{E0100}', '\u200D \u200D', ' \u200B\uFE0F ', '\u00AD\u200C\u2060', '\u3000\u200D\u00A0', ENGLAND.slice(2)]) {
    refusedWith(addNode(d, n), d, before, 'blank-name');
    refusedWith(renameNode(d, 'Dog', n), d, before, 'blank-name');
    assert.strictEqual(M.nameKey(n), '', JSON.stringify(n));
  }
  // The duplicate message mentions invisible characters.
  const e = refusedWith(addNode(d, 'dog\u200B'), d, before, 'duplicate-name');
  assert.match(e.message, /invisible characters/);
  assert.ok(e.message.includes('"Dog"'));
});

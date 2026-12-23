'use strict';

// Task 4: model edit rules for nodes - add, rename, describe, delete, and
// incoming connections. Every input doc is deep-frozen, so any write to it
// throws (strict mode).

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
const { randomDocs, asFile } = require('./helpers.js');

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

function names(d) {
  return d.nodes.map((n) => n.name);
}

function roundTrips(d) {
  const r = parseOntology(serializeOntology(d));
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.doc, JSON.parse(JSON.stringify(d)));
}

/* ------------------------------------------------------------------ add */

test('T4 add: "Cat" goes last with an empty description and no connections; others are shared', () => {
  const d = animals();
  const r = ok(addNode(d, 'Cat'));
  assert.notStrictEqual(r.doc, d);
  assert.deepStrictEqual(names(r.doc), ['Living thing', 'Animal', 'Dog', 'Person', 'Cat']);
  assert.deepStrictEqual(r.doc.nodes[4], { name: 'Cat', description: '', connections: [] });
  assert.deepStrictEqual(r.info, { changed: true, name: 'Cat', index: 4, settled: 0 });
  for (let i = 0; i < 4; i++) assert.strictEqual(r.doc.nodes[i], d.nodes[i]);
  roundTrips(r.doc);
});

test('T4 add: surrounding spaces are removed from the name', () => {
  const r = ok(addNode(animals(), '  Cat  '));
  assert.strictEqual(r.doc.nodes[4].name, 'Cat');
  assert.strictEqual(r.info.name, 'Cat');
});

test('T4 add: a name matching another ignoring case, spaces or NFC form is refused (AC 6)', () => {
  const d = animals();
  for (const name of ['dog', ' DOG ', 'Dog']) {
    const e = refused(() => addNode(d, name), d, 'duplicate-name');
    assert.strictEqual(e.field, 'name');
    assert.strictEqual(e.otherName, 'Dog');
    assert.strictEqual(e.message, 'There is already a node called "Dog". Names must be different, ignoring capital letters,' +
      ' spaces at the start or end, invisible characters, and how accented letters are stored.');
  }
  const cafe = doc([node('Caf\u00e9')]);
  const e = refused(() => addNode(cafe, 'Cafe\u0301'), cafe, 'duplicate-name');
  assert.strictEqual(e.otherName, 'Caf\u00e9');
});

test('T4 add: blank names are refused', () => {
  const d = animals();
  for (const name of ['', '   ', '\u00A0', '\n\t']) {
    const e = refused(() => addNode(d, name), d, 'blank-name');
    assert.strictEqual(e.message, 'Type a name. It can\'t be blank or only spaces.');
  }
});

test('T4 add: an unencodable name is refused', () => {
  const d = animals();
  const e = refused(() => addNode(d, 'a\uD800b'), d, 'unencodable-name');
  assert.strictEqual(e.message, 'This name contains a broken character (an unpaired surrogate), so it can\'t be saved. Retype the name.');
});

test('T4 add: a non-text name or description is refused', () => {
  const d = animals();
  assert.strictEqual(refused(() => addNode(d, 42), d, 'wrong-type').message, 'The name must be text.');
  assert.strictEqual(refused(() => addNode(d, null), d, 'wrong-type').message, 'The name must be text.');
  assert.strictEqual(refused(() => addNode(d, 'Cat', 5), d, 'wrong-type').message, 'The description must be text.');
});

test('T4 add: a description given with the node is kept, with line endings made LF', () => {
  const r = ok(addNode(animals(), 'Cat', '  Small.\r\nFurry.\rQuiet  '));
  assert.strictEqual(r.doc.nodes[4].description, '  Small.\nFurry.\nQuiet  ');
});

test('T4 add: adding a missing target settles its connections and unblocks saving', () => {
  const d = doc([node('Dog', { connections: [{ to: 'Cat', label: 'chases' }, { to: 'cat', label: '' }] })]);
  assert.strictEqual(canSave(d), false);
  const r = ok(addNode(d, 'Cat'));
  assert.strictEqual(r.info.settled, 1);
  assert.strictEqual(r.info.message, '1 connection that pointed to a missing node now points to "Cat".');
  assert.deepStrictEqual(findMissingTargets(r.doc).map((m) => m.to), ['cat']);

  const d2 = doc([node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] }), node('Bird', { connections: [{ to: 'Cat', label: '' }] })]);
  const r2 = ok(addNode(d2, ' Cat '));
  assert.strictEqual(r2.info.settled, 2);
  assert.strictEqual(r2.info.message, '2 connections that pointed to a missing node now point to "Cat".');
  assert.strictEqual(canSave(r2.doc), true);
  roundTrips(r2.doc);
});

/* ------------------------------------------------- fuller name matching */

// The file is refused as duplicate-name when it holds both names.
function fileRefusesPair(a, b) {
  const r = parseOntology(JSON.stringify(asFile([node(a), node(b)])));
  assert.strictEqual(r.ok, false, JSON.stringify([a, b]));
  assert.strictEqual(r.error.code, 'duplicate-name');
  assert.strictEqual(r.error.nodeIndex, 1);
}

function fileAcceptsPair(a, b) {
  const r = parseOntology(JSON.stringify(asFile([node(a), node(b)])));
  assert.strictEqual(r.ok, true, r.ok ? '' : r.error.message);
  assert.deepStrictEqual(names(r.doc), [a, b]);
}

test('T4 names: invisible characters are ignored when checking for duplicates', () => {
  const d = doc([node('Dog')]);
  for (const name of ['Dog\u200B', '\u200BDog', 'Do\u00ADg', '\u2060Dog', 'Dog\u3164', '\uFEFFDog', ' \u200B dog ']) {
    const e = refused(() => addNode(d, name), d, 'duplicate-name');
    assert.strictEqual(e.otherName, 'Dog');
    assert.notStrictEqual(checkNodeName(d, name), null);
    fileRefusesPair('Dog', name);
  }
  // A node with an invisible character may be renamed to the plain form.
  const d2 = doc([node('Dog\u200B')]);
  assert.deepStrictEqual(names(ok(renameNode(d2, 'Dog\u200B', 'Dog')).doc), ['Dog']);
});

test('T4 names: full case matching makes "straße" match "STRASSE" and final sigma match sigma', () => {
  for (const [a, b] of [
    ['straße', 'STRASSE'], ['Straße', 'strasse'], ['straße', 'STRA\u1E9EE'], ['STRASSE', 'STRA\u1E9EE'], ['STRA\u1E9EE', 'strasse'],
    ['οδος', 'ΟΔΟΣ'], ['οδοσ', 'οδος'], ['ΟΔΟΣ', 'οδοσ'], ['ΣΟΦΙΑ', 'σοφια']
  ]) {
    const d = doc([node(a)]);
    const e = refused(() => addNode(d, b), d, 'duplicate-name');
    assert.strictEqual(e.otherName, a);
    fileRefusesPair(a, b);
    fileRefusesPair(b, a);
  }
  // A node may be renamed to another case of its own name under full matching.
  const d = doc([node('straße'), node('X', { connections: [{ to: 'straße', label: '' }] })]);
  const r = ok(renameNode(d, 'straße', 'STRASSE'));
  assert.deepStrictEqual(r.doc.nodes[1].connections, [{ to: 'STRASSE', label: '' }]);
  roundTrips(r.doc);
});

test('T4 names: a name of only spaces and invisible characters is blank', () => {
  const d = animals();
  for (const name of ['\u200B', ' \u200B ', '\u00AD\u2060', '\uFEFF', '\u200B\u00A0\u3164']) {
    refused(() => addNode(d, name), d, 'blank-name');
    refused(() => renameNode(d, 'Dog', name), d, 'blank-name');
    const r = parseOntology(JSON.stringify(asFile([node(name)])));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.code, 'blank-name');
  }
});

test('T4 names: an unpaired surrogate is still refused, even among invisible characters', () => {
  const d = animals();
  for (const name of ['\u200B\uD800', '\uDC00\u00AD', 'Dog\u200B\uD83D']) {
    refused(() => addNode(d, name), d, 'unencodable-name');
  }
  refused(() => renameNode(d, 'Dog', 'Dog\uD800'), d, 'unencodable-name');
});

const ENGLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
const SCOTLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';

test('T4 names: names differing by a visible character, a joiner, a variation selector or a tag stay distinct', () => {
  const pairs = [
    ['Dog', 'Dogs'], ['Dog', 'Do g'], ['Dog', 'Dóg'], ['Dog', 'Dog-'], ['ß', 's'], ['σ', 'ο'],
    ['\uD83D\uDC15', '\uD83D\uDC08'],                                   // dog, cat
    ['\uD83D\uDC15\u200D\uD83E\uDDBA', '\uD83D\uDC15'],               // service dog, dog: the joiner goes but the vest stays
    ['\uD83D\uDC4D\uD83C\uDFFB', '\uD83D\uDC4D\uD83C\uDFFF'],         // thumbs up, two skin tones
    ['\uD83C\uDDEC\uD83C\uDDE7', '\uD83C\uDDEB\uD83C\uDDF7'],         // two flags
    [ENGLAND, SCOTLAND],                                                // tag characters are kept
    ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F468}\u{1F469}\u{1F467}'], // joined family, three people
    ['\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645', '\u0645\u06CC\u062E\u0648\u0627\u0647\u0645'], // Persian, with and without ZWNJ
    ['\u2764\uFE0F', '\u2764'],                                         // emoji-style and text-style heart
    ['Dog\u200D', 'Dog'], ['Dog\uFE0F', 'Dog'], ['D\u200Cog', 'Dog'], ['Dog\u{E0100}', 'Dog']
  ];
  for (const [a, b] of pairs) {
    const d = doc([node(a)]);
    const r = ok(addNode(d, b));
    assert.deepStrictEqual(names(r.doc), [a, b]);
    fileAcceptsPair(a, b);
  }
});

test('T4 names: a name of only kept joiners, variation selectors or tags is blank', () => {
  const d = animals();
  for (const name of ['\u200D', '\uFE0F', ' \u200C ', '\u200B\u200D', '\u{E0100}', '\u200D \u{E007F}']) {
    assert.strictEqual(checkNodeName(d, name.trim()).code, 'blank-name', JSON.stringify(name));
    refused(() => addNode(d, name), d, 'blank-name');
    refused(() => renameNode(d, 'Dog', name), d, 'blank-name');
    const r = parseOntology(JSON.stringify(asFile([node(name)])));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error.code, 'blank-name');
  }
  // A missing target of only a joiner cannot be created.
  const m = findMissingTargets(doc([node('A', { connections: [{ to: '\u200D', label: '' }] })]));
  assert.deepStrictEqual(m.map((x) => [x.to, x.canCreate]), [['\u200D', false]]);
  // Kept characters next to a visible one still count, so these names are distinct.
  const r = ok(addNode(doc([node('x')]), 'x\u200D'));
  assert.deepStrictEqual(names(r.doc), ['x', 'x\u200D']);
});

test('T4 names: stored names and "to" matching stay exact', () => {
  const d = doc([node('Dog\u200B', { description: 'x' }), node('X', { connections: [{ to: 'Dog', label: '' }, { to: 'Dog\u200B', label: '' }] })]);
  assert.strictEqual(findNodeIndex(d, 'Dog'), -1);
  assert.deepStrictEqual(incomingConnections(d, 'Dog\u200B'), [{ from: 'X', to: 'Dog\u200B', label: '' }]);
  const missing = findMissingTargets(d);
  assert.deepStrictEqual(missing.map((m) => [m.to, m.canCreate]), [['Dog', false]]);
  const r = ok(addNode(doc([node('Cat')]), 'stra\u00DFe\u200B'));
  assert.strictEqual(r.doc.nodes[1].name, 'stra\u00DFe\u200B');
  roundTrips(r.doc);
});

/* -------------------------------------------------------- checkNodeName */

test('T4 checkNodeName: gives the same result for padded and trimmed names, and lets a node keep its own name', () => {
  const d = animals();
  assert.strictEqual(checkNodeName(d, 'Cat'), null);
  assert.strictEqual(checkNodeName(d, '  Cat  '), null);
  assert.deepStrictEqual(checkNodeName(d, ' dog '), checkNodeName(d, 'dog'));
  assert.strictEqual(checkNodeName(d, 'dog').code, 'duplicate-name');
  assert.strictEqual(checkNodeName(d, 'dog', 'Dog'), null);
  assert.strictEqual(checkNodeName(d, ' DOG ', 'Dog'), null);
  assert.strictEqual(checkNodeName(d, 'animal', 'Dog').code, 'duplicate-name');
  assert.strictEqual(checkNodeName(d, ' ', 'Dog').code, 'blank-name');
  assert.strictEqual(checkNodeName(d, 7).code, 'wrong-type');
});

/* --------------------------------------------------------------- rename */

test('T4 rename: Animal to Creature updates the connections from Dog and Person (AC 4)', () => {
  const d = animals();
  const r = ok(renameNode(d, 'Animal', 'Creature'));
  assert.deepStrictEqual(names(r.doc), ['Living thing', 'Creature', 'Dog', 'Person']);
  assert.deepStrictEqual(r.doc.nodes[2].connections, [{ to: 'Creature', label: 'is a' }]);
  assert.deepStrictEqual(r.doc.nodes[3].connections, [{ to: 'Creature', label: 'is a' }, { to: 'Dog', label: 'owns' }]);
  assert.strictEqual(r.doc.nodes[3].connections[1], d.nodes[3].connections[1]);
  assert.strictEqual(r.doc.nodes[1].connections, d.nodes[1].connections);
  assert.strictEqual(r.doc.nodes[0], d.nodes[0]);
  assert.deepStrictEqual(r.info, { changed: true, oldName: 'Animal', name: 'Creature', updated: 2, settled: 0, merged: 0 });
  assert.strictEqual(r.doc.nodes[1].description, d.nodes[1].description);
  roundTrips(r.doc);
});

test('T4 rename: a self-loop is updated too', () => {
  const d = doc([node('Person', { connections: [{ to: 'Person', label: 'knows' }] })]);
  const r = ok(renameNode(d, 'Person', 'Human'));
  assert.deepStrictEqual(r.doc.nodes, [{ name: 'Human', description: '', connections: [{ to: 'Human', label: 'knows' }] }]);
  assert.strictEqual(r.info.updated, 1);
});

test('T4 rename: a node may take another case of its own name', () => {
  const d = animals();
  const r = ok(renameNode(d, 'Dog', 'dog'));
  assert.strictEqual(r.doc.nodes[2].name, 'dog');
  assert.deepStrictEqual(r.doc.nodes[3].connections[1], { to: 'dog', label: 'owns' });
  assert.strictEqual(r.info.updated, 1);
  roundTrips(r.doc);
});

test('T4 rename: the same name, with or without spaces, is a no-op returning the same doc', () => {
  const d = animals();
  for (const name of ['Dog', ' Dog ']) {
    const r = ok(renameNode(d, 'Dog', name));
    assert.strictEqual(r.doc, d);
    assert.strictEqual(r.info.changed, false);
  }
});

test('T4 rename: another node\'s name, a blank name or an unencodable name is refused', () => {
  const d = animals();
  for (const name of ['Animal', 'animal', ' PERSON ']) {
    const e = refused(() => renameNode(d, 'Dog', name), d, 'duplicate-name');
    assert.ok(['Animal', 'Person'].includes(e.otherName));
  }
  refused(() => renameNode(d, 'Dog', '   '), d, 'blank-name');
  refused(() => renameNode(d, 'Dog', ''), d, 'blank-name');
  refused(() => renameNode(d, 'Dog', 'D\uDC00g'), d, 'unencodable-name');
  refused(() => renameNode(d, 'Dog', undefined), d, 'wrong-type');
});

test('T4 rename: an unknown old name is refused as node-not-found', () => {
  const d = animals();
  const e = refused(() => renameNode(d, 'Cat', 'Kitten'), d, 'node-not-found');
  assert.strictEqual(e.name, 'Cat');
  assert.strictEqual(e.message, 'There is no node called "Cat". It may have been renamed or deleted.');
  refused(() => renameNode(d, 'dog', 'Hound'), d, 'node-not-found');
  refused(() => renameNode(d, 3, 'Hound'), d, 'node-not-found');
});

test('T4 rename: renaming to a missing target settles its connections', () => {
  const d = doc([
    node('Dog', { connections: [{ to: 'Cat', label: 'chases' }] }),
    node('Kitten', { connections: [] }),
    node('Bird', { connections: [{ to: 'Cat', label: 'fears' }] })
  ]);
  const r = ok(renameNode(d, 'Kitten', 'Cat'));
  assert.strictEqual(r.info.settled, 2);
  assert.strictEqual(r.info.updated, 0);
  assert.strictEqual(r.info.merged, 0);
  assert.strictEqual(r.info.message, '2 connections that pointed to a missing node now point to "Cat".');
  assert.strictEqual(canSave(r.doc), true);
  assert.strictEqual(r.doc.nodes[0], d.nodes[0]);
});

test('T4 rename: connections that become exact repeats are merged, keeping the first', () => {
  const d = doc([
    node('X', { connections: [{ to: 'Old', label: 'is a' }, { to: 'Other', label: 'likes' }, { to: 'New', label: 'is a' }] }),
    node('Old'),
    node('Other')
  ]);
  const r = ok(renameNode(d, 'Old', 'New'));
  assert.deepStrictEqual(r.doc.nodes[0].connections, [{ to: 'New', label: 'is a' }, { to: 'Other', label: 'likes' }]);
  assert.strictEqual(r.doc.nodes[0].connections[1], d.nodes[0].connections[1]);
  assert.deepStrictEqual(r.info, {
    changed: true, oldName: 'Old', name: 'New', updated: 1, settled: 1, merged: 1,
    message: '1 connection that pointed to a missing node now points to "New".' +
      ' 1 connection became an exact repeat of another and was removed.'
  });
  roundTrips(r.doc);
});

test('T4 rename: the plural merge message', () => {
  const d = doc([
    node('X', { connections: [{ to: 'Old', label: 'a' }, { to: 'Old', label: 'b' }, { to: 'New', label: 'a' }, { to: 'New', label: 'b' }] }),
    node('Old')
  ]);
  const r = ok(renameNode(d, 'Old', 'New'));
  assert.strictEqual(r.info.merged, 2);
  assert.strictEqual(r.info.message, '2 connections that pointed to a missing node now point to "New".' +
    ' 2 connections became exact repeats of others and were removed.');
});

test('T4 rename: a near-miss missing target is left alone', () => {
  const d = doc([
    node('Animal'),
    node('Dog', { connections: [{ to: 'animal', label: 'is a' }, { to: ' Animal', label: '' }, { to: 'Animal', label: 'is a' }] })
  ]);
  const r = ok(renameNode(d, 'Animal', 'Creature'));
  assert.deepStrictEqual(r.doc.nodes[1].connections, [
    { to: 'animal', label: 'is a' }, { to: ' Animal', label: '' }, { to: 'Creature', label: 'is a' }
  ]);
  assert.strictEqual(r.info.updated, 1);
});

test('T4 rename: a name stored with surrounding spaces can be renamed to its trimmed form', () => {
  const d = doc([node(' Dog '), node('Cat', { connections: [{ to: ' Dog ', label: 'fears' }] })]);
  const r = ok(renameNode(d, ' Dog ', 'Dog'));
  assert.strictEqual(r.info.changed, true);
  assert.deepStrictEqual(names(r.doc), ['Dog', 'Cat']);
  assert.deepStrictEqual(r.doc.nodes[1].connections, [{ to: 'Dog', label: 'fears' }]);
  // Typed with other padding, the name is trimmed as usual.
  const r2 = ok(renameNode(d, ' Dog ', '  Dog\t'));
  assert.deepStrictEqual(names(r2.doc), ['Dog', 'Cat']);
});

test('T4 rename: passing back a padded stored name unchanged is a no-op', () => {
  const d = doc([node(' Dog '), node('Cat', { connections: [{ to: ' Dog ', label: 'fears' }] })]);
  const r = ok(renameNode(d, ' Dog ', ' Dog '));
  assert.strictEqual(r.doc, d);
  assert.deepStrictEqual(r.info, { changed: false, oldName: ' Dog ', name: ' Dog ', updated: 0, settled: 0, merged: 0 });
});

test('T4 rename: a repeat made inside the renamed node\'s own list is merged, keeping the first', () => {
  const d = doc([node('A', { connections: [{ to: 'B', label: 'r' }, { to: 'A', label: 'r' }] })]);
  const r = ok(renameNode(d, 'A', 'B'));
  assert.deepStrictEqual(r.doc.nodes, [{ name: 'B', description: '', connections: [{ to: 'B', label: 'r' }] }]);
  assert.strictEqual(r.doc.nodes[0].connections[0], d.nodes[0].connections[0]);
  assert.strictEqual(r.info.updated, 1);
  assert.strictEqual(r.info.settled, 1);
  assert.strictEqual(r.info.merged, 1);
  roundTrips(r.doc);
});

/* ---------------------------------------------------------- description */

test('T4 description: line breaks and surrounding spaces are kept; CR and CRLF become LF', () => {
  const d = animals();
  let r = ok(setDescription(d, 'Dog', 'a\nb\n\nc'));
  assert.strictEqual(r.doc.nodes[2].description, 'a\nb\n\nc');
  assert.deepStrictEqual(r.info, { changed: true, name: 'Dog' });
  assert.strictEqual(r.doc.nodes[2].connections, d.nodes[2].connections);
  assert.strictEqual(r.doc.nodes[3], d.nodes[3]);
  roundTrips(r.doc);
  r = ok(setDescription(d, 'Dog', 'a\r\nb\rc'));
  assert.strictEqual(r.doc.nodes[2].description, 'a\nb\nc');
  r = ok(setDescription(d, 'Dog', '  padded  '));
  assert.strictEqual(r.doc.nodes[2].description, '  padded  ');
  r = ok(setDescription(d, 'Dog', ''));
  assert.strictEqual(r.doc.nodes[2].description, '');
});

test('T4 description: an unchanged value, or one differing only by line endings, is a no-op', () => {
  const d = animals();
  let r = ok(setDescription(d, 'Dog', 'A domesticated animal.'));
  assert.strictEqual(r.doc, d);
  assert.deepStrictEqual(r.info, { changed: false, name: 'Dog' });
  const d2 = doc([node('Dog', { description: 'a\r\nb' })]);
  r = ok(setDescription(d2, 'Dog', 'a\nb'));
  assert.strictEqual(r.doc, d2);
  r = ok(setDescription(d2, 'Dog', 'a\rb'));
  assert.strictEqual(r.doc, d2);
});

test('T4 description: a non-text value or unknown node is refused', () => {
  const d = animals();
  assert.strictEqual(refused(() => setDescription(d, 'Dog', null), d, 'wrong-type').message, 'The description must be text.');
  refused(() => setDescription(d, 'Dog', 12), d, 'wrong-type');
  refused(() => setDescription(d, 'Cat', 'x'), d, 'node-not-found');
});

/* --------------------------------------------------------------- delete */

test('T4 delete: Animal goes with its three connections (AC 5)', () => {
  const d = animals();
  const r = ok(deleteNode(d, 'Animal'));
  assert.deepStrictEqual(names(r.doc), ['Living thing', 'Dog', 'Person']);
  assert.deepStrictEqual(r.doc.nodes[1].connections, []);
  assert.deepStrictEqual(r.doc.nodes[2].connections, [{ to: 'Dog', label: 'owns' }]);
  assert.strictEqual(r.doc.nodes[2].connections[0], d.nodes[3].connections[1]);
  assert.strictEqual(r.doc.nodes[0], d.nodes[0]);
  assert.deepStrictEqual(r.info, { changed: true, name: 'Animal', index: 1, removed: 3, message: 'Deleted "Animal" and its 3 connections.' });
  assert.deepStrictEqual(findMissingTargets(r.doc), []);
  roundTrips(r.doc);
});

test('T4 delete: a self-loop counts once, and the node\'s own missing targets count', () => {
  let d = doc([
    node('A', { connections: [{ to: 'A', label: 'likes' }] }),
    node('B', { connections: [{ to: 'A', label: '' }] })
  ]);
  let r = ok(deleteNode(d, 'A'));
  assert.strictEqual(r.info.removed, 2);
  assert.deepStrictEqual(r.doc.nodes, [{ name: 'B', description: '', connections: [] }]);

  d = doc([node('A', { connections: [{ to: 'Ghost', label: '' }, { to: 'B', label: 'x' }] }), node('B')]);
  r = ok(deleteNode(d, 'A'));
  assert.strictEqual(r.info.removed, 2);
  assert.strictEqual(r.doc.nodes[0], d.nodes[1]);
});

test('T4 delete: the messages for 0 and 1 connections', () => {
  let r = ok(deleteNode(doc([node('Animal'), node('B')]), 'Animal'));
  assert.strictEqual(r.info.removed, 0);
  assert.strictEqual(r.info.message, 'Deleted "Animal". It had no connections.');
  r = ok(deleteNode(doc([node('Animal'), node('B', { connections: [{ to: 'Animal', label: '' }] })]), 'Animal'));
  assert.strictEqual(r.info.removed, 1);
  assert.strictEqual(r.info.message, 'Deleted "Animal" and its 1 connection.');
});

test('T4 delete: an unknown name is refused', () => {
  const d = animals();
  const e = refused(() => deleteNode(d, 'Cat'), d, 'node-not-found');
  assert.strictEqual(e.message, 'There is no node called "Cat". It may have been renamed or deleted.');
  refused(() => deleteNode(d, 'animal'), d, 'node-not-found');
});

test('T4 delete: no new missing targets appear', () => {
  const d = doc([
    node('A', { connections: [{ to: 'Ghost', label: '' }] }),
    node('B', { connections: [{ to: 'A', label: '' }, { to: 'Ghost', label: 'x' }, { to: 'a', label: '' }] }),
    node('C', { connections: [{ to: 'B', label: '' }] })
  ]);
  const before = findMissingTargets(d).map((m) => JSON.stringify([m.nodeName, m.to, m.label]));
  for (const name of ['A', 'B', 'C']) {
    const after = findMissingTargets(ok(deleteNode(d, name)).doc).map((m) => JSON.stringify([m.nodeName, m.to, m.label]));
    for (const m of after) assert.ok(before.includes(m), name + ': ' + m);
  }
});

/* ------------------------------------------------- incoming connections */

test('T4 incoming: worked out from other nodes, in order', () => {
  const d = animals();
  assert.deepStrictEqual(incomingConnections(d, 'Animal'), [
    { from: 'Dog', to: 'Animal', label: 'is a' },
    { from: 'Person', to: 'Animal', label: 'is a' }
  ]);
  assert.deepStrictEqual(incomingConnections(d, 'Dog'), [{ from: 'Person', to: 'Dog', label: 'owns' }]);
  assert.deepStrictEqual(incomingConnections(d, 'Person'), []);
  assert.deepStrictEqual(incomingConnections(d, 'Cat'), []);
  assert.deepStrictEqual(incomingConnections(d, 'animal'), []);
  const loop = doc([node('P', { connections: [{ to: 'P', label: 'knows' }] })]);
  assert.deepStrictEqual(incomingConnections(loop, 'P'), [{ from: 'P', to: 'P', label: 'knows' }]);
});

test('T4 incoming: follows renames and deletes, and nothing extra is stored on nodes', () => {
  const d = animals();
  const renamed = ok(renameNode(d, 'Dog', 'Hound')).doc;
  assert.deepStrictEqual(incomingConnections(renamed, 'Hound'), [{ from: 'Person', to: 'Hound', label: 'owns' }]);
  assert.deepStrictEqual(incomingConnections(renamed, 'Animal'), [
    { from: 'Hound', to: 'Animal', label: 'is a' },
    { from: 'Person', to: 'Animal', label: 'is a' }
  ]);
  const deleted = ok(deleteNode(renamed, 'Person')).doc;
  assert.deepStrictEqual(incomingConnections(deleted, 'Hound'), []);
  assert.deepStrictEqual(incomingConnections(deleted, 'Animal'), [{ from: 'Hound', to: 'Animal', label: 'is a' }]);
  const added = ok(addNode(deleted, 'Cat')).doc;
  for (const x of [d, renamed, deleted, added]) {
    for (const n of x.nodes) {
      assert.deepStrictEqual(Object.keys(n).sort(), ['connections', 'description', 'name']);
      for (const c of n.connections) assert.deepStrictEqual(Object.keys(c).sort(), ['label', 'to']);
    }
  }
});

test('T4 findNodeIndex: exact match or -1', () => {
  const d = animals();
  assert.strictEqual(findNodeIndex(d, 'Dog'), 2);
  assert.strictEqual(findNodeIndex(d, 'dog'), -1);
  assert.strictEqual(findNodeIndex(d, ' Dog'), -1);
  assert.strictEqual(findNodeIndex(d, 'Cat'), -1);
});

/* --------------------------------------------------------- immutability */

test('T4 immutability: every edit on the 200 random docs leaves the input unchanged and saves cleanly', () => {
  for (const raw of randomDocs()) {
    const d = deepFreeze(raw);
    const snapshot = JSON.stringify(d);
    const results = [
      addNode(d, 'New node', 'x\r\ny'),
      addNode(d, d.nodes.length ? d.nodes[0].name.toUpperCase() : ''),
      addNode(d, '')
    ];
    d.nodes.forEach((n, i) => {
      results.push(renameNode(d, n.name, 'Renamed ' + i));
      if (d.nodes.length > 1) results.push(renameNode(d, n.name, d.nodes[(i + 1) % d.nodes.length].name));
      results.push(renameNode(d, n.name, ''));
      results.push(setDescription(d, n.name, 'new\rtext'));
      results.push(setDescription(d, n.name, n.description));
      results.push(deleteNode(d, n.name));
    });
    results.push(deleteNode(d, 'not a node'));
    results.push(renameNode(d, 'not a node', 'x'));
    for (const r of results) {
      assert.strictEqual(JSON.stringify(d), snapshot);
      if (!r.ok) continue;
      const back = parseOntology(serializeOntology(r.doc));
      assert.strictEqual(back.ok, true);
      assert.ok(!back.warnings.some((w) => w.code === 'repeats-removed'));
      assert.deepStrictEqual(back.doc, JSON.parse(JSON.stringify(r.doc)));
    }
  }
});

/* -------------------------------------------------------- unusual names */

test('T4 unusual names: __proto__, constructor and <script> work in add, rename and delete', () => {
  const d = animals();
  for (const name of ['__proto__', 'constructor', '<script>alert(1)</script>', 'hasOwnProperty', 'toString']) {
    const added = ok(addNode(d, name));
    assert.strictEqual(added.doc.nodes[4].name, name);
    assert.strictEqual(findNodeIndex(added.doc, name), 4);
    refused(() => addNode(added.doc, name.toUpperCase()), added.doc, 'duplicate-name');
    const linked = ok(renameNode(added.doc, 'Animal', name + ' 2'));
    const renamed = ok(renameNode(linked.doc, 'Dog', name.toUpperCase() + '!'));
    assert.strictEqual(renamed.doc.nodes[2].name, name.toUpperCase() + '!');
    const back = ok(renameNode(renamed.doc, name, 'Plain'));
    assert.strictEqual(back.doc.nodes[4].name, 'Plain');
    const del = ok(deleteNode(added.doc, name));
    assert.deepStrictEqual(del.doc, JSON.parse(JSON.stringify(d)));
    assert.strictEqual(del.info.message, 'Deleted "' + name + '". It had no connections.');
    roundTrips(renamed.doc);
  }
  const d2 = doc([node('__proto__'), node('X', { connections: [{ to: '__proto__', label: 'p' }] })]);
  const r = ok(renameNode(d2, '__proto__', 'constructor'));
  assert.deepStrictEqual(r.doc.nodes[1].connections, [{ to: 'constructor', label: 'p' }]);
  assert.strictEqual(ok(deleteNode(d2, '__proto__')).info.removed, 1);
  assert.deepStrictEqual(incomingConnections(d2, '__proto__'), [{ from: 'X', to: '__proto__', label: 'p' }]);
});

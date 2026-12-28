'use strict';

// Tester checks for the example ontology on first open (spec "Files"),
// using the stand-in page sliced from task15.test.js as example-on-open.test.js does.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const EXAMPLE = fs.readFileSync(path.join(ROOT, 'aerospacemetal.json'), 'utf8');

const T15 = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const FCOSE = 'ctx.cytoscapeFcose = function () {};';
const harness = T15.slice(T15.indexOf('function makeDom()'), T15.indexOf('const nameBox'))
  .replace(FCOSE, FCOSE + ' if (o.fetch) ctx.fetch = o.fetch;');
assert.ok(harness.includes('ctx.fetch = o.fetch'), 'task15.test.js harness changed: update the slice');
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate', harness + '\nreturn bootPage;')(
  vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);

const ok = () => Promise.resolve({ ok: true, text: () => Promise.resolve(EXAMPLE) });
const later = () => { let arrive; const fetch = () => new Promise((r) => { arrive = r; }); return { fetch, arrive: () => arrive({ ok: true, text: () => Promise.resolve(EXAMPLE) }) }; };
const unsaved = p => p.document.title.includes('(unsaved)');

test('example tester: New after the example gives an empty ontology.json with no unsaved mark', async () => {
  const p = bootPage({ fetch: ok });
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'aerospacemetal.json');
  p.ctx.confirm = () => { throw new Error('no confirmation: the example has no unsaved changes'); };
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
  assert.deepStrictEqual(p.names(), []);
  assert.ok(!unsaved(p), p.document.title);
  assert.ok(p.document.title.startsWith('ontology.json'), p.document.title);
});

test('example tester: undo is not available right after the example opens', async () => {
  const p = bootPage({ fetch: ok });
  await p.settle();
  const count = p.names().length;
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing to undo.');
  assert.strictEqual(p.els['file-name'].value, 'aerospacemetal.json');
  assert.strictEqual(p.names().length, count);
  assert.ok(!unsaved(p), p.document.title);
});

test('example tester: an edit made before the example arrives is kept and the example is skipped', async () => {
  const f = later();
  const p = bootPage({ fetch: f.fetch });
  await p.settle();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Mine');
  p.key('Enter');
  await p.settle();
  assert.deepStrictEqual(p.names(), ['Mine']);
  f.arrive();
  await p.settle();
  assert.deepStrictEqual(p.names(), ['Mine'], 'the edit is kept');
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.ok(unsaved(p), 'the edit still counts as unsaved: ' + p.document.title);
});

test('example tester: renaming the file before the example arrives skips it', async () => {
  const f = later();
  const p = bootPage({ fetch: f.fetch });
  await p.settle();
  p.els['file-name'].value = 'mine.json';
  p.els['file-name'].fire('change');
  await p.settle();
  f.arrive();
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'mine.json');
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
});

test('example tester: a New node form left open (no edit yet) skips the example', async () => {
  const f = later();
  const p = bootPage({ fetch: f.fetch });
  await p.settle();
  p.els['btn-add-node'].fire('click');
  p.type('node-name', 'Half');
  f.arrive();
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'ontology.json');
  assert.strictEqual(p.els['node-name'].value, 'Half', 'the typing is kept');
});

test('example tester: the shipped example opens as an upload would, with no problems listed', async () => {
  const p = bootPage({ fetch: ok });
  await p.settle();
  assert.match(p.msg(), /^Opened aerospacemetal\.json: \d+ nodes, \d+ connections\./);
  assert.doesNotMatch(p.msg(), /problem|can't be downloaded/i);
  assert.ok(JSON.parse(EXAMPLE).nodes.length > 0);
});

test('example tester: a file name typed but not committed before the example arrives is kept', async () => {
  const f = later();
  const p = bootPage({ fetch: f.fetch });
  await p.settle();
  p.type('file-name', 'half-typed');
  f.arrive();
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'half-typed');
  assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
});

test('example tester: the example opens in the same tick it is checked, with no wait an edit could slip into', async () => {
  const f = later();
  const p = bootPage({ fetch: f.fetch });
  await p.settle();
  f.arrive();
  await new Promise(r => setImmediate(r)); // promises only: no timers or frames run
  assert.strictEqual(p.names().length, JSON.parse(EXAMPLE).nodes.length);
  assert.doesNotMatch(p.msg(), /Opening/);
});

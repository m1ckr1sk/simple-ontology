'use strict';

// The example ontology on first open (spec "Files"): app.js run against
// task15.test.js's stand-in DOM, with a fetch given to the page.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const { ctxText } = require('./helpers.js');
const EXAMPLE = fs.readFileSync(path.join(ROOT, 'aerospacemetal.json'), 'utf8');

const T15 = fs.readFileSync(path.join(__dirname, 'task15.test.js'), 'utf8');
const FCOSE = 'ctx.cytoscapeFcose = function () {};';
const harness = T15.slice(T15.indexOf('function makeDom()'), T15.indexOf('const nameBox'))
  .replace(FCOSE, FCOSE + ' if (o.fetch) ctx.fetch = o.fetch;');
assert.ok(harness.includes('ctx.fetch = o.fetch'), 'task15.test.js harness changed: update the slice');
const bootPage = new Function('vm', 'MODEL_SRC', 'APP_SRC', 'Buffer', 'setImmediate', harness + '\nreturn bootPage;')(
  vm, MODEL_SRC, APP_SRC, Buffer, setImmediate);

test('example: opens aerospacemetal.json on first load, with no unsaved changes', async () => {
  const asked = [];
  const p = bootPage({ fetch: (url) => { asked.push(url); return Promise.resolve({ ok: true, text: () => Promise.resolve(EXAMPLE) }); } });
  await p.settle();
  assert.deepStrictEqual(asked, ['aerospacemetal.json']);
  assert.strictEqual(p.els['file-name'].value, 'aerospacemetal.json');
  assert.strictEqual(p.names().length, JSON.parse(EXAMPLE).nodes.length);
  assert.ok(p.document.title.startsWith('aerospacemetal.json \u2013'), p.document.title); // no "(unsaved)"
});

test('example: a failed fetch leaves the empty ontology.json', async () => {
  for (const fetch of [() => Promise.reject(new Error('offline')), () => Promise.resolve({ ok: false, status: 404 }),
    () => Promise.resolve({ ok: true, text: () => Promise.resolve('not json') })]) {
    const p = bootPage({ fetch });
    await p.settle();
    assert.strictEqual(p.els['file-name'].value, 'ontology.json');
    assert.strictEqual(p.els['status-line'].textContent, '0 nodes, 0 connections');
    assert.strictEqual(p.msg(), '', 'silent');
  }
});

test('example: a file opened before the example arrives is kept', async () => {
  let arrive;
  const p = bootPage({ fetch: () => new Promise((r) => { arrive = r; }) });
  await p.open('mine.json', ctxText('{"nodes":[]}'));
  arrive({ ok: true, text: () => Promise.resolve(EXAMPLE) });
  await p.settle();
  assert.strictEqual(p.els['file-name'].value, 'mine.json');
});

'use strict';

// Task 13 tester's tests: selecting a node, its description and the panel.
// Edge cases for Model.nodeDetails and the pure helpers in app.js
// (moving focus between nodes, panning to show a node, placing the tip,
// where focus starts, the wording and the zoom-scaled widths), plus
// checks on the markup, the styles and the source that the browser checks
// rely on. Written from SPEC.md ("Reading the graph" 2 and 3,
// Accessibility, AC 12) and the Task 13 decisions in TASKS.md.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile } = require('./helpers.js');

const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

const animals = () => Model.parseOntology(ANIMALS).doc;
const node = (name, conns, description) => ({
  name,
  description: description === undefined ? '' : description,
  connections: (conns || []).map(([to, label]) => ({ to, label: label === undefined ? '' : label }))
});
// A doc as the model holds it, through the real file checks.
function opened(nodes) {
  const r = Model.parseOntology(JSON.stringify(asFile(nodes)));
  assert.ok(r.ok, 'test file should open: ' + JSON.stringify(r.error));
  return r.doc;
}

// ======================================================= Model.nodeDetails

test('T13 tester: nodeDetails - every node of animals.json, exactly', () => {
  const d = animals();
  assert.deepStrictEqual(Model.nodeDetails(d, 'Living thing'), {
    name: 'Living thing', description: 'Anything that is or was alive.',
    from: [], to: [{ from: 'Animal', label: 'is a' }]
  });
  assert.deepStrictEqual(Model.nodeDetails(d, 'Person'), {
    name: 'Person', description: 'A human being.',
    from: [{ to: 'Animal', label: 'is a', missing: false }, { to: 'Dog', label: 'owns', missing: false }],
    to: []
  });
  assert.deepStrictEqual(Model.nodeDetails(d, 'Dog'), {
    name: 'Dog', description: 'A domesticated animal.',
    from: [{ to: 'Animal', label: 'is a', missing: false }],
    to: [{ from: 'Person', label: 'owns' }]
  });
});

test('T13 tester: nodeDetails - names must match exactly (case, surrounding spaces, unknown, non-strings)', () => {
  const d = animals();
  for (const name of ['dog', 'DOG', ' Dog', 'Dog ', 'Dog\u200B', '', 'Cat', null, undefined, 42, {}, ['Dog']]) {
    assert.strictEqual(Model.nodeDetails(d, name), null, JSON.stringify(name));
  }
  for (const doc of [null, undefined, {}, { nodes: null }, { nodes: 'x' }, 5]) {
    assert.strictEqual(Model.nodeDetails(doc, 'Dog'), null);
  }
});

test('T13 tester: nodeDetails - loops, a node connected to itself several times, unlabelled and labelled repeats', () => {
  const d = opened([
    node('A', [['A'], ['A', 'x'], ['B'], ['B', 'y'], ['Ghost', 'haunts'], ['ghost']], 'loops'),
    node('B', [['A', 'back'], ['A']])
  ]);
  const det = Model.nodeDetails(d, 'A');
  assert.deepStrictEqual(det.from, [
    { to: 'A', label: '', missing: false },
    { to: 'A', label: 'x', missing: false },
    { to: 'B', label: '', missing: false },
    { to: 'B', label: 'y', missing: false },
    { to: 'Ghost', label: 'haunts', missing: true },
    { to: 'ghost', label: '', missing: true }
  ]);
  // Its own loops first (A comes first in the file), then B's, in order.
  assert.deepStrictEqual(det.to, [
    { from: 'A', label: '' }, { from: 'A', label: 'x' },
    { from: 'B', label: 'back' }, { from: 'B', label: '' }
  ]);
});

test('T13 tester: nodeDetails - a target that differs only by case or spaces is missing, not the node', () => {
  // Built directly: such a doc can come from edits that the file checks would warn about.
  const d = { nodes: [node('Dog', []), node('P', [['dog', 'owns'], [' Dog', 'feeds'], ['Dog', 'walks']])] };
  assert.deepStrictEqual(Model.nodeDetails(d, 'P').from.map(c => c.missing), [true, true, false]);
  assert.deepStrictEqual(Model.nodeDetails(d, 'Dog').to, [{ from: 'P', label: 'walks' }]);
});

test('T13 tester: nodeDetails - HTML, <script>, very long and bidi names are returned unchanged', () => {
  const long = 'L'.repeat(5000);
  const script = '<script>alert(1)</script>';
  const bidi = 'abc\u202Edef';
  const d = opened([node(script, [[long, '<b>x</b>']], '<img src=x onerror=alert(1)>'), node(long, [[bidi]]), node(bidi, [])]);
  const s = Model.nodeDetails(d, script);
  assert.strictEqual(s.name, script);
  assert.strictEqual(s.description, '<img src=x onerror=alert(1)>');
  assert.deepStrictEqual(s.from, [{ to: long, label: '<b>x</b>', missing: false }]);
  assert.strictEqual(Model.nodeDetails(d, long).to[0].from, script);
  assert.strictEqual(Model.nodeDetails(d, bidi).to[0].from, long);
});

test('T13 tester: nodeDetails - never throws on damaged docs, and does not change the doc', () => {
  const d = { nodes: [null, 5, { name: 7 }, { name: 'A', connections: [null, { to: 3 }, { to: 'B', label: 9 }, { to: 'A' }] }, { name: 'B' }] };
  const before = JSON.stringify(d);
  let r;
  assert.doesNotThrow(() => { r = Model.nodeDetails(d, 'A'); });
  if (r !== null) {
    assert.deepStrictEqual(r.from, [{ to: 'B', label: '', missing: false }, { to: 'A', label: '', missing: false }]);
  }
  assert.doesNotThrow(() => Model.nodeDetails(d, 'B'));
  assert.strictEqual(JSON.stringify(d), before);
  // The result is a copy: changing it leaves the doc alone.
  const a = animals();
  const det = Model.nodeDetails(a, 'Dog');
  det.from[0].to = 'Changed';
  det.to.push({ from: 'X', label: '' });
  assert.deepStrictEqual(Model.nodeDetails(a, 'Dog').from, [{ to: 'Animal', label: 'is a', missing: false }]);
  assert.strictEqual(a.nodes[2].connections[0].to, 'Animal');
});

test('T13 tester: nodeDetails - 3,000 loops on one node and 1,000 parallel connections answer quickly', () => {
  const loops = { nodes: [{ name: 'L', description: '', connections: Array.from({ length: 3000 }, (_, i) => ({ to: 'L', label: 'l' + i })) }] };
  const par = { nodes: [{ name: 'P', description: '', connections: Array.from({ length: 1000 }, (_, i) => ({ to: 'Q', label: 'r' + i })) }, { name: 'Q', description: '', connections: [] }] };
  let t = process.hrtime.bigint();
  const l = Model.nodeDetails(loops, 'L');
  const lms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.strictEqual(l.from.length, 3000);
  assert.strictEqual(l.to.length, 3000);
  assert.strictEqual(l.to[2999].label, 'l2999');
  t = process.hrtime.bigint();
  const q = Model.nodeDetails(par, 'Q');
  const qms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.strictEqual(q.to.length, 1000);
  assert.ok(lms < 200 && qms < 200, `took ${lms} ms and ${qms} ms`);
});

test('T13 tester: nodeDetails - 500 nodes and 1,000 connections, each node under 5 ms', () => {
  const nodes = Array.from({ length: 500 }, (_, i) => ({ name: 'N' + i, description: 'd' + i, connections: [] }));
  for (let i = 0; i < 1000; i++) nodes[i % 500].connections.push({ to: 'N' + ((i * 7 + 3) % 500), label: 'k' + (i % 5) });
  const doc = { nodes };
  const t = process.hrtime.bigint();
  for (let i = 0; i < 500; i++) Model.nodeDetails(doc, 'N' + i);
  const per = Number(process.hrtime.bigint() - t) / 1e6 / 500;
  assert.ok(per < 5, per + ' ms per node');
});

// ==================================================== nearestInDirection

const P = (id, x, y) => ({ id, x, y });

test('T13 tester: nearestInDirection - the four directions, with y growing downwards', () => {
  const pts = [P('c', 0, 0), P('r', 10, 0), P('l', -10, 0), P('u', 0, -10), P('d', 0, 10)];
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'right'), 'r');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'left'), 'l');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'up'), 'u');
  assert.strictEqual(app.nearestInDirection(pts, 'c', 'down'), 'd');
});

test('T13 tester: nearestInDirection - the 45 degree cone edge counts, just outside it does not', () => {
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 10)], 'a', 'right'), 'b');
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 10)], 'a', 'down'), 'b');
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 10.01)], 'a', 'right'), null);
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, -10.01)], 'a', 'right'), null);
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', -10, -10)], 'a', 'up'), 'b');
});

test('T13 tester: nearestInDirection - score is along + 2 x across', () => {
  // b: along 10, across 4 -> 18; c: along 17, across 0 -> 17; c wins.
  const pts = [P('a', 0, 0), P('b', 10, 4), P('c', 17, 0)];
  assert.strictEqual(app.nearestInDirection(pts, 'a', 'right'), 'c');
  // b: along 10, across 3 -> 16 beats c.
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', 10, 3), P('c', 17, 0)], 'a', 'right'), 'b');
});

test('T13 tester: nearestInDirection - ties go to the earlier point, in either order', () => {
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('x', 10, 2), P('y', 10, -2)], 'a', 'right'), 'x');
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('y', 10, -2), P('x', 10, 2)], 'a', 'right'), 'y');
  // The origin's position in the list does not matter.
  assert.strictEqual(app.nearestInDirection([P('y', 10, -2), P('x', 10, 2), P('a', 0, 0)], 'a', 'right'), 'y');
});

test('T13 tester: nearestInDirection - no wrap at the edges, nothing behind or level counts', () => {
  const row = [P('a', 0, 0), P('b', 100, 0), P('c', 200, 0)];
  assert.strictEqual(app.nearestInDirection(row, 'c', 'right'), null);
  assert.strictEqual(app.nearestInDirection(row, 'a', 'left'), null);
  assert.strictEqual(app.nearestInDirection(row, 'b', 'up'), null);
  assert.strictEqual(app.nearestInDirection(row, 'b', 'down'), null);
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0)], 'a', 'right'), null);
});

test('T13 tester: nearestInDirection - a point exactly on top of the origin is never chosen', () => {
  // Two nodes at the same spot: neither can be reached from the other by an arrow.
  assert.strictEqual(app.nearestInDirection([P('a', 5, 5), P('b', 5, 5)], 'a', 'right'), null);
  assert.strictEqual(app.nearestInDirection([P('a', 5, 5), P('b', 5, 5), P('c', 9, 5)], 'a', 'right'), 'c');
});

test('T13 tester: nearestInDirection - bad input gives null, never throws', () => {
  const pts = [P('a', 0, 0), P('b', 10, 0)];
  for (const dir of ['diagonal', '', 'Right', 'RIGHT', '__proto__', 'toString', 'constructor', null, undefined]) {
    assert.strictEqual(app.nearestInDirection(pts, 'a', dir), null, String(dir));
  }
  assert.strictEqual(app.nearestInDirection(pts, 'zzz', 'right'), null);
  assert.strictEqual(app.nearestInDirection(null, 'a', 'right'), null);
  assert.strictEqual(app.nearestInDirection('ab', 'a', 'right'), null);
  assert.strictEqual(app.nearestInDirection([null, P('a', 0, 0), undefined, P('b', 1, 0)], 'a', 'right'), 'b');
  assert.strictEqual(app.nearestInDirection([P('a', 0, 0), P('b', NaN, 0), P('c', Infinity, 0)], 'a', 'right'), null);
});

test('T13 tester: nearestInDirection - HTML and odd names are just ids', () => {
  const pts = [P('<script>', 0, 0), P('__proto__', 10, 0), P('constructor', -10, 0)];
  assert.strictEqual(app.nearestInDirection(pts, '<script>', 'right'), '__proto__');
  assert.strictEqual(app.nearestInDirection(pts, '__proto__', 'left'), '<script>');
});

test('T13 tester: nearestInDirection - walking right through 500 random points visits them left to right and stops', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pts = Array.from({ length: 500 }, (_, i) => P('n' + i, rnd() * 4000, rnd() * 3000));
  let at = 'n0';
  const seen = new Set([at]);
  for (let step = 0; step < 600; step++) {
    const next = app.nearestInDirection(pts, at, 'right');
    if (next === null) break;
    const a = pts.find(p => p.id === at), b = pts.find(p => p.id === next);
    assert.ok(b.x > a.x, 'moves right');
    assert.ok(!seen.has(next), 'never revisits');
    seen.add(next);
    at = next;
  }
  assert.strictEqual(app.nearestInDirection(pts, at, 'right'), null);
});

// ============================================================ panToShow

test('T13 tester: panToShow - inside or exactly at the margin needs no pan', () => {
  const size = { w: 800, h: 600 };
  assert.strictEqual(app.panToShow({ x1: 100, y1: 100, x2: 200, y2: 150 }, size, 40), null);
  assert.strictEqual(app.panToShow({ x1: 40, y1: 40, x2: 760, y2: 560 }, size, 40), null);
});

test('T13 tester: panToShow - each edge pans just enough to leave the margin', () => {
  const size = { w: 800, h: 600 };
  assert.deepStrictEqual(app.panToShow({ x1: -30, y1: 100, x2: 20, y2: 150 }, size, 40), { x: 70, y: 0 });
  assert.deepStrictEqual(app.panToShow({ x1: 780, y1: 100, x2: 900, y2: 150 }, size, 40), { x: -140, y: 0 });
  assert.deepStrictEqual(app.panToShow({ x1: 100, y1: 10, x2: 200, y2: 50 }, size, 40), { x: 0, y: 30 });
  assert.deepStrictEqual(app.panToShow({ x1: 100, y1: 590, x2: 200, y2: 640 }, size, 40), { x: 0, y: -80 });
  assert.deepStrictEqual(app.panToShow({ x1: -500, y1: -500, x2: -450, y2: -480 }, size, 40), { x: 540, y: 540 });
  // The box ends inside the view, margin px from the edge.
  const box = { x1: 1200, y1: 700, x2: 1300, y2: 760 };
  const d = app.panToShow(box, size, 40);
  assert.strictEqual(box.x2 + d.x, 760);
  assert.strictEqual(box.y2 + d.y, 560);
});

test('T13 tester: panToShow - a box larger than the view (with margins) is centred on that axis only', () => {
  const size = { w: 800, h: 600 };
  // 1,000 px wide, centred at 200: moved to the middle (400); y untouched.
  assert.deepStrictEqual(app.panToShow({ x1: -300, y1: 100, x2: 700, y2: 150 }, size, 40), { x: 200, y: 0 });
  // Already centred: no pan.
  assert.strictEqual(app.panToShow({ x1: -100, y1: 100, x2: 900, y2: 150 }, size, 40), null);
  // Exactly the room left by the margins still fits (no centring).
  assert.strictEqual(app.panToShow({ x1: 40, y1: 100, x2: 760, y2: 150 }, size, 40), null);
  const e = app.panToShow({ x1: 0, y1: 0, x2: 721, y2: 50 }, size, 40);
  assert.strictEqual(e.x, 400 - 360.5);
  assert.strictEqual(e.y, 40);
});

test('T13 tester: panToShow - no margin, a bad margin and bad input', () => {
  const size = { w: 800, h: 600 };
  assert.strictEqual(app.panToShow({ x1: 0, y1: 0, x2: 10, y2: 10 }, size), null);
  assert.strictEqual(app.panToShow({ x1: 0, y1: 0, x2: 10, y2: 10 }, size, -5), null);
  assert.deepStrictEqual(app.panToShow({ x1: -10, y1: 0, x2: 10, y2: 10 }, size, NaN), { x: 10, y: 0 });
  for (const [b, s] of [[null, size], [{ x1: 0, y1: 0, x2: 1, y2: 1 }, null], [{ x1: NaN, y1: 0, x2: 1, y2: 1 }, size],
    [{ x1: 0, y1: 0, x2: Infinity, y2: 1 }, size], [{ x1: 0, y1: 0, x2: 1, y2: 1 }, { w: 'x', h: 2 }], [{}, size]]) {
    assert.strictEqual(app.panToShow(b, s, 40), null);
  }
});

test('T13 tester: panToShow - a pan under half a pixel is no pan', () => {
  assert.strictEqual(app.panToShow({ x1: 39.6, y1: 100, x2: 50, y2: 110 }, { w: 800, h: 600 }, 40), null);
  assert.deepStrictEqual(app.panToShow({ x1: 39.4, y1: 100, x2: 50, y2: 110 }, { w: 800, h: 600 }, 40).y, 0);
});

// ========================================================== tipPlacement

const overlaps = (tip, size, box) => !(tip.top + size.h <= box.y1 || tip.top >= box.y2 || tip.left + size.w <= box.x1 || tip.left >= box.x2);

test('T13 tester: tipPlacement - centred above with the gap; below near the top edge', () => {
  const area = { w: 800, h: 600 };
  const tip = { w: 200, h: 60 };
  const mid = app.tipPlacement({ x1: 350, y1: 300, x2: 450, y2: 330 }, tip, area);
  assert.deepStrictEqual(mid, { left: 300, top: 232, placement: 'above' });
  const top = app.tipPlacement({ x1: 350, y1: 20, x2: 450, y2: 50 }, tip, area, 8);
  assert.deepStrictEqual(top, { left: 300, top: 58, placement: 'below' });
  // Room exactly: above at top 0.
  assert.strictEqual(app.tipPlacement({ x1: 350, y1: 68, x2: 450, y2: 90 }, tip, area, 8).placement, 'above');
  assert.strictEqual(app.tipPlacement({ x1: 350, y1: 67, x2: 450, y2: 90 }, tip, area, 8).placement, 'below');
});

test('T13 tester: tipPlacement - kept inside at the left and right edges and the bottom', () => {
  const area = { w: 800, h: 600 };
  const tip = { w: 200, h: 60 };
  const left = app.tipPlacement({ x1: -40, y1: 300, x2: 20, y2: 330 }, tip, area);
  assert.strictEqual(left.left, 0);
  const right = app.tipPlacement({ x1: 780, y1: 300, x2: 840, y2: 330 }, tip, area);
  assert.strictEqual(right.left, 600);
  const bottom = app.tipPlacement({ x1: 350, y1: 560, x2: 450, y2: 600 }, tip, area);
  assert.strictEqual(bottom.placement, 'above');
  assert.ok(bottom.top + tip.h <= area.h);
  for (const [b, p] of [[{ x1: -40, y1: 300, x2: 20, y2: 330 }, left], [{ x1: 780, y1: 300, x2: 840, y2: 330 }, right], [{ x1: 350, y1: 560, x2: 450, y2: 600 }, bottom]]) {
    assert.ok(!overlaps(p, tip, b), 'never over the node when it fits');
  }
});

test('T13 tester: tipPlacement - corners: inside the area and clear of the node', () => {
  const area = { w: 800, h: 600 };
  const tip = { w: 260, h: 90 };
  const boxes = [
    { x1: 0, y1: 0, x2: 80, y2: 30 }, { x1: 720, y1: 0, x2: 800, y2: 30 },
    { x1: 0, y1: 570, x2: 80, y2: 600 }, { x1: 720, y1: 570, x2: 800, y2: 600 }
  ];
  for (const b of boxes) {
    const p = app.tipPlacement(b, tip, area);
    assert.ok(p.left >= 0 && p.left + tip.w <= area.w, JSON.stringify(p));
    assert.ok(p.top >= 0 && p.top + tip.h <= area.h, JSON.stringify(p));
    assert.ok(!overlaps(p, tip, b), JSON.stringify({ b, p }));
  }
});

test('T13 tester: tipPlacement - no room either side goes where there is more, staying inside', () => {
  const area = { w: 300, h: 200 };
  const tip = { w: 200, h: 120 };
  const nearTop = app.tipPlacement({ x1: 100, y1: 40, x2: 200, y2: 120 }, tip, area);
  assert.strictEqual(nearTop.placement, 'below');
  assert.ok(nearTop.top >= 0 && nearTop.top + tip.h <= area.h);
  const nearBottom = app.tipPlacement({ x1: 100, y1: 90, x2: 200, y2: 170 }, tip, area);
  assert.strictEqual(nearBottom.placement, 'above');
  assert.strictEqual(nearBottom.top, 0);
});

test('T13 tester: tipPlacement - a tip wider or taller than the area starts at 0', () => {
  const p = app.tipPlacement({ x1: 100, y1: 100, x2: 150, y2: 120 }, { w: 500, h: 400 }, { w: 320, h: 300 });
  assert.strictEqual(p.left, 0);
  assert.ok(p.top >= 0);
});

// ============================================================ focusStart

test('T13 tester: focusStart - selected, else last focused, else nearest the centre', () => {
  const pts = [P('a', 0, 0), P('b', 100, 0), P('c', 50, 50)];
  assert.strictEqual(app.focusStart(pts, { x: 0, y: 0 }, 'b', 'c'), 'b');
  assert.strictEqual(app.focusStart(pts, { x: 0, y: 0 }, null, 'c'), 'c');
  assert.strictEqual(app.focusStart(pts, { x: 0, y: 0 }, 'gone', 'c'), 'c');
  assert.strictEqual(app.focusStart(pts, { x: 0, y: 0 }, 'gone', 'gone too'), 'a');
  assert.strictEqual(app.focusStart(pts, { x: 60, y: 45 }, null, null), 'c');
  assert.strictEqual(app.focusStart(pts, { x: 95, y: -5 }, undefined, undefined), 'b');
});

test('T13 tester: focusStart - ties go to the earlier point; empty or bad input gives null', () => {
  assert.strictEqual(app.focusStart([P('x', -10, 0), P('y', 10, 0)], { x: 0, y: 0 }, null, null), 'x');
  assert.strictEqual(app.focusStart([P('y', 10, 0), P('x', -10, 0)], { x: 0, y: 0 }, null, null), 'y');
  assert.strictEqual(app.focusStart([], { x: 0, y: 0 }, 'a', 'b'), null);
  assert.strictEqual(app.focusStart(null, { x: 0, y: 0 }, 'a', 'b'), null);
  assert.strictEqual(app.focusStart([P('a', 3, 4)], null, null, null), 'a');
  assert.strictEqual(app.focusStart([null, P('a', 3, 4)], { x: 0, y: 0 }, null, null), 'a');
  // A name that is an Object.prototype key is not "found" by accident.
  assert.strictEqual(app.focusStart([P('a', 0, 0)], { x: 0, y: 0 }, 'constructor', '__proto__'), 'a');
});

// =============================================================== wording

test('T13 tester: focusAnnouncement - animals.json, exact', () => {
  const d = animals();
  const det = name => Model.nodeDetails(d, name);
  assert.strictEqual(app.focusAnnouncement(det('Animal'), null), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it.');
  assert.strictEqual(app.focusAnnouncement(det('Animal'), 'Dog'), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Connected to Dog.');
  assert.strictEqual(app.focusAnnouncement(det('Animal'), 'Living thing'), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Connected to Living thing.');
  assert.strictEqual(app.focusAnnouncement(det('Animal'), 'Animal'), 'Animal. A living thing that eats and moves. 1 connection from it, 2 to it. Selected.');
  assert.strictEqual(app.focusAnnouncement(det('Living thing'), 'Dog'), 'Living thing. Anything that is or was alive. 0 connections from it, 1 to it.');
  assert.strictEqual(app.focusAnnouncement(det('Person'), null), 'Person. A human being. 2 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(null, null), '');
});

test('T13 tester: focusAnnouncement - no description, sentence endings, whitespace, big counts', () => {
  const d = opened([
    node('A', [['A']], ''), node('B', [], 'Is it?'), node('C', [], 'Ends here.  '), node('D', [], '   '),
    node('E', [], 'Wow!'), node('F', [], 'He said "Hi."')
  ]);
  const det = n => Model.nodeDetails(d, n);
  assert.strictEqual(app.focusAnnouncement(det('A'), 'A'), 'A. No description. 1 connection from it, 1 to it. Selected.');
  assert.strictEqual(app.focusAnnouncement(det('B'), null), 'B. Is it? 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(det('C'), null), 'C. Ends here. 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(det('D'), null), 'D. No description. 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(det('E'), null), 'E. Wow! 0 connections from it, 0 to it.');
  assert.strictEqual(app.focusAnnouncement(det('F'), null), 'F. He said "Hi." 0 connections from it, 0 to it.');
  const many = { name: 'M', description: 'x', from: Array.from({ length: 1000 }, () => ({ to: 'M', label: '', missing: false })), to: Array.from({ length: 3000 }, () => ({ from: 'M', label: '' })) };
  assert.strictEqual(app.focusAnnouncement(many, null), 'M. x. 1,000 connections from it, 3,000 to it.');
});

test('T13 tester: focusAnnouncement - a missing target of the same name as the selection does not count as connected', () => {
  const det = { name: 'A', description: '', from: [{ to: 'Dog', label: '', missing: true }], to: [] };
  assert.strictEqual(app.focusAnnouncement(det, 'Dog'), 'A. No description. 1 connection from it, 0 to it.');
  const viaIn = { name: 'A', description: '', from: [], to: [{ from: 'Dog', label: '' }] };
  assert.strictEqual(app.focusAnnouncement(viaIn, 'Dog'), 'A. No description. 0 connections from it, 1 to it. Connected to Dog.');
});

test('T13 tester: focusAnnouncement - long names and descriptions cut at 200 graphemes; HTML and bidi', () => {
  const det = { name: 'N'.repeat(250), description: 'D'.repeat(250), from: [], to: [] };
  const s = app.focusAnnouncement(det, null);
  assert.strictEqual(s, 'N'.repeat(200) + '\u2026. ' + 'D'.repeat(200) + '\u2026 0 connections from it, 0 to it.');
  const html = { name: '<script>alert(1)</script>', description: '<b>bold</b>', from: [], to: [] };
  assert.strictEqual(app.focusAnnouncement(html, null), '<script>alert(1)</script>. <b>bold</b>. 0 connections from it, 0 to it.');
  const bidi = { name: 'a\u202Eb', description: 'c\u2066d', from: [], to: [] };
  assert.strictEqual(app.focusAnnouncement(bidi, null), 'ab. cd. 0 connections from it, 0 to it.');
  // Emoji count as one grapheme each.
  const fam = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const em = { name: fam.repeat(201), description: 'x', from: [], to: [] };
  assert.ok(app.focusAnnouncement(em, null).startsWith(fam.repeat(200) + '\u2026. x.'));
});

test('T13 tester: the short phrases, exact', () => {
  assert.strictEqual(app.selectedAnnouncement('Dog'), 'Selected Dog. Its details are in the panel.');
  assert.strictEqual(app.selectedAnnouncement('<script>'), 'Selected <script>. Its details are in the panel.');
  assert.strictEqual(app.selectedAnnouncement('x'.repeat(201)), 'Selected ' + 'x'.repeat(200) + '\u2026. Its details are in the panel.');
  assert.strictEqual(app.noNodeFurther('right'), 'No node further right.');
  assert.strictEqual(app.noNodeFurther('left'), 'No node further left.');
  assert.strictEqual(app.noNodeFurther('up'), 'No node further up.');
  assert.strictEqual(app.noNodeFurther('down'), 'No node further down.');
  assert.strictEqual(app.SELECTION_CLEARED, 'Selection cleared.');
  assert.strictEqual(app.TIP_MORE, 'Select the node to read all of it.');
  assert.strictEqual(app.selectionNoteText('Dog'), 'Selected: Dog');
  assert.strictEqual(app.selectionNoteText('y'.repeat(40)), 'Selected: ' + 'y'.repeat(40));
  assert.strictEqual(app.selectionNoteText('y'.repeat(41)), 'Selected: ' + 'y'.repeat(40) + '\u2026');
  assert.strictEqual(app.selectionNoteText('a\u202Eb'), 'Selected: ab');
  // Updated in Task 14: the empty panel says how to add or edit a node.
  assert.strictEqual(app.panelEmptyText(false), 'Nothing selected. Press + Node to add a node.');
  // Updated in Task 17: a connection can be clicked too.
  assert.match(app.panelEmptyText(true), /^Nothing selected\. Click a node or a connection to see and edit/);
  assert.match(app.panelEmptyText(true), /Tab to the graph.*arrow keys.*Enter/);
});

test('T13 tester: tipContent - cut at exactly 300 graphemes, name at 200, "No description." for blank', () => {
  assert.deepStrictEqual(app.tipContent('Dog', 'A domesticated animal.'), { name: 'Dog', description: 'A domesticated animal.', empty: false, cut: false });
  assert.deepStrictEqual(app.tipContent('Dog', ''), { name: 'Dog', description: 'No description.', empty: true, cut: false });
  assert.deepStrictEqual(app.tipContent('Dog', ' \n\t '), { name: 'Dog', description: 'No description.', empty: true, cut: false });
  assert.strictEqual(app.tipContent('Dog', undefined).description, 'No description.');
  const d300 = 'z'.repeat(300);
  assert.deepStrictEqual(app.tipContent('A', d300), { name: 'A', description: d300, empty: false, cut: false });
  const c = app.tipContent('A', 'z'.repeat(301));
  assert.strictEqual(c.description, d300 + '\u2026');
  assert.strictEqual(c.cut, true);
  const fam = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  assert.strictEqual(app.tipContent('A', fam.repeat(300)).cut, false, 'emoji count as one each');
  assert.strictEqual(app.tipContent('A', fam.repeat(301)).description, fam.repeat(300) + '\u2026');
  assert.strictEqual(app.tipContent('n'.repeat(200), 'x').name, 'n'.repeat(200));
  assert.strictEqual(app.tipContent('n'.repeat(201), 'x').name, 'n'.repeat(200) + '\u2026');
  assert.strictEqual(app.tipContent(null, 'x').name, '');
});

test('T13 tester: tipContent and plainText - HTML stays as characters, line breaks and tabs kept, controls shown', () => {
  const s = '<script>alert(1)</script>\r\nline 2\rline 3\tTab \u202Eflip\u0000\u007F';
  assert.strictEqual(app.plainText(s), '<script>alert(1)</script>\nline 2\nline 3\tTab flip\uFFFD\uFFFD');
  assert.strictEqual(app.tipContent('<img src=x onerror=alert(1)>', s).name, '<img src=x onerror=alert(1)>');
  assert.strictEqual(app.tipContent('x', s).description, app.plainText(s));
  assert.strictEqual(app.plainText(42), '42');
});

// =========================================================== zoomWidths

test('T13 tester: zoomWidths - at zoom 1 and above, the class widths; below, wide enough on screen', () => {
  const one = app.zoomWidths(1);
  assert.strictEqual(one.border, 6);
  assert.strictEqual(one.outline, 3);
  assert.strictEqual(one.line, 3);
  assert.deepStrictEqual(app.zoomWidths(2.5), one);
  for (const z of [0.9, 0.5, 0.25, 0.1, 0.05, 0.02]) {
    const w = app.zoomWidths(z);
    assert.ok(w.border * z >= 4 - 1e-9, 'border ' + z);
    assert.ok(w.outline * z >= 3 - 1e-9, 'outline ' + z);
    assert.ok(w.line * z >= 2.5 - 1e-9, 'line ' + z);
    assert.ok(w.border >= 6 && w.outline >= 3 && w.line >= 3, 'never thinner than at zoom 1');
  }
  assert.strictEqual(app.zoomWidths(0.5).border, 8);
  assert.strictEqual(app.zoomWidths(0.5).line, 5);
  assert.strictEqual(app.zoomWidths(0.5).outline, 6);
  for (const z of [0, -1, NaN, Infinity, undefined, '0.5']) assert.deepStrictEqual(app.zoomWidths(z), one, String(z));
});

test('T13 tester: arrowScaleFor - highlighted arrowheads stay the size of an ordinary one', () => {
  const size = (w, s) => Math.max(Math.pow(13.37 * w, 0.9), 29) * s;
  const normal = size(1.5, 1.2);
  assert.ok(Math.abs(app.arrowScaleFor(1.5) - 1.2) < 1e-12);
  for (const w of [3, 5, 10, 25, 125]) {
    assert.ok(Math.abs(size(w, app.arrowScaleFor(w)) - normal) < 1e-9, 'width ' + w);
  }
  const z = app.zoomWidths(0.1);
  assert.ok(Math.abs(size(z.line, z.arrowScale) - normal) < 1e-9);
});

// ====================================================== styles and markup

const rule = sel => app.GRAPH_STYLE.find(r => r.selector === sel);

test('T13 tester: GRAPH_STYLE - the selected node is marked by a double border, not colour alone', () => {
  const sel = rule('node.sel');
  assert.ok(sel, 'node.sel rule');
  assert.strictEqual(sel.style['border-style'], 'double');
  assert.ok(sel.style['border-width'] >= 6);
  const hl = rule('edge.hl');
  assert.ok(hl.style.width >= 2 * 1.5, 'highlighted lines at least twice as wide');
  assert.ok(rule('node.dim').style.opacity <= 0.5);
  assert.ok(rule('edge.dim-edge').style.opacity <= 0.5);
  const ring = rule('node.focus-ring');
  assert.ok(ring.style['outline-width'] >= 2 && ring.style['outline-style'] === 'solid');
});

test('T13 tester: GRAPH_STYLE - highlight rules change no size, label or routing property', () => {
  const banned = /^(curve-style|control-point|segment|loop-|taxi|edge-distances|source-endpoint|target-endpoint|text-margin|width$|height$|label$|font|text-wrap|text-max-width|padding|shape$|min-zoomed-font-size)/;
  for (const sel of ['node.sel', 'node.dim', 'node.focus-ring', 'edge.dim-edge']) {
    for (const k of Object.keys(rule(sel).style)) assert.ok(!banned.test(k), sel + ' sets ' + k);
  }
  for (const k of Object.keys(rule('edge.hl').style)) {
    if (k === 'width') continue;
    assert.ok(!banned.test(k), 'edge.hl sets ' + k);
  }
  // Cytoscape's own selection stays off.
  assert.strictEqual(app.GRAPH_OPTIONS.autounselectify, true);
  assert.ok(!app.GRAPH_STYLE.some(r => /:selected/.test(r.selector)), 'no :selected styles');
});

test('T13 tester: markup - live regions, tip, details above problems', () => {
  assert.match(HTML, /<div id="graph"[^>]*role="application"/);
  assert.match(HTML, /<div id="graph"[^>]*aria-roledescription="graph"/);
  assert.doesNotMatch(HTML, /<div id="graph"[^>]*tabindex/, 'not a Tab stop with no nodes');
  assert.match(HTML, /<div id="graph-live"[^>]*aria-live="polite"/);
  assert.match(HTML, /id="messages"/);
  assert.match(HTML, /<div id="node-tip"[^>]*hidden[^>]*aria-hidden="true"|<div id="node-tip"[^>]*aria-hidden="true"[^>]*hidden/);
  const details = HTML.indexOf('id="node-details"');
  const problems = HTML.indexOf('id="problems"');
  assert.ok(details > 0 && problems > details, 'node details come before the problems list');
  assert.match(HTML, /id="out-heading"/);
  assert.match(HTML, /id="in-heading"/);
});

test('T13 tester: style.css - the tip never takes the pointer, and the focus ring of #graph is visible', () => {
  const tip = CSS.match(/#node-tip\s*\{[^}]*\}/);
  assert.ok(tip, '#node-tip rule');
  assert.match(tip[0], /pointer-events:\s*none/);
  assert.match(CSS, /#graph:focus(-visible)?[^{]*\{[^}]*outline/);
});

test('T13 tester: app.js never writes HTML strings into the page', () => {
  assert.doesNotMatch(APP_SRC, /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|document\.write\(/);
  // The selection never looks elements up by a selector built from a name.
  assert.doesNotMatch(APP_SRC, /cy\.(\$|elements|nodes|filter)\(\s*['"][^'"]*['"]\s*\+/);
});

// ================================================ fix round 1 (re-test)

test('T13 tester: widthZoom - rounds down to quarter-doubling steps, never above the zoom', () => {
  const STEP = Math.pow(2, -0.25);
  for (const z of [1, 1.5, 4, 0, -1, NaN, Infinity, undefined, null, '0.5']) assert.strictEqual(app.widthZoom(z), 1, String(z));
  // Exact steps stay put.
  for (let k = 1; k <= 30; k++) {
    const z = Math.pow(2, -k / 4);
    assert.ok(Math.abs(app.widthZoom(z) - z) < 1e-12, 'step ' + k);
  }
  // Between steps: rounded down, by less than one step.
  let prev = Infinity, distinct = new Set();
  for (let z = 0.999; z > 0.005; z *= 0.98) {
    const w = app.widthZoom(z);
    assert.ok(w <= z + 1e-12, 'not above the zoom at ' + z);
    assert.ok(w > z * STEP - 1e-12, 'less than one step below at ' + z);
    const k = Math.log(w) / Math.log(STEP);
    assert.ok(Math.abs(k - Math.round(k)) < 1e-9, 'a whole step at ' + z);
    assert.ok(w <= prev + 1e-12, 'never grows as the zoom falls');
    prev = w; distinct.add(w.toFixed(12));
  }
  // From about 1 to 0.005 (7.6 doublings) the widths change about 31 times, not on every frame.
  assert.ok(distinct.size <= 32, 'distinct steps ' + distinct.size);
});

test('T13 tester: widths worked out for widthZoom are still wide enough on screen at the real zoom', () => {
  for (let z = 0.99; z > 0.005; z *= 0.93) {
    const w = app.zoomWidths(app.widthZoom(z));
    assert.ok(w.border * z >= 4 - 1e-9, 'border at ' + z);
    assert.ok(w.outline * z >= 3 - 1e-9, 'outline at ' + z);
    assert.ok(w.line * z >= 2.5 - 1e-9, 'line at ' + z);
  }
});

test('T13 tester: WIDE_EDGE_LIMIT is 200', () => {
  assert.strictEqual(app.WIDE_EDGE_LIMIT, 200);
});

test('T13 tester: GRAPH_STYLE - hl-thin keeps the ordinary width and arrow size; still darker and on top', () => {
  const base = rule('edge'), hl = rule('edge.hl'), thin = rule('edge.hl.hl-thin');
  assert.ok(thin, 'edge.hl.hl-thin rule');
  assert.strictEqual(thin.style.width, base.style.width);
  assert.strictEqual(thin.style['arrow-scale'], base.style['arrow-scale']);
  assert.notStrictEqual(hl.style['line-color'], base.style['line-color']);
  assert.ok(hl.style['z-index'] > 0);
  // It must come after edge.hl so it wins.
  assert.ok(app.GRAPH_STYLE.indexOf(thin) > app.GRAPH_STYLE.indexOf(hl));
  for (const k of Object.keys(thin.style)) assert.ok(['width', 'arrow-scale'].includes(k), 'hl-thin sets only width and arrow-scale, not ' + k);
});

test('T13 tester: GRAPH_STYLE - sel-thin keeps the ordinary border width and is marked by a pattern, not colour alone', () => {
  const base = rule('node'), sel = rule('node.sel'), thin = rule('node.sel.sel-thin');
  assert.ok(thin, 'node.sel.sel-thin rule');
  assert.strictEqual(thin.style['border-width'], base.style['border-width']);
  assert.ok(['dashed', 'dotted'].includes(thin.style['border-style']), 'a pattern: ' + thin.style['border-style']);
  assert.ok(!('border-style' in base.style) || base.style['border-style'] === 'solid');
  // Darker border colour from node.sel still applies (not overridden back).
  assert.ok(!('border-color' in thin.style) || thin.style['border-color'] !== base.style['border-color']);
  assert.notStrictEqual(sel.style['border-color'], base.style['border-color']);
  assert.ok(app.GRAPH_STYLE.indexOf(thin) > app.GRAPH_STYLE.indexOf(sel));
});

'use strict';

// Tester's Task 11 tests: zoom, pan and Fit to screen. Edge cases for the
// helpers (labelVisibility, zoomNoteText, zoomLimits, zoomStep,
// zoomAtLimits, resizePan, zoomKey) and page behaviour against a stand-in
// DOM and a stand-in Cytoscape that keeps a zoom, a pan and zoom limits.
// Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_PATH = path.join(ROOT, 'app.js');
const MODEL_PATH = path.join(ROOT, 'model.js');
const app = require(APP_PATH);
const Model = require(MODEL_PATH);
const { asFile } = require('./helpers.js');

const APP_SRC = fs.readFileSync(APP_PATH, 'utf8');
const MODEL_SRC = fs.readFileSync(MODEL_PATH, 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: connections || [] };
}
function fileText(nodes) { return JSON.stringify(asFile(nodes), null, 2); }

// Typed from the spec and the Task 11 decisions, not read from app.js.
const NAMES_AT = 8 / 14;
const LABELS_AT = 8 / 12;
const NOTE_NAMES = 'Names and labels hidden at this zoom. Zoom in to read them.';
const NOTE_LABELS = 'Connection labels hidden at this zoom. Zoom in to read them.';

// Dog -chases-> Cat (missing) and Dog -sniffs-> Ghost (missing), plus animals.
const MISSING_TEXT = (() => {
  const doc = Model.parseOntology(ANIMALS).doc;
  const nodes = doc.nodes.map(x => n(x.name, x.connections.map(c => ({ to: c.to, label: c.label })), x.description));
  nodes.find(x => x.name === 'Dog').connections.push({ to: 'Cat', label: 'chases' }, { to: 'Ghost', label: 'sniffs' });
  return fileText(nodes);
})();
const OTHER_TEXT = fileText([n('X'), n('Y', [{ to: 'X', label: 'is a' }])]);
const EVIL_TEXT = fileText([n('<script>alert(1)</script>', [{ to: '<script>alert(1)</script>' }, { to: 'B', label: '<img src=x onerror=alert(2)>' }]), n('B')]);

// ================================================================ helpers

test('T11 tester: labelVisibility - thresholds, odd input', () => {
  const lv = app.labelVisibility;
  assert.deepStrictEqual(lv(3), { names: false, edgeLabels: false });
  assert.deepStrictEqual(lv(LABELS_AT), { names: false, edgeLabels: false });
  assert.deepStrictEqual(lv(LABELS_AT * (1 - 1e-12)), { names: false, edgeLabels: true });
  assert.deepStrictEqual(lv(NAMES_AT), { names: false, edgeLabels: true });
  assert.deepStrictEqual(lv(NAMES_AT * (1 - 1e-12)), { names: true, edgeLabels: true });
  assert.deepStrictEqual(lv(0), { names: true, edgeLabels: true });
  assert.deepStrictEqual(lv(1e-50), { names: true, edgeLabels: true });
  // Names never hidden while edge labels are shown (names are bigger text).
  for (let z = 0.001; z < 3.5; z *= 1.01) {
    const v = lv(z);
    assert.ok(!(v.names && !v.edgeLabels), 'zoom ' + z);
  }
  for (const bad of [NaN, Infinity, -Infinity, '0.1', null, undefined, {}]) {
    assert.deepStrictEqual(lv(bad), { names: false, edgeLabels: false }, String(bad));
  }
});

test('T11 tester: zoomNoteText - every combination and odd input', () => {
  assert.strictEqual(app.zoomNoteText({ names: true, edgeLabels: true }), NOTE_NAMES);
  assert.strictEqual(app.zoomNoteText({ names: false, edgeLabels: true }), NOTE_LABELS);
  assert.strictEqual(app.zoomNoteText({ names: false, edgeLabels: false }), '');
  assert.strictEqual(app.zoomNoteText(undefined), '');
  assert.strictEqual(app.zoomNoteText(null), '');
  assert.strictEqual(app.zoomNoteText(app.labelVisibility(0.6)), NOTE_LABELS);
  assert.strictEqual(app.zoomNoteText(app.labelVisibility(0.5)), NOTE_NAMES);
  assert.strictEqual(app.zoomNoteText(app.labelVisibility(1)), '');
  // The note never relies on colour: it is text.
  assert.ok(/hidden/.test(NOTE_NAMES) && /Zoom in/.test(NOTE_LABELS));
});

test('T11 tester: zoomLimits - min = min(0.5, fit/2), max 3; fit is always inside the limits', () => {
  const zl = app.zoomLimits;
  assert.deepStrictEqual(zl(1.25), { min: 0.5, max: 3 });
  assert.deepStrictEqual(zl(1), { min: 0.5, max: 3 });
  assert.deepStrictEqual(zl(0.8), { min: 0.4, max: 3 });
  assert.deepStrictEqual(zl(0.0255), { min: 0.01275, max: 3 });
  assert.deepStrictEqual(zl(1e-40), { min: 5e-41, max: 3 });
  for (const bad of [0, -1, NaN, Infinity, '0.2', null, undefined]) assert.deepStrictEqual(zl(bad), { min: 0.5, max: 3 }, String(bad));
  for (let fit = 1e-6; fit <= 1.25; fit *= 1.07) {
    const l = zl(fit);
    assert.ok(l.min <= fit / 2 + 1e-15 && l.min > 0, 'min at most half the fit: ' + fit);
    assert.ok(fit <= l.max);
    // From the fit, zooming out by one step must be possible (room below).
    assert.notStrictEqual(app.zoomStep(fit, 'out', l), null, 'can zoom out from fit ' + fit);
    assert.strictEqual(app.zoomAtLimits(fit, l).out, false);
    assert.strictEqual(app.zoomAtLimits(fit, l).in, false);
  }
});

test('T11 tester: zoomStep - x1.25, symmetric, reaches the limits exactly, null at them', () => {
  const L = { min: 0.5, max: 3 };
  assert.strictEqual(app.zoomStep(1, 'in', L), 1.25);
  assert.strictEqual(app.zoomStep(1, 'out', L), 0.8);
  assert.strictEqual(app.zoomStep(2.9, 'in', L), 3);
  assert.strictEqual(app.zoomStep(0.55, 'out', L), 0.5);
  assert.strictEqual(app.zoomStep(3, 'in', L), null);
  assert.strictEqual(app.zoomStep(0.5, 'out', L), null);
  assert.strictEqual(app.zoomStep(3, 'out', L), 2.4);
  assert.strictEqual(app.zoomStep(0.5, 'in', L), 0.625);
  for (const bad of [0, -1, NaN, Infinity, '1', null]) assert.strictEqual(app.zoomStep(bad, 'in', L), null, String(bad));
  assert.strictEqual(app.zoomStep(1, 'sideways', L), null);
  assert.strictEqual(app.zoomStep(1, undefined, L), null);
  // in then out comes back (within float error)
  let z = 0.73;
  for (let i = 0; i < 3; i++) z = app.zoomStep(z, 'in', L);
  for (let i = 0; i < 3; i++) z = app.zoomStep(z, 'out', L);
  assert.ok(Math.abs(z - 0.73) < 1e-12, String(z));
  // Held key from the tiny fit of a 500-node file: reaches max in a bounded number of steps, ends exactly at it.
  const big = app.zoomLimits(0.0255);
  z = 0.0255; let steps = 0;
  for (;;) { const nx = app.zoomStep(z, 'in', big); if (nx === null) break; assert.ok(nx > z); z = nx; steps++; assert.ok(steps < 100); }
  assert.strictEqual(z, 3);
  assert.ok(steps >= 21 && steps <= 23, 'about log(3/0.0255)/log(1.25) = 21.4 steps: ' + steps);
  for (;;) { const nx = app.zoomStep(z, 'out', big); if (nx === null) break; assert.ok(nx < z); z = nx; }
  assert.strictEqual(z, big.min);
});

test('T11 tester: zoomAtLimits agrees with zoomStep - a button that looks usable always does something', () => {
  const lims = [{ min: 0.5, max: 3 }, app.zoomLimits(0.0255), app.zoomLimits(1e-9)];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const L of lims) {
    const probes = [L.min, L.max, L.min * (1 + 1e-12), L.max * (1 - 1e-12), L.min * (1 + 1e-6), L.max * (1 - 1e-6)];
    for (let i = 0; i < 2000; i++) probes.push(L.min * Math.pow(L.max / L.min, rnd()));
    for (const z of probes) {
      const at = app.zoomAtLimits(z, L);
      assert.strictEqual(at.in, app.zoomStep(z, 'in', L) === null, 'in at ' + z);
      assert.strictEqual(at.out, app.zoomStep(z, 'out', L) === null, 'out at ' + z);
    }
  }
});

test('T11 tester: resizePan - only real size changes; shrink gives negative pan; bad sizes null', () => {
  assert.deepStrictEqual(app.resizePan({ w: 800, h: 600 }, { w: 1000, h: 600 }), { x: 100, y: 0 });
  assert.deepStrictEqual(app.resizePan({ w: 800, h: 600 }, { w: 800, h: 500 }), { x: 0, y: -50 });
  assert.deepStrictEqual(app.resizePan({ w: 800, h: 600 }, { w: 0, h: 0 }), { x: -400, y: -300 });
  assert.deepStrictEqual(app.resizePan({ w: 801, h: 600 }, { w: 800, h: 601 }), { x: -0.5, y: 0.5 });
  assert.strictEqual(app.resizePan({ w: 800, h: 600 }, { w: 800, h: 600 }), null);
  for (const bad of [null, undefined, {}, { w: NaN, h: 1 }, { w: 1, h: Infinity }]) {
    assert.strictEqual(app.resizePan(bad, { w: 1, h: 1 }), null);
    assert.strictEqual(app.resizePan({ w: 1, h: 1 }, bad), null);
  }
});

function k(key, extra) {
  return Object.assign({ key, code: '', target: { tagName: 'BODY' }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, repeat: false }, extra || {});
}

test('T11 tester: zoomKey - numpad, AltGr, focus on buttons and lists, other keys', () => {
  assert.strictEqual(app.zoomKey(k('+', { code: 'NumpadAdd' })), 'in');
  assert.strictEqual(app.zoomKey(k('-', { code: 'NumpadSubtract' })), 'out');
  assert.strictEqual(app.zoomKey(k('0', { code: 'Numpad0' })), 'fit');
  assert.strictEqual(app.zoomKey(k('-', { repeat: true })), 'out');
  assert.strictEqual(app.zoomKey(k('=', { shiftKey: true })), 'in');
  // AltGr arrives as Ctrl+Alt on Windows
  assert.strictEqual(app.zoomKey(k('+', { ctrlKey: true, altKey: true })), null);
  assert.strictEqual(app.zoomKey(k('0', { ctrlKey: true })), null, 'Ctrl+0 resets the page zoom');
  assert.strictEqual(app.zoomKey(k('=', { metaKey: true })), null);
  for (const tag of ['BUTTON', 'UL', 'H3', 'DIV', 'BODY', 'A']) assert.strictEqual(app.zoomKey(k('+', { target: { tagName: tag } })), 'in', tag);
  assert.strictEqual(app.zoomKey(k('+', { target: { tagName: 'DIV', isContentEditable: true } })), null);
  for (const key of ['Add', 'Subtract', '_', ')', '*', '00', '+ ', 'O', 'o', 'Dead', 'Process']) assert.strictEqual(app.zoomKey(k(key)), null, key);
  assert.strictEqual(app.zoomKey(undefined), null);
  assert.strictEqual(app.zoomKey({}), null);
  assert.strictEqual(app.zoomKey({ key: '+', get target() { throw new Error('boom'); } }), null);
});

test('T11 tester: markup - view controls group, labels and order; note is not a live region', () => {
  const ctrl = HTML.match(/<div id="view-controls"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(ctrl, 'view-controls exists');
  assert.match(ctrl[0], /role="group"/);
  assert.match(ctrl[0], /aria-label="View"/);
  assert.match(ctrl[0], /\shidden[\s>]/);
  const ids = [...ctrl[1].matchAll(/<button[^>]*id="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(ids, ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']);
  assert.match(ctrl[1], /id="btn-fit"[^>]*>Fit to screen<\/button>/);
  assert.match(ctrl[1], /type="button"[^>]*id="btn-zoom-out"[^>]*aria-label="Zoom out"/);
  assert.match(ctrl[1], /type="button"[^>]*id="btn-zoom-in"[^>]*aria-label="Zoom in"/);
  const note = HTML.match(/<[a-z]+ id="zoom-note"[^>]*>/)[0];
  assert.doesNotMatch(note, /aria-live|role="(status|alert|log)"/);
  // The footer is under #graph, inside the graph area, after the status line.
  const gi = HTML.indexOf('id="graph"'), si = HTML.indexOf('id="status-line"'), vi = HTML.indexOf('id="view-controls"'), pi = HTML.indexOf('id="panel"');
  assert.ok(gi < si && si < vi && vi < pi);
  assert.ok(HTML.indexOf('id="view-controls"') > HTML.indexOf('</header>'), 'not in the toolbar');
});

// ================================================================ stand-in DOM (adapted from task11.test.js)

function makeDom() {
  const docListeners = {};
  const document = {
    title: '', activeElement: null, documentElement: null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  function node(tag) {
    const listeners = {};
    const attrs = {};
    const e = {
      tagName: tag ? tag.toUpperCase() : '#text', nodeType: tag ? 1 : 3, children: [], parentNode: null,
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, scrollTop: 0, style: {},
      type: '', clicks: 0, scrolledIntoView: 0, writes: 0, _text: '',
      get textContent() { return this.nodeType === 3 ? this._text : this.children.map(c => c.textContent).join(''); },
      set textContent(v) { e.writes++; if (this.nodeType === 3) { this._text = String(v); return; } this.children.forEach(c => { c.parentNode = null; }); this.children = []; if (v !== '') this.appendChild(textNode(String(v))); },
      get firstChild() { return this.children[0] || null; },
      appendChild(c) {
        if (c.isFragment) { c.children.slice().forEach(x => e.appendChild(x)); c.children = []; return c; }
        if (c.parentNode) c.parentNode.removeChild(c);
        this.children.push(c); c.parentNode = e; return c;
      },
      removeChild(c) {
        this.children.splice(this.children.indexOf(c), 1); c.parentNode = null;
        if (document.activeElement && (document.activeElement === c || c.contains(document.activeElement))) document.activeElement = document.body;
        return c;
      },
      contains(x) { for (let p = x; p; p = p.parentNode) if (p === e) return true; return false; },
      setAttribute(k2, v) { attrs[k2] = String(v); },
      removeAttribute(k2) { delete attrs[k2]; },
      getAttribute(k2) { return k2 in attrs ? attrs[k2] : null; },
      focus() { document.activeElement = e; },
      scrollIntoView() { e.scrolledIntoView++; },
      setSelectionRange() {},
      click() { e.clicks++; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type, ev) { for (const fn of listeners[type] || []) fn(ev || { type, target: e, preventDefault() {} }); },
      attrs, listeners
    };
    Object.defineProperty(e, 'innerHTML', { set() { throw new Error('innerHTML must not be used'); }, get() { return undefined; } });
    return e;
  }
  function textNode(t) { const x = node(null); x._text = t; return x; }
  const body = node('body');
  body.classList = { add() {}, remove() {} };
  document.body = body;
  document.activeElement = body;
  const byId = {};
  document.getElementById = id => byId[id] || null;
  document.createElement = tag => {
    if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: Array.from(String(s)).length * 8 }) }) };
    return node(tag);
  };
  document.createTextNode = t => textNode(t);
  document.createDocumentFragment = () => { const f = node('#fragment'); f.isFragment = true; return f; };
  const ids = ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'download-note', 'file-status', 'file-name', 'messages',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-empty', 'status-line', 'zoom-note', 'view-controls', 'btn-zoom-out', 'btn-zoom-in', 'btn-fit',
    'panel', 'problems', 'problems-heading', 'problems-intro', 'problems-list', 'panel-empty', 'drop-overlay', 'workspace'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul', 'zoom-note': 'span' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  for (const id of ['problems-heading', 'problems-intro', 'problems-list']) byId.problems.appendChild(byId[id]);
  byId.panel.appendChild(byId.problems);
  byId.panel.appendChild(byId['panel-empty']);
  for (const id of ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']) byId['view-controls'].appendChild(byId[id]);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'file-name', 'view-controls', 'panel']) body.appendChild(byId[id]);
  byId['btn-zoom-out'].title = 'Zoom out (\u2212)';
  byId['btn-zoom-in'].title = 'Zoom in (+)';
  byId['view-controls'].hidden = true;
  byId.problems.hidden = true;
  byId['download-note'].hidden = true;
  byId['open-notice'].hidden = true;
  byId['drop-overlay'].hidden = true;
  byId['file-name'].value = 'ontology.json';
  return { document, els: byId, docListeners };
}

function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = {
      opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 },
      min: opts.minZoom !== undefined ? opts.minZoom : 1e-50, max: opts.maxZoom !== undefined ? opts.maxZoom : 1e50,
      fits: 0, viewports: [], panBys: [], zoomCalls: [], classCalls: [], destroyed: false
    };
    log.instances.push(inst);
    const emit = type => { for (const fn of (inst.handlers[type] || []).slice()) fn({ type }); };
    inst.emit = emit;
    const clamp = z => Math.min(inst.max, Math.max(inst.min, z));
    const wrap = e => ({ id: () => e.data.id, data: k2 => e.data[k2], position: () => ({ x: 0, y: 0 }) });
    const coll = (arr, kind) => ({
      arr, length: arr.length,
      union(o) { return coll(arr.concat(o.arr)); },
      map(fn) { return arr.map(e => fn(wrap(e))); },
      remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); inst.nodes = inst.nodes.filter(e => !arr.includes(e)); },
      addClass(c) { inst.classCalls.push(['add', kind, c, arr.length]); for (const e of arr) (e.cls = e.cls || new Set()).add(c); return this; },
      removeClass(c) { inst.classCalls.push(['remove', kind, c, arr.length]); for (const e of arr) if (e.cls) e.cls.delete(c); return this; },
      layout(o) { return { run() { if (o.stop) o.stop(); if (log.failDraw > 0) { log.failDraw--; throw new Error('injected draw failure'); } } }; }
    });
    const cy = {
      batch(fn) { log.batches++; fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (e.data.source !== undefined ? inst.edges : inst.nodes).push(Object.assign({}, e)); },
      nodes() { return coll(inst.nodes, 'nodes'); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges, 'edges'); },
      collection(defs) { return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(Object.assign({}, d)); } }; },
      on(types, fn) { for (const t of types.split(' ')) (inst.handlers[t] = inst.handlers[t] || []).push(fn); },
      fit(eles, pad) { inst.fits++; inst.fitPadding = pad; inst.zoom = clamp(log.fitZoom); inst.pan = { x: 11 * inst.fits, y: 22 }; emit('zoom'); },
      zoom(v) {
        if (v === undefined) return inst.zoom;
        inst.zoomCalls.push(JSON.parse(JSON.stringify(v)));
        inst.zoom = clamp(typeof v === 'number' ? v : v.level);
        emit('zoom');
        return cy;
      },
      center() { inst.pan = { x: 5, y: 6 }; },
      minZoom(v) { if (v === undefined) return inst.min; if (v <= inst.max) inst.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return inst.max; if (v >= inst.min) inst.max = v; return cy; },
      pan() { return { x: inst.pan.x, y: inst.pan.y }; },
      panBy(d) { inst.panBys.push({ x: d.x, y: d.y }); inst.pan = { x: inst.pan.x + d.x, y: inst.pan.y + d.y }; },
      viewport(v) {
        inst.viewports.push(JSON.parse(JSON.stringify(v)));
        if (v.zoom < inst.min || v.zoom > inst.max) return cy;
        inst.zoom = v.zoom; inst.pan = { x: v.pan.x, y: v.pan.y }; emit('zoom'); return cy;
      },
      width() { return log.size.w; },
      height() { return log.size.h; },
      resize() { emit('resize'); },
      destroy() { inst.destroyed = true; inst.handlers = {}; }
    };
    inst.cy = cy;
    return cy;
  };
}

function bootPage(options) {
  const opts = options || {};
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const log = { instances: [], fitZoom: 1, size: { w: 800, h: 600 }, batches: 0, failDraw: 0 };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol,
    document,
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    navigator: { platform: 'Win32' },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  if (!opts.noLibrary) ctx.cytoscape = fakeCytoscape(log);
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });
  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      if (due.length === 0) return;
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  function choose(name, text) {
    els['file-input'].files = [{ name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) }];
    els['file-input'].fire('change');
  }
  async function open(name, text) { choose(name, text); await settle(); }
  function key(k2, extra) {
    const e = Object.assign({
      type: 'keydown', key: k2, code: '', target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  const cyNow = () => log.instances[log.instances.length - 1];
  function gesture(type, zoom, pan) {
    const inst = cyNow();
    if (zoom !== undefined) inst.zoom = zoom;
    if (pan) inst.pan = pan;
    if (zoom !== undefined) inst.emit('zoom');
    inst.emit(type);
  }
  function resize(w, h) { log.size = { w, h }; cyNow().emit('resize'); }
  const click = id => els[id].fire('click');
  const note = () => els['zoom-note'].textContent;
  const msg = () => els.messages.textContent;
  const hiddenClasses = inst => ({
    names: inst.nodes.filter(e => e.cls && e.cls.has('names-hidden')).length,
    labels: inst.edges.filter(e => e.cls && e.cls.has('edge-labels-hidden')).length
  });
  function buttons(root, out) {
    out = out || [];
    for (const c of root.children) { if (c.tagName === 'BUTTON') out.push(c); buttons(c, out); }
    return out;
  }
  const problemButton = label => buttons(els['problems-list']).find(b => b.getAttribute('aria-label') === label || (b.getAttribute('aria-label') || '').startsWith(label));
  return { els, document, log, settle, choose, open, key, cyNow, gesture, resize, click, note, msg, hiddenClasses, problemButton, timers };
}

// ================================================================ page

test('T11 tester page: moved view survives Create node, Ctrl+Z and Ctrl+Shift+Z', async () => {
  const p = bootPage();
  await p.open('m.json', MISSING_TEXT);
  const first = p.cyNow();
  assert.strictEqual(first.nodes.length, 4);
  p.gesture('scrollzoom', 2, { x: -50, y: 70 });
  p.problemButton('Create node "Cat"').fire('click');
  let inst = p.cyNow();
  assert.notStrictEqual(inst, first);
  assert.strictEqual(inst.nodes.length, 5);
  assert.deepStrictEqual([inst.zoom, inst.pan], [2, { x: -50, y: 70 }], 'create keeps view');
  p.gesture('dragpan', undefined, { x: -10, y: 10 });
  p.key('z', { ctrlKey: true, code: 'KeyZ' });
  inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 4, 'undone');
  assert.deepStrictEqual([inst.zoom, inst.pan], [2, { x: -10, y: 10 }], 'undo keeps view');
  p.key('Z', { ctrlKey: true, shiftKey: true, code: 'KeyZ' });
  inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 5, 'redone');
  assert.deepStrictEqual([inst.zoom, inst.pan], [2, { x: -10, y: 10 }], 'redo keeps view');
  // Still moved: resize keeps the centre.
  p.resize(900, 600);
  assert.deepStrictEqual(inst.panBys, [{ x: 50, y: 0 }]);
  assert.strictEqual(inst.fits, 1, 'only the fit that sets the limits during the redraw');
});

test('T11 tester page: Fit then Create node refits; zoom button then Create keeps', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.9;
  await p.open('m.json', MISSING_TEXT);
  p.gesture('scrollzoom', 2.2, { x: 1, y: 1 });
  p.click('btn-fit');
  p.log.fitZoom = 0.7;
  p.problemButton('Create node "Cat"').fire('click');
  let inst = p.cyNow();
  assert.deepStrictEqual(inst.viewports, [], 'not restored');
  assert.strictEqual(inst.zoom, 0.7, 'the new fit');
  p.click('btn-zoom-in');
  const z = inst.zoom, pan = inst.pan;
  p.problemButton('Create node "Ghost"').fire('click');
  inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 6);
  assert.deepStrictEqual([inst.zoom, inst.pan], [z, pan], 'zoom button counts as moving');
});

test('T11 tester page: Remove connection (not drawn) keeps the instance and the view', async () => {
  const p = bootPage();
  await p.open('m.json', MISSING_TEXT);
  const inst = p.cyNow();
  p.gesture('scrollzoom', 0.6, { x: 3, y: 4 });
  p.problemButton('Remove connection from "Dog", labelled "chases"').fire('click');
  assert.strictEqual(p.cyNow(), inst, 'no redraw');
  assert.deepStrictEqual([inst.zoom, inst.pan], [0.6, { x: 3, y: 4 }]);
  assert.strictEqual(p.note(), NOTE_LABELS);
});

test('T11 tester page: an edit redraw at a low zoom gives the new graph the hidden-label classes', async () => {
  const p = bootPage();
  await p.open('m.json', MISSING_TEXT);
  p.gesture('scrollzoom', 0.52, { x: 0, y: 0 });
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.problemButton('Create node "Cat"').fire('click');
  const inst = p.cyNow();
  assert.strictEqual(inst.zoom, 0.52);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: inst.nodes.length, labels: inst.edges.length });
  assert.strictEqual(p.note(), NOTE_NAMES);
  // Zooming in by button past both thresholds shows everything again.
  p.click('btn-zoom-in'); // 0.65: names back, labels hidden
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 0, labels: inst.edges.length });
  assert.strictEqual(p.note(), NOTE_LABELS);
  p.click('btn-zoom-in'); // 0.8125
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 0, labels: 0 });
  assert.strictEqual(p.note(), '');
});

test('T11 tester page: one gesture from all hidden to all readable clears both classes', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.1;
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 4, labels: 4 });
  p.gesture('pinchzoom', 1.5);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 0, labels: 0 });
  assert.strictEqual(p.note(), '');
  p.gesture('pinchzoom', 0.2);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 4, labels: 4 });
  assert.strictEqual(p.note(), NOTE_NAMES);
});

test('T11 tester page: a file that fails to open (bad JSON, refused name) leaves the moved view alone', async () => {
  const p = bootPage();
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  p.gesture('dragpan', undefined, { x: 77, y: 88 });
  await p.open('bad.json', '{ "nodes": [ , ] }');
  assert.match(p.msg(), /^Couldn't open bad\.json/);
  await p.open('x.txt', 'hello');
  assert.strictEqual(p.cyNow(), inst);
  assert.deepStrictEqual(inst.pan, { x: 77, y: 88 });
  p.resize(800, 700);
  assert.deepStrictEqual(inst.panBys, [{ x: 0, y: 50 }], 'still moved');
});

test('T11 tester page: New after moving the view, then a file: fitted; New clears the note', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.2;
  await p.open('a.json', ANIMALS);
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.gesture('scrollzoom', 0.3);
  p.click('btn-new');
  assert.strictEqual(p.note(), '');
  assert.strictEqual(p.els['view-controls'].hidden, true);
  p.log.fitZoom = 1;
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  assert.strictEqual(inst.zoom, 1);
  assert.strictEqual(p.note(), '');
  p.resize(1000, 600);
  assert.strictEqual(inst.fits, 2, 'resize refits again');
});

test('T11 tester page: held + key repeats to the max, then is a no-op; aria-disabled and title', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.0255;
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  assert.strictEqual(inst.min, 0.01275);
  let e = p.key('+');
  for (let i = 0; i < 40; i++) e = p.key('+', { repeat: true });
  assert.strictEqual(inst.zoom, 3);
  assert.strictEqual(p.els['btn-zoom-in'].getAttribute('aria-disabled'), 'true');
  assert.strictEqual(p.els['btn-zoom-in'].title, 'Zoomed in as far as it goes');
  assert.ok(inst.zoomCalls.length >= 21 && inst.zoomCalls.length <= 23, String(inst.zoomCalls.length));
  for (let i = 0; i < 60; i++) p.key('-', { repeat: true });
  assert.strictEqual(inst.zoom, 0.01275);
  assert.strictEqual(p.els['btn-zoom-out'].getAttribute('aria-disabled'), 'true');
  assert.strictEqual(p.els['btn-zoom-out'].title, 'Zoomed out as far as it goes');
  assert.strictEqual(p.els['btn-zoom-in'].getAttribute('aria-disabled'), null);
  // Fit from the minimum shows the whole graph again (fit is above min).
  p.key('0');
  assert.strictEqual(inst.zoom, 0.0255);
  assert.strictEqual(p.els['btn-zoom-out'].getAttribute('aria-disabled'), null);
  assert.strictEqual(p.msg(), 'Opened a.json: 4 nodes, 4 connections.', 'no messages from zooming');
});

test('T11 tester page: browser zoom keys and text-field keys are never prevented', async () => {
  const p = bootPage();
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  const before = inst.zoomCalls.length + inst.fits;
  for (const [key, code] of [['0', 'Digit0'], ['=', 'Equal'], ['-', 'Minus'], ['+', 'Equal']]) {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { ctrlKey: true, shiftKey: true }]) {
      assert.strictEqual(p.key(key, Object.assign({ code }, mod)).defaultPrevented, false, key + JSON.stringify(mod));
    }
    p.els['file-name'].focus();
    assert.strictEqual(p.key(key, { code }).defaultPrevented, false, 'file name ' + key);
    p.document.activeElement = p.document.body;
  }
  assert.strictEqual(inst.zoomCalls.length + inst.fits, before);
  // Focus on a zoom button: keys still work there.
  p.els['btn-fit'].focus();
  assert.strictEqual(p.key('+').defaultPrevented, true);
  assert.strictEqual(inst.zoom, 1.25);
});

test('T11 tester page: closing the changes notice after moving keeps the centre, not a refit', async () => {
  const p = bootPage();
  // An unknown field gives a changes notice.
  const doc = JSON.parse(ANIMALS); doc.nodes[0].colour = 'red';
  await p.open('w.json', JSON.stringify(doc));
  assert.strictEqual(p.els['open-notice'].hidden, false, 'notice shown');
  const inst = p.cyNow();
  const fits = inst.fits;
  p.gesture('scrollzoom', 2, { x: 9, y: 9 });
  p.click('btn-close-notice');
  p.resize(800, 680);
  assert.strictEqual(inst.fits, fits);
  assert.deepStrictEqual(inst.panBys, [{ x: 0, y: 40 }]);
});

test('T11 tester page: names with <script> draw and zoom without innerHTML; note text is fixed', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.3;
  await p.open('evil.json', EVIL_TEXT);
  const inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 2);
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.click('btn-zoom-in'); p.click('btn-zoom-in'); p.click('btn-zoom-in'); // 0.586
  assert.strictEqual(p.note(), NOTE_LABELS);
  p.click('btn-zoom-in'); // 0.732
  assert.strictEqual(p.note(), '');
});

test('T11 tester page: zooming never writes to #messages; resize before moving always refits', async () => {
  const p = bootPage();
  await p.open('a.json', ANIMALS);
  const m = p.msg();
  const w = p.els.messages.writes;
  const inst = p.cyNow();
  for (let i = 0; i < 3; i++) { p.resize(700 + i * 50, 500 + i * 10); }
  assert.strictEqual(inst.fits, 4);
  p.click('btn-zoom-in'); p.click('btn-zoom-out'); p.click('btn-fit');
  p.key('+'); p.key('-'); p.key('0');
  p.gesture('scrollzoom', 0.3); p.gesture('dragpan', undefined, { x: 1, y: 1 });
  assert.strictEqual(p.msg(), m);
  assert.strictEqual(p.els.messages.writes, w);
});

// ================================================================ fix round 1

test('T11 tester fix1: aria-keyshortcuts are exactly "-", "Plus =" and "0"', () => {
  const attr = id => {
    const m = HTML.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'));
    assert.ok(m, id);
    const k = m[0].match(/aria-keyshortcuts="([^"]*)"/);
    return k && k[1];
  };
  assert.deepStrictEqual(['btn-zoom-out', 'btn-zoom-in', 'btn-fit'].map(attr), ['-', 'Plus =', '0']);
});

test('T11 tester fix1: empty graph after New has user zoom/pan off and no data-movable; a gesture on it is not kept', async () => {
  const p = bootPage();
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), null, 'start page');
  await p.open('a.json', ANIMALS);
  const full = p.cyNow();
  assert.notStrictEqual(full.opts.userZoomingEnabled, false);
  assert.notStrictEqual(full.opts.userPanningEnabled, false);
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), 'true');
  p.gesture('scrollzoom', 2, { x: 30, y: 40 });
  p.click('btn-new');
  const empty = p.cyNow();
  assert.strictEqual(empty.nodes.length, 0);
  assert.strictEqual(empty.opts.userZoomingEnabled, false, 'zoom off on the empty graph');
  assert.strictEqual(empty.opts.userPanningEnabled, false, 'pan off on the empty graph');
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), null, 'no grab cursor after New');
  // Cytoscape would not fire these with zoom/pan off, but even if it did they must not count.
  p.gesture('scrollzoom', 1.5, { x: 5, y: 5 });
  p.gesture('dragpan', undefined, { x: 9, y: 9 });
  p.resize(900, 650);
  assert.deepStrictEqual(empty.panBys, [], 'a resize of the empty graph does not keep a "moved" centre');
  for (const k of ['+', '-', '0']) assert.strictEqual(p.key(k).defaultPrevented, false, 'key ' + k);
  p.log.fitZoom = 1;
  await p.open('a.json', ANIMALS);
  const next = p.cyNow();
  assert.strictEqual(next.zoom, 1, 'next open fitted');
  assert.notStrictEqual(next.opts.userZoomingEnabled, false);
  p.resize(1000, 700);
  assert.strictEqual(next.fits, 2, 'and a resize refits (not moved)');
});

test('T11 tester fix1: an empty file opened after moving the view is the same as New', async () => {
  const p = bootPage();
  await p.open('a.json', ANIMALS);
  p.gesture('dragpan', undefined, { x: 70, y: 80 });
  await p.open('e.json', JSON.stringify({ '@context': JSON.parse(ANIMALS)['@context'], nodes: [] }));
  assert.match(p.msg(), /^Opened e\.json/);
  const empty = p.cyNow();
  assert.strictEqual(empty.opts.userZoomingEnabled, false);
  assert.strictEqual(empty.opts.userPanningEnabled, false);
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), null);
  assert.strictEqual(p.els['view-controls'].hidden, true);
  p.gesture('dragpan', undefined, { x: 1, y: 2 });
  p.resize(820, 610);
  assert.deepStrictEqual(empty.panBys, []);
});

test('T11 tester fix1: a saved zoom clamped by new limits after a redraw keeps the centre point', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.2; // min 0.1
  await p.open('m.json', MISSING_TEXT);
  const first = p.cyNow();
  assert.strictEqual(first.min, 0.1);
  p.gesture('scrollzoom', 0.12, { x: 100, y: 50 });
  const cx = (400 - 100) / 0.12, cy = (300 - 50) / 0.12; // size 800x600
  p.log.fitZoom = 0.4; // the redrawn graph fits larger: min 0.2 > 0.12
  p.problemButton('Create node "Cat"').fire('click');
  const inst = p.cyNow();
  assert.notStrictEqual(inst, first);
  assert.strictEqual(inst.min, 0.2);
  assert.strictEqual(inst.zoom, 0.2, 'clamped to the new min');
  assert.ok(Math.abs((400 - inst.pan.x) / inst.zoom - cx) < 1e-9, 'centre x kept: ' + JSON.stringify(inst.pan));
  assert.ok(Math.abs((300 - inst.pan.y) / inst.zoom - cy) < 1e-9, 'centre y kept: ' + JSON.stringify(inst.pan));
  // Not clamped: pan kept exactly.
  p.gesture('dragpan', undefined, { x: 12, y: 34 });
  p.gesture('scrollzoom', 0.5);
  p.key('z', { ctrlKey: true, code: 'KeyZ' });
  assert.deepStrictEqual([p.cyNow().zoom, p.cyNow().pan], [0.5, { x: 12, y: 34 }]);
  // Still counts as moved after the clamped redraw.
  p.resize(900, 600);
  assert.deepStrictEqual(p.cyNow().panBys, [{ x: 50, y: 0 }]);
});

test('T11 tester fix1: -, + and Fit buttons (and keys) do nothing while a file is opening', async () => {
  const p = bootPage();
  await p.open('a.json', ANIMALS);
  const inst = p.cyNow();
  p.click('btn-zoom-in');
  const before = JSON.stringify([inst.zoom, inst.pan, inst.fits, inst.zoomCalls.length]);
  let release;
  const held = new Promise(r => { release = r; });
  const solo = JSON.parse(ANIMALS); solo.nodes = [Object.assign({}, solo.nodes[0], { connections: [] })];
  const text = JSON.stringify(solo);
  p.els['file-input'].files = [{ name: 'b.json', size: text.length, text: () => held.then(() => text) }];
  p.els['file-input'].fire('change');
  await p.settle();
  assert.match(p.msg(), /^Opening b\.json/);
  p.click('btn-zoom-in'); p.click('btn-zoom-out'); p.click('btn-fit');
  p.key('+'); p.key('-'); p.key('0');
  assert.strictEqual(p.cyNow(), inst);
  assert.strictEqual(JSON.stringify([inst.zoom, inst.pan, inst.fits, inst.zoomCalls.length]), before, 'nothing moved while opening');
  release();
  await p.settle();
  assert.match(p.msg(), /^Opened b\.json/);
  const next = p.cyNow();
  assert.strictEqual(next.nodes.length, 1);
  assert.strictEqual(next.zoom, 1, 'opened fitted');
  // Afterwards the buttons work again.
  p.click('btn-zoom-in');
  assert.strictEqual(next.zoom, 1.25);
});

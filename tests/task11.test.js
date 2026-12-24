'use strict';

// Task 11 tests: zoom, pan and Fit to screen. The pure helpers
// (labelVisibility, zoomNoteText, zoomLimits, zoomStep, zoomAtLimits,
// resizePan, zoomKey), the Cytoscape options and label-hiding styles, the
// markup, and app.js run against a stand-in DOM and a stand-in Cytoscape
// that keeps a zoom, a pan and zoom limits the way the real one does.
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
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: connections || [] };
}
function fileText(nodes) {
  return JSON.stringify(asFile(nodes), null, 2);
}

// animals.json plus Dog -chases-> Cat (Cat is missing), so "Create node"
// gives an edit that redraws the graph.
const MISSING_TEXT = (() => {
  const doc = Model.parseOntology(ANIMALS).doc;
  const nodes = doc.nodes.map(x => n(x.name, x.connections.map(c => ({ to: c.to, label: c.label })), x.description));
  nodes.find(x => x.name === 'Dog').connections.push({ to: 'Cat', label: 'chases' });
  return fileText(nodes);
})();
const OTHER_TEXT = fileText([n('X'), n('Y', [{ to: 'X', label: 'is a' }])]);

const NAMES_AT = 8 / 14; // node names are 14px
const LABELS_AT = 8 / 12; // connection labels are 12px
const NOTE_NAMES = 'Names and labels hidden at this zoom. Zoom in to read them.';
const NOTE_LABELS = 'Connection labels hidden at this zoom. Zoom in to read them.';

// ================================================================ helpers

test('T11: labelVisibility hides connection labels below 8/12 and names below 8/14', () => {
  assert.deepStrictEqual(app.labelVisibility(1), { names: false, edgeLabels: false });
  assert.deepStrictEqual(app.labelVisibility(LABELS_AT), { names: false, edgeLabels: false }, 'exactly 8px is readable');
  assert.deepStrictEqual(app.labelVisibility(LABELS_AT - 1e-9), { names: false, edgeLabels: true });
  assert.deepStrictEqual(app.labelVisibility(0.6), { names: false, edgeLabels: true });
  assert.deepStrictEqual(app.labelVisibility(NAMES_AT), { names: false, edgeLabels: true });
  assert.deepStrictEqual(app.labelVisibility(NAMES_AT - 1e-9), { names: true, edgeLabels: true });
  assert.deepStrictEqual(app.labelVisibility(0.01), { names: true, edgeLabels: true });
  assert.deepStrictEqual(app.labelVisibility(3), { names: false, edgeLabels: false });
  for (const z of [NaN, Infinity, -Infinity, undefined, null, '0.1']) {
    assert.deepStrictEqual(app.labelVisibility(z), { names: false, edgeLabels: false }, String(z));
  }
});

test('T11: zoomNoteText', () => {
  assert.strictEqual(app.zoomNoteText({ names: true, edgeLabels: true }), NOTE_NAMES);
  assert.strictEqual(app.zoomNoteText({ names: false, edgeLabels: true }), NOTE_LABELS);
  assert.strictEqual(app.zoomNoteText({ names: false, edgeLabels: false }), '');
  assert.strictEqual(app.zoomNoteText(null), '');
});

test('T11: zoomLimits - min is the smaller of 0.5 and half the fit zoom, max 3', () => {
  assert.deepStrictEqual(app.zoomLimits(1.25), { min: 0.5, max: 3 });
  assert.deepStrictEqual(app.zoomLimits(1), { min: 0.5, max: 3 });
  assert.deepStrictEqual(app.zoomLimits(0.8), { min: 0.4, max: 3 });
  assert.deepStrictEqual(app.zoomLimits(0.1), { min: 0.05, max: 3 });
  for (const z of [0.001, 0.3, 0.9, 1.25]) assert.ok(app.zoomLimits(z).min <= z, 'Fit is always allowed at ' + z);
  for (const z of [0, -1, NaN, Infinity, undefined]) assert.deepStrictEqual(app.zoomLimits(z), { min: 0.5, max: 3 }, String(z));
});

test('T11: zoomStep - x1.25 per press, kept within the limits, null at a limit', () => {
  const lim = { min: 0.5, max: 3 };
  assert.strictEqual(app.zoomStep(1, 'in', lim), 1.25);
  assert.strictEqual(app.zoomStep(1, 'out', lim), 0.8);
  assert.strictEqual(app.zoomStep(2.8, 'in', lim), 3, 'clamped to max');
  assert.strictEqual(app.zoomStep(0.55, 'out', lim), 0.5, 'clamped to min');
  assert.strictEqual(app.zoomStep(3, 'in', lim), null);
  assert.strictEqual(app.zoomStep(0.5, 'out', lim), null);
  assert.strictEqual(app.zoomStep(3 * (1 - 1e-12), 'in', lim), null, 'a rounding error away counts as at the limit');
  assert.strictEqual(app.zoomStep(3, 'out', lim), 2.4);
  assert.strictEqual(app.zoomStep(1, 'sideways', lim), null);
  for (const z of [NaN, 0, -1, undefined]) assert.strictEqual(app.zoomStep(z, 'in', lim), null);
  // Outside the limits (never expected): brought back inside.
  assert.strictEqual(app.zoomStep(5, 'in', lim), 3);
});

test('T11: zoomAtLimits', () => {
  const lim = { min: 0.5, max: 3 };
  assert.deepStrictEqual(app.zoomAtLimits(1, lim), { out: false, in: false });
  assert.deepStrictEqual(app.zoomAtLimits(0.5, lim), { out: true, in: false });
  assert.deepStrictEqual(app.zoomAtLimits(3, lim), { out: false, in: true });
  assert.deepStrictEqual(app.zoomAtLimits(3 - 1e-12, lim), { out: false, in: true });
});

test('T11: resizePan - half the change, null when the size is the same or unknown', () => {
  assert.deepStrictEqual(app.resizePan({ w: 800, h: 600 }, { w: 1000, h: 500 }), { x: 100, y: -50 });
  assert.deepStrictEqual(app.resizePan({ w: 800, h: 600 }, { w: 801, h: 600 }), { x: 0.5, y: 0 });
  assert.strictEqual(app.resizePan({ w: 800, h: 600 }, { w: 800, h: 600 }), null);
  assert.strictEqual(app.resizePan(null, { w: 800, h: 600 }), null);
  assert.strictEqual(app.resizePan({ w: 800, h: 600 }, { w: NaN, h: 600 }), null);
  assert.strictEqual(app.resizePan(undefined, undefined), null);
});

function k(key, extra) {
  return Object.assign({ key, target: { tagName: 'BODY' }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, extra || {});
}

test('T11: zoomKey - +, =, -, the minus sign and 0; never with Ctrl, Cmd or Alt, in a text field or while composing', () => {
  assert.strictEqual(app.zoomKey(k('+')), 'in');
  assert.strictEqual(app.zoomKey(k('+', { shiftKey: true })), 'in', '+ is Shift+= on many keyboards');
  assert.strictEqual(app.zoomKey(k('=')), 'in');
  assert.strictEqual(app.zoomKey(k('-')), 'out');
  assert.strictEqual(app.zoomKey(k('\u2212')), 'out');
  assert.strictEqual(app.zoomKey(k('0')), 'fit');
  assert.strictEqual(app.zoomKey(k('+', { repeat: true })), 'in', 'held keys repeat');
  assert.strictEqual(app.zoomKey(k('0', { target: { tagName: 'BUTTON' } })), 'fit');
  for (const key of ['1', '_', ')', 'z', 'Enter', 'ArrowUp', '', undefined]) assert.strictEqual(app.zoomKey(k(key)), null, String(key));
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
    for (const key of ['+', '=', '-', '0']) assert.strictEqual(app.zoomKey(k(key, { [mod]: true })), null, mod + ' ' + key);
  }
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.strictEqual(app.zoomKey(k('-', { target: { tagName } })), null, tagName);
  assert.strictEqual(app.zoomKey(k('-', { target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.strictEqual(app.zoomKey(k('-', { isComposing: true })), null);
  assert.strictEqual(app.zoomKey(k('-', { keyCode: 229 })), null);
  assert.strictEqual(app.zoomKey(k('-', { target: null })), 'out');
  assert.strictEqual(app.zoomKey(null), null);
  assert.strictEqual(app.zoomKey({ get ctrlKey() { throw new Error('x'); } }), null, 'never throws');
});

// ================================================================ options, styles, markup

test('T11: GRAPH_OPTIONS - zoom and pan on, nodes cannot be grabbed or selected, Cytoscape wheel speed, max zoom 3', () => {
  const o = app.GRAPH_OPTIONS;
  assert.strictEqual(o.userZoomingEnabled, true);
  assert.strictEqual(o.userPanningEnabled, true);
  assert.strictEqual(o.autoungrabify, true, 'dragging on a node pans');
  assert.strictEqual(o.autounselectify, true);
  assert.strictEqual(o.boxSelectionEnabled, false);
  assert.strictEqual(o.maxZoom, 3);
  assert.ok(!('wheelSensitivity' in o), 'a custom wheel speed makes Cytoscape warn');
  assert.doesNotMatch(APP_SRC, /wheelSensitivity\s*:/);
});

test('T11: GRAPH_STYLE - label classes hide text by min-zoomed-font-size; per-edge styles never override it', () => {
  const rule = sel => app.GRAPH_STYLE.find(s => s.selector === sel);
  const names = rule('node.names-hidden');
  const labels = rule('edge.edge-labels-hidden');
  assert.ok(names && labels);
  assert.deepStrictEqual(Object.keys(names.style), ['min-zoomed-font-size']);
  assert.deepStrictEqual(Object.keys(labels.style), ['min-zoomed-font-size']);
  // Larger than any label can be on screen at the largest zoom (and pixel ratio).
  assert.ok(names.style['min-zoomed-font-size'] >= 1000);
  assert.ok(labels.style['min-zoomed-font-size'] >= 1000);
  // After the base rules, so they win.
  const i = sel => app.GRAPH_STYLE.findIndex(s => s.selector === sel);
  assert.ok(i('node.names-hidden') > i('node'));
  assert.ok(i('edge.edge-labels-hidden') > i('edge[text]'));
  // The thresholds follow the fonts in the style.
  assert.strictEqual(rule('node').style['font-size'], 14);
  assert.strictEqual(rule('edge').style['font-size'], 12);
  // No base rule hides labels by zoom (that would depend on the pixel ratio).
  for (const s of app.GRAPH_STYLE) {
    if (s.selector.includes('hidden')) continue;
    assert.ok(!('min-zoomed-font-size' in s.style), s.selector);
  }
  const loop = app.routeStyle({ loop: true, style: { distance: 1, direction: 0, sweep: 0, marginX: 0, marginY: 0 } });
  const curve = app.routeStyle({ loop: false, style: { distance: 1 } });
  assert.ok(!('min-zoomed-font-size' in loop) && !('min-zoomed-font-size' in curve));
});

test('T11: markup - the view controls follow the status line under the graph', () => {
  const area = HTML.match(/<section id="graph-area"[\s\S]*?<\/section>/)[0];
  const footer = area.match(/<div id="graph-footer">[\s\S]*?<\/div>\s*<\/div>/)[0];
  const iStatus = footer.indexOf('id="status-line"');
  const iNote = footer.indexOf('id="zoom-note"');
  const iGroup = footer.indexOf('id="view-controls"');
  assert.ok(iStatus >= 0 && iStatus < iNote && iNote < iGroup);
  assert.match(footer, /<span id="zoom-note"><\/span>/);
  assert.doesNotMatch(footer, /aria-live|role="(status|alert)"/, 'the note is not a live region');
  assert.match(footer, /<div id="view-controls" role="group" aria-label="View" hidden>/);
  const buttons = [...footer.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)];
  assert.strictEqual(buttons.length, 3);
  const [out, inn, fit] = buttons;
  assert.match(out[1], /id="btn-zoom-out"/);
  assert.match(out[1], /aria-label="Zoom out"/);
  assert.match(out[1], /title="Zoom out \(&#x2212;\)"/);
  // ARIA key values: "-" and "=" as typed; "+" is written "Plus" (it joins modifiers).
  assert.match(out[1], /aria-keyshortcuts="-"/);
  assert.strictEqual(out[2], '&#x2212;');
  assert.match(inn[1], /id="btn-zoom-in"/);
  assert.match(inn[1], /aria-label="Zoom in"/);
  assert.match(inn[1], /title="Zoom in \(\+\)"/);
  assert.match(inn[1], /aria-keyshortcuts="Plus ="/);
  assert.strictEqual(inn[2], '+');
  assert.match(fit[1], /id="btn-fit"/);
  assert.match(fit[1], /title="Show the whole graph \(0\)"/);
  assert.match(fit[1], /aria-keyshortcuts="0"/);
  assert.strictEqual(fit[2], 'Fit to screen');
  for (const b of buttons) {
    assert.match(b[1], /type="button"/);
    assert.doesNotMatch(b[1], /\bdisabled\b/);
  }
  // Not in the toolbar, not over the graph.
  assert.ok(!HTML.match(/<header\b[\s\S]*?<\/header>/)[0].includes('Fit'));
});

test('T11: style.css - grab cursor only on a graph that can move, footer wraps, controls hide, aria-disabled looks secondary', () => {
  assert.doesNotMatch(CSS, /#graph\s*\{[^}]*cursor/);
  assert.match(CSS, /#graph\[data-movable\]\s*\{[^}]*cursor:\s*grab;/);
  assert.match(CSS, /#graph\[data-movable\]:active\s*\{[^}]*cursor:\s*grabbing;/);
  assert.match(CSS, /#graph-footer\s*\{[^}]*grid-row:\s*2;[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/);
  assert.match(CSS, /#view-controls\s*\{[^}]*margin-left:\s*auto;/);
  assert.match(CSS, /#view-controls\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(CSS, /#zoom-note\s*\{[^}]*color:\s*var\(--text-secondary\);/);
  assert.match(CSS, /#view-controls \.zoom-button\s*\{[^}]*min-width:\s*2\.75rem;[^}]*font-size:\s*1\.25rem;/);
  assert.match(CSS, /#view-controls button\[aria-disabled="true"\]\s*\{[^}]*color:\s*var\(--text-secondary\);/);
});

test('T11: zoom and fit write nothing to the message line', () => {
  for (const name of ['onFit', 'zoomView', 'applyLabelVisibility', 'renderView', 'onGraphResize', 'renderZoomButtons', 'setZoomNote']) {
    const start = APP_SRC.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const body = APP_SRC.slice(start, APP_SRC.indexOf('\n  }\n', start));
    assert.doesNotMatch(body, /showMessage|clearMessage|el\.messages/, name);
  }
});

// ================================================================ stand-in DOM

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
      type: '', clicks: 0, scrolledIntoView: 0, writes: 0,
      _text: '',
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

/*
 * Stand-in for Cytoscape that keeps a viewport as the real one does:
 * fit() sets the zoom to log.fitZoom (kept within minZoom and maxZoom) and
 * a pan of its own; zoom() and viewport() emit "zoom"; viewport() refuses a
 * zoom outside the limits; resize() emits "resize"; the box is log.size.
 * Elements keep their classes; inst.classCalls records each class change
 * (with the number of elements it covered). log.failDraw > 0 makes the
 * layout throw (once per count).
 */
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = {
      opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 },
      min: opts.minZoom !== undefined ? opts.minZoom : 1e-50, max: opts.maxZoom !== undefined ? opts.maxZoom : 1e50,
      fits: 0, centers: 0, viewports: [], panBys: [], zoomCalls: [], classCalls: [], destroyed: false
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
      layout(o) {
        return {
          run() {
            if (o.stop) o.stop();
            if (log.failDraw > 0) { log.failDraw--; throw new Error('injected draw failure'); }
          }
        };
      }
    });
    const cy = {
      batch(fn) { log.batches++; fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) { for (const e of list) (e.data.source !== undefined ? inst.edges : inst.nodes).push(Object.assign({}, e)); },
      nodes() { return coll(inst.nodes, 'nodes'); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges, 'edges'); },
      collection(defs) {
        return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(Object.assign({}, d)); } };
      },
      on(types, fn) { for (const t of types.split(' ')) (inst.handlers[t] = inst.handlers[t] || []).push(fn); },
      fit(eles, pad) {
        inst.fits++;
        inst.fitPadding = pad;
        inst.zoom = clamp(log.fitZoom);
        inst.pan = { x: 11 * inst.fits, y: 22 };
        emit('zoom');
      },
      zoom(v) {
        if (v === undefined) return inst.zoom;
        inst.zoomCalls.push(JSON.parse(JSON.stringify(v)));
        inst.zoom = clamp(typeof v === 'number' ? v : v.level);
        emit('zoom');
        return cy;
      },
      center() { inst.centers++; inst.pan = { x: 5, y: 6 }; },
      minZoom(v) { if (v === undefined) return inst.min; if (v <= inst.max) inst.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return inst.max; if (v >= inst.min) inst.max = v; return cy; },
      pan() { return { x: inst.pan.x, y: inst.pan.y }; },
      panBy(d) { inst.panBys.push({ x: d.x, y: d.y }); inst.pan = { x: inst.pan.x + d.x, y: inst.pan.y + d.y }; },
      viewport(v) {
        inst.viewports.push(JSON.parse(JSON.stringify(v)));
        if (v.zoom < inst.min || v.zoom > inst.max) return cy; // refused, as Cytoscape does
        inst.zoom = v.zoom;
        inst.pan = { x: v.pan.x, y: v.pan.y };
        emit('zoom');
        return cy;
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
  const log = { instances: [], fitZoom: 3, size: { w: 800, h: 600 }, batches: 0, failDraw: 0 };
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
  async function open(name, text) {
    choose(name, text);
    await settle();
  }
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
  // A user gesture: the zoom (and pan) change, then Cytoscape's events.
  function gesture(type, zoom, pan) {
    const inst = cyNow();
    if (zoom !== undefined) inst.zoom = zoom;
    if (pan) inst.pan = pan;
    inst.emit(type);
    if (zoom !== undefined) inst.emit('zoom');
  }
  function resize(w, h) {
    log.size = { w, h };
    cyNow().emit('resize');
  }
  const click = id => els[id].fire('click');
  const note = () => els['zoom-note'].textContent;
  const msg = () => els.messages.textContent;
  const hiddenClasses = inst => ({
    names: inst.nodes.filter(e => e.cls && e.cls.has('names-hidden')).length,
    labels: inst.edges.filter(e => e.cls && e.cls.has('edge-labels-hidden')).length
  });
  return { els, document, log, settle, choose, open, key, cyNow, gesture, resize, click, note, msg, hiddenClasses, timers };
}

// ================================================================ page

test('T11 page: the view controls show only when there are nodes to see', async () => {
  const p = bootPage();
  assert.strictEqual(p.els['view-controls'].hidden, true, 'empty at start');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.els['view-controls'].hidden, false);
  await p.open('empty.json', fileText([]));
  assert.strictEqual(p.els['view-controls'].hidden, true, 'an empty file');
  await p.open('animals.json', ANIMALS);
  p.click('btn-new');
  assert.strictEqual(p.els['view-controls'].hidden, true, 'New');
  assert.strictEqual(p.note(), '');
});

test('T11 page: the view controls stay hidden when the graph library is missing', async () => {
  const p = bootPage({ noLibrary: true });
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.msg(), 'The graph library in lib/ could not be loaded.');
  assert.strictEqual(p.els['view-controls'].hidden, true);
  assert.strictEqual(p.note(), '');
  const e = p.key('+');
  assert.strictEqual(e.defaultPrevented, false, 'no graph: the key is left alone');
});

test('T11 page: Cytoscape gets GRAPH_OPTIONS and the gesture, resize and zoom listeners', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  for (const [k2, v] of Object.entries(app.GRAPH_OPTIONS)) assert.strictEqual(inst.opts[k2], v, k2);
  assert.strictEqual(inst.opts.wheelSensitivity, undefined);
  for (const t of ['scrollzoom', 'pinchzoom', 'dragpan', 'resize', 'zoom']) assert.strictEqual(inst.handlers[t].length, 1, t);
  // Dragging on a node pans (nodes can't be grabbed; Cytoscape makes only edges pannable).
  assert.ok(inst.nodes.length === 4 && inst.nodes.every(x => x.pannable === true));
  assert.ok(inst.edges.every(x => x.pannable === undefined));
});

test('T11 page: opening fits, caps a small graph at 1.25 and sets the zoom limits from the fit', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  let inst = p.cyNow();
  assert.strictEqual(inst.zoom, 1.25);
  assert.strictEqual(inst.fitPadding, 40);
  assert.strictEqual(inst.min, 0.5);
  assert.strictEqual(inst.max, 3);
  assert.strictEqual(p.note(), '');
  // A big graph: the fit is below Cytoscape's earlier limit, and min follows it.
  p.log.fitZoom = 0.2;
  await p.open('other.json', OTHER_TEXT);
  inst = p.cyNow();
  assert.strictEqual(inst.zoom, 0.2, 'Fit shows every node, however small');
  assert.strictEqual(inst.min, 0.1);
  // Fitting again after the limit was raised still reaches the fit.
  p.log.fitZoom = 0.05;
  p.click('btn-fit');
  assert.strictEqual(inst.zoom, 0.05);
  assert.strictEqual(inst.min, 0.025);
});

test('T11 page: a large file opens fitted with names hidden and the note', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.1;
  await p.open('big.json', ANIMALS);
  const inst = p.cyNow();
  assert.strictEqual(inst.zoom, 0.1);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 4, labels: 4 });
  assert.strictEqual(p.note(), NOTE_NAMES);
  assert.strictEqual(p.msg(), 'Opened big.json: 4 nodes, 4 connections.', 'the message line is not used for the note');
});

test('T11 page: labels switch once per threshold crossing, in one batch, with the note', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  assert.deepStrictEqual(inst.classCalls, [], 'nothing hidden at zoom 1');
  const batches = p.log.batches;
  p.gesture('scrollzoom', 0.66);
  assert.deepStrictEqual(inst.classCalls, [['add', 'edges', 'edge-labels-hidden', 4]]);
  assert.strictEqual(p.log.batches, batches + 1);
  assert.strictEqual(p.note(), NOTE_LABELS);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 0, labels: 4 });
  const writes = p.els['zoom-note'].writes;
  p.gesture('scrollzoom', 0.63);
  p.gesture('scrollzoom', 0.6);
  assert.strictEqual(inst.classCalls.length, 1, 'no change between thresholds');
  assert.strictEqual(p.els['zoom-note'].writes, writes, 'the note is not rewritten');
  p.gesture('scrollzoom', 0.5);
  assert.deepStrictEqual(inst.classCalls.slice(1), [['add', 'nodes', 'names-hidden', 4]]);
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.gesture('scrollzoom', 0.3);
  assert.strictEqual(inst.classCalls.length, 2);
  // Straight back past both thresholds: both come back in one batch.
  const b2 = p.log.batches;
  p.gesture('pinchzoom', 2);
  assert.deepStrictEqual(inst.classCalls.slice(2), [['remove', 'nodes', 'names-hidden', 4], ['remove', 'edges', 'edge-labels-hidden', 4]]);
  assert.strictEqual(p.log.batches, b2 + 1);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 0, labels: 0 });
  assert.strictEqual(p.note(), '');
  assert.strictEqual(p.msg(), 'Opened animals.json: 4 nodes, 4 connections.');
});

test('T11 page: a resize to the same size does nothing (Cytoscape fires one on attribute changes)', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  const fits = inst.fits;
  p.resize(800, 600);
  assert.strictEqual(inst.fits, fits);
  assert.deepStrictEqual(inst.panBys, []);
});

test('T11 page: a resize refits until the view is moved; then it keeps the centre', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  let fits = inst.fits;
  p.resize(1000, 600);
  assert.strictEqual(inst.fits, fits + 1, 'not moved: refit');
  assert.deepStrictEqual(inst.panBys, []);
  // A programmatic fit does not count as moving the view.
  p.resize(900, 500);
  assert.strictEqual(inst.fits, fits + 2);
  // A drag pan does.
  p.gesture('dragpan', undefined, { x: 100, y: 100 });
  fits = inst.fits;
  p.resize(1100, 400);
  assert.strictEqual(inst.fits, fits, 'moved: no refit');
  assert.deepStrictEqual(inst.panBys, [{ x: 100, y: -50 }]);
  assert.deepStrictEqual(inst.pan, { x: 200, y: 50 });
});

for (const type of ['scrollzoom', 'pinchzoom', 'dragpan']) {
  test('T11 page: "' + type + '" counts as moving the view', async () => {
    const p = bootPage();
    await p.open('animals.json', ANIMALS);
    p.gesture(type);
    const fits = p.cyNow().fits;
    p.resize(700, 600);
    assert.strictEqual(p.cyNow().fits, fits);
    assert.deepStrictEqual(p.cyNow().panBys, [{ x: -50, y: 0 }]);
  });
}

test('T11 page: Fit to screen refits and clears the moved flag', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.gesture('scrollzoom', 2.5, { x: -300, y: 40 });
  const fits = inst.fits;
  p.click('btn-fit');
  assert.strictEqual(inst.fits, fits + 1);
  assert.strictEqual(inst.zoom, 1.25);
  p.resize(1000, 700);
  assert.strictEqual(inst.fits, fits + 2, 'resizes refit again');
  assert.deepStrictEqual(inst.panBys, []);
});

test('T11 page: an edit redraw keeps the zoom and pan when the view was moved', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  const first = p.cyNow();
  p.gesture('scrollzoom', 2, { x: -120, y: 80 });
  p.els['problems-list'].children[0].children[0].children.find(c => c.tagName === 'BUTTON').fire('click'); // Create node "Cat"
  const second = p.cyNow();
  assert.notStrictEqual(second, first, 'the edit redrew the graph');
  assert.strictEqual(first.destroyed, true);
  assert.deepStrictEqual(second.viewports, [{ zoom: 2, pan: { x: -120, y: 80 } }]);
  assert.strictEqual(second.zoom, 2);
  assert.deepStrictEqual(second.pan, { x: -120, y: 80 });
  assert.strictEqual(second.min, 0.5, 'the limits come from a fit of the new graph');
  // Still moved: a resize pans.
  p.resize(900, 600);
  assert.deepStrictEqual(second.panBys, [{ x: 50, y: 0 }]);
});

test('T11 page: an edit redraw refits when the view was not moved; the new instance gets the label classes', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.3;
  await p.open('animals.json', MISSING_TEXT);
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.els['problems-list'].children[0].children[0].children.find(c => c.tagName === 'BUTTON').fire('click');
  const inst = p.cyNow();
  assert.deepStrictEqual(inst.viewports, []);
  assert.strictEqual(inst.zoom, 0.3);
  assert.deepStrictEqual(p.hiddenClasses(inst), { names: 5, labels: 5 });
  assert.strictEqual(p.note(), NOTE_NAMES);
  // Undo redraws again, also with the classes.
  p.key('z', { ctrlKey: true, code: 'KeyZ' });
  assert.deepStrictEqual(p.hiddenClasses(p.cyNow()), { names: 4, labels: 4 });
});

test('T11 page: a saved zoom outside the new limits is brought inside them, about the centre', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.4;
  await p.open('animals.json', MISSING_TEXT);
  assert.strictEqual(p.cyNow().min, 0.2);
  // The centre of the 800 x 600 area shows the model point (1200, 1000).
  p.gesture('scrollzoom', 0.25, { x: 100, y: 50 });
  // The redrawn graph fits at 0.6, so its lowest zoom is 0.3.
  p.log.fitZoom = 0.6;
  p.els['problems-list'].children[0].children[0].children.find(c => c.tagName === 'BUTTON').fire('click');
  const inst = p.cyNow();
  assert.strictEqual(inst.min, 0.3);
  assert.strictEqual(inst.viewports.length, 1);
  assert.strictEqual(inst.zoom, 0.3);
  // The same point stays in the centre: pan = 400 - 1200 * 0.3, 300 - 1000 * 0.3.
  assert.ok(Math.abs(inst.pan.x - 40) < 1e-9, 'pan x ' + inst.pan.x);
  assert.ok(Math.abs(inst.pan.y - 0) < 1e-9, 'pan y ' + inst.pan.y);
});

test('T11 page: opening a file and New always fit, even after the view was moved', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.gesture('scrollzoom', 2.5, { x: -300, y: 40 });
  await p.open('other.json', OTHER_TEXT);
  let inst = p.cyNow();
  assert.deepStrictEqual(inst.viewports, []);
  assert.strictEqual(inst.zoom, 1.25);
  const fits = inst.fits;
  p.resize(1000, 600);
  assert.strictEqual(inst.fits, fits + 1, 'the moved flag was cleared');
  // New, then a file: fitted.
  p.gesture('dragpan', undefined, { x: 9, y: 9 });
  p.click('btn-new');
  await p.open('animals.json', ANIMALS);
  inst = p.cyNow();
  assert.deepStrictEqual(inst.viewports, []);
  p.resize(700, 600);
  assert.deepStrictEqual(inst.panBys, []);
});

test('T11 page: a failed draw after an edit puts the old graph back with its view', async () => {
  const p = bootPage();
  await p.open('animals.json', MISSING_TEXT);
  p.gesture('scrollzoom', 2, { x: -120, y: 80 });
  p.log.failDraw = 1;
  p.els['problems-list'].children[0].children[0].children.find(c => c.tagName === 'BUTTON').fire('click');
  assert.strictEqual(p.log.failDraw, 0, 'the failure was hit');
  const inst = p.cyNow();
  assert.deepStrictEqual(inst.viewports, [{ zoom: 2, pan: { x: -120, y: 80 } }], 'the half-drawn graph did not replace the saved view');
  assert.strictEqual(inst.nodes.length, 4, 'the old graph');
  assert.strictEqual(p.els['view-controls'].hidden, false);
  // Still moved.
  p.resize(1000, 600);
  assert.deepStrictEqual(inst.panBys, [{ x: 100, y: 0 }]);
});

test('T11 page: a failed draw while opening puts the old graph back with its view and moved flag', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.gesture('dragpan', 1.1, { x: 33, y: 44 });
  p.log.failDraw = 1;
  await p.open('other.json', OTHER_TEXT);
  assert.match(p.msg(), /^Couldn't open other\.json\./);
  const inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 4);
  assert.deepStrictEqual(inst.viewports, [{ zoom: 1.1, pan: { x: 33, y: 44 } }]);
  p.resize(800, 700);
  assert.deepStrictEqual(inst.panBys, [{ x: 0, y: 50 }], 'still moved');
  // And when the view had not been moved, the old graph comes back fitted.
  const q = bootPage();
  await q.open('animals.json', ANIMALS);
  q.log.failDraw = 1;
  await q.open('other.json', OTHER_TEXT);
  assert.deepStrictEqual(q.cyNow().viewports, []);
  assert.strictEqual(q.cyNow().zoom, 1.25);
});

test('T11 page: a draw that fails twice hides the view controls and the note', async () => {
  const p = bootPage();
  p.log.fitZoom = 0.3;
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.note(), NOTE_NAMES);
  p.log.failDraw = 2;
  await p.open('other.json', OTHER_TEXT);
  assert.strictEqual(p.els['view-controls'].hidden, true);
  assert.strictEqual(p.note(), '');
  assert.strictEqual(p.key('+').defaultPrevented, false);
});

test('T11 page: zoom buttons step x1.25 about the centre and count as moving the view', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  p.click('btn-zoom-in');
  assert.strictEqual(inst.zoom, 1.25);
  assert.deepStrictEqual(inst.zoomCalls.pop(), { level: 1.25, renderedPosition: { x: 400, y: 300 } });
  p.click('btn-zoom-out');
  p.click('btn-zoom-out');
  assert.strictEqual(inst.zoom, 0.8);
  const fits = inst.fits;
  p.resize(1000, 600);
  assert.strictEqual(inst.fits, fits, 'moved');
  assert.deepStrictEqual(inst.panBys, [{ x: 100, y: 0 }]);
  p.click('btn-zoom-in');
  assert.deepStrictEqual(inst.zoomCalls.pop().renderedPosition, { x: 500, y: 300 }, 'the centre of the new size');
});

test('T11 page: at a zoom limit the button is aria-disabled, says so and does nothing', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  const out = p.els['btn-zoom-out'];
  const inn = p.els['btn-zoom-in'];
  assert.strictEqual(out.getAttribute('aria-disabled'), null);
  assert.strictEqual(inn.getAttribute('aria-disabled'), null);
  for (let i = 0; i < 10; i++) p.click('btn-zoom-in');
  assert.strictEqual(inst.zoom, 3);
  assert.strictEqual(inn.getAttribute('aria-disabled'), 'true');
  assert.strictEqual(inn.title, 'Zoomed in as far as it goes');
  assert.strictEqual(inn.getAttribute('disabled'), null, 'not the disabled attribute');
  const calls = inst.zoomCalls.length;
  p.click('btn-zoom-in');
  p.key('+');
  assert.strictEqual(inst.zoomCalls.length, calls, 'nothing happens');
  p.click('btn-zoom-out');
  assert.strictEqual(inn.getAttribute('aria-disabled'), null);
  assert.strictEqual(inn.title, 'Zoom in (+)');
  for (let i = 0; i < 20; i++) p.click('btn-zoom-out');
  assert.strictEqual(inst.zoom, 0.5);
  assert.strictEqual(out.getAttribute('aria-disabled'), 'true');
  assert.strictEqual(out.title, 'Zoomed out as far as it goes');
  // A gesture back in clears it.
  p.gesture('scrollzoom', 1);
  assert.strictEqual(out.getAttribute('aria-disabled'), null);
  assert.strictEqual(out.title, 'Zoom out (\u2212)');
});

test('T11 page: keys +, =, - and 0 zoom and fit; preventDefault only when handled', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  let e = p.key('+', { shiftKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(inst.zoom, 1.25);
  p.key('=');
  assert.strictEqual(inst.zoom, 1.5625);
  p.key('-');
  p.key('\u2212');
  assert.strictEqual(inst.zoom, 1);
  p.key('-', { repeat: true });
  assert.strictEqual(inst.zoom, 0.8, 'a held key repeats');
  const fits = inst.fits;
  e = p.key('0');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(inst.fits, fits + 1);
  assert.strictEqual(inst.zoom, 1);
  assert.strictEqual(p.msg(), 'Opened animals.json: 4 nodes, 4 connections.', 'nothing in the message line');
  // Other keys are left alone.
  assert.strictEqual(p.key('1').defaultPrevented, false);
});

test('T11 page: zoom keys are ignored in the file name box, with Ctrl/Cmd/Alt, while composing and while a file opens', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  const calls = () => inst.zoomCalls.length + inst.fits;
  const before = calls();
  for (const k2 of ['+', '=', '-', '0']) {
    let e = p.key(k2, { target: p.els['file-name'] });
    assert.strictEqual(e.defaultPrevented, false, 'file name ' + k2);
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
      e = p.key(k2, { [mod]: true });
      assert.strictEqual(e.defaultPrevented, false, 'browser page zoom keeps ' + mod + ' ' + k2);
    }
    e = p.key(k2, { isComposing: true });
    assert.strictEqual(e.defaultPrevented, false);
    e = p.key(k2, { keyCode: 229 });
    assert.strictEqual(e.defaultPrevented, false);
  }
  assert.strictEqual(calls(), before);
  // While a file is opening.
  p.choose('other.json', OTHER_TEXT);
  assert.strictEqual(p.msg(), 'Opening other.json\u2026');
  p.key('+');
  p.key('0');
  assert.strictEqual(calls(), before);
  assert.strictEqual(p.msg(), 'Opening other.json\u2026');
  await p.settle();
  assert.strictEqual(p.msg(), 'Opened other.json: 2 nodes, 1 connection.');
  p.key('+');
  assert.strictEqual(p.cyNow().zoom, 1.25, 'works again once it has opened');
});

test('T11 page: an empty graph cannot be zoomed or panned, has no grab cursor, and a gesture on it is not kept', async () => {
  const p = bootPage();
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), null, 'no grab cursor at start');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), 'true');
  const full = p.cyNow();
  assert.strictEqual(full.opts.userZoomingEnabled, true);
  assert.strictEqual(full.opts.userPanningEnabled, true);
  p.click('btn-new');
  const empty = p.cyNow();
  assert.notStrictEqual(empty, full);
  assert.strictEqual(empty.nodes.length, 0);
  assert.strictEqual(empty.opts.userZoomingEnabled, false);
  assert.strictEqual(empty.opts.userPanningEnabled, false);
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), null);
  // Were a gesture to reach it, it would not count as moving the view.
  p.gesture('dragpan', undefined, { x: 70, y: 70 });
  p.gesture('scrollzoom', 2);
  p.resize(1000, 700);
  assert.deepStrictEqual(empty.panBys, [], 'not moved');
  // Nodes again: a new instance that can be zoomed and panned.
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.cyNow().opts.userZoomingEnabled, true);
  assert.strictEqual(p.cyNow().opts.userPanningEnabled, true);
  assert.strictEqual(p.els.graph.getAttribute('data-movable'), 'true');
});

test('T11 page: the zoom and Fit buttons do nothing while a file opens, as the keys', async () => {
  const p = bootPage();
  p.log.fitZoom = 1;
  await p.open('animals.json', ANIMALS);
  const inst = p.cyNow();
  const calls = () => inst.zoomCalls.length + inst.fits;
  const before = calls();
  p.choose('other.json', OTHER_TEXT);
  p.click('btn-zoom-in');
  p.click('btn-zoom-out');
  p.click('btn-fit');
  assert.strictEqual(calls(), before);
  assert.strictEqual(p.msg(), 'Opening other.json\u2026');
  await p.settle();
  p.click('btn-zoom-in');
  assert.strictEqual(p.cyNow().zoom, 1.25, 'works again once it has opened');
});

test('T11 page: buttons and keys do nothing on an empty graph', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  await p.open('empty.json', fileText([]));
  const inst = p.cyNow();
  assert.strictEqual(inst.nodes.length, 0, 'once made, the graph always exists, empty here');
  p.click('btn-zoom-in');
  p.click('btn-fit');
  const e = p.key('+');
  assert.strictEqual(e.defaultPrevented, false);
  assert.deepStrictEqual(inst.zoomCalls, []);
  assert.strictEqual(inst.fits, 0);
});

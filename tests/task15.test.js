'use strict';

// Task 15 tests: deleting a node. The wording; the markup and styles; and
// app.js run against the stand-in DOM and Cytoscape from task14.test.js
// (plus the "Delete node" button): AC 5 by button and by key, Backspace, a
// held key, Delete in a text box, undo and redo, typing applied first, the
// missing-node sentence, and the button while busy or in the New node form.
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
const { asFile } = require('./helpers.js');

const APP_SRC = fs.readFileSync(APP_PATH, 'utf8');
const MODEL_SRC = fs.readFileSync(MODEL_PATH, 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

function n(name, connections, description) {
  return { name, description: description || '', connections: (connections || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) };
}
function fileText(nodes) {
  return JSON.stringify(asFile(nodes), null, 2);
}

// ================================================================ wording

test('T15: deletedMessage - connections counted; the missing-node sentence only when that count changed', () => {
  assert.strictEqual(app.deletedMessage('Fish', 0, 0, 0, 'Ctrl'), 'Deleted node "Fish". It had no connections. Ctrl+Z undoes this.');
  assert.strictEqual(app.deletedMessage('Fish', 1, 0, 0, 'Cmd'), 'Deleted node "Fish" and 1 connection to or from it. Cmd+Z undoes this.');
  assert.strictEqual(app.deletedMessage('Animal', 3, 0, 0, 'Ctrl'), 'Deleted node "Animal" and 3 connections to or from it. Ctrl+Z undoes this.');
  assert.strictEqual(app.deletedMessage('X', 1234, 2, 2, 'Ctrl'), 'Deleted node "X" and 1,234 connections to or from it. Ctrl+Z undoes this.');
  assert.strictEqual(app.deletedMessage('X', 2, 3, 1, 'Ctrl'), 'Deleted node "X" and 2 connections to or from it. 1 connection still goes to a missing node. Ctrl+Z undoes this.');
  assert.strictEqual(app.deletedMessage('X', 1, 1, 0, 'Ctrl'), 'Deleted node "X" and 1 connection to or from it. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
});

test('T15: undoMessage - undoing and redoing a delete', () => {
  const step = removed => ({ edit: 'deleteNode', info: { changed: true, name: 'Animal', index: 1, removed } });
  assert.strictEqual(app.undoMessage('undo', step(3), 0, 0), 'Undid deleting node "Animal" and 3 connections.');
  assert.strictEqual(app.undoMessage('redo', step(3), 0, 0), 'Redid deleting node "Animal" and 3 connections.');
  assert.strictEqual(app.undoMessage('undo', step(1), 0, 0), 'Undid deleting node "Animal" and 1 connection.');
  assert.strictEqual(app.undoMessage('undo', step(0), 0, 0), 'Undid deleting node "Animal".');
  assert.strictEqual(app.undoMessage('undo', step(1), 0, 1), 'Undid deleting node "Animal" and 1 connection. 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.');
});

// ================================================================ markup

test('T15: markup - "Delete node" ends the node details, above the problems list; the key hint names Delete', () => {
  const details = HTML.match(/<div id="node-details"[\s\S]*?<section id="problems"/)[0];
  assert.match(details, /<\/div>\s*<button type="button" id="btn-delete-node" title="Delete this node and every connection to or from it\. Ctrl\+Z puts them back\.">Delete node<\/button>\s*<\/div>\s*<section id="problems"/);
  const b = HTML.match(/<button[^>]*id="btn-delete-node"[^>]*>/)[0];
  assert.doesNotMatch(b, /aria-label|aria-keyshortcuts|hidden|disabled/);
  assert.match(HTML, /<p id="graph-keys">Arrow keys: move between nodes\. Enter: select\. F2: edit the name\. Delete: delete the selected connection, or the selected node if no connection is selected\. Escape: clear selection\.<\/p>/);
  assert.match(CSS, /#btn-delete-node\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(CSS, /#btn-delete-node\s*\{\s*margin-top:\s*1rem;/);
  assert.match(CSS, /#btn-delete-node\[aria-disabled="true"\],\s*#btn-add-node\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*default;/);
});

// ================================================================ the page

// task16.test.js and task16-tester.test.js slice this harness out, from here to the end marker below.
function makeDom() {
  const docListeners = {};
  const document = {
    title: '', activeElement: null, documentElement: null, hidden: false, focused: true,
    hasFocus() { return this.focused; },
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  function node(tag) {
    const listeners = {};
    const attrs = {};
    const e = {
      tagName: tag ? tag.toUpperCase() : '#text', nodeType: tag ? 1 : 3, children: [], parentNode: null,
      hidden: false, title: '', className: '', value: '', files: null, size: 20, offsetHeight: 40, offsetWidth: 120, scrollTop: 0, style: {},
      type: '', checked: false, selectedIndex: -1, clicks: 0, scrolledIntoView: 0, selection: null,
      _text: '',
      get textContent() { return this.nodeType === 3 ? this._text : this.children.map(c => c.textContent).join(''); },
      set textContent(v) { if (this.nodeType === 3) { this._text = String(v); return; } this.children.forEach(c => { c.parentNode = null; }); this.children = []; if (v !== '') this.appendChild(textNode(String(v))); },
      get firstChild() { return this.children[0] || null; },
      get options() { return this.children; },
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
      focus(opts) { document.activeElement = e; e.focusOpts = opts; },
      scrollIntoView() { e.scrolledIntoView++; },
      setSelectionRange(a, b) { e.selection = [a, b]; },
      click() { e.clicks++; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type, ev) {
        const event = Object.assign({ type, target: e, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, ev || {});
        for (const fn of listeners[type] || []) fn(event);
        return event;
      },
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
    'btn-add-node',
    'open-notice', 'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph',
    'graph-live', 'node-tip', 'node-tip-name', 'node-tip-desc', 'node-tip-more', 'graph-empty', 'graph-footer', 'status-line', 'zoom-note',
    'selection-note', 'graph-keys', 'view-controls', 'btn-zoom-out', 'btn-zoom-in', 'btn-fit',
    'panel', 'panel-heading', 'panel-empty', 'node-details', 'new-node-heading', 'node-fields', 'node-name', 'node-name-error', 'node-name-hint',
    'new-node-actions', 'btn-add-confirm', 'btn-add-cancel', 'node-description-field', 'node-description', 'node-description-hint',
    'node-connections', 'btn-delete-node', 'out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none',
    'problems', 'problems-heading', 'problems-intro', 'problems-list', 'drop-overlay', 'workspace',
    'group-layout', 'layout-hierarchy', 'layout-network', 'rank-by', 'rank-label'];
  const tags = { 'file-name': 'input', 'file-input': 'input', 'problems-heading': 'h3', 'problems-list': 'ul', 'zoom-note': 'span',
    'layout-hierarchy': 'input', 'layout-network': 'input', 'rank-by': 'span', 'rank-label': 'select', 'selection-note': 'span',
    'panel-heading': 'h2', 'panel-empty': 'p', 'new-node-heading': 'h3', 'node-name': 'input', 'node-name-error': 'p', 'node-name-hint': 'p',
    'node-description': 'textarea', 'node-description-hint': 'p',
    'out-heading': 'h3', 'in-heading': 'h3', 'out-list': 'ul', 'in-list': 'ul', 'out-none': 'p', 'in-none': 'p', 'graph-keys': 'p',
    'node-tip-name': 'p', 'node-tip-desc': 'p', 'node-tip-more': 'p' };
  for (const id of ids) { byId[id] = node(tags[id] || (id.startsWith('btn') ? 'button' : 'div')); byId[id].id = id; }
  byId['node-name'].type = 'text';
  const put = (parent, kids) => kids.forEach(k => byId[parent].appendChild(byId[k]));
  put('problems', ['problems-heading', 'problems-intro', 'problems-list']);
  put('new-node-actions', ['btn-add-confirm', 'btn-add-cancel']);
  put('node-description-field', ['node-description', 'node-description-hint']);
  put('node-fields', ['node-name', 'node-name-error', 'node-name-hint', 'new-node-actions', 'node-description-field']);
  put('node-connections', ['out-heading', 'out-list', 'out-none', 'in-heading', 'in-list', 'in-none']);
  put('node-details', ['new-node-heading', 'node-fields', 'node-connections', 'btn-delete-node']);
  put('panel', ['panel-heading', 'panel-empty', 'node-details', 'problems']);
  put('node-tip', ['node-tip-name', 'node-tip-desc', 'node-tip-more']);
  put('view-controls', ['btn-zoom-out', 'btn-zoom-in', 'btn-fit']);
  put('graph-footer', ['status-line', 'zoom-note', 'selection-note', 'graph-keys', 'view-controls']);
  put('graph-area', ['graph', 'graph-live', 'node-tip', 'graph-empty', 'graph-footer']);
  put('group-layout', ['layout-hierarchy', 'layout-network', 'rank-by']);
  put('rank-by', ['rank-label']);
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'btn-add-node', 'group-layout', 'file-name', 'graph-area', 'panel']) body.appendChild(byId[id]);
  byId['layout-hierarchy'].type = 'radio';
  byId['layout-network'].type = 'radio';
  byId['layout-network'].checked = true;
  for (const id of ['group-layout', 'rank-by', 'view-controls', 'problems', 'download-note', 'open-notice', 'drop-overlay', 'node-tip',
    'node-tip-more', 'node-details', 'out-none', 'in-none', 'selection-note', 'new-node-heading', 'new-node-actions']) byId[id].hidden = true;
  byId['file-name'].value = 'ontology.json';
  byId['panel-empty'].textContent = 'Nothing selected.';
  return { document, els: byId, docListeners };
}

/*
 * Stand-in for Cytoscape (task13.test.js's, extended). Nodes added with a
 * position start there (log.added keeps every add call's definitions);
 * running a layout records its options in log.layouts and puts the nodes
 * at log.positions[name] when given, else in a row 300px apart. Rendered
 * position = position x zoom + pan; each node is 100 x 40 graph px.
 */
function fakeCytoscape(log) {
  return function cytoscape(opts) {
    const inst = { opts, nodes: [], edges: [], handlers: {}, zoom: 1, pan: { x: 0, y: 0 }, min: 1e-50, max: opts.maxZoom || 1e50, pos: new Map(), batches: 0, viewports: [] };
    log.instances.push(inst);
    const clamp = z => Math.min(inst.max, Math.max(inst.min, z));
    const isNode = e => e.data.source === undefined;
    const prep = e => { const c = Object.assign({}, e); c.classSet = new Set(); c.bypass = {}; return c; };
    function coll(arr) {
      const c = {
        arr, length: arr.length,
        id: () => arr[0].data.id,
        data: k => arr[0].data[k],
        isNode: () => arr.length > 0 && isNode(arr[0]),
        isEdge: () => arr.length > 0 && !isNode(arr[0]),
        position(p) {
          if (p) { arr.forEach(e => inst.pos.set(e.data.id, { x: p.x, y: p.y })); return undefined; }
          return inst.pos.get(arr[0].data.id) || { x: 0, y: 0 };
        },
        renderedBoundingBox() {
          const p = inst.pos.get(arr[0].data.id) || { x: 0, y: 0 };
          const cx = p.x * inst.zoom + inst.pan.x;
          const cyy = p.y * inst.zoom + inst.pan.y;
          return { x1: cx - 50 * inst.zoom, x2: cx + 50 * inst.zoom, y1: cyy - 20 * inst.zoom, y2: cyy + 20 * inst.zoom, w: 100 * inst.zoom, h: 40 * inst.zoom };
        },
        union(o) { return coll(arr.concat(o.arr.filter(x => !arr.includes(x)))); },
        difference(o) { return coll(arr.filter(x => !o.arr.includes(x))); },
        nodes() { return coll(arr.filter(isNode)); },
        edges() { return coll(arr.filter(e => !isNode(e))); },
        map(fn) { return arr.map(e => fn(coll([e]))); },
        forEach(fn) { arr.forEach(e => fn(coll([e]))); },
        filter(fn) { return coll(arr.filter((e, i) => fn(coll([e]), i))); },
        addClass(names) { arr.forEach(e => names.split(' ').forEach(k => e.classSet.add(k))); return c; },
        removeClass(names) { arr.forEach(e => names.split(' ').forEach(k => e.classSet.delete(k))); return c; },
        hasClass(k) { return arr.length > 0 && arr[0].classSet.has(k); },
        style(k, v) {
          if (typeof k === 'string' && v === undefined) return arr[0].bypass[k];
          const o = typeof k === 'string' ? { [k]: v } : k;
          arr.forEach(e => Object.assign(e.bypass, o));
          return c;
        },
        removeStyle(names) { arr.forEach(e => names.split(' ').forEach(k => delete e.bypass[k])); return c; },
        connectedEdges() {
          const ids = new Set(arr.map(e => e.data.id));
          return coll(inst.edges.filter(e => ids.has(e.data.source) || ids.has(e.data.target)));
        },
        closedNeighborhood() {
          const ids = new Set(arr.map(e => e.data.id));
          const edges = inst.edges.filter(e => ids.has(e.data.source) || ids.has(e.data.target));
          edges.forEach(e => { ids.add(e.data.source); ids.add(e.data.target); });
          return coll(inst.nodes.filter(x => ids.has(x.data.id)).concat(edges));
        },
        remove() { inst.edges = inst.edges.filter(e => !arr.includes(e)); inst.nodes = inst.nodes.filter(e => !arr.includes(e)); },
        layout(o) {
          return {
            run() {
              log.layouts.push({ opts: o, startedAt: new Map([...inst.pos]) });
              if (log.failLayout > 0) { log.failLayout--; throw new Error('layout failed'); }
              arr.filter(isNode).forEach((e, i) => {
                const at = log.positions && log.positions[e.data.name];
                inst.pos.set(e.data.id, at ? { x: at[0], y: at[1] } : { x: i * 300, y: 0 });
              });
              if (o.stop) o.stop();
            }
          };
        }
      };
      return c;
    }
    const cy = {
      batch(fn) { inst.batches++; fn(); },
      elements() { return coll(inst.nodes.concat(inst.edges)); },
      add(list) {
        log.added.push(list);
        for (const e of list) {
          (isNode(e) ? inst.nodes : inst.edges).push(prep(e));
          if (isNode(e) && e.position) inst.pos.set(e.data.id, { x: e.position.x, y: e.position.y });
        }
      },
      nodes() { return coll(inst.nodes); },
      edges(sel) { return coll(sel === '[?rank]' ? inst.edges.filter(e => e.data.rank) : inst.edges); },
      getElementById(id) { return coll(inst.nodes.concat(inst.edges).filter(e => e.data.id === id)); },
      collection(defs) {
        return { length: defs.length, getElementById() { return { style() {} }; }, restore() { for (const d of defs) inst.edges.push(prep(d)); } };
      },
      on(types, fn) { for (const t of types.split(' ')) (inst.handlers[t] = inst.handlers[t] || []).push(fn); },
      fit() { inst.zoom = clamp(log.fitZoom); inst.pan = { x: 400, y: 300 }; emit('zoom'); emit('viewport'); },
      zoom(v) { if (v === undefined) return inst.zoom; inst.zoom = clamp(typeof v === 'number' ? v : v.level); emit('zoom'); emit('viewport'); return cy; },
      center() {},
      minZoom(v) { if (v === undefined) return inst.min; if (v <= inst.max) inst.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return inst.max; if (v >= inst.min) inst.max = v; return cy; },
      pan() { return { x: inst.pan.x, y: inst.pan.y }; },
      panBy(d) { inst.pan = { x: inst.pan.x + d.x, y: inst.pan.y + d.y }; emit('viewport'); },
      viewport(v) { inst.viewports.push(v); inst.zoom = v.zoom; inst.pan = { x: v.pan.x, y: v.pan.y }; emit('zoom'); return cy; },
      width() { return 800; },
      height() { return 600; },
      resize() { emit('resize'); },
      destroy() { inst.destroyed = true; inst.handlers = {}; }
    };
    function emit(type, target, extra) {
      for (const fn of (inst.handlers[type] || []).slice()) fn(Object.assign({ type, target: target === undefined ? cy : target }, extra || {}));
    }
    inst.emit = emit;
    inst.cy = cy;
    inst.node = name => cy.getElementById('n' + name);
    inst.posOf = name => inst.pos.get('n' + name);
    return cy;
  };
}

const ANIMAL_POSITIONS = { 'Living thing': [0, -200], Animal: [0, -110], Person: [-90, 0], Dog: [100, 0] };

/*
 * bootPage(options): options.animate gives the page matchMedia (reduced
 * motion when options.reducedMotion), a requestAnimationFrame that only
 * queues (p.frame() runs the queued frames) and a clock (p.tick(ms)).
 */
function bootPage(options) {
  const o = options || {};
  const { document, els, docListeners } = makeDom();
  const timers = [];
  const frames = [];
  const clock = { now: 1000 };
  const winListeners = {};
  const log = { instances: [], fitZoom: 1, positions: Object.assign({}, ANIMAL_POSITIONS), layouts: [], added: [] };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Symbol, Date,
    document,
    Blob: class { constructor(parts) { this.parts = parts; log.blobs = (log.blobs || []).concat([parts.join('')]); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    navigator: { platform: 'Win32' },
    performance: { now: () => clock.now },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: o.animate
      ? fn => { frames.push({ fn, done: false }); return frames.length; }
      : fn => { timers.push({ fn, ms: 16, done: false }); return timers.length; },
    cancelAnimationFrame: i => { if (o.animate && frames[i - 1]) frames[i - 1].done = true; },
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); }
  });
  ctx.window = ctx;
  if (o.animate) ctx.matchMedia = q => ({ matches: !!o.reducedMotion && /reduce/.test(q) });
  ctx.cytoscape = fakeCytoscape(log);
  ctx.cytoscapeFcose = function () {};
  vm.runInContext(MODEL_SRC, ctx, { filename: 'model.js' });
  vm.runInContext(APP_SRC, ctx, { filename: 'app.js' });
  const M = ctx.OntologyModel;

  async function settle() {
    for (let round = 0; round < 20; round++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      if (due.length === 0) return;
      for (const t of due) { t.done = true; t.fn(); }
    }
  }
  async function open(name, text) {
    els['file-input'].files = [{ name, size: Buffer.byteLength(text), text: () => Promise.resolve(text) }];
    els['file-input'].fire('change');
    await settle();
  }
  function key(k2, extra) {
    const e = Object.assign({
      type: 'keydown', key: k2, code: k2.length === 1 ? 'Key' + k2.toUpperCase() : '', target: document.activeElement || document.body,
      ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }
    }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  function docEvent(type, extra) { for (const fn of docListeners[type] || []) fn(Object.assign({ type }, extra || {})); }
  const cyNow = () => log.instances[log.instances.length - 1];
  const tapNode = name => cyNow().emit('tap', cyNow().node(name));
  const tapBackground = () => cyNow().emit('tap');
  function tabToGraph() {
    key('Tab', { target: document.activeElement });
    els.graph.focus();
    els.graph.fire('focus');
  }
  // Typing in a box: its value changes and "input" fires.
  function type(box, text) {
    els[box].value = text;
    els[box].fire('input');
  }
  // Focus leaves a box for another element (null: nowhere in the page).
  function leave(box, to) {
    document.activeElement = to || document.body;
    return els[box].fire('blur', { relatedTarget: to || null });
  }
  function find(root, pred) {
    if (pred(root)) return root;
    for (const c of root.children || []) { const r = find(c, pred); if (r) return r; }
    return null;
  }
  const links = () => {
    const out = [];
    (function walk(e) { if (e.tagName === 'BUTTON' && e.className === 'node-link') out.push(e); (e.children || []).forEach(walk); })(els['node-details']);
    return out;
  };
  const doc = () => M.currentDoc(ctx.__history ? ctx.__history : null);
  const msg = () => els.messages.textContent;
  // The current doc, read back through a Download.
  const names = () => {
    // The panel's view of the graph: node ids in the newest instance.
    return cyNow().nodes.map(e => e.data.name);
  };
  function frame(ms) {
    if (ms) clock.now += ms;
    const due = frames.filter(f => !f.done);
    for (const f of due) { f.done = true; f.fn(); }
    return due.length;
  }
  const pendingFrames = () => frames.filter(f => !f.done).length;
  return { els, document, log, ctx, M, settle, open, key, docEvent, cyNow, tapNode, tapBackground, tabToGraph, type, leave, find, links, doc, msg, names, timers, frame, pendingFrames, clock, winListeners };
}

// End of the harness task16.test.js and task16-tester.test.js slice out.
const nameBox = p => p.els['node-name'];
const edgeIds = p => p.cyNow().edges.map(e => e.data.id).sort();
const ANIMAL_EDGES = ['e["Animal","Living thing","is a"]', 'e["Dog","Animal","is a"]', 'e["Person","Animal","is a"]', 'e["Person","Dog","owns"]'];
const del = p => p.els['btn-delete-node'];

test('T15 page: AC 5 by button - Animal and its 3 connections go, no confirmation; one undo brings all back, selected', async () => {
  const p = bootPage();
  p.ctx.confirm = () => { throw new Error('no confirmation box'); };
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  assert.strictEqual(del(p).hidden, false);
  assert.strictEqual(del(p).title, 'Delete this node and every connection to or from it. Ctrl+Z puts them back.');
  del(p).focus();
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Animal" and 3 connections to or from it. Ctrl+Z undoes this. No connections are labelled "is a" now, so Hierarchy has nothing to rank by.', 'with the note: no "is a" left');
  assert.deepStrictEqual(p.names().sort(), ['Dog', 'Living thing', 'Person']);
  assert.deepStrictEqual(edgeIds(p), ['e["Person","Dog","owns"]']);
  assert.strictEqual(p.els['status-line'].textContent, '3 nodes, 1 connection');
  assert.strictEqual(p.els['node-details'].hidden, true, 'nothing selected');
  assert.strictEqual(p.els['panel-empty'].hidden, false);
  assert.ok(p.document.activeElement === p.els['panel-heading'], 'focus goes to the panel heading');
  assert.strictEqual(p.els['graph-live'].textContent, '', 'the message is in #messages only');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid deleting node "Animal" and 3 connections.');
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Dog', 'Living thing', 'Person']);
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
  assert.strictEqual(nameBox(p).value, 'Animal', 'selected again');
  assert.strictEqual(p.cyNow().node('Animal').arr[0].classSet.has('sel'), true);
  p.key('z', { ctrlKey: true, shiftKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Redid deleting node "Animal" and 3 connections. No connections are labelled "is a" now, so Hierarchy has nothing to rank by.');
  assert.strictEqual(p.els['node-details'].hidden, true, 'redo clears the selection');
  assert.deepStrictEqual(edgeIds(p), ['e["Person","Dog","owns"]']);
});

test('T15 page: AC 5 by key - Delete on the graph deletes the selected node; focus stays on the graph; undo selects it', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tabToGraph();
  p.tapNode('Animal');
  p.els.graph.focus();
  const e = p.key('Delete');
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Animal" and 3 connections to or from it. Ctrl+Z undoes this. No connections are labelled "is a" now, so Hierarchy has nothing to rank by.', 'with the note: no "is a" left');
  assert.deepStrictEqual(edgeIds(p), ['e["Person","Dog","owns"]']);
  assert.ok(p.document.activeElement === p.els.graph, 'focus stays on the graph');
  assert.strictEqual(p.els['node-details'].hidden, true);
  assert.ok(p.cyNow().nodes.every(x => !x.classSet.has('focus-ring')), 'no focus ring on a node that is gone');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
  assert.strictEqual(nameBox(p).value, 'Animal');
  assert.ok(p.document.activeElement === p.els.graph);
});

test('T15 page: Backspace deletes too; a held key deletes once; nothing selected says how to select', async () => {
  const p = bootPage();
  await p.open('fish.json', fileText([n('Fish'), n('Cat', [['Fish', 'eats']])]));
  p.tabToGraph();
  p.tapNode('Cat');
  p.els.graph.focus();
  p.key('Backspace');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Cat" and 1 connection to or from it. Ctrl+Z undoes this.');
  // The held key repeats: nothing more, even once something is selected.
  p.tapNode('Fish');
  p.els.graph.focus();
  const r = p.key('Delete', { repeat: true });
  assert.strictEqual(r.defaultPrevented, true);
  assert.deepStrictEqual(p.names(), ['Fish']);
  p.key('Delete');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Fish". It had no connections. Ctrl+Z undoes this.');
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid deleting node "Fish".');
  p.key('Escape');
  const e = p.key('Delete');
  assert.strictEqual(e.defaultPrevented, true);
  await p.settle();
  assert.strictEqual(p.msg(), 'Nothing is selected. Press Enter to select a node, then Delete.');
  assert.deepStrictEqual(p.names(), ['Fish']);
});

test('T15 page: Delete or Backspace in the Name box edits the text, not the graph', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  nameBox(p).focus();
  assert.strictEqual(p.key('Delete').defaultPrevented, false);
  assert.strictEqual(p.key('Backspace').defaultPrevented, false);
  p.els['node-description'].focus();
  assert.strictEqual(p.key('Delete').defaultPrevented, false);
  await p.settle();
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES);
  assert.strictEqual(nameBox(p).value, 'Animal');
});

test('T15 page: typing not yet applied is applied first, so the renamed node is the one deleted', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Dog');
  nameBox(p).focus();
  p.type('node-name', 'Hound');
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Hound" and 2 connections to or from it. Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.names().sort(), ['Animal', 'Living thing', 'Person']);
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(nameBox(p).value, 'Hound', 'the delete is undone; the rename is a step of its own');
});

test('T15 page: deleting a node with a connection to a missing node says how many are left', async () => {
  const p = bootPage();
  await p.open('ghost.json', fileText([n('A', [['Ghost', 'owns']]), n('B')]));
  p.tapNode('A');
  del(p).fire('click');
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "A" and 1 connection to or from it. Every connection now goes to a node in the file, so you can download it. Ctrl+Z undoes this.');
  p.document.activeElement = p.document.body;
  p.key('z', { ctrlKey: true });
  await p.settle();
  assert.strictEqual(p.msg(), 'Undid deleting node "A" and 1 connection. 1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.');
});

test('T15 page: "Delete node" is hidden in the New node form and does nothing while a file is opening', async () => {
  const p = bootPage();
  await p.open('animals.json', ANIMALS);
  p.tapNode('Animal');
  p.els['btn-add-node'].fire('click');
  assert.strictEqual(del(p).hidden, true);
  p.key('Escape', { target: nameBox(p) });
  assert.strictEqual(del(p).hidden, false, 'back with the earlier selection');
  p.els['file-input'].files = [{ name: 'slow.json', size: 10, text: () => new Promise(() => {}) }];
  p.els['file-input'].fire('change');
  await p.settle();
  assert.strictEqual(del(p).getAttribute('aria-disabled'), 'true');
  del(p).fire('click');
  await p.settle();
  assert.deepStrictEqual(edgeIds(p), ANIMAL_EDGES, 'nothing deleted');
});

test('T15 page: with focus on the page, Delete after the last node has gone is left alone; on a button too', async () => {
  const p = bootPage();
  await p.open('one.json', fileText([n('Fish')]));
  p.document.activeElement = p.document.body;
  p.tapNode('Fish');
  del(p).focus();
  assert.strictEqual(p.key('Delete').defaultPrevented, false, 'not on a panel button');
  p.document.activeElement = p.document.body;
  p.key('Delete', { target: p.document.body });
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Fish". It had no connections. Ctrl+Z undoes this.');
  assert.deepStrictEqual(p.names(), []);
  // Round 2: the page key only acts with a selection.
  const e = p.key('Delete', { target: p.document.body });
  assert.strictEqual(e.defaultPrevented, false);
  await p.settle();
  assert.strictEqual(p.msg(), 'Deleted node "Fish". It had no connections. Ctrl+Z undoes this.');
});

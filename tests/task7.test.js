'use strict';

// Task 7 tests: page helpers in app.js (run in Node) and static checks on
// index.html. Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_PATH = path.join(ROOT, 'app.js');
const MODEL_PATH = path.join(ROOT, 'model.js');
const app = require(APP_PATH);
const { parseOntology } = require(MODEL_PATH);

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const APP_SRC = fs.readFileSync(APP_PATH, 'utf8');

function node(name, connections) {
  return { name, description: '', connections: connections || [] };
}

// ---------------------------------------------------------------- loading

test('T7: app.js loads in Node and exports the helpers', () => {
  assert.strictEqual(typeof app.statusText, 'function');
  assert.strictEqual(typeof app.countConnections, 'function');
});

test('T7: app.js runs in a bare context with no document, after model.js', () => {
  const ctx = vm.createContext({ Intl });
  vm.runInContext(fs.readFileSync(MODEL_PATH, 'utf8'), ctx);
  assert.ok(ctx.OntologyModel);
  const before = Object.keys(ctx).sort();
  vm.runInContext(APP_SRC, ctx);
  assert.deepStrictEqual(Object.keys(ctx).sort(), before, 'app.js added globals');
});

test('T7: app.js runs in a bare context with no document and no model', () => {
  const ctx = vm.createContext({ Intl });
  assert.doesNotThrow(() => vm.runInContext(APP_SRC, ctx));
});

// ---------------------------------------------------------------- statusText

test('T7: statusText for an empty ontology', () => {
  assert.strictEqual(app.statusText({ nodes: [] }), '0 nodes, 0 connections');
});

test('T7: statusText uses the singular at exactly 1', () => {
  assert.strictEqual(app.statusText({ nodes: [node('A')] }), '1 node, 0 connections');
  assert.strictEqual(app.statusText({ nodes: [node('A', [{ to: 'A', label: 'knows' }])] }),
    '1 node, 1 connection');
});

test('T7: statusText for two nodes and two connections', () => {
  const doc = { nodes: [node('A', [{ to: 'B', label: '' }]), node('B', [{ to: 'A', label: 'x' }])] };
  assert.strictEqual(app.statusText(doc), '2 nodes, 2 connections');
});

test('T7: statusText for animals.json', () => {
  const r = parseOntology(fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8'));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(app.statusText(r.doc), '4 nodes, 4 connections');
});

test('T7: statusText groups thousands', () => {
  const nodes = [];
  for (let i = 0; i < 500; i++) {
    nodes.push(node('N' + i, [{ to: 'N' + ((i + 1) % 500), label: '' }, { to: 'N' + i, label: 'self' }]));
  }
  assert.strictEqual(app.statusText({ nodes }), '500 nodes, 1,000 connections');
});

// ---------------------------------------------------------------- countConnections

test('T7: countConnections counts self-loops once and connections to missing nodes', () => {
  assert.strictEqual(app.countConnections({ nodes: [] }), 0);
  assert.strictEqual(app.countConnections({ nodes: [node('A', [{ to: 'A', label: '' }])] }), 1);
  const doc = { nodes: [node('A', [{ to: 'Missing', label: '' }, { to: 'A', label: 'x' }]), node('B')] };
  assert.strictEqual(app.countConnections(doc), 2);
});

// ---------------------------------------------------------------- index.html

function headerHtml() {
  const m = HTML.match(/<header\b[\s\S]*?<\/header>/i);
  assert.ok(m, 'no header');
  return m[0];
}

// Updated in Task 8: Upload joins New. Task 9 adds Download. Task 14
// adds "+ Node" (its own group after the file group).
test('T7: the header has exactly four buttons, New, Upload, Download and + Node', () => {
  const buttons = [...headerHtml().matchAll(/<button\b[^>]*>/gi)].map(m => m[0]);
  assert.strictEqual(buttons.length, 4, buttons.join('\n'));
  assert.match(buttons[0], /\bid="btn-new"/);
  assert.match(buttons[1], /\bid="btn-upload"/);
  assert.match(buttons[2], /\bid="btn-download"/);
  assert.match(buttons[3], /\bid="btn-add-node"/);
  for (const b of buttons) assert.match(b, /\btype="button"/);
  // Outside the header, only the changes notice's Close button (Task 8),
  // the view controls under the graph (Task 11) and the "New node" form's
  // Add node and Cancel (Task 14), "+ Add connection" and the connection
  // form's five buttons (Task 17), and "Delete node" (Task 15).
  const all = [...HTML.matchAll(/<button\b[^>]*>/gi)].map(m => m[0]);
  assert.strictEqual(all.length, 17, all.join('\n'));
  assert.match(all[4], /\bid="btn-close-notice"/);
  assert.match(all[5], /\bid="btn-zoom-out"/);
  assert.match(all[6], /\bid="btn-zoom-in"/);
  assert.match(all[7], /\bid="btn-fit"/);
  assert.match(all[8], /\bid="btn-add-confirm"/);
  assert.match(all[9], /\bid="btn-add-cancel"/);
  ['btn-add-conn', 'btn-conn-add', 'btn-conn-cancel', 'btn-conn-reverse', 'btn-conn-delete', 'btn-conn-done'].forEach((id, i) => {
    assert.match(all[10 + i], new RegExp('\\bid="' + id + '"'));
  });
  assert.match(all[16], /\bid="btn-delete-node"/);
});

test('T7: the page has the required ids', () => {
  for (const id of ['btn-new', 'file-name', 'messages', 'graph', 'status-line', 'panel', 'workspace', 'graph-area']) {
    assert.match(HTML, new RegExp('\\bid="' + id + '"'), id + ' missing');
  }
});

function tagWithId(id) {
  const m = HTML.match(new RegExp('<[a-z0-9]+\\b[^>]*\\bid="' + id + '"[^>]*>', 'i'));
  assert.ok(m, id + ' missing');
  return m[0];
}

// Updated in Task 13: #graph-live, a second (polite) live region, says
// what keyboard focus and selection in the graph do.
test('T7: the message line is the only status region; #graph-live the only other live region', () => {
  assert.match(tagWithId('messages'), /\brole="status"/);
  assert.doesNotMatch(tagWithId('status-line'), /aria-live|role=/);
  // Task 14: the Name box's error says itself (#node-name-error).
  // Task 17: so do the connection form's three errors (checked in task17.test.js).
  assert.strictEqual([...HTML.matchAll(/\baria-live=/gi)].length, 6);
  assert.match(tagWithId('graph-live'), /\baria-live="polite"/);
  assert.match(tagWithId('node-name-error'), /\baria-live="polite"/);
  assert.strictEqual([...HTML.matchAll(/\brole="status"/gi)].length, 1);
});

// Updated in Task 9: the file name is a labelled text input.
test('T7: no toolbar role and the file name is a labelled text input', () => {
  assert.doesNotMatch(HTML, /role="toolbar"/i);
  assert.match(tagWithId('file-name'), /^<input\b/i);
  // Task 8: Upload's hidden file input. Task 9: the editable file name.
  // Task 12: the two layout radios, between them (checked in task12.test.js).
  // Task 14: the panel's Name box, after them (checked in task14.test.js).
  // Task 17: the connection form's two boxes (checked in task17.test.js).
  const inputs = [...HTML.matchAll(/<input\b[^>]*>/gi)].map(m => m[0])
    .filter(s => !/type="radio"/.test(s) && !/id="(node-name|conn-label|conn-target)"/.test(s));
  assert.strictEqual(inputs.length, 2, inputs.join('\n'));
  assert.match(inputs[0], /\bid="file-input"/);
  assert.match(inputs[0], /\btype="file"/);
  assert.match(inputs[0], /\shidden\b/);
  assert.match(inputs[0], /\baccept="\.json,application\/json"/);
  assert.match(inputs[1], /\bid="file-name"/);
  assert.match(inputs[1], /\btype="text"/);
  const label = HTML.match(/<label\b[^>]*\bfor="file-name"[^>]*>([\s\S]*?)<\/label>/i);
  assert.ok(label, 'no label for the file name');
  assert.strictEqual(label[1].trim(), 'File name');
});

// Updated in Task 8: the graph libraries load first. Task 12 adds the
// Network layout's three libraries after the dagre extension.
test('T7: scripts are classic and deferred: libraries, then model.js, then app.js', () => {
  const scripts = [...HTML.matchAll(/<script\b[^>]*>/gi)].map(m => m[0]).filter(s => !/layout-base|cose-base|cytoscape-fcose/.test(s));
  assert.strictEqual(scripts.length, 4, scripts.join('\n'));
  for (const s of scripts) {
    assert.doesNotMatch(s, /type=/i, s);
    assert.match(s, /\bdefer\b/, s);
  }
  assert.match(scripts[0], /src="lib\/cytoscape\.min\.js"/);
  assert.match(scripts[1], /src="lib\/cytoscape-dagre\.min\.js"/);
  assert.match(scripts[2], /src="model\.js"/);
  assert.match(scripts[3], /src="app\.js"/);
});

// The element with this id and its text content (tags removed, spaces collapsed).
function elementWithId(id) {
  const m = HTML.match(new RegExp('<([a-z0-9]+)\\b([^>]*\\bid="' + id + '"[^>]*)>([\\s\\S]*?)</\\1>', 'i'));
  assert.ok(m, id + ' missing');
  return { tag: m[1].toLowerCase(), attrs: m[2], text: m[3].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() };
}

test('T7: the page title and wording', () => {
  const title = HTML.match(/<title>([\s\S]*?)<\/title>/i);
  assert.ok(title, 'no title');
  assert.strictEqual(title[1].trim(), 'ontology.json \u2013 Ontology graph editor');
  const h1 = HTML.match(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/i);
  assert.ok(h1, 'no h1');
  assert.match(h1[1], /\bclass="[^"]*\bvisually-hidden\b/);
  assert.strictEqual(h1[2].trim(), 'Ontology graph editor');
  const btn = elementWithId('btn-new');
  assert.strictEqual(btn.text, 'New');
  assert.match(btn.attrs, /\btitle="Start a new, empty ontology"/);
  assert.strictEqual(elementWithId('panel-empty').text, 'Nothing selected.');
  // Updated in Task 8: the Upload line. Task 14: the line for starting from scratch.
  assert.strictEqual(elementWithId('graph-empty').text,
    'No nodes yet Upload a .json file, or drag one onto this page, to open an ontology.' +
    ' To start from scratch, press + Node or double-click here.');
});

test('T7: app.js never builds HTML from text', () => {
  assert.doesNotMatch(APP_SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('T7: app.js does not use ES modules', () => {
  assert.doesNotMatch(APP_SRC, /^\s*(import|export)\b/m);
});

'use strict';

// Task 9 tester's tests: Download. Written independently of task9.test.js,
// from SPEC.md (simple-ontology-specification.md) and the Task 9 decisions
// in TASKS.md. Covers Model.saveOntology, the page helpers, the page flow on
// a fake DOM (Blob, object URLs, <a download>, keydown), and the Task 8
// follow-ups. Run from the repo root with: node --test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const app = require(path.join(ROOT, 'app.js'));
const Model = require(path.join(ROOT, 'model.js'));
const { asFile, randomDocs } = require('./helpers.js');

const APP_SRC = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const MODEL_SRC = fs.readFileSync(path.join(ROOT, 'model.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ANIMALS = fs.readFileSync(path.join(ROOT, 'animals.json'), 'utf8');

const KEEP = 'press Escape to keep animals.json.';
const DL_TAIL = ' If your downloads folder already has a file with that name, your browser may save this one as ';

function node(name, conns, description, extra) {
  return Object.assign({ name, description: description || '', connections: (conns || []).map(([to, label]) => (label === undefined ? { to } : { to, label })) }, extra || {});
}
function text(nodes) { return JSON.stringify(asFile(nodes), null, 2); }

// ===================================================== 1. saveOntology

test('T9 tester model: AC 2 - animals.json saved unedited is byte-identical; UTF-8 text, LF, one final newline', () => {
  const r = Model.parseOntology(ANIMALS);
  assert.strictEqual(r.changed, false);
  const s = Model.saveOntology(r.doc);
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.text, ANIMALS);
  assert.notStrictEqual(s.text.charCodeAt(0), 0xFEFF, 'no BOM');
  assert.ok(!s.text.includes('\r'));
  assert.ok(s.text.endsWith('}\n') && !s.text.endsWith('\n\n'));
  // two-space indentation: every indent is a multiple of two spaces, no tabs
  for (const line of s.text.split('\n')) {
    const ind = line.match(/^ */)[0].length;
    assert.strictEqual(ind % 2, 0, line);
    assert.ok(!/^\t/.test(line));
  }
});

test('T9 tester model: AC 2 for a richer saved-format file (unicode, <script>, loops, no label, 0/1/2+ connections)', () => {
  const nodes = [
    node('<script>alert(1)</script>', [], 'a "quoted"\nline & <b>'),
    node('Ünïcødé 名前 🐕', [['Ünïcødé 名前 🐕', 'knows']]),
    node('A', [['A'], ['<script>alert(1)</script>', 'is a'], ['Ünïcødé 名前 🐕', '']]),
    node('ß', [['A', 'is a'], ['A', 'part of']])
  ];
  const doc = Model.parseOntology(text(nodes)).doc;
  const saved = Model.saveOntology(doc).text;
  const again = Model.parseOntology(saved);
  assert.strictEqual(again.changed, false);
  assert.deepStrictEqual(again.warnings, []);
  assert.strictEqual(Model.saveOntology(again.doc).text, saved, 'saving twice gives the same bytes');
  // connection keys: "to" first, a blank label is left out, one line each
  assert.match(saved, /"connections": \[\{ "to": "#%C3%9Cn%C3%AFc%C3%B8d%C3%A9%20%E5%90%8D%E5%89%8D%20%F0%9F%90%95", "label": "knows" \}\]/);
  assert.match(saved, /\n        \{ "to": "#A" \},\n/);
  assert.ok(!saved.includes('"label": ""'));
  // node key order
  const keyOrder = [...saved.matchAll(/^ {6}"([^"]+)":/gm)].map(m => m[1]);
  for (let i = 0; i < keyOrder.length; i += 4) assert.deepStrictEqual(keyOrder.slice(i, i + 4), ['@id', 'name', 'description', 'connections']);
});

test('T9 tester model: AC 3 - unknown fields, @type and other JSON-LD keywords are not written', () => {
  const t = JSON.stringify({
    '@context': asFile([])['@context'], '@type': 'Ontology', extra: 1,
    nodes: [
      { '@id': '#A', '@type': 'Thing', name: 'A', description: '', connections: [{ to: '#B', label: 'x', weight: 3, '@id': '#e' }], colour: 'red', x: 10, y: 20 },
      { name: 'B', description: 'b', connections: [], position: { x: 1 } }
    ]
  }, null, 2);
  const r = Model.parseOntology(t);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.changed, true);
  const s = Model.saveOntology(r.doc).text;
  for (const bad of ['Ontology', 'Thing', 'extra', 'weight', 'colour', '"x":', '"y":', 'position', '#e']) assert.ok(!s.includes(bad), bad);
  assert.strictEqual((s.match(/@type/g) || []).length, 1, 'only the context\'s "to" term mentions @type');
  const data = JSON.parse(s);
  assert.deepStrictEqual(Object.keys(data), ['@context', 'nodes']);
  for (const n of data.nodes) assert.deepStrictEqual(Object.keys(n), ['@id', 'name', 'description', 'connections']);
  assert.deepStrictEqual(data.nodes[0].connections, [{ to: '#B', label: 'x' }]);
  const re = Model.parseOntology(s);
  assert.strictEqual(re.changed, false);
  assert.deepStrictEqual(re.warnings, []);
});

test('T9 tester model: a file cleaned on open (label spaces, repeats, odd refs, wrong @id, other context) saves clean and re-opens with no warnings', () => {
  const ctx = Object.assign({}, asFile([])['@context'], { extra: 'x' });
  const t = JSON.stringify({ '@context': ctx, nodes: [
    { '@id': '#wrong', name: 'Living thing', description: '', connections: [] },
    { name: 'Dog', description: '', connections: [{ to: '#Living thing', label: '  is a  ' }, { to: '#Living%20thing', label: 'is a' }, { to: '#Dog', label: '   ' }, { to: '#Dog', label: '' }, { to: '#Dog' }] }
  ] });
  const r = Model.parseOntology(t);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.changed, true);
  assert.ok(r.warnings.length > 0);
  const s = Model.saveOntology(r.doc).text;
  const re = Model.parseOntology(s);
  assert.strictEqual(re.changed, false);
  assert.deepStrictEqual(re.warnings, []);
  assert.deepStrictEqual(JSON.parse(s).nodes[1].connections, [{ to: '#Living%20thing', label: 'is a' }, { to: '#Dog' }]);
  assert.match(s, /"@id": "#Living%20thing"/);
});

test('T9 tester model: start of AC 9 - save then re-open gives the same nodes, descriptions, connections and labels (200 random docs + empty)', () => {
  for (const doc of randomDocs().concat([{ nodes: [] }])) {
    const s = Model.saveOntology(doc);
    assert.strictEqual(s.ok, true);
    const re = Model.parseOntology(s.text);
    assert.strictEqual(re.ok, true, JSON.stringify(doc));
    assert.deepStrictEqual(re.warnings, []);
    assert.strictEqual(Model.serializeOntology(re.doc), s.text);
    assert.deepStrictEqual(re.doc.nodes.map(n => [n.name, n.description, n.connections.map(c => [c.to, c.label || ''])]),
      doc.nodes.map(n => [n.name, n.description, n.connections.map(c => [c.to, c.label || ''])]));
  }
});

test('T9 tester model: names differing only in NFC form or invisible chars are saved exactly as typed', () => {
  const nfd = 'Cafe\u0301';
  const doc = { nodes: [node(nfd, [[nfd, 'x']]), node('a\u00ADb', [])] };
  const s = Model.saveOntology(doc).text;
  const re = Model.parseOntology(s).doc;
  assert.strictEqual(re.nodes[0].name, nfd);
  assert.strictEqual(re.nodes[1].name, 'a\u00ADb');
});

test('T9 tester model: missing targets refuse the save with the count (3, 1), and a self-loop is not missing', () => {
  const three = { nodes: [node('A', [['Ghost', 'is a'], ['A', 'self'], ['ghost']]), node('B', [['Ghost', 'x'], ['A']])] };
  const r = Model.saveOntology(three);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.code, 'missing-targets');
  assert.strictEqual(r.error.count, 3);
  assert.strictEqual(r.text, undefined);
  assert.strictEqual(Model.saveOntology({ nodes: [node('A', [['a']])] }).error.count, 1, 'to must match case exactly');
  assert.strictEqual(Model.saveOntology({ nodes: [node('A', [['A ']])] }).error.count, 1, 'to must match spaces exactly');
  assert.strictEqual(Model.saveOntology({ nodes: [node('A', [['A', 'knows']])] }).ok, true);
});

test('T9 tester model: saveOntology never throws, never changes its input', () => {
  const doc = Model.parseOntology(ANIMALS).doc;
  const before = JSON.stringify(doc);
  Model.saveOntology(doc);
  assert.strictEqual(JSON.stringify(doc), before);
  const cyc = { nodes: [] }; cyc.nodes.push(cyc);
  for (const bad of [undefined, null, 0, '', [], {}, { nodes: 'x' }, { nodes: [1] }, { nodes: [{}] }, cyc,
    { nodes: [{ name: '\uD800', description: '', connections: [] }] }]) {
    let r;
    assert.doesNotThrow(() => { r = Model.saveOntology(bad); });
    assert.strictEqual(r.ok, false);
  }
  const lone = Model.saveOntology({ nodes: [{ name: '\uD800', description: '', connections: [] }] });
  assert.strictEqual(lone.error.code, 'write-failed');
});

// ===================================================== 2. isSaveShortcut

test('T9 tester: isSaveShortcut', () => {
  const k = (o) => app.isSaveShortcut(Object.assign({ key: 's', code: 'KeyS', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, o));
  assert.strictEqual(k({ ctrlKey: true }), true);
  assert.strictEqual(k({ metaKey: true }), true);
  assert.strictEqual(k({ ctrlKey: true, key: 'S' }), true, 'Caps Lock');
  assert.strictEqual(k({ ctrlKey: true, repeat: true }), true, 'repeat is handled by the listener');
  assert.strictEqual(k({}), false);
  assert.strictEqual(k({ ctrlKey: true, shiftKey: true, key: 'S' }), false);
  assert.strictEqual(k({ ctrlKey: true, altKey: true }), false, 'AltGr');
  assert.strictEqual(k({ metaKey: true, altKey: true }), false);
  assert.strictEqual(k({ ctrlKey: true, key: 'x', code: 'KeyX' }), false);
  assert.strictEqual(k({ ctrlKey: true, isComposing: true }), false);
  assert.strictEqual(k({ ctrlKey: true, keyCode: 229 }), false);
  assert.strictEqual(k({ ctrlKey: true, key: 'ы' }), true, 'Cyrillic layout: position KeyS');
  assert.strictEqual(k({ ctrlKey: true, key: 'o', code: 'KeyS' }), false, 'Dvorak: the key at KeyS types o');
  assert.strictEqual(k({ ctrlKey: true, key: 's', code: 'Semicolon' }), true, 'Dvorak: s is elsewhere');
  assert.strictEqual(k({ ctrlKey: true, key: 'Control', code: 'ControlLeft' }), false);
  for (const bad of [undefined, null, 0, 'ctrl+s', {}]) assert.strictEqual(app.isSaveShortcut(bad), false);
  const evil = { get ctrlKey() { throw new Error('x'); } };
  assert.strictEqual(app.isSaveShortcut(evil), false);
});

test('T9 tester: Download tooltip per platform', () => {
  assert.strictEqual(app.downloadTitle('Win32'), 'Save a copy of this ontology to your computer (Ctrl+S)');
  assert.strictEqual(app.downloadTitle('Linux x86_64'), 'Save a copy of this ontology to your computer (Ctrl+S)');
  for (const p of ['MacIntel', 'macOS', 'iPhone', 'iPad']) assert.strictEqual(app.downloadTitle(p), 'Save a copy of this ontology to your computer (Cmd+S)', p);
  assert.strictEqual(app.downloadTitle(''), 'Save a copy of this ontology to your computer (Ctrl+S)');
  assert.strictEqual(app.downloadTitle(undefined), 'Save a copy of this ontology to your computer (Ctrl+S)');
});

// ===================================================== 3. checkFileName

const cf = (t) => app.checkFileName(t, 'animals.json');
function refused(t, code, message) {
  const r = cf(t);
  assert.strictEqual(r.ok, false, JSON.stringify(t));
  assert.strictEqual(r.error.code, code, JSON.stringify(t));
  assert.strictEqual(r.error.message, message, JSON.stringify(t));
  return r;
}

test('T9 tester checkFileName: empty and blank', () => {
  const msg = 'The file name is empty. Type a name, or ' + KEEP;
  for (const t of ['', ' ', '   \t ', '\u00A0', undefined, null, 42]) refused(t, 'empty', msg);
  assert.strictEqual(cf('').error.reason, 'The file name is empty.');
});

test('T9 tester checkFileName: forbidden visible characters, each once in typed order', () => {
  refused('a/b:c', 'bad-characters', 'File names can\'t contain these characters: / : Remove them, or ' + KEEP);
  refused('a?b/c?d/', 'bad-characters', 'File names can\'t contain these characters: ? / Remove them, or ' + KEEP);
  refused('\\/:*?"<>|', 'bad-characters', 'File names can\'t contain these characters: \\ / : * ? " < > | Remove them, or ' + KEEP);
  refused('<script>alert(1)</script>', 'bad-characters', 'File names can\'t contain these characters: < > / Remove them, or ' + KEEP);
  assert.strictEqual(cf('a/b').error.reason, 'File names can\'t contain these characters: /');
  // forbidden characters are checked before length
  refused('/'.repeat(300), 'bad-characters', 'File names can\'t contain these characters: / Remove them, or ' + KEEP);
});

test('T9 tester checkFileName: invisible control characters (C0, DEL, bidi overrides/isolates)', () => {
  const msg = 'File names can\'t contain invisible control characters. Remove them, or ' + KEEP;
  for (const ch of ['\u0000', '\u0001', '\t', '\n', '\u001F', '\u007F', '\u202A', '\u202E', '\u2066', '\u2069']) {
    refused('ab' + ch + 'cd.json', 'bad-characters', msg);
  }
  refused('report\u202Enosj.exe', 'bad-characters', msg);
  refused('a/\u0001:b', 'bad-characters', 'File names can\'t contain these characters: / :, or invisible control characters. Remove them, or ' + KEEP);
  refused('\u0001/', 'bad-characters', 'File names can\'t contain these characters: /, or invisible control characters. Remove them, or ' + KEEP);
});

test('T9 tester checkFileName: length limit is 200 code points after adding .json', () => {
  assert.deepStrictEqual(cf('a'.repeat(195)), { ok: true, name: 'a'.repeat(195) + '.json', added: true });
  refused('a'.repeat(196), 'too-long', 'The file name is 201 characters long, and the limit is 200. Shorten it, or ' + KEEP);
  assert.strictEqual(cf('a'.repeat(195) + '.json').ok, true);
  refused('a'.repeat(196) + '.json', 'too-long', 'The file name is 201 characters long, and the limit is 200. Shorten it, or ' + KEEP);
  refused('a'.repeat(235), 'too-long', 'The file name is 240 characters long, and the limit is 200. Shorten it, or ' + KEEP);
  assert.strictEqual(cf('a'.repeat(235)).error.reason, 'The file name is 240 characters long, and the limit is 200.');
  // emoji count as one code point each (two UTF-16 units)
  const e195 = '\u{1F415}'.repeat(195);
  assert.strictEqual(e195.length, 390);
  assert.deepStrictEqual(cf(e195), { ok: true, name: e195 + '.json', added: true });
  refused('\u{1F415}'.repeat(196), 'too-long', 'The file name is 201 characters long, and the limit is 200. Shorten it, or ' + KEEP);
  // surrounding spaces are trimmed before counting
  assert.strictEqual(cf('  ' + 'a'.repeat(195) + '  ').ok, true);
});

test('T9 tester checkFileName: needs text before .json', () => {
  const msg = 'The file name needs some text before .json. Type a name, or ' + KEEP;
  for (const t of ['.json', '.JSON', '  .json  ', ' .Json']) refused(t, 'no-text', msg);
  assert.strictEqual(cf('.json').error.reason, 'The file name needs some text before .json.');
  assert.deepStrictEqual(cf('.json.json'), { ok: true, name: '.json.json', added: false });
});

test('T9 tester checkFileName: .json added when missing, case kept, trimming, unicode and RTL', () => {
  assert.deepStrictEqual(cf('animals'), { ok: true, name: 'animals.json', added: true });
  assert.deepStrictEqual(cf('animals.JSON'), { ok: true, name: 'animals.JSON', added: false });
  assert.deepStrictEqual(cf('notes.txt'), { ok: true, name: 'notes.txt.json', added: true });
  assert.deepStrictEqual(cf('  zoo.json  '), { ok: true, name: 'zoo.json', added: false });
  assert.deepStrictEqual(cf('zoo.json.'), { ok: true, name: 'zoo.json..json', added: true });
  assert.deepStrictEqual(cf('名前 動物'), { ok: true, name: '名前 動物.json', added: true });
  assert.deepStrictEqual(cf('حيوانات.json'), { ok: true, name: 'حيوانات.json', added: false });
  assert.deepStrictEqual(cf('Ünïcødé 🐕'), { ok: true, name: 'Ünïcødé 🐕.json', added: true });
  assert.deepStrictEqual(cf('my file (2)'), { ok: true, name: 'my file (2).json', added: true });
});

test('T9 tester checkFileName: Escape is offered only when the name in use passes the checks itself (bidi included); never throws', () => {
  // A name in use that would be refused if typed (here: only a bidi control)
  // must not be offered as what Escape keeps: Download would refuse it.
  const r = app.checkFileName('', 'ab\u202Ec.json');
  assert.strictEqual(r.error.message, 'The file name is empty. Type a usable name.');
  assert.strictEqual(app.badNameDownloadMessage(r.error, 'ab\u202Ec.json'),
    'Couldn\'t download. The file name is empty. Type a usable name in the file name box.');
  // Every kind of unusable name in use drops the Escape advice.
  for (const inUse of ['a:b.json', 'a?b.json', 'a"b.json', 'a|b.json', 'a<b.json', 'a>b.json', 'a*b.json', 'a\\b.json',
    'x'.repeat(196) + '.json', '.json', '   .json', 'tab\there.json', 'ab\u2066c.json', '', '   ']) {
    const e = app.checkFileName('a/b', inUse).error;
    assert.strictEqual(e.message, 'File names can\'t contain these characters: / Type a usable name.', JSON.stringify(inUse));
    assert.strictEqual(app.badNameDownloadMessage(e, inUse),
      'Couldn\'t download. File names can\'t contain these characters: / Type a usable name in the file name box.', JSON.stringify(inUse));
  }
  // A usable name in use (200 code points exactly, unicode) is still offered.
  const ok200 = 'x'.repeat(195) + '.json';
  assert.strictEqual(app.checkFileName('', ok200).error.message, 'The file name is empty. Type a name, or press Escape to keep ' + ok200 + '.');
  assert.strictEqual(app.checkFileName('', '名前.json').error.message, 'The file name is empty. Type a name, or press Escape to keep 名前.json.');
  assert.doesNotThrow(() => app.checkFileName('x', undefined));
  assert.doesNotThrow(() => app.checkFileName({}, {}));
});

test('T9 tester: message builders give the agreed wording', () => {
  const doc = Model.parseOntology(ANIMALS).doc;
  assert.strictEqual(app.downloadedMessage('animals.json', doc),
    'Downloaded animals.json: 4 nodes, 4 connections.' + DL_TAIL + 'animals (1).json.');
  assert.strictEqual(app.downloadedMessage('Big.JSON', { nodes: [] }),
    'Downloaded Big.JSON: 0 nodes, 0 connections.' + DL_TAIL + 'Big (1).JSON.');
  assert.strictEqual(app.downloadedMessage('a.json', { nodes: [node('A', [['A']])] }),
    'Downloaded a.json: 1 node, 1 connection.' + DL_TAIL + 'a (1).json.');
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 3),
    'Couldn\'t download animals.json: 3 connections go to nodes that are not in the file. Create those nodes or remove those connections in "Connections to missing nodes".');
  assert.strictEqual(app.missingTargetsDownloadMessage('animals.json', 1),
    'Couldn\'t download animals.json: 1 connection goes to a node that is not in the file. Create that node or remove the connection in "Connections to missing nodes".');
  assert.strictEqual(app.badNameDownloadMessage(cf('').error, 'animals.json'),
    'Couldn\'t download. The file name is empty. Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(app.badNameDownloadMessage(cf('a/b').error, 'animals.json'),
    'Couldn\'t download. File names can\'t contain these characters: / Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(app.downloadFailedMessage('animals.json'),
    'Couldn\'t download animals.json. The browser could not start the download. Try again.');
  assert.strictEqual(app.jsonAddedMessage('animals.json'),
    'File name set to animals.json. Saved files always end in .json so they can be uploaded again.');
  assert.strictEqual(app.copyName('animals.json'), 'animals (1).json');
  assert.strictEqual(app.copyName('Big.JSON'), 'Big (1).JSON');
});

test('T9 tester: HTML - Download after Upload, labelled file name input, tooltip on #file-status', () => {
  const header = HTML.match(/<header\b[\s\S]*?<\/header>/)[0];
  const order = [...header.matchAll(/id="(btn-[a-z]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(order, ['btn-new', 'btn-upload', 'btn-download']);
  const btn = header.match(/<button[^>]*id="btn-download"[^>]*>([^<]*)<\/button>/);
  assert.strictEqual(btn[1], 'Download');
  assert.doesNotMatch(btn[0], /disabled/);
  assert.match(header, /<label for="file-name"[^>]*>File name<\/label>/);
  assert.match(header, /<input type="text" id="file-name" value="ontology\.json"/);
  assert.match(header, /<div id="file-status" title="ontology\.json">/);
});

// ===================================================== 4. page (fake DOM)

function m8(s) { return String(s).length * 8; }

function boot(opts) {
  const o = opts || {};
  const docListeners = {};
  const els = {};
  const timers = [];
  const dl = { blobs: [], urls: [], revoked: [], anchors: [], clicks: [] };
  const spy = { histories: [], markSaved: 0, startHistory: 0, saves: 0 };
  const body = {
    children: [],
    classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); } },
    appendChild(c) { this.children.push(c); c.parentNode = body; return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; }
  };
  const document = {
    title: '',
    activeElement: null,
    body,
    getElementById: id => els[id] || null,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
    createElement: (tag) => {
      if (tag === 'canvas') return { getContext: () => ({ font: '', measureText: s => ({ width: m8(s) }) }) };
      if (tag === 'a') {
        const a = { tagName: 'A', href: '', download: '', parentNode: null,
          click() {
            if (o.clickThrows) throw new Error('blocked');
            dl.clicks.push({ href: a.href, download: a.download, inBody: body.children.includes(a) });
          } };
        dl.anchors.push(a);
        return a;
      }
      return { tagName: tag.toUpperCase(), textContent: '' };
    }
  };
  function mk(id) {
    const ls = {};
    const attrs = {};
    const e = {
      id, textContent: '', hidden: false, className: '', value: '', files: null, title: '', offsetHeight: 30, style: {}, scrollTop: 0,
      size: 20, parentNode: { title: '' }, children: [], clicks: 0, selection: null,
      get firstChild() { return this.children[0] || null; },
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; }, removeAttribute(k) { delete attrs[k]; },
      focus() { document.activeElement = e; }, blur() { if (document.activeElement === e) document.activeElement = null; }, click() { e.clicks++; },
      setSelectionRange(a, b) { e.selection = [a, b]; },
      addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); },
      fire(t) { for (const fn of ls[t] || []) fn({ type: t, target: e, preventDefault() {} }); }
    };
    return e;
  }
  for (const id of ['btn-new', 'btn-upload', 'btn-download', 'file-input', 'file-status', 'file-name', 'messages', 'open-notice',
    'open-notice-heading', 'open-notice-list', 'open-notice-footer', 'btn-close-notice', 'graph-area', 'graph', 'graph-empty',
    'status-line', 'drop-overlay', 'panel', 'panel-empty', 'workspace']) els[id] = mk(id);
  els['open-notice'].hidden = true;
  els['drop-overlay'].hidden = true;
  els['file-name'].value = 'ontology.json';
  els['file-status'].title = 'ontology.json';

  const rec = { created: 0, destroys: 0, layouts: [], nodes: [], edges: [], options: null };
  function cytoscape(options) {
    rec.created++;
    rec.options = options;
    const mine = rec.created;
    const alive = () => { if (rec.created !== mine || rec.destroyedIds.includes(mine)) throw new Error('used a destroyed instance'); };
    const wrapEl = x => ({ id: () => x.data.id, data: k => (k === undefined ? x.data : x.data[k]), position: () => x.position || { x: 0, y: 0 } });
    const coll = arr => ({ arr, length: arr.length, union: other => coll(arr.concat(other.arr)), addClass() { return this; }, removeClass() { return this; },
      map: fn => arr.map(x => fn(wrapEl(x))),
      remove() { alive(); const gone = new Set(arr); rec.nodes = rec.nodes.filter(x => !gone.has(x)); rec.edges = rec.edges.filter(x => !gone.has(x)); },
      layout: lo => ({ run() {
        alive();
        rec.layouts.push(arr.map(x => x.data.id));
        if (o.stopLayout) {
          arr.filter(x => x.data.source === undefined).forEach((x, i) => { x.position = { x: (i % 4) * 220, y: -Math.floor(i / 4) * 140 }; });
          lo.stop();
        }
      } }) });
    let z = 1;
    const view = { min: 1e-50, max: 1e50 }; // Task 11
    const cy = {
      batch: fn => fn(),
      elements: () => ({ length: rec.nodes.length + rec.edges.length }),
      add: list => { alive(); for (const x of list) (x.data.source !== undefined ? rec.edges : rec.nodes).push(x); },
      nodes: () => coll(rec.nodes),
      collection: (defs) => {
        alive();
        if (o.failInStop && o.failInStop(defs.map(d => d.data.id))) throw new Error('failed inside stop');
        const items = defs.map(d => ({ data: d.data, style: null }));
        const byId = new Map(items.map(it => [it.data.id, it]));
        return { getElementById: id => ({ style(s) { byId.get(id).style = s; } }), restore() { for (const it of items) rec.edges.push(it); } };
      },
      edges: sel => coll(sel === '[?rank]' ? rec.edges.filter(x => x.data.rank) : rec.edges),
      fit() {}, zoom(v) { if (v === undefined) return z; z = v; return cy; }, center() {}, resize() {},
      // Task 11: the view calls (zoom limits, pan, size) and the label classes.
      minZoom(v) { if (v === undefined) return view.min; view.min = v; return cy; },
      maxZoom(v) { if (v === undefined) return view.max; view.max = v; return cy; },
      pan() { return { x: 0, y: 0 }; }, panBy() {}, viewport() {}, width() { return 800; }, height() { return 600; },
      on() {},
      destroy() { rec.destroys++; rec.destroyedIds.push(mine); rec.nodes = []; rec.edges = []; }
    };
    return cy;
  }
  rec.destroyedIds = [];

  class Blob {
    constructor(parts, options) { this.parts = parts; this.type = options && options.type; dl.blobs.push(this); }
    text() { return this.parts.join(''); }
  }
  const URL = {
    createObjectURL(b) { if (o.urlThrows) throw new Error('no'); const u = 'blob:fake/' + dl.urls.length; dl.urls.push({ url: u, blob: b }); return u; },
    revokeObjectURL(u) { dl.revoked.push(u); }
  };
  const ctx = vm.createContext({
    Intl, console, Promise, Set, Map, Array, JSON, Math, Object, Number, String, Error, Blob, URL,
    document,
    navigator: { platform: o.platform || 'Win32', userAgentData: o.uaPlatform ? { platform: o.uaPlatform } : undefined },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, done: false }); return timers.length; },
    clearTimeout: i => { if (timers[i - 1]) timers[i - 1].done = true; },
    requestAnimationFrame: fn => { timers.push({ fn, ms: 0, done: false }); return timers.length; },
    addEventListener() {}
  });
  ctx.window = ctx;
  ctx.cytoscapeFcose = function () {}; // Task 12: the Network layout library has loaded
  ctx.cytoscape = cytoscape;
  vm.runInContext(MODEL_SRC, ctx);
  const M = ctx.OntologyModel;
  const realStart = M.startHistory;
  const realMark = M.markSaved;
  const realSave = M.saveOntology;
  M.startHistory = function () { spy.startHistory++; const h = realStart.apply(this, arguments); spy.histories.push(h); return h; };
  M.markSaved = function (h) { spy.markSaved++; spy.markedFrom = h; const r = realMark.apply(this, arguments); spy.histories.push(r); return r; };
  M.saveOntology = function () { spy.saves++; return realSave.apply(this, arguments); };
  vm.runInContext(APP_SRC, ctx);

  async function settle() {
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setImmediate(r));
      const due = timers.filter(t => !t.done && t.ms < 60000);
      for (const t of due) { t.done = true; t.fn(); }
      if (due.length === 0) return;
    }
  }
  function runLongTimers() { for (const t of timers) if (!t.done) { t.done = true; t.fn(); } }
  function file(name, t) { return { name, size: Buffer.byteLength(t), text: () => Promise.resolve(t) }; }
  async function open(name, t) {
    els['file-input'].files = [file(name, t)];
    els['file-input'].value = 'C:\\fakepath\\' + name;
    els['file-input'].fire('change');
    await settle();
  }
  function key(k, extra) {
    const e = Object.assign({ type: 'keydown', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, ctrlKey: false, metaKey: false, shiftKey: false,
      altKey: false, repeat: false, isComposing: false, keyCode: 0, target: document.activeElement || body, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; } }, extra || {});
    for (const fn of docListeners.keydown || []) fn(e);
    return e;
  }
  const box = els['file-name'];
  function type(v) { box.focus(); box.value = v; box.fire('input'); }
  function blur() { box.fire('change'); box.blur(); }
  const lastHistory = () => spy.histories[spy.histories.length - 1];
  const unsaved = () => M.isUnsaved(lastHistory());
  // Messages appear after a short timer (so screen readers re-announce):
  // run due short timers before reading.
  function flush() { for (const t of timers) if (!t.done && t.ms < 60000) { t.done = true; t.fn(); } }
  const msg = () => { flush(); return els.messages.textContent; };
  const isError = () => /is-error/.test(els.messages.className);
  const downloaded = () => dl.clicks.map(c => ({ name: c.download, text: dl.urls.find(u => u.url === c.href).blob.text() }));
  return { els, box, document, rec, dl, spy, M, settle, runLongTimers, open, key, type, blur, unsaved, lastHistory, msg, isError, downloaded, timers };
}

const MISSING3 = text([node('A', [['Ghost', 'is a'], ['B'], ['Phantom']]), node('B', [['Ghost', 'x']])]);
const MISSING1 = text([node('A', [['Ghost', 'is a']])]);
const DIRTY = text([node('A', [['A', ' x '], ['A', 'x']], '', { colour: 'red' })]);

test('T9 tester page: Download tooltip set at start-up from the platform', () => {
  assert.strictEqual(boot().els['btn-download'].title, 'Save a copy of this ontology to your computer (Ctrl+S)');
  assert.strictEqual(boot({ platform: 'MacIntel' }).els['btn-download'].title, 'Save a copy of this ontology to your computer (Cmd+S)');
  assert.strictEqual(boot({ platform: 'Win32', uaPlatform: 'macOS' }).els['btn-download'].title, 'Save a copy of this ontology to your computer (Cmd+S)');
  const p = boot();
  assert.strictEqual(p.els['btn-download'].getAttribute('disabled'), null);
  assert.notStrictEqual(p.els['btn-download'].disabled, true);
});

test('T9 tester page: download the start-up ontology (0 nodes) - message, blob, anchor removed, URL revoked after 60 s', async () => {
  const p = boot();
  await p.settle();
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.msg(), 'Downloaded ontology.json: 0 nodes, 0 connections.' + DL_TAIL + 'ontology (1).json.');
  assert.strictEqual(p.isError(), false);
  assert.deepStrictEqual(p.downloaded(), [{ name: 'ontology.json', text: Model.serializeOntology({ nodes: [] }) }]);
  assert.strictEqual(p.dl.blobs[0].type, 'application/json');
  assert.strictEqual(p.dl.clicks[0].inBody, true, 'anchor is in the document when clicked (Firefox needs it)');
  assert.strictEqual(p.document.body.children.length, 0, 'anchor removed again');
  assert.deepStrictEqual(p.dl.revoked, []);
  const revoke = p.timers.find(t => t.ms === 60000);
  assert.ok(revoke, 'a 60 s timer to revoke the URL');
  p.runLongTimers();
  assert.deepStrictEqual(p.dl.revoked, [p.dl.urls[0].url]);
});

test('T9 tester page: AC 2 - upload animals.json, download unedited: bytes identical, saved stays saved', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.unsaved(), false);
  const h = p.lastHistory();
  p.els['btn-download'].fire('click');
  assert.deepStrictEqual(p.downloaded(), [{ name: 'animals.json', text: ANIMALS }]);
  assert.strictEqual(p.msg(), 'Downloaded animals.json: 4 nodes, 4 connections.' + DL_TAIL + 'animals (1).json.');
  assert.strictEqual(p.spy.markedFrom, h, 'markSaved is given the page history');
  assert.strictEqual(p.unsaved(), false);
});

test('T9 tester page: a file cleaned on open is unsaved; download writes the clean version and marks it saved', async () => {
  const p = boot();
  await p.open('dirty.json', DIRTY);
  assert.strictEqual(p.unsaved(), true);
  p.key('s', { ctrlKey: true });
  const out = p.downloaded();
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].name, 'dirty.json');
  assert.ok(!out[0].text.includes('colour'));
  assert.deepStrictEqual(JSON.parse(out[0].text).nodes[0].connections, [{ to: '#A', label: 'x' }]);
  const re = Model.parseOntology(out[0].text);
  assert.strictEqual(re.changed, false);
  assert.deepStrictEqual(re.warnings, []);
  assert.strictEqual(p.unsaved(), false, 'marked saved after the download started');
});

test('T9 tester page: start of AC 9 - the downloaded file uploads again with the same content and no notice', async () => {
  const p = boot();
  await p.open('dirty.json', DIRTY);
  p.els['btn-download'].fire('click');
  const saved = p.downloaded()[0].text;
  const before = Model.currentDoc(p.lastHistory());
  await p.open('dirty.json', saved);
  assert.strictEqual(p.msg(), 'Opened dirty.json: 1 node, 1 connection. Shown as a network, as it has no "is a" connections.'); // Task 12: opens in Network
  assert.strictEqual(p.els['open-notice'].hidden, true);
  assert.strictEqual(p.unsaved(), false);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(Model.currentDoc(p.lastHistory()))), JSON.parse(JSON.stringify(before)));
});

test('T9 tester page: connections to missing nodes - download refused (plural and singular), nothing downloaded, not marked saved', async () => {
  const p = boot();
  await p.open('animals.json', MISSING3);
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.msg(), 'Couldn\'t download animals.json: 3 connections go to nodes that are not in the file. Create those nodes or remove those connections in "Connections to missing nodes".');
  assert.strictEqual(p.isError(), true);
  await p.open('animals.json', MISSING1);
  const e = p.key('s', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.msg(), 'Couldn\'t download animals.json: 1 connection goes to a node that is not in the file. Create that node or remove the connection in "Connections to missing nodes".');
  assert.deepStrictEqual(p.dl.clicks, []);
  assert.deepStrictEqual(p.dl.blobs, []);
  assert.strictEqual(p.spy.markSaved, 0);
});

test('T9 tester page: rename then download uses the new name; .json added with message; not an edit', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  const h = p.lastHistory();
  const starts = p.spy.startHistory;
  p.type('zoo');
  const e = p.key('Enter');
  assert.strictEqual(p.box.value, 'zoo.json');
  assert.strictEqual(p.msg(), 'File name set to zoo.json. Saved files always end in .json so they can be uploaded again.');
  assert.strictEqual(p.isError(), false);
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
  assert.strictEqual(p.els['file-status'].title, 'zoo.json');
  assert.match(p.els.graph.getAttribute('aria-label'), /zoo\.json/);
  assert.strictEqual(e.defaultPrevented, false);
  p.blur(); // the change event after Enter must not repeat anything
  assert.strictEqual(p.msg(), 'File name set to zoo.json. Saved files always end in .json so they can be uploaded again.');
  assert.strictEqual(p.spy.startHistory, starts, 'no new history');
  assert.strictEqual(p.spy.markSaved, 0);
  assert.strictEqual(p.unsaved(), false, 'renaming is not an unsaved change');
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.downloaded()[0].name, 'zoo.json');
  assert.strictEqual(p.spy.markedFrom, h, 'the history was not changed by the rename (no undo step)');
});

test('T9 tester page: plain rename on blur gives no message; Big.JSON keeps its case in the copy hint', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  const before = p.msg();
  p.type('Big.JSON');
  p.blur();
  assert.strictEqual(p.msg(), before, 'no new message');
  assert.strictEqual(p.document.title, 'Big.JSON \u2013 Ontology graph editor');
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.downloaded()[0].name, 'Big.JSON');
  assert.strictEqual(p.msg(), 'Downloaded Big.JSON: 4 nodes, 4 connections.' + DL_TAIL + 'Big (1).JSON.');
});

test('T9 tester page: surrounding spaces trimmed in the box; notes.txt becomes notes.txt.json', async () => {
  const p = boot();
  p.type('   notes.txt  ');
  p.blur();
  assert.strictEqual(p.box.value, 'notes.txt.json');
  assert.strictEqual(p.msg(), 'File name set to notes.txt.json. Saved files always end in .json so they can be uploaded again.');
  p.type('  a.json ');
  p.blur();
  assert.strictEqual(p.box.value, 'a.json');
});

test('T9 tester page: invalid name - red box, error, name unchanged; Download refused with focus in the box; Escape restores', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('a/b:c');
  p.key('Enter');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
  assert.strictEqual(p.msg(), 'File names can\'t contain these characters: / : Remove them, or ' + KEEP);
  assert.strictEqual(p.isError(), true);
  assert.strictEqual(p.box.value, 'a/b:c', 'never auto-fixed');
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
  p.els['btn-download'].focus();
  p.els['btn-download'].fire('click');
  assert.strictEqual(p.msg(), 'Couldn\'t download. File names can\'t contain these characters: / : Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(p.isError(), true);
  assert.strictEqual(p.document.activeElement, p.box);
  assert.deepStrictEqual(p.box.selection, [5, 5], 'caret at the end');
  assert.deepStrictEqual(p.dl.clicks, []);
  assert.strictEqual(p.spy.markSaved, 0);
  const esc = p.key('Escape');
  assert.strictEqual(esc.defaultPrevented, true);
  assert.strictEqual(p.box.value, 'animals.json');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
  assert.strictEqual(p.msg(), '', 'the name error is cleared');
  // Escape again: nothing to restore, not swallowed
  assert.strictEqual(p.key('Escape').defaultPrevented, false);
});

test('T9 tester page: each name error, typed but not committed, refuses Download with its first sentence', async () => {
  const cases = [
    ['', 'The file name is empty.'],
    ['   ', 'The file name is empty.'],
    ['a\u0001b', 'File names can\'t contain invisible control characters.'],
    ['a'.repeat(235), 'The file name is 240 characters long, and the limit is 200.'],
    ['.json', 'The file name needs some text before .json.']
  ];
  for (const [typed, reason] of cases) {
    const p = boot();
    await p.open('animals.json', ANIMALS);
    p.type(typed);
    p.els['btn-download'].fire('click');
    assert.strictEqual(p.msg(), 'Couldn\'t download. ' + reason + ' Fix the file name, or press Escape in it to keep animals.json.', JSON.stringify(typed));
    assert.strictEqual(p.document.activeElement, p.box);
    assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
    assert.deepStrictEqual(p.dl.clicks, []);
  }
});

test('T9 tester page: Ctrl+S in the box takes the uncommitted name, downloads once, prevents the browser dialog', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('zoo');
  const e = p.key('s', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.deepStrictEqual(p.downloaded().map(d => d.name), ['zoo.json']);
  assert.strictEqual(p.box.value, 'zoo.json');
  assert.strictEqual(p.msg(), 'Downloaded zoo.json: 4 nodes, 4 connections.' + DL_TAIL + 'zoo (1).json.');
  // held down: repeats are prevented but download nothing
  for (let i = 0; i < 5; i++) assert.strictEqual(p.key('s', { ctrlKey: true, repeat: true }).defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 1);
  // Cmd+S works too, with focus anywhere
  p.els['btn-new'].focus();
  assert.strictEqual(p.key('s', { metaKey: true }).defaultPrevented, true);
  assert.strictEqual(p.dl.clicks.length, 2);
  // Ctrl+Shift+S is left to the browser
  const shift = p.key('S', { ctrlKey: true, shiftKey: true });
  assert.strictEqual(shift.defaultPrevented, false);
  assert.strictEqual(p.dl.clicks.length, 2);
  // plain s typed in the box does nothing
  p.box.focus();
  assert.strictEqual(p.key('s').defaultPrevented, false);
  assert.strictEqual(p.dl.clicks.length, 2);
});

test('T9 tester page: Ctrl+S with an invalid name is prevented and refused', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('x:y');
  p.els['btn-new'].focus();
  const e = p.key('s', { ctrlKey: true });
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.msg(), 'Couldn\'t download. File names can\'t contain these characters: : Fix the file name, or press Escape in it to keep animals.json.');
  assert.strictEqual(p.document.activeElement, p.box);
  assert.deepStrictEqual(p.dl.clicks, []);
});

test('T9 tester page: a usable name after an error clears the error and the red mark', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('');
  p.key('Enter');
  assert.strictEqual(p.isError(), true);
  p.type('zoo.json');
  p.key('Enter');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
  assert.strictEqual(p.msg(), '');
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
});

test('T9 tester page: Escape on an uncommitted valid edit restores the name in use', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('something else');
  const e = p.key('Escape');
  assert.strictEqual(e.defaultPrevented, true);
  assert.strictEqual(p.box.value, 'animals.json');
  p.blur();
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
});

test('T9 tester page: IME composition - Enter/Escape while composing are ignored', async () => {
  const p = boot();
  p.type('名前');
  p.key('Enter', { isComposing: true, keyCode: 229 });
  assert.strictEqual(p.box.value, '名前');
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
  p.key('Escape', { isComposing: true });
  assert.strictEqual(p.box.value, '名前');
});

test('T9 tester page: typing is not overwritten by a refused upload; a successful open resets the box', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('half typed');
  await p.open('bad.json', '{ nope');
  assert.match(p.msg(), /^Couldn't open bad\.json\./);
  assert.strictEqual(p.box.value, 'half typed');
  p.type('a/b');
  p.key('Enter');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
  await p.open('other.json', text([node('X')]));
  assert.strictEqual(p.box.value, 'other.json');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
  p.type('typed');
  p.els['btn-new'].fire('click');
  await p.settle();
  assert.strictEqual(p.box.value, 'ontology.json');
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
});

test('T9 tester page: after a file opens, retyping the previously committed name and leaving the box renames the file', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('zoo.json');
  p.blur();
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.box.value, 'animals.json');
  p.type('zoo.json');
  p.blur();
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor', 'blur takes the typed name into use');
  assert.strictEqual(p.els['file-status'].title, 'zoo.json');
});

test('T9 tester page: after a file opens, retyping the previously refused name and leaving the box shows the error again', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('a/b');
  p.blur();
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
  await p.open('animals.json', ANIMALS);
  p.type('a/b');
  p.blur();
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true', 'marked red on blur');
  assert.strictEqual(p.msg(), 'File names can\'t contain these characters: / Remove them, or ' + KEEP);
});

test('T9 tester page: an uploaded file whose name is unusable - no Escape advice, Download refused, Escape keeps it, a usable name fixes it', async () => {
  for (const [name, reason] of [
    ['a:b.json', 'File names can\'t contain these characters: :'],
    ['q?"|.json', 'File names can\'t contain these characters: ? " |'],
    ['ab\u202Ec.json', 'File names can\'t contain invisible control characters.']]) {
    const p = boot();
    await p.open(name, ANIMALS);
    assert.strictEqual(p.box.value, name, 'shown as uploaded, never fixed');
    assert.strictEqual(p.msg().includes('Escape'), false, 'opening says nothing about Escape: ' + p.msg());
    // Leaving the box with the unchanged committed name checks nothing.
    p.box.focus();
    p.blur();
    assert.strictEqual(p.box.getAttribute('aria-invalid'), null, 'unchanged name not checked on blur: ' + name);
    p.els['btn-download'].fire('click');
    assert.strictEqual(p.msg(), 'Couldn\'t download. ' + reason + ' Type a usable name in the file name box.', name);
    assert.deepStrictEqual(p.dl.clicks, [], 'nothing downloaded: ' + name);
    assert.strictEqual(p.document.activeElement, p.box);
    p.type('');
    p.key('Enter');
    assert.strictEqual(p.msg(), 'The file name is empty. Type a usable name.', name);
    p.key('Escape');
    assert.strictEqual(p.box.value, name, 'Escape puts back the name in use');
    p.type('zoo');
    p.key('Enter');
    assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
    p.els['btn-download'].fire('click');
    assert.deepStrictEqual(p.dl.clicks.map(c => c.download), ['zoo.json'], name);
  }
});

test('T9 tester page: after opening a second file, leaving the box with its unchanged name does not check or rename', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('a/b');
  p.blur();
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
  await p.open('zoo.json', ANIMALS);
  assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
  p.box.focus();
  p.blur();
  assert.strictEqual(p.msg().includes('file name'), false, p.msg());
  assert.strictEqual(p.document.title, 'zoo.json \u2013 Ontology graph editor');
});

test('T9 tester page: browser failure to start the download - message, not marked saved', async () => {
  for (const o of [{ clickThrows: true }, { urlThrows: true }]) {
    const p = boot(o);
    await p.open('dirty.json', DIRTY);
    assert.strictEqual(p.unsaved(), true);
    p.els['btn-download'].fire('click');
    assert.strictEqual(p.msg(), 'Couldn\'t download dirty.json. The browser could not start the download. Try again.', JSON.stringify(o));
    assert.strictEqual(p.isError(), true);
    assert.strictEqual(p.spy.markSaved, 0);
    assert.strictEqual(p.unsaved(), true);
    assert.strictEqual(p.document.body.children.length, 0, 'no anchor left behind');
  }
});

test('T9 tester page: names with <script>, unicode, RTL and emoji are shown as text and used as the download name', async () => {
  const p = boot();
  await p.open('animals.json', ANIMALS);
  p.type('<script>alert(1)</script>');
  p.key('Enter');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), 'true');
  assert.strictEqual(p.msg(), 'File names can\'t contain these characters: < > / Remove them, or ' + KEEP);
  p.key('Escape');
  for (const nm of ['حيوانات.json', '名前 🐕.json', 'Ünïcødé.json']) {
    p.type(nm);
    p.key('s', { ctrlKey: true });
    assert.strictEqual(p.dl.clicks[p.dl.clicks.length - 1].download, nm);
  }
  // exactly 200 code points is accepted, box size capped
  const long = '\u{1F415}'.repeat(195) + '.json';
  p.type(long);
  p.key('Enter');
  assert.strictEqual(p.box.getAttribute('aria-invalid'), null);
  assert.strictEqual(p.document.title, long + ' \u2013 Ontology graph editor');
  assert.ok(p.box.size <= 36);
});

test('T9 tester page: one keydown listener', () => {
  const p = boot();
  assert.strictEqual(p.document.title, 'ontology.json \u2013 Ontology graph editor');
  assert.strictEqual((APP_SRC.match(/addEventListener\(\s*['"]keydown/g) || []).length, 1);
});

// ===================================================== 5. Task 8 follow-ups

test('T9 tester follow-up: edge style has control-point-distances 0', () => {
  const edge = app.GRAPH_STYLE.find(s => s.selector === 'edge');
  assert.ok(edge);
  assert.strictEqual(edge.style['control-point-distances'], 0);
});

test('T9 tester follow-up: each open destroys the old Cytoscape instance and draws in a new one', async () => {
  const p = boot({ stopLayout: true });
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.rec.created, 1);
  await p.open('b.json', text([node('X', [['X', 'self']])]));
  assert.strictEqual(p.rec.destroys, 1);
  assert.strictEqual(p.rec.created, 2);
  assert.deepStrictEqual(p.rec.nodes.map(n => n.data.id), ['nX']);
  assert.strictEqual(p.rec.edges.length, 1);
  await p.open('animals.json', ANIMALS);
  assert.strictEqual(p.rec.created, 3);
  assert.strictEqual(p.rec.nodes.length, 4);
  assert.strictEqual(p.rec.edges.length, 4);
  // a rename and a download do not redraw
  p.type('zoo'); p.key('Enter'); p.key('s', { ctrlKey: true });
  assert.strictEqual(p.rec.created, 3);
});

test('T9 tester follow-up: an error thrown inside the layout stop callback puts the previous ontology back', async () => {
  const p = boot({ stopLayout: true, failInStop: ids => ids.some(id => id.includes('"Boom"')) });
  await p.open('animals.json', ANIMALS);
  await p.open('bad.json', text([node('Boom', [['Boom', 'x']])]));
  assert.strictEqual(p.msg(), app.drawFailedMessage('bad.json'));
  assert.strictEqual(p.isError(), true);
  assert.strictEqual(p.box.value, 'animals.json');
  assert.strictEqual(p.document.title, 'animals.json \u2013 Ontology graph editor');
  assert.strictEqual(p.els['status-line'].textContent, '4 nodes, 4 connections');
  assert.deepStrictEqual(p.rec.nodes.map(n => n.data.id).sort(), ['nAnimal', 'nDog', 'nLiving thing', 'nPerson']);
  assert.strictEqual(p.rec.edges.length, 4);
  p.key('s', { ctrlKey: true });
  assert.deepStrictEqual(p.downloaded().map(d => [d.name, d.text === ANIMALS]), [['animals.json', true]]);
});

test('T9 tester follow-up: when the layout does not call stop, all edges are drawn in file order', async () => {
  const p = boot({ stopLayout: false });
  const t = text([node('A', [['B', 'z'], ['A', 'is a'], ['B', 'is a']]), node('B', [['A', 'y'], ['A']])]);
  await p.open('o.json', t);
  const want = app.docToElements(Model.parseOntology(t).doc, 'is a', m8, m8).edges.map(e => e.data.id);
  assert.deepStrictEqual(p.rec.edges.map(e => e.data.id), want);
  assert.strictEqual(want.length, 5);
});

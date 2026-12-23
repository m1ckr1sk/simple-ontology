/*
 * app.js - page: upload and download, graph and panel.
 *
 * Classic script (not an ES module), loaded by index.html after model.js,
 * both with `defer`, so the page also works when opened from a file. All
 * data, file checks and edit rules live in model.js; this file only drives
 * the page. In Node it exports its pure helpers for tests and touches no
 * browser objects; in the browser it puts nothing on globalThis.
 *
 * Text from the ontology is only ever shown with textContent.
 */
'use strict';

(function () {
  var Model = (typeof module !== 'undefined' && module.exports)
    ? require('./model.js')
    : globalThis.OntologyModel;

  var DEFAULT_FILE_NAME = 'ontology.json';
  var APP_TITLE = 'Ontology graph editor';
  var numberFormat = new Intl.NumberFormat('en');

  // ---------------------------------------------------------------- helpers

  // countConnections(doc) -> total stored connections, including self-loops
  // and connections to missing nodes.
  function countConnections(doc) {
    var total = 0;
    var nodes = (doc && Array.isArray(doc.nodes)) ? doc.nodes : [];
    for (var i = 0; i < nodes.length; i++) {
      var c = nodes[i] && nodes[i].connections;
      if (Array.isArray(c)) total += c.length;
    }
    return total;
  }

  function plural(n, one, many) {
    return numberFormat.format(n) + ' ' + (n === 1 ? one : many);
  }

  // statusText(doc) -> "4 nodes, 4 connections"
  function statusText(doc) {
    var nodeCount = (doc && Array.isArray(doc.nodes)) ? doc.nodes.length : 0;
    return plural(nodeCount, 'node', 'nodes') + ', ' +
      plural(countConnections(doc), 'connection', 'connections');
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = { statusText: statusText, countConnections: countConnections };
    }
    return;
  }

  // ---------------------------------------------------------------- page

  // The one page state. Later tasks add selection, layout, notice, search
  // and neighbours here.
  var state = {
    history: null,
    fileName: DEFAULT_FILE_NAME
  };

  var el = {
    btnNew: document.getElementById('btn-new'),
    fileName: document.getElementById('file-name'),
    messages: document.getElementById('messages'),
    graphEmpty: document.getElementById('graph-empty'),
    statusLine: document.getElementById('status-line')
  };

  // All writes to #messages must go through showMessage or clearMessage,
  // so a pending timer can never overwrite a newer message.
  var messageTimer = null;

  // Sets or removes an inline min-height on the message line. (The Node
  // tests' stand-in element has no style object, hence the check.)
  function holdMessageHeight(px) {
    if (el.messages.style) el.messages.style.minHeight = px ? px + 'px' : '';
  }

  // Shows a message in the message line. It is cleared first and set a
  // moment later, so a screen reader announces it again even when the text
  // is the same as before. While the text is briefly empty the line keeps
  // its height (the has-message class reserves one line; a wrapped message
  // is held at its current height), so the layout does not jump.
  function showMessage(text) {
    if (messageTimer !== null) clearTimeout(messageTimer);
    holdMessageHeight(el.messages.offsetHeight);
    el.messages.className = 'has-message';
    el.messages.textContent = '';
    messageTimer = setTimeout(function () {
      messageTimer = null;
      el.messages.textContent = text;
      holdMessageHeight(0);
    }, 100);
  }

  // Empties the message line, cancels any pending message and gives the
  // line's space back.
  function clearMessage() {
    if (messageTimer !== null) clearTimeout(messageTimer);
    messageTimer = null;
    holdMessageHeight(0);
    el.messages.className = '';
    el.messages.textContent = '';
  }

  // Shared by New and (from Task 8) Upload. Later tasks also reset the
  // view state here.
  function openDoc(doc, fileName, unsaved) {
    state.history = Model.startHistory(doc, unsaved);
    state.fileName = fileName;
    render();
  }

  function onNew() {
    // Task 16 asks first when there are unsaved edits.
    openDoc({ nodes: [] }, DEFAULT_FILE_NAME, false);
    showMessage('Started a new, empty ontology called ' + DEFAULT_FILE_NAME + '.');
  }

  // Edits will go through a single doEdit(...) that calls Model.applyEdit
  // and then render() (Task 13 onwards).

  function renderFileName() {
    el.fileName.textContent = state.fileName;
    el.fileName.parentNode.title = state.fileName;
    document.title = state.fileName + ' \u2013 ' + APP_TITLE;
  }

  function renderStatus(doc) {
    el.statusLine.textContent = statusText(doc);
    el.graphEmpty.hidden = doc.nodes.length > 0;
  }

  // Redraws the page from state. Later tasks add renderToolbar, renderPanel
  // and syncGraph.
  function render() {
    var doc = Model.currentDoc(state.history);
    renderFileName();
    renderStatus(doc);
  }

  el.btnNew.addEventListener('click', onNew);

  // Later: one keydown listener on document for the undo, redo and save
  // shortcuts, and drag-and-drop of files (Task 8).

  // Start-up: as if New had been pressed, but without the message (D1).
  openDoc({ nodes: [] }, DEFAULT_FILE_NAME, false);
})();

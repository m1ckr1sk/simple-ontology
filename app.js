/*
 * app.js - page: upload and download, graph and panel.
 *
 * Classic script (not an ES module), loaded by index.html after the graph
 * libraries in lib/ and model.js, all with `defer`, so the page also works
 * when opened from a file. All data, file checks and edit rules live in
 * model.js; this file only drives the page. In Node it exports its pure
 * helpers for tests and touches no browser objects; in the browser it puts
 * nothing on globalThis.
 *
 * Text from the ontology is only ever shown with textContent, or as
 * Cytoscape labels (drawn on a canvas, never parsed as HTML). Names are
 * never put into Cytoscape selectors: elements are found by id only.
 */
'use strict';

(function () {
  var Model = (typeof module !== 'undefined' && module.exports)
    ? require('./model.js')
    : globalThis.OntologyModel;

  var DEFAULT_FILE_NAME = 'ontology.json';
  var EXAMPLE_FILE_NAME = 'aerospacemetal.json'; // opened on first load (spec "Files")
  var APP_TITLE = 'Ontology graph editor';
  var DEFAULT_RANK_LABEL = 'is a';
  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var numberFormat = new Intl.NumberFormat('en');
  var megabyteFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

  // Graph text and node sizes. GRAPH_FONT_FAMILY matches the page's font
  // stack in style.css; the same font is used to measure labels and to draw
  // them, so the measured node sizes fit the drawn text.
  var GRAPH_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  var GRAPH_FONT_SIZE = 14;
  var GRAPH_FONT = GRAPH_FONT_SIZE + 'px ' + GRAPH_FONT_FAMILY;
  var GRAPH_LINE_HEIGHT = 1.25;
  var LABEL_MAX_WIDTH = 160;
  var LABEL_MAX_LINES = 5;
  var LABEL_LINE_GRAPHEMES = 200; // most a line of a label can show (see wrapLabel)
  var NODE_PAD_X = 12;
  var NODE_PAD_Y = 8;
  var NODE_MIN_WIDTH = 60;
  var ELLIPSIS = '\u2026';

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

  // ------------------------------------------------------- graph elements

  // Graph element ids. Any string is a valid Cytoscape id; ids are only
  // ever passed to getElementById or used as source/target, never in a
  // selector. JSON.stringify keeps edge ids unique for any names and labels.
  function nodeId(name) {
    return 'n' + name;
  }

  function edgeId(from, to, label) {
    return 'e' + JSON.stringify([from, to, label]);
  }

  // A measure that never throws and always gives a finite width >= 0.
  function safeMeasure(measure) {
    return function (s) {
      var w;
      try {
        w = measure(s);
      } catch (e) {
        w = 0;
      }
      return (typeof w === 'number' && isFinite(w) && w > 0) ? w : 0;
    };
  }

  // Splits text into user-perceived characters (grapheme clusters), so an
  // emoji made of several code points or a letter with a combining accent
  // is never cut in two. Returns an iterator of strings, read lazily so a
  // very long word is only split as far as needed. Falls back to code
  // points where Intl.Segmenter is missing.
  var graphemeSegmenter = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

  function graphemes(text) {
    if (!graphemeSegmenter) return text[Symbol.iterator]();
    var it = graphemeSegmenter.segment(text)[Symbol.iterator]();
    return {
      next: function () {
        var r = it.next();
        return r.done ? r : { done: false, value: r.value.segment };
      }
    };
  }

  function graphemeList(text) {
    var list = [];
    var it = graphemes(text);
    for (var r = it.next(); !r.done; r = it.next()) list.push(r.value);
    return list;
  }

  // Removes spaces from the end of s, in linear time.
  function trimSpacesEnd(s) {
    var end = s.length;
    while (end > 0 && s.charCodeAt(end - 1) === 32) end--;
    return s.slice(0, end);
  }

  /*
   * wrapLabel(text, maxWidth, measure, maxLines = 5) -> string[]
   * Splits text into lines no wider than maxWidth (as measured by
   * measure(string) -> px). Line breaks in the text are kept; lines break at
   * spaces, and a word too wide for one line is broken between characters
   * (grapheme clusters). Trailing spaces and blank lines at the end of the
   * text are dropped. At most maxLines lines are returned; if the text needs
   * more, the last line ends in "…" and still fits. Never returns an empty
   * array and never throws.
   */
  function wrapLabel(text, maxWidth, measure, maxLines) {
    var m = safeMeasure(typeof measure === 'function' ? measure : function () { return 0; });
    var limit = (typeof maxLines === 'number' && maxLines >= 1) ? Math.floor(maxLines) : LABEL_MAX_LINES;
    var width = (typeof maxWidth === 'number' && maxWidth > 0) ? maxWidth : Infinity;
    var str = (text === undefined || text === null) ? '' : String(text);
    // Trailing white space has nothing to draw, so it never counts toward
    // the line cap. (trimEnd, not a /\s+$/ regex: that takes quadratic time
    // on a long run of spaces inside the text.)
    str = str.trimEnd();
    // At most LABEL_LINE_GRAPHEMES graphemes a line are kept: the rest is
    // cut before wrapping. This keeps the time linear when the text is full
    // of characters with no width (such as U+200B). Some visible characters
    // can be measured as narrow as about 0.6px, so in rare cases a line
    // could have shown a little more; the cap is about what can usefully be
    // drawn, not an exact limit. Graphemes with no width at the start of
    // the text count toward the cut like any others.
    var cut = false;
    if (str.length > limit * LABEL_LINE_GRAPHEMES) {
      var keep = 0;
      var gs = graphemes(str);
      for (var g = 0, r = gs.next(); !r.done; g++, r = gs.next()) {
        if (g === limit * LABEL_LINE_GRAPHEMES) {
          cut = true;
          break;
        }
        keep += r.value.length;
      }
      if (cut) str = str.slice(0, keep).trimEnd();
    }
    var lines = [];
    var more = cut; // true once the text needs more than `limit` lines (or was cut)

    function push(line) {
      if (lines.length >= limit) {
        more = true;
        return false;
      }
      lines.push(line);
      return true;
    }

    var paragraphs = str.split(/\r\n|\r|\n/);
    outer:
    for (var p = 0; p < paragraphs.length; p++) {
      var words = paragraphs[p].split(' ');
      var line = '';
      var started = false;
      for (var w = 0; w < words.length; w++) {
        var word = words[w];
        var candidate = started ? line + ' ' + word : word;
        if (m(candidate) <= width) {
          line = candidate;
          started = true;
          continue;
        }
        // The word does not fit on this line: start a new one.
        if (started) {
          if (!push(line)) break outer;
        }
        line = '';
        started = true;
        if (m(word) <= width) {
          line = word;
          continue;
        }
        // The word is too wide for any line: break it between characters.
        var chars = graphemes(word);
        var chunk = '';
        for (var c = chars.next(); !c.done; c = chars.next()) {
          var next = chunk + c.value;
          if (chunk !== '' && m(next) > width) {
            if (!push(chunk)) break outer;
            chunk = c.value;
          } else {
            chunk = next;
          }
        }
        line = chunk;
      }
      if (!push(line)) break;
    }

    if (lines.length === 0) lines.push('');
    if (more) {
      var at = lines.length - 1;
      var last = graphemeList(trimSpacesEnd(lines[at]));
      while (last.length > 0 && m(last.join('') + ELLIPSIS) > width) last.pop();
      lines[at] = trimSpacesEnd(last.join('')) + ELLIPSIS;
    }
    return lines;
  }

  // edgeLabelText(label, measure) -> the text drawn for a connection label:
  // wrapped by wrapLabel at EDGE_LABEL_MAX_WIDTH (at spaces where it can,
  // never inside a character), at most EDGE_LABEL_MAX_LINES lines, the last
  // ending in "…" if cut.
  function edgeLabelText(label, measure) {
    if (typeof label !== 'string' || label === '') return '';
    return wrapLabel(label, EDGE_LABEL_MAX_WIDTH, measure, EDGE_LABEL_MAX_LINES).join('\n');
  }

  /*
   * docToElements(doc, rankLabel, measure, measureEdge) -> { nodes, edges, skipped }
   * Cytoscape element definitions for doc, in doc order. measure measures
   * node names, measureEdge (default: measure) connection labels.
   *   nodes: { data: { id, name, label, w, h } } - label is the wrapped name
   *          (lines joined by "\n"); w and h are the node's size in px.
   *   edges: { data: { id, source, target, label, text, rank } } - label is
   *          the connection's label as stored; text is what is drawn: the
   *          label wrapped at 120px, at most 3 lines (see edgeLabelText);
   *          rank is true exactly when label === rankLabel (case and spaces
   *          count).
   * Connections to nodes that are not in doc are left out and counted in
   * skipped.
   */
  function docToElements(doc, rankLabel, measure, measureEdge) {
    var m = safeMeasure(typeof measure === 'function' ? measure : function () { return 0; });
    var me = typeof measureEdge === 'function' ? safeMeasure(measureEdge) : m;
    var docNodes = (doc && Array.isArray(doc.nodes)) ? doc.nodes : [];
    var nodes = [];
    var edges = [];
    var skipped = 0;
    var names = new Set();
    var edgeIds = new Set();
    var lineHeight = GRAPH_FONT_SIZE * GRAPH_LINE_HEIGHT;

    docNodes.forEach(function (n) {
      if (!n || typeof n.name !== 'string' || names.has(n.name)) return;
      names.add(n.name);
      var lines = wrapLabel(n.name, LABEL_MAX_WIDTH, m, LABEL_MAX_LINES);
      var widest = 0;
      lines.forEach(function (line) { widest = Math.max(widest, m(line)); });
      nodes.push({
        data: {
          id: nodeId(n.name),
          name: n.name,
          label: lines.join('\n'),
          w: Math.max(NODE_MIN_WIDTH, Math.ceil(widest) + 2 * NODE_PAD_X),
          h: Math.ceil(lines.length * lineHeight) + 2 * NODE_PAD_Y
        }
      });
    });

    docNodes.forEach(function (n) {
      if (!n || typeof n.name !== 'string' || !Array.isArray(n.connections)) return;
      n.connections.forEach(function (c) {
        if (!c) return;
        if (!names.has(c.to)) {
          skipped++;
          return;
        }
        var label = typeof c.label === 'string' ? c.label : '';
        var id = edgeId(n.name, c.to, label);
        if (edgeIds.has(id)) return; // an exact repeat; the model never keeps one
        edgeIds.add(id);
        edges.push({
          data: {
            id: id,
            source: nodeId(n.name),
            target: nodeId(c.to),
            label: label,
            text: edgeLabelText(label, me),
            rank: label === rankLabel
          }
        });
      });
    });

    return { nodes: nodes, edges: edges, skipped: skipped };
  }

  // ---------------------------------------------------- arranging edges

  // Edge labels: 12px text, wrapped by edgeLabelText at 120px and capped at
  // 3 lines, on a white box 2px larger all round.
  var EDGE_FONT_SIZE = 12;
  var EDGE_LABEL_MAX_WIDTH = 120;
  var EDGE_LABEL_MAX_LINES = 3;
  var EDGE_LABEL_PAD = 2;
  // Room on each side of a label between two nodes in the same row: enough
  // for the whole arrowhead (about 10.4px long at width 1.5 and arrow-scale
  // 1.2) and a gap.
  var LABEL_SIDE_ROOM = 16;
  var MIN_NODE_SEP = 40;
  // Line height of edge labels (set in GRAPH_STYLE; 1 is also Cytoscape's
  // default).
  var EDGE_LINE_HEIGHT = 1;
  // Cytoscape adds this many px on every side of a label's bounding box,
  // outside the background padding (measured in Chrome).
  var CY_LABEL_BOUNDS_MARGIN = 2;

  /*
   * edgeLabelBox(text, measure) -> { w, h }
   * The size of an edge label's bounding box as Cytoscape works it out for
   * the GRAPH_STYLE edge style (checked in Chrome to match its label-only
   * boundingBox): text is the drawn label (data.text, already wrapped, lines
   * joined by "\n"); each line's width (measure(string) at the 12px label
   * font) is rounded up as Cytoscape does, and every line is
   * EDGE_FONT_SIZE x EDGE_LINE_HEIGHT high; the background padding and
   * CY_LABEL_BOUNDS_MARGIN are added on every side.
   *   w = ceil(widest line) + 2 * (2 + 2), h = lines * 12 + 2 * (2 + 2)
   * { w: 0, h: 0 } when there is no text. Computed here rather than asked of
   * Cytoscape edge by edge: asking makes Cytoscape recalculate all the edges
   * between the same two nodes each time, which is slow for large bundles.
   */
  function edgeLabelBox(text, measure) {
    if (typeof text !== 'string' || text === '') return { w: 0, h: 0 };
    var m = safeMeasure(typeof measure === 'function' ? measure : function () { return 0; });
    var lines = text.split('\n');
    var widest = 0;
    for (var i = 0; i < lines.length; i++) widest = Math.max(widest, Math.ceil(m(lines[i])));
    var around = 2 * (EDGE_LABEL_PAD + CY_LABEL_BOUNDS_MARGIN);
    return { w: widest + around, h: lines.length * EDGE_FONT_SIZE * EDGE_LINE_HEIGHT + around };
  }

  /*
   * labelGap(edges, measure) -> px to leave between nodes for connection
   * labels: Hierarchy's gap between nodes in the same row, and Network's
   * gap between two connected nodes. dagre only knows the ranking edges, so it cannot leave room for the
   * labels of the others. Every gap is made wide enough for the widest such
   * label (its widest drawn line, as measured by measure(string) at the
   * 12px label font, capped by the 120px wrap width) plus its box and
   * LABEL_SIDE_ROOM on each side: max(40, min(widest, 120) + 4 + 2 * 16).
   * edges are docToElements edges (data.text is used when present, else the
   * label is wrapped here); ranking edges and loops are left out.
   */
  function labelGap(edges, measure) {
    var m = safeMeasure(typeof measure === 'function' ? measure : function () { return 0; });
    var widest = 0;
    (Array.isArray(edges) ? edges : []).forEach(function (e) {
      var d = e && e.data;
      if (!d || d.rank || d.source === d.target || typeof d.label !== 'string' || d.label === '') return;
      var text = typeof d.text === 'string' ? d.text : edgeLabelText(d.label, m);
      text.split('\n').forEach(function (line) {
        widest = Math.max(widest, Math.min(m(line), EDGE_LABEL_MAX_WIDTH));
      });
    });
    if (widest === 0) return MIN_NODE_SEP;
    return Math.max(MIN_NODE_SEP, Math.ceil(widest) + 2 * EDGE_LABEL_PAD + 2 * LABEL_SIDE_ROOM);
  }

  /*
   * Edge routes. After the hierarchy layout every edge gets its own shape,
   * chosen in a fixed order with no randomness, so the same file always
   * gives the same picture.
   *
   * Cytoscape draws an edge as a straight line between the two nodes, so an
   * edge between nodes that are not next to each other can run behind the
   * nodes in between, and its label can hide under them. So each edge other
   * than a loop is a curve bent sideways by a distance D (Cytoscape's
   * "unbundled-bezier", control point D px from the middle of the straight
   * line). D = 0, +24, -24, +48, -48, ... are tried, up to 288 or, when
   * the labels of the edges between the same two nodes need more room side
   * by side, as far as they need (never beyond 1,152); the first that is
   * clear wins:
   *   - the line passes behind no other node;
   *   - the label (drawn at the middle of the curve) keeps 4px clear of
   *     every node, and 14px from the edge's own two nodes so the arrowhead
   *     shows in full;
   *   - the label covers no label or line placed before, and the line runs
   *     under no label placed before;
   *   - two edges between the same nodes never share a curve, unless every
   *     bend is taken (then they take turns sharing one).
   * Loops leave the node on one side - top, bottom, right or left, the side
   * with the fewest other edges first - and are sized from the node's size,
   * so they always start outside the node (Cytoscape cannot draw a loop
   * whose control points are inside its node). Each loop on a node takes a
   * side and size no other loop on it has: one of three usual sizes, or
   * just beyond the loops and labels already on that side (up to 24 such
   * loops a side; after that loops take turns sharing a slot). Their label
   * is moved (with text-margin) to just beyond the loop's far end, so it
   * hides neither the loop nor its arrow.
   * Ranking edges are placed first, then loops, then the other edges, each
   * in file order. If no shape is clear, the one with the fewest overlaps
   * (nodes count most, then labels on labels, then a label hiding a line)
   * is used.
   *
   * The geometry copies what Cytoscape 3 does internally (lib/cytoscape.min.js;
   * recheck all of this when the library is upgraded):
   *   - a node's outline is its box plus 1px of border; the round-rectangle
   *     is treated as its box;
   *   - an unbundled-bezier's bend (control-point-distances) is measured from
   *     the midpoint between where the straight line crosses the two
   *     outlines, at right angles to the line, and its sign is taken from
   *     the edge's own direction (source to target), so two edges between
   *     the same nodes in opposite directions bend the same way with
   *     opposite signs;
   *   - a curve leaves a node where the line from the node's centre to the
   *     control point crosses the outline; the label is at the curve's middle
   *     point;
   *   - a loop's two control points are 1.4 x control-point-step-size from
   *     the node's centre, at loop-direction -/+ loop-sweep / 2;
   *   - Cytoscape counts loops on a node per "direction_sweep" pair and draws
   *     the second and later loops with the same pair larger (findLoopPoints);
   *     loopShape gives each loop a slightly different sweep so this never
   *     happens and the loops are drawn exactly as routed.
   * Boxes here are { x1, y1, x2, y2 }.
   */
  var CURVE_STEP = 24;
  var CURVE_STEPS = 12;
  var CURVE_MAX_STEPS = 48; // 1,152px, the furthest any bend goes
  var CURVE_SAMPLES = 16;
  var LINE_NODE_GAP = 2;
  // Label sizes come from Cytoscape's label bounding box, which is 2px
  // larger all round than the white label box; these gaps are added to it.
  var LABEL_NODE_GAP = 2;   // 4px between the white box and any node
  var LABEL_ARROW_GAP = 12; // 14px between the white box and the edge's own nodes
  var LOOP_SWEEP = 80;      // degrees between a loop's two ends
  var LOOP_MIN = 28;        // px a loop reaches out from its node, at least
  var LOOP_STEP = 16;
  var LOOP_SIZES = 3;       // sizes every side has
  var LOOP_OUTER_TRIES = 4; // sizes tried beyond everything on a side
  var LOOP_MAX_OUTER = 24;  // loops beyond the usual sizes, per side
  var LOOP_LABEL_GAP = 4;   // px between a loop's far end and a label inside it
  var LOOP_MAX_INDEX = 999; // loops per side with a sweep of their own
  var LOOP_SIDES = [ // loop-direction is measured clockwise from 12 o'clock
    { name: 'top', direction: 0, ux: 0, uy: -1 },
    { name: 'bottom', direction: 180, ux: 0, uy: 1 },
    { name: 'right', direction: 90, ux: 1, uy: 0 },
    { name: 'left', direction: -90, ux: -1, uy: 0 }
  ];
  var COST_NODE = 10;
  var COST_LABEL = 3;
  var COST_LINE_LABEL = 1;  // a line runs through a label: the label stays readable
  var COST_LABEL_LINE = 2;  // a label's white box hides a whole stretch of a line

  function boxesOverlap(a, b) {
    return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  }

  function inflate(b, d) {
    return { x1: b.x1 - d, y1: b.y1 - d, x2: b.x2 + d, y2: b.y2 + d };
  }

  // segmentHitsBox(ax, ay, bx, by, box) -> true if the segment touches the
  // inside of the box (Liang-Barsky clipping).
  function segmentHitsBox(ax, ay, bx, by, b) {
    var t0 = 0;
    var t1 = 1;
    var dx = bx - ax;
    var dy = by - ay;
    var p = [-dx, dx, -dy, dy];
    var q = [ax - b.x1, b.x2 - ax, ay - b.y1, b.y2 - ay];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] <= 0) return false;
      } else {
        var r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0 < t1;
  }

  // Where the line from the node's centre towards (tx, ty) crosses its
  // outline; null if (tx, ty) is inside the outline.
  function outlinePoint(node, tx, ty) {
    var dx = tx - node.x;
    var dy = ty - node.y;
    var sx = dx === 0 ? Infinity : node.hw / Math.abs(dx);
    var sy = dy === 0 ? Infinity : node.hh / Math.abs(dy);
    var s = Math.min(sx, sy);
    if (!(s < 1)) return null;
    return { x: node.x + dx * s, y: node.y + dy * s };
  }

  function quadPoint(a, c, b, t) {
    var u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  }

  function sampleQuad(a, c, b, count, out) {
    for (var i = out.length === 0 ? 0 : 1; i <= count; i++) out.push(quadPoint(a, c, b, i / count));
    return out;
  }

  function labelBoxAt(p, e) {
    if (!(e.labelW > 0 && e.labelH > 0)) return null;
    return { x1: p.x - e.labelW / 2, y1: p.y - e.labelH / 2, x2: p.x + e.labelW / 2, y2: p.y + e.labelH / 2 };
  }

  // Shape of an edge between two different nodes, bent by d.
  function curveShape(s, t, e, d) {
    var dx = t.x - s.x;
    var dy = t.y - s.y;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return null;
    var a = outlinePoint(s, t.x, t.y);
    var b = outlinePoint(t, s.x, s.y);
    if (!a || !b) return null; // the nodes overlap
    var c = { x: (a.x + b.x) / 2 - dy / len * d, y: (a.y + b.y) / 2 + dx / len * d };
    var start = outlinePoint(s, c.x, c.y);
    var end = outlinePoint(t, c.x, c.y);
    if (!start || !end) return null;
    return {
      points: sampleQuad(start, c, end, CURVE_SAMPLES, []),
      label: labelBoxAt(quadPoint(start, c, end, 0.5), e),
      style: { distance: d }
    };
  }

  // Shape of a loop on one side of its node, its control points `reach` px
  // beyond that side. The loop is narrowed if needed so both ends are on
  // that side. index is the loop's number on that side of its node: the
  // sweep differs a little between them (0.01 degree each, up to
  // LOOP_MAX_INDEX), as Cytoscape otherwise draws later loops with the same
  // direction and sweep larger. Which loops may share a side and size is
  // decided by routeEdges.
  function loopSweep(n, side, index) {
    var along = side.ux !== 0 ? n.hw : n.hh;
    var across = side.ux !== 0 ? n.hh : n.hw;
    return Math.min(LOOP_SWEEP, 1.8 * Math.atan(across / along) * 180 / Math.PI) +
      Math.min(index, LOOP_MAX_INDEX) * 0.01;
  }

  // How far out from the node's centre the far end of a loop is.
  function loopFarEnd(n, side, reach, index) {
    var along = side.ux !== 0 ? n.hw : n.hh;
    var half = loopSweep(n, side, index) / 2 * Math.PI / 180;
    return along + reach * Math.cos(half);
  }

  // The reach that puts a loop's far end `far` px out from the node's centre.
  function loopReachFor(n, side, far, index) {
    var along = side.ux !== 0 ? n.hw : n.hh;
    var half = loopSweep(n, side, index) / 2 * Math.PI / 180;
    return (far - along) / Math.cos(half);
  }

  function loopShape(n, e, side, reach, index) {
    var along = side.ux !== 0 ? n.hw : n.hh;
    var sweep = loopSweep(n, side, index);
    var half = sweep / 2 * Math.PI / 180;
    var p = (side.direction - 90) * Math.PI / 180;
    var g = p + half; // Cytoscape: p - loop-sweep / 2, with loop-sweep = -sweep
    var v = p - half;
    var r = along / Math.cos(half) + reach; // centre to control points
    var c1 = { x: n.x + r * Math.cos(g), y: n.y + r * Math.sin(g) };
    var c2 = { x: n.x + r * Math.cos(v), y: n.y + r * Math.sin(v) };
    var mid = { x: (c1.x + c2.x) / 2, y: (c1.y + c2.y) / 2 };
    var start = outlinePoint(n, c1.x, c1.y);
    var end = outlinePoint(n, c2.x, c2.y);
    if (!start || !end) return null;
    var points = sampleQuad(start, c1, mid, CURVE_SAMPLES / 2, []);
    sampleQuad(mid, c2, end, CURVE_SAMPLES / 2, points);
    // The label goes just beyond the loop's far end (mid).
    var shift = side.ux !== 0 ? (e.labelW || 0) / 2 + 1 : (e.labelH || 0) / 2 + 1;
    var mx = side.ux * shift;
    var my = side.uy * shift;
    return {
      points: points,
      label: labelBoxAt({ x: mid.x + mx, y: mid.y + my }, e),
      // Cytoscape puts loop control points 1.4 x distance out.
      style: { distance: r / 1.4, direction: side.direction, sweep: -sweep, marginX: mx, marginY: my }
    };
  }

  // A simple grid of boxes, so each check only looks at nearby items.
  function Grid(cell) {
    this.cell = cell;
    this.cells = new Map();
    this.stamp = 0;
  }

  // Cells are keyed by one number, unique while a coordinate is within
  // 2^20 cells (over 100 million px) of the origin.
  var GRID_KEY = 2097152;

  Grid.prototype.add = function (b, item) {
    var c = this.cell;
    item.box = b;
    for (var x = Math.floor(b.x1 / c), x2 = Math.floor(b.x2 / c); x <= x2; x++) {
      for (var y = Math.floor(b.y1 / c), y2 = Math.floor(b.y2 / c); y <= y2; y++) {
        var k = x * GRID_KEY + y;
        var list = this.cells.get(k);
        if (!list) this.cells.set(k, list = []);
        list.push(item);
      }
    }
  };

  // Calls fn once for each item whose box overlaps b.
  Grid.prototype.query = function (b, fn) {
    var c = this.cell;
    var stamp = ++this.stamp;
    for (var x = Math.floor(b.x1 / c), x2 = Math.floor(b.x2 / c); x <= x2; x++) {
      for (var y = Math.floor(b.y1 / c), y2 = Math.floor(b.y2 / c); y <= y2; y++) {
        var list = this.cells.get(x * GRID_KEY + y);
        if (!list) continue;
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          if (item.seen === stamp) continue;
          item.seen = stamp;
          if (boxesOverlap(b, item.box)) fn(item);
        }
      }
    }
  };

  function pointsBox(points) {
    var b = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    for (var i = 0; i < points.length; i++) {
      b.x1 = Math.min(b.x1, points[i].x);
      b.y1 = Math.min(b.y1, points[i].y);
      b.x2 = Math.max(b.x2, points[i].x);
      b.y2 = Math.max(b.y2, points[i].y);
    }
    return b;
  }

  /*
   * routeEdges(nodes, edges) -> routes, one per edge in the order given.
   *   nodes: [{ id, x, y, w, h }] - centre and size, after layout.
   *   edges: [{ id, source, target, rank, labelW, labelH }] - labelW/H is
   *          the label's bounding box (0 when there is no label).
   *   route: { id, loop, style: { distance, direction?, sweep? },
   *            points, label, cost } - points sample the drawn line, label
   *          is the label's box (or null), cost 0 means nothing overlaps
   *          (Infinity when the edge had to share a bend or loop slot).
   * Pure and deterministic; see the comment above for the rules.
   */
  function routeEdges(nodes, edges) {
    var nodeGrid = new Grid(128);
    var labelGrid = new Grid(128);
    var lineGrid = new Grid(128);
    var byId = new Map();
    (nodes || []).forEach(function (n) {
      var hw = n.w / 2 + 1;
      var hh = n.h / 2 + 1;
      var node = { id: n.id, x: n.x, y: n.y, hw: hw, hh: hh };
      byId.set(n.id, node);
      nodeGrid.add({ x1: n.x - hw, y1: n.y - hh, x2: n.x + hw, y2: n.y + hh }, { node: node });
    });
    var list = (edges || []).filter(function (e) { return byId.has(e.source) && byId.has(e.target); });
    var pairCurves = new Map(); // "a\u0000b" -> bends used, measured from a to b

    function pairKey(e) {
      return e.source < e.target ? e.source + '\u0000' + e.target : e.target + '\u0000' + e.source;
    }

    // cost(shape, e, isLoop, limit) -> how badly the shape overlaps what is
    // already placed (0 = not at all). Stops counting once the total reaches
    // limit, as the shape cannot win then: the cheap checks against nodes
    // come first.
    function cost(shape, e, isLoop, limit) {
      if (!shape) return Infinity;
      var total = 0;
      var points = shape.points;
      var segs = [];
      var hitNodes = new Set();
      var i;
      // Nodes the line passes behind.
      for (i = 0; i + 1 < points.length; i++) {
        var a = points[i];
        var b = points[i + 1];
        var seg = { a: a, b: b, box: inflate({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) }, LINE_NODE_GAP) };
        segs.push(seg);
        nodeGrid.query(seg.box, function (item) {
          var id = item.node.id;
          if (id === e.source || id === e.target || hitNodes.has(id)) return;
          if (segmentHitsBox(seg.a.x, seg.a.y, seg.b.x, seg.b.y, inflate(item.box, LINE_NODE_GAP))) hitNodes.add(id);
        });
      }
      total += hitNodes.size * COST_NODE;
      if (total >= limit) return total;
      var label = shape.label;
      if (label) {
        nodeGrid.query(inflate(label, LABEL_ARROW_GAP), function (item) {
          var own = item.node.id === e.source || item.node.id === e.target;
          var gap = (own && !isLoop) ? LABEL_ARROW_GAP : LABEL_NODE_GAP;
          if (boxesOverlap(label, inflate(item.box, gap))) total += COST_NODE;
        });
        if (total >= limit) return total;
        labelGrid.query(label, function () { total += COST_LABEL; });
        if (total >= limit) return total;
      }
      // Labels placed before that the line runs under.
      var hitLabels = new Set();
      for (i = 0; i < segs.length; i++) {
        var s2 = segs[i];
        labelGrid.query(s2.box, function (item) {
          if (!hitLabels.has(item) && segmentHitsBox(s2.a.x, s2.a.y, s2.b.x, s2.b.y, item.box)) hitLabels.add(item);
        });
      }
      total += hitLabels.size * COST_LINE_LABEL;
      if (total >= limit || !label) return total;
      // Lines placed before that the label hides.
      var crossed = new Set();
      lineGrid.query(label, function (item) {
        if (!crossed.has(item.edge) && segmentHitsBox(item.a.x, item.a.y, item.b.x, item.b.y, label)) crossed.add(item.edge);
      });
      return total + crossed.size * COST_LABEL_LINE;
    }

    // Tries the shapes in order; the first with no cost wins, otherwise the
    // first with the lowest cost.
    function choose(candidates, e, isLoop) {
      var best = null;
      var bestCost = Infinity;
      for (var i = 0; i < candidates.length; i++) {
        var shape = candidates[i]();
        if (!shape) continue;
        var c = cost(shape, e, isLoop, bestCost);
        if (c < bestCost) {
          best = shape;
          bestCost = c;
          if (c === 0) break;
        }
      }
      return { shape: best, cost: bestCost };
    }

    function place(e, shape) {
      if (shape.label) labelGrid.add(shape.label, { edge: e.id });
      for (var i = 0; i + 1 < shape.points.length; i++) {
        var a = shape.points[i];
        var b = shape.points[i + 1];
        lineGrid.add({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) },
          { edge: e.id, a: a, b: b });
      }
    }

    // How far a label reaches across the straight line from s to t: its
    // size along the direction the line is bent in.
    function labelReach(e, s, t) {
      var dx = t.x - s.x;
      var dy = t.y - s.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len === 0) return 0;
      return Math.abs(dy / len) * (e.labelW || 0) + Math.abs(dx / len) * (e.labelH || 0);
    }

    // Per pair of nodes: the room the labels of all edges between them need
    // across the line, plus one bend step per edge.
    var pairRoom = new Map();
    list.forEach(function (e) {
      if (e.source === e.target) return;
      var key = pairKey(e);
      var room = labelReach(e, byId.get(e.source), byId.get(e.target)) + CURVE_STEP;
      pairRoom.set(key, (pairRoom.get(key) || 0) + room);
    });

    function routeCurve(e) {
      var s = byId.get(e.source);
      var t = byId.get(e.target);
      var key = pairKey(e);
      var flip = e.source < e.target ? 1 : -1; // bends are stored as seen from the first node of the pair
      var used = pairCurves.get(key);
      if (!used) pairCurves.set(key, used = new Set());
      // Bends go up to 288px, or further when the labels between these two
      // nodes need more room side by side: a label moves half as far as the
      // bend, so twice their total size across the line. Never more than
      // CURVE_MAX_STEPS steps, so many edges between two nodes stay quick.
      var steps = Math.min(CURVE_MAX_STEPS,
        Math.max(CURVE_STEPS, Math.ceil((CURVE_STEPS * CURVE_STEP + 2 * pairRoom.get(key)) / CURVE_STEP)));
      var count = 2 * steps + 1;
      var r;
      if (used.size < count) {
        var candidates = [];
        for (var k = 0; k <= steps; k++) {
          [k, -k].forEach(function (step, j) {
            if (k === 0 && j === 1) return;
            var d = step * CURVE_STEP;
            candidates.push(function () {
              if (used.has(d * flip)) return null;
              return curveShape(s, t, e, d);
            });
          });
        }
        r = choose(candidates, e, false);
      }
      if (!r || !r.shape) {
        // Every bend is taken: share one, taking them in turn.
        var i = (used.shared || 0) % count;
        used.shared = (used.shared || 0) + 1;
        var d = (i % 2 === 0 ? i / 2 : -(i + 1) / 2) * CURVE_STEP;
        var shape = curveShape(s, t, e, d) || { points: [], label: null, style: { distance: d } };
        r = { shape: shape, cost: Infinity }; // it overlaps another edge: not scored, which would take time
      }
      used.add(r.shape.style.distance * flip);
      return r;
    }

    // Sides of a node in the order a loop should try them: fewest other
    // edges first, then top, bottom, right, left. Worked out once per node.
    function loopSides(n) {
      if (n.sides) return n.sides;
      var counts = [0, 0, 0, 0];
      list.forEach(function (e) {
        if (e.source === e.target || (e.source !== n.id && e.target !== n.id)) return;
        var o = byId.get(e.source === n.id ? e.target : e.source);
        if (o.y < n.y - n.hh) counts[0]++;
        else if (o.y > n.y + n.hh) counts[1]++;
        else counts[o.x >= n.x ? 2 : 3]++;
      });
      n.sides = LOOP_SIDES.map(function (side, i) { return { side: side, count: counts[i], i: i }; })
        .sort(function (a, b) { return a.count - b.count || a.i - b.i; })
        .map(function (x) { return x.side; });
      return n.sides;
    }

    // Each loop on a node takes its own slot (a side and a size), so no two
    // loops on one node are drawn on top of each other, labelled or not.
    // Each side has LOOP_SIZES usual sizes; beyond them a loop goes just
    // outside everything already on that side (other loops and their
    // labels), so its curve and label stay clear of them. Past
    // LOOP_MAX_OUTER such loops on every side, loops share the usual sizes
    // in turn, so routing stays quick however many loops a node has.
    function routeLoop(e) {
      var n = byId.get(e.source);
      if (!n.slots) {
        n.slots = new Set();
        n.perSide = {};  // loops on each side
        n.outer = {};    // how far out from the centre the next outer loop may start
        n.outerUsed = {}; // outer loops on each side
        n.shared = 0;
      }
      var sides = loopSides(n);
      var candidates = [];
      sides.forEach(function (side) {
        for (var k = 0; k < LOOP_SIZES; k++) {
          (function (slot, reach) {
            candidates.push(function () {
              if (n.slots.has(slot)) return null;
              var shape = loopShape(n, e, side, reach, n.perSide[side.name] || 0);
              if (shape) {
                shape.slot = slot;
                shape.side = side;
              }
              return shape;
            });
          })(side.name + ':' + k, LOOP_MIN + k * LOOP_STEP);
        }
      });
      for (var j = 0; j < LOOP_OUTER_TRIES; j++) {
        sides.forEach(function (side) {
          var tries = j;
          candidates.push(function () {
            if ((n.outerUsed[side.name] || 0) >= LOOP_MAX_OUTER) return null;
            var index = n.perSide[side.name] || 0;
            // Never inside the usual sizes, which may be taken later.
            var far = Math.max(n.outer[side.name] || 0, loopFarEnd(n, side, LOOP_MIN + LOOP_SIZES * LOOP_STEP, index));
            far += tries * LOOP_STEP;
            var shape = loopShape(n, e, side, loopReachFor(n, side, far, index), index);
            if (shape) {
              shape.outer = true;
              shape.side = side;
            }
            return shape;
          });
        });
      }
      var r = choose(candidates, e, true);
      if (!r.shape) {
        // Every slot is taken: share the usual sizes, taking them in turn.
        var side = sides[n.shared % sides.length];
        var k = Math.floor(n.shared / sides.length) % LOOP_SIZES;
        n.shared++;
        var reach = LOOP_MIN + k * LOOP_STEP;
        var shape = loopShape(n, e, side, reach, n.perSide[side.name] || 0) || {
          points: [], label: null,
          style: { distance: (n.hh + reach) / 1.4, direction: side.direction, sweep: -LOOP_SWEEP, marginX: 0, marginY: 0 }
        };
        shape.side = side;
        r = { shape: shape, cost: Infinity }; // it overlaps another loop: not scored, which would take time
      }
      var s = r.shape;
      var name = s.side.name;
      n.perSide[name] = (n.perSide[name] || 0) + 1;
      if (s.slot) n.slots.add(s.slot);
      if (s.outer) n.outerUsed[name] = (n.outerUsed[name] || 0) + 1;
      // The next outer loop on this side starts beyond this one and its label.
      var far = s.style.distance * 1.4 * Math.cos(-s.style.sweep / 2 * Math.PI / 180) + LOOP_STEP;
      if (s.label) {
        var lb = s.label;
        var edge = s.side.ux > 0 ? lb.x2 - n.x : s.side.ux < 0 ? n.x - lb.x1 : s.side.uy > 0 ? lb.y2 - n.y : n.y - lb.y1;
        far = Math.max(far, edge + LOOP_LABEL_GAP);
      }
      if (n.outer[name] === undefined || far > n.outer[name]) n.outer[name] = far;
      delete s.slot;
      delete s.side;
      delete s.outer;
      return r;
    }

    var routes = new Map();
    var order = list.filter(function (e) { return e.rank && e.source !== e.target; })
      .concat(list.filter(function (e) { return e.source === e.target; }))
      .concat(list.filter(function (e) { return !e.rank && e.source !== e.target; }));
    order.forEach(function (e) {
      var isLoop = e.source === e.target;
      var r = isLoop ? routeLoop(e) : routeCurve(e);
      place(e, r.shape);
      routes.set(e.id, {
        id: e.id,
        loop: isLoop,
        style: r.shape.style,
        points: r.shape.points,
        label: r.shape.label,
        cost: r.cost
      });
    });
    return list.map(function (e) { return routes.get(e.id); });
  }

  // routeStyle(route) -> the Cytoscape style for one edge's route. Cytoscape
  // sizes a loop by control-point-step-size, whatever its curve-style.
  function routeStyle(route) {
    var s = route.style;
    if (route.loop) {
      return {
        'curve-style': 'bezier',
        'control-point-step-size': s.distance,
        'loop-direction': s.direction + 'deg',
        'loop-sweep': s.sweep + 'deg',
        'text-margin-x': s.marginX,
        'text-margin-y': s.marginY
      };
    }
    return {
      'curve-style': 'unbundled-bezier',
      'control-point-distances': s.distance,
      'control-point-weights': 0.5
    };
  }

  // ------------------------------------------------------------- messages

  // File names come from the user's computer. Bidirectional control
  // characters are removed before a name goes into a sentence, so the name
  // cannot reorder the words around it.
  var BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

  function cleanFileName(name) {
    return String(name).replace(BIDI_CONTROLS, '');
  }

  // isJsonFileName(name) -> true if name ends in ".json", ignoring case.
  function isJsonFileName(name) {
    return typeof name === 'string' && /\.json$/i.test(name);
  }

  var UNCHANGED = ' The current graph has not changed.';

  // lost is true when the previous graph could not be drawn again either,
  // so the message must not say it is unchanged.
  function drawFailedMessage(fileName, lost) {
    return couldNotOpen(fileName) + ' Something went wrong while drawing the graph.' + (lost ? '' : UNCHANGED);
  }

  // When something fails after the file is already open.
  function shownFailedMessage(fileName) {
    return 'Opened ' + cleanFileName(fileName) + ', but something went wrong while showing it.';
  }

  // When the graph can't be drawn after an edit, undo or redo, which is
  // then not made. lost as for drawFailedMessage.
  function changeFailedMessage(lost) {
    return 'Couldn\'t make that change. Something went wrong while drawing the graph.' + (lost ? '' : UNCHANGED);
  }

  function couldNotOpen(fileName) {
    return 'Couldn\'t open ' + cleanFileName(fileName) + '.';
  }

  function openingMessage(fileName) {
    return 'Opening ' + cleanFileName(fileName) + ELLIPSIS;
  }

  // The model's reason for refusing a file, wrapped in a sentence.
  function refusedMessage(fileName, error) {
    var reason = (error && typeof error.message === 'string') ? error.message : 'It is not an ontology file.';
    return couldNotOpen(fileName) + ' ' + reason + UNCHANGED;
  }

  function notJsonMessage(fileName) {
    return couldNotOpen(fileName) + ' Only .json files can be opened. Choose a file whose name ends in .json.' + UNCHANGED;
  }

  // Sizes in MB (1 MB = 1,048,576 bytes), rounded up to one decimal place
  // below 100 MB so a file just over the limit never reads as "10 MB".
  function formatMegabytes(bytes) {
    var mb = bytes / (1024 * 1024);
    var shown = mb >= 100 ? Math.round(mb) : Math.ceil(mb * 10) / 10;
    return megabyteFormat.format(shown) + ' MB';
  }

  function tooBigMessage(fileName, bytes) {
    return couldNotOpen(fileName) + ' It is ' + formatMegabytes(bytes) +
      ', and files up to 10 MB can be opened.' + UNCHANGED;
  }

  function readFailedMessage(fileName) {
    return couldNotOpen(fileName) + ' The browser could not read it. Check that the file still exists' +
      ' and is not a folder, then try again.' + UNCHANGED;
  }

  // When checking the file's contents fails unexpectedly.
  function checkFailedMessage(fileName) {
    return couldNotOpen(fileName) + ' Something went wrong while reading it.' + UNCHANGED;
  }

  function severalFilesMessage(count) {
    return 'Couldn\'t open the files: ' + numberFormat.format(count) +
      ' were dropped. Drop one .json file at a time.';
  }

  function folderMessage(folderName) {
    return 'Couldn\'t open "' + cleanFileName(folderName) + '": it is a folder. Drop a single .json file instead.';
  }

  function missingTargetsSentence(missingCount) {
    if (!(missingCount > 0)) return '';
    return missingCount === 1
      ? '1 connection goes to a node that is not in the file, so it is not drawn. Fix it in "' +
        PROBLEMS_TITLE + '" before downloading.'
      : numberFormat.format(missingCount) + ' connections go to nodes that are not in the file, so they are not' +
        ' drawn. Fix them in "' + PROBLEMS_TITLE + '" before downloading.';
  }

  // openedMessage(fileName, doc, missingCount, changed, layout) ->
  // "Opened animals.json: 4 nodes, 4 connections." plus, when it opened in
  // Network, why (networkOpenedSentence), then a sentence about
  // connections to missing nodes, then one about the changes notice.
  function openedMessage(fileName, doc, missingCount, changed, layout) {
    var text = 'Opened ' + cleanFileName(fileName) + ': ' + statusText(doc) + '.';
    var network = layout === LAYOUT_NETWORK ? networkOpenedSentence(doc) : '';
    if (network) text += ' ' + network;
    var missing = missingTargetsSentence(missingCount);
    if (missing) text += ' ' + missing;
    if (changed) text += ' The tool made changes while opening it; they are listed below.';
    return text;
  }

  // noticeContent(fileName, warnings) -> { heading, items, footer } for the
  // changes notice; items are the model's warning messages in its order.
  function noticeContent(fileName, warnings) {
    return {
      heading: 'Changes made while opening ' + cleanFileName(fileName),
      items: (Array.isArray(warnings) ? warnings : []).map(function (w) {
        return (w && typeof w.message === 'string') ? w.message : '';
      }),
      footer: 'The file on your computer has not been changed.'
    };
  }

  // ------------------------------------------------- file name and saving

  var FILE_NAME_MAX = 200; // characters (code points), including ".json"
  var FORBIDDEN_SHOWN = '\\/:*?"<>|';
  // Control characters, DEL and bidirectional controls: never allowed, and
  // not listed in the message as they cannot be seen.
  var FORBIDDEN_HIDDEN = /^[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]$/;

  // canKeep(committedName) -> true if Escape can usefully put back the name
  // in use: it would pass the checks itself. An uploaded file can bring a
  // name that can't be used (such as "a:b.json" from Linux or macOS); then
  // the messages ask for a usable name instead. The raw name is checked, so
  // a name with bidirectional controls is not offered either.
  function canKeep(committedName) {
    return typeof committedName === 'string' && checkName(committedName).ok;
  }

  /*
   * checkFileName(text, committedName) ->
   *     { ok: true, name, added }
   *   | { ok: false, error: { code, message, reason } }
   * Checks a file name typed in the toolbar. text is trimmed first. A name
   * not ending in ".json" (any case) gets ".json" added (added: true). The
   * rules, in order: not empty ('empty'); none of \ / : * ? " < > |, control
   * characters or bidirectional controls ('bad-characters'); at most 200
   * characters, counted as code points, after adding ".json" ('too-long');
   * some text before ".json" ('no-text'). Never fixes a name. message is the
   * whole message for the message line; reason is its first sentence, for
   * the Download refusal. committedName (the name in use) is named as what
   * Escape keeps, unless it can't be used itself (canKeep); then the
   * message ends "Type a usable name." instead. Never throws.
   */
  function checkFileName(text, committedName) {
    var r = checkName(text);
    if (r.ok) return r;
    var message = canKeep(committedName)
      ? r.reason + ' ' + r.advice + ', or press Escape to keep ' + cleanFileName(committedName) + '.'
      : r.reason + ' Type a usable name.';
    return { ok: false, error: { code: r.code, message: message, reason: r.reason } };
  }

  // checkName(text) -> { ok: true, name, added } | { ok: false, code,
  // reason, advice }: checkFileName's rules, without the messages.
  function checkName(text) {
    var name = (typeof text === 'string' ? text : '').trim();
    function refuse(code, reason, advice) {
      return { ok: false, code: code, reason: reason, advice: advice };
    }
    if (name === '') return refuse('empty', 'The file name is empty.', 'Type a name');
    var shown = [];
    var hidden = false;
    var chars = Array.from(name);
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (FORBIDDEN_SHOWN.indexOf(ch) !== -1) {
        if (shown.indexOf(ch) === -1) shown.push(ch);
      } else if (FORBIDDEN_HIDDEN.test(ch)) {
        hidden = true;
      }
    }
    if (shown.length > 0 || hidden) {
      // A list of characters ends without a full stop, so the stop is not
      // read as one of them.
      var reason = shown.length === 0
        ? 'File names can\'t contain invisible control characters.'
        : 'File names can\'t contain these characters: ' + shown.join(' ') +
          (hidden ? ', or invisible control characters.' : '');
      return refuse('bad-characters', reason, 'Remove them');
    }
    var added = !isJsonFileName(name);
    if (added) name += '.json';
    var length = Array.from(name).length;
    if (length > FILE_NAME_MAX) {
      return refuse('too-long', 'The file name is ' + numberFormat.format(length) +
        ' characters long, and the limit is ' + numberFormat.format(FILE_NAME_MAX) + '.', 'Shorten it');
    }
    if (name.slice(0, -5).trim() === '') {
      return refuse('no-text', 'The file name needs some text before .json.', 'Type a name');
    }
    return { ok: true, name: name, added: added };
  }

  // fileNameBoxSize(text) -> the file name box's size attribute: the text's
  // length plus 2, at least 14 and at most 36.
  function fileNameBoxSize(text) {
    var length = typeof text === 'string' ? text.length : 0;
    return Math.min(36, Math.max(14, length + 2));
  }

  // copyName(fileName) -> the name a browser may give a second download of
  // the same name: "animals.json" -> "animals (1).json", "Big.JSON" ->
  // "Big (1).JSON".
  function copyName(fileName) {
    var name = String(fileName);
    if (!isJsonFileName(name)) return name + ' (1)';
    return name.slice(0, -5) + ' (1)' + name.slice(-5);
  }

  /*
   * isSaveShortcut(e) -> true for Ctrl+S or Cmd+S (any case) with no Shift
   * or Alt (so AltGr, which reports Ctrl+Alt on Windows, is excluded, and
   * Ctrl+Shift+S is left to the browser). On a keyboard whose S key types
   * a letter that is not Latin (such as Cyrillic), the key's position
   * (code "KeyS") is used (see isLetterKey). Never while an input method is
   * composing text. Never throws.
   */
  function isSaveShortcut(e) {
    try {
      if (!e || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
      // While composing, the key is the input method's; the browser's own
      // save dialog may then open. Accepted.
      if (e.isComposing || e.keyCode === 229) return false;
      return isLetterKey(e, 's');
    } catch (err) {
      return false;
    }
  }

  /*
   * isLetterKey(e, letter) -> true when the key types letter (a to z, any
   * case), or types one letter that is not in the Latin script (such as
   * Cyrillic "ы" or Greek "ζ") and is in letter's position (code "KeyS" for
   * "s"). So a key in the S or Z position that types another Latin letter
   * (Dvorak "o", Turkish "ş", an accented "é") or punctuation does not count.
   */
  function isLetterKey(e, letter) {
    var key = typeof e.key === 'string' ? e.key : '';
    if (key.toLowerCase() === letter) return true;
    return /^\p{L}$/u.test(key) && !/\p{Script=Latin}/u.test(key) && e.code === 'Key' + letter.toUpperCase();
  }

  // isMacPlatform(platform) -> true on a Mac, iPhone or iPad, where the
  // shortcut is Cmd+S. Ignores case: navigator.platform gives "MacIntel",
  // navigator.userAgentData.platform gives "macOS".
  function isMacPlatform(platform) {
    return typeof platform === 'string' && /Mac|iPhone|iPad/i.test(platform);
  }

  // The Download button's tooltip.
  function downloadTitle(platform) {
    return 'Save a copy of this ontology to your computer (' + (isMacPlatform(platform) ? 'Cmd' : 'Ctrl') + '+S)';
  }

  function downloadedMessage(fileName, doc) {
    return 'Downloaded ' + cleanFileName(fileName) + ': ' + statusText(doc) + '. If your downloads folder' +
      ' already has a file with that name, your browser may save this one as ' + cleanFileName(copyName(fileName)) + '.';
  }

  function missingTargetsDownloadMessage(fileName, count) {
    var start = 'Couldn\'t download ' + cleanFileName(fileName) + ': ';
    if (count === 1) {
      return start + '1 connection goes to a node that is not in the file. Create that node or remove the' +
        ' connection in "' + PROBLEMS_TITLE + '".';
    }
    return start + numberFormat.format(count) + ' connections go to nodes that are not in the file. Create those' +
      ' nodes or remove those connections in "' + PROBLEMS_TITLE + '".';
  }

  // Download refused because the name in the box can't be used. error is
  // checkFileName's error. Escape is only offered if the name in use could
  // be downloaded (canKeep).
  function badNameDownloadMessage(error, committedName) {
    if (!canKeep(committedName)) {
      return 'Couldn\'t download. ' + error.reason + ' Type a usable name in the file name box.';
    }
    return 'Couldn\'t download. ' + error.reason + ' Fix the file name, or press Escape in it to keep ' +
      cleanFileName(committedName) + '.';
  }

  function downloadFailedMessage(fileName) {
    return 'Couldn\'t download ' + cleanFileName(fileName) + '. The browser could not start the download. Try again.';
  }

  function writeFailedMessage(fileName) {
    return 'Couldn\'t download ' + cleanFileName(fileName) + '. Something went wrong while writing the file.';
  }

  function jsonAddedMessage(fileName) {
    return 'File name set to ' + cleanFileName(fileName) + '. Saved files always end in .json so they can be uploaded again.';
  }

  // graphLabel(fileName, doc, layout, rankLabel) -> the graph's accessible
  // name: 'Graph of animals.json, arranged as a hierarchy ranked by "is a":
  // 4 nodes, 4 connections.' or 'Graph of plants.json, arranged as a
  // network: 12 nodes, 15 connections.' layout defaults to Hierarchy and
  // rankLabel to "is a".
  // With selected (a node's name), ' Selected: Dog.' is added (the name
  // cut at 40 characters).
  function graphLabel(fileName, doc, layout, rankLabel, selected) {
    var count = (doc && Array.isArray(doc.nodes)) ? doc.nodes.length : 0;
    if (count === 0) return 'Graph of ' + cleanFileName(fileName) + ': no nodes yet.';
    var how = layout === LAYOUT_NETWORK
      ? 'a network'
      : 'a hierarchy ranked by ' + quoteName(typeof rankLabel === 'string' ? rankLabel : DEFAULT_RANK_LABEL);
    var text = 'Graph of ' + cleanFileName(fileName) + ', arranged as ' + how + ': ' + statusText(doc) + '.';
    if (typeof selected === 'string') text += ' Selected: ' + shortText(selected, HEADING_NAME_MAX) + '.';
    return text;
  }

  // ------------------------------------- connections to missing nodes

  // statusLineText(doc, missingCount) -> "4 nodes, 5 connections (1 to a
  // missing node)"; just statusText(doc) when nothing is missing.
  function statusLineText(doc, missingCount) {
    var text = statusText(doc);
    if (!(missingCount > 0)) return text;
    return text + ' (' + numberFormat.format(missingCount) + (missingCount === 1 ? ' to a missing node)' : ' to missing nodes)');
  }

  /*
   * groupMissingTargets(missing) -> [{ to, canCreate, rows: [{ from, label }] }]
   * missing is Model.findMissingTargets's list. One group per missing name
   * (exact `to`, so "Cat" and "cat" are separate groups), in first-seen
   * order; rows in file order. Never throws.
   */
  function groupMissingTargets(missing) {
    var groups = [];
    var byName = new Map();
    (Array.isArray(missing) ? missing : []).forEach(function (m) {
      if (!m || typeof m.to !== 'string') return;
      var g = byName.get(m.to);
      if (!g) {
        g = { to: m.to, canCreate: m.canCreate === true, rows: [] };
        byName.set(m.to, g);
        groups.push(g);
      }
      g.rows.push({ from: m.nodeName, label: typeof m.label === 'string' ? m.label : '' });
    });
    return groups;
  }

  /*
   * displayText(s) -> text from the file as shown in the problems list and
   * its buttons' labels: bidirectional controls removed, other control
   * characters (except line feed) and DEL shown as U+FFFD, cut to 100
   * characters (grapheme clusters) with "…" added when longer.
   */
  var DISPLAY_MAX = 100;
  var SHOWN_AS_REPLACEMENT = /[\u0000-\u0009\u000B-\u001F\u007F]/g;

  function displayText(s) {
    return cutGraphemes(String(s).replace(BIDI_CONTROLS, '').replace(SHOWN_AS_REPLACEMENT, '\uFFFD'), DISPLAY_MAX);
  }

  // cutGraphemes(text, max) -> text cut to max characters (grapheme
  // clusters) with "…" added when longer.
  function cutGraphemes(text, max) {
    if (text.length <= max) return text;
    var it = graphemes(text);
    var kept = '';
    for (var g = 0, r = it.next(); !r.done; g++, r = it.next()) {
      if (g === max) return kept + ELLIPSIS;
      kept += r.value;
    }
    return kept;
  }

  // quoteName(s) -> a name for the message line: bidirectional controls
  // removed, cut to 40 characters (grapheme clusters) with "…", in double
  // quotes.
  var QUOTE_MAX = 40;

  function quoteName(s) {
    return '"' + cutGraphemes(String(s).replace(BIDI_CONTROLS, ''), QUOTE_MAX) + '"';
  }

  /*
   * Text with names in it is built as a list of parts: strings, and
   * { name } for text from the file (shown with displayText, each in its
   * own <bdi> on the page). partsText(parts) joins them as plain text.
   */
  function partsText(parts) {
    return parts.map(function (p) { return typeof p === 'string' ? p : displayText(p.name); }).join('');
  }

  // groupTitleParts(to) -> 'No node called "Cat"'
  function groupTitleParts(to) {
    return ['No node called "', { name: to }, '"'];
  }

  // groupCountText(count) -> "2 connections go to it." ('' for 1).
  function groupCountText(count) {
    return count > 1 ? numberFormat.format(count) + ' connections go to it.' : '';
  }

  // rowParts(row) -> 'From "Dog", labelled "chases"' or 'From "Dog", no label'
  function rowParts(row) {
    var parts = ['From "', { name: row.from }, '"'];
    if (row.label === '') return parts.concat([', no label']);
    return parts.concat([', labelled "', { name: row.label }, '"']);
  }

  function createLabel(to) {
    return 'Create node "' + displayText(to) + '"';
  }

  function removeLabel(row, to) {
    return 'Remove connection ' + partsText(rowParts(row)).replace(/^From/, 'from') + ', to "' + displayText(to) + '"';
  }

  /*
   * cannotCreateParts(error) -> parts saying why no node can be created
   * for a missing name. error is the error from a trial
   * Model.createMissingTarget call: { code: 'cannot-create', reason:
   * 'blank' | 'duplicate' | 'unencodable', name, otherName? }. When the
   * two names in a clash look the same (they differ only in invisible
   * characters or in how accents are encoded), the sentence says so.
   */
  function cannotCreateParts(error) {
    var e = error || {};
    var end = ' Remove the connection.';
    if (e.code === 'cannot-create') {
      if (e.reason === 'blank') return ['The name is blank, so no node can be created for it.' + end];
      if (e.reason === 'duplicate' && typeof e.name === 'string' && typeof e.otherName === 'string') {
        var ending = looksTheSame(e.name, e.otherName)
          ? '" that differs only in invisible characters or accent encoding.'
          : '".';
        return ['A node can\'t be called "', { name: e.name }, '" because there is already a node called "',
          { name: e.otherName }, ending + end];
      }
      if (e.reason === 'unencodable') return ['The name contains a broken character, so no node can be created.' + end];
    }
    return ['No node can be created with this name.' + end];
  }

  // looksTheSame(a, b) -> true when a and b are the same once invisible
  // formatting characters are removed and accents are encoded the same way
  // (NFC).
  var INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

  function looksTheSame(a, b) {
    return a.replace(INVISIBLE, '').normalize('NFC') === b.replace(INVISIBLE, '').normalize('NFC');
  }

  var PROBLEMS_TITLE = 'Connections to missing nodes';
  var PROBLEMS_INTRO = 'The file can\'t be downloaded until each one is fixed. Create the missing node, or remove the connection.';

  // problemsHeading(count) -> "Connections to missing nodes (3)"
  function problemsHeading(count) {
    return PROBLEMS_TITLE + ' (' + numberFormat.format(count) + ')';
  }

  // downloadNote(count) -> the Download button's description while
  // connections go to missing nodes.
  function downloadNote(count) {
    return count === 1
      ? '1 connection to a missing node must be fixed first.'
      : numberFormat.format(count) + ' connections to missing nodes must be fixed first.';
  }

  // remainingSentence(count) -> the sentence that ends a message after a
  // fix, saying how many connections to missing nodes are left.
  function remainingSentence(count) {
    if (!(count > 0)) return 'Every connection now goes to a node in the file, so you can download it.';
    return count === 1
      ? '1 connection still goes to a missing node.'
      : numberFormat.format(count) + ' connections still go to missing nodes.';
  }

  /*
   * createdMessage(name, settled, remaining, blocked, mod) -> the message
   * after "Create node". settled: connections that now go to the new node;
   * remaining: connections to missing nodes left; blocked: missing names
   * that could be created before and now clash with the new node; mod:
   * "Ctrl" or "Cmd".
   */
  function createdMessage(name, settled, remaining, blocked, mod) {
    var text = 'Created node ' + quoteName(name) + '. ' + (settled === 1
      ? '1 connection now goes to it.'
      : numberFormat.format(settled) + ' connections now go to it.');
    return text + blockedSentence(blocked, name) + ' ' + remainingSentence(remaining) + ' ' + mod + '+Z undoes this.';
  }

  // removedMessage(from, to, remaining, mod) -> the message after "Remove
  // connection".
  function removedMessage(from, to, remaining, mod) {
    return 'Removed the connection from ' + quoteName(from) + ' to ' + quoteName(to) + '. ' +
      remainingSentence(remaining) + ' ' + mod + '+Z undoes this.';
  }

  // connectionCount(n) -> "1 connection", "3 connections"
  function connectionCount(n) {
    return n === 1 ? '1 connection' : numberFormat.format(n) + ' connections';
  }

  /*
   * deletedMessage(name, removed, before, after, mod) -> the message after
   * deleting a node. removed: connections that went with it; before and
   * after: connections to missing nodes, said only when the count changed.
   */
  function deletedMessage(name, removed, before, after, mod) {
    var text = 'Deleted node ' + quoteName(name) + (removed > 0
      ? ' and ' + connectionCount(removed) + ' to or from it.'
      : '. It had no connections.');
    if (after !== before) text += ' ' + remainingSentence(after);
    return text + ' ' + mod + '+Z undoes this.';
  }

  /*
   * undoMessage(kind, step, before, after) -> the message after undo or
   * redo. kind: 'undo' | 'redo'; step: the { edit, info } from Model.undo
   * or Model.redo (null when there was nothing to do); before and after:
   * connections to missing nodes before and after. Task 14 adds adding,
   * renaming and describing a node; Task 15 deleting one.
   */
  function undoMessage(kind, step, before, after) {
    var redo = kind === 'redo';
    if (!step) return redo ? 'Nothing to redo.' : 'Nothing to undo.';
    var verb = redo ? 'Redid ' : 'Undid ';
    var info = step.info || {};
    var text;
    if (step.edit === 'createMissingTarget' && typeof info.name === 'string') {
      text = verb + 'creating node ' + quoteName(info.name) + '.';
    } else if (step.edit === 'deleteConnection' && info.connection && typeof info.connection.from === 'string') {
      text = verb + 'removing the connection from ' + quoteName(info.connection.from) + ' to ' +
        quoteName(info.connection.to) + '.';
    } else if (step.edit === 'addNode' && typeof info.name === 'string') {
      text = verb + 'adding node ' + quoteName(info.name) + '.';
    } else if (step.edit === 'renameNode' && typeof info.oldName === 'string' && typeof info.name === 'string') {
      text = verb + 'renaming ' + quoteName(info.oldName) + ' to ' + quoteName(info.name) + '.';
    } else if (step.edit === 'setDescription' && typeof info.name === 'string') {
      text = verb + 'the change to the description of ' + quoteName(info.name) + '.';
    } else if (step.edit === 'deleteNode' && typeof info.name === 'string') {
      text = verb + 'deleting node ' + quoteName(info.name) + (info.removed > 0 ? ' and ' + connectionCount(info.removed) : '') + '.';
    } else if (step.edit === 'addConnection' && info.connection) {
      text = verb + (typeof info.created === 'string'
        ? 'adding node ' + quoteName(info.created) + ' and the connection from ' + quoteName(info.connection.from) + ' to it.'
        : 'adding the connection from ' + quoteName(info.connection.from) + ' to ' + quoteName(info.connection.to) + '.');
    } else if (step.edit === 'setConnectionLabel' && info.previous) {
      text = verb + 'the label change on the connection from ' + quoteName(info.previous.from) + ' to ' + quoteName(info.previous.to) + '.';
    } else if (step.edit === 'reverseConnection' && info.previous) {
      text = verb + 'reversing the connection between ' + quoteName(info.previous.from) + ' and ' + quoteName(info.previous.to) + '.';
    } else if (step.edit === 'setConnectionTarget' && info.previous) {
      text = verb + 'changing where the connection from ' + quoteName(info.previous.from) + ' goes' +
        (typeof info.created === 'string' ? ', and adding node ' + quoteName(info.created) : '') + '.';
    } else {
      text = verb + 'the last change.';
    }
    if (after > 0 && !(before > 0)) {
      text += ' ' + (after === 1
        ? '1 connection goes to a missing node again, so the file can\'t be downloaded until it is fixed.'
        : numberFormat.format(after) + ' connections go to missing nodes again, so the file can\'t be downloaded' +
          ' until they are fixed.');
    } else if (after > 0 || before > 0) {
      text += ' ' + remainingSentence(after);
    }
    return text;
  }

  /*
   * isTextEntry(target, withSelect) -> true when a key pressed on target
   * goes into typed text: a TEXTAREA, editable content, or an INPUT that
   * takes text (not a radio button, checkbox, button, file picker, range
   * or colour picker, which ignore typed letters). With withSelect, a
   * SELECT counts too (typed keys pick its options). Never throws.
   */
  var NON_TEXT_INPUT = /^(radio|checkbox|button|submit|reset|image|file|range|color)$/i;

  function isTextEntry(target, withSelect) {
    try {
      var t = target;
      if (!t) return false;
      if (t.isContentEditable === true || t.tagName === 'TEXTAREA') return true;
      if (t.tagName === 'SELECT') return !!withSelect;
      if (t.tagName !== 'INPUT') return false;
      var type = typeof t.type === 'string' ? t.type : '';
      return !NON_TEXT_INPUT.test(type);
    } catch (err) {
      return true;
    }
  }

  /*
   * undoShortcut(e) -> 'undo' for Ctrl+Z or Cmd+Z, 'redo' for
   * Ctrl+Shift+Z or Cmd+Shift+Z, else null. Never with Alt (AltGr reports
   * Ctrl+Alt on Windows), while an input method is composing, or when the
   * key goes to a text field (see isTextEntry; a SELECT doesn't count),
   * which keeps its own text undo. On a keyboard whose Z key types a letter that
   * is not Latin, the key's position (code "KeyZ") is used (see
   * isLetterKey). Never throws.
   */
  function undoShortcut(e) {
    try {
      if (!e || isTextEntry(e.target, false)) return null;
      return undoKeyKind(e);
    } catch (err) {
      return null;
    }
  }

  /*
   * undoKeyKind(e) -> undoShortcut without the text field rule: 'undo',
   * 'redo' or null wherever the key goes. Task 14's Name and Description
   * boxes use it for their smart undo (see onKeyDown). Never throws.
   */
  function undoKeyKind(e) {
    try {
      if (!e || !(e.ctrlKey || e.metaKey) || e.altKey) return null;
      if (e.isComposing || e.keyCode === 229) return null;
      if (!isLetterKey(e, 'z')) return null;
      return e.shiftKey ? 'redo' : 'undo';
    } catch (err) {
      return null;
    }
  }

  // ------------------------------------------------- editing nodes (Task 14)

  /*
   * carryName(name, step, kind) -> the name a node has after the step:
   * an edit or redo of a rename maps its oldName to its new name, an undo
   * maps the new name back to oldName; any other name, and any other step,
   * is given back unchanged. Used for the selection, keyboard focus, the
   * drawn positions (and, later, pins and the panel's connection editing).
   */
  function carryName(name, step, kind) {
    if (typeof name !== 'string' || !step || step.edit !== 'renameNode') return name;
    var info = step.info || {};
    if (info.changed === false || typeof info.oldName !== 'string' || typeof info.name !== 'string') return name;
    if (kind === 'undo') return name === info.name ? info.oldName : name;
    return name === info.oldName ? info.name : name;
  }

  /*
   * startPositions(elements, known, at, centre) -> Map of node id -> { x, y }:
   * where each node of elements (docToElements) starts before the graph
   * adjusts after an edit. known: Map of name -> { x, y }, the positions
   * drawn before (already carried through a rename). A node not in known
   * starts at `at` when given (where the user double-clicked), else at the
   * average of its neighbours that have known positions, else at centre;
   * each such node after the first is moved a little further (a fixed
   * spiral by its index), so new nodes never start on top of each other.
   * Pure and deterministic.
   */
  var START_SPREAD = 24;

  function startPositions(elements, known, at, centre) {
    var out = new Map();
    var nodes = (elements && Array.isArray(elements.nodes)) ? elements.nodes : [];
    var edges = (elements && Array.isArray(elements.edges)) ? elements.edges : [];
    var k = known instanceof Map ? known : new Map();
    var c = (centre && isFinite(centre.x) && isFinite(centre.y)) ? centre : { x: 0, y: 0 };
    var byId = new Map();
    nodes.forEach(function (n) {
      var p = k.get(n.data.name);
      if (p && isFinite(p.x) && isFinite(p.y)) byId.set(n.data.id, { x: p.x, y: p.y });
    });
    var neighbours = new Map(); // id of a new node -> [{ x, y }] of known neighbours
    edges.forEach(function (e) {
      var d = e && e.data;
      if (!d || d.source === d.target) return;
      [[d.source, d.target], [d.target, d.source]].forEach(function (pair) {
        if (byId.has(pair[0]) || !byId.has(pair[1])) return;
        if (!neighbours.has(pair[0])) neighbours.set(pair[0], []);
        neighbours.get(pair[0]).push(byId.get(pair[1]));
      });
    });
    var added = 0;
    nodes.forEach(function (n) {
      var id = n.data.id;
      if (byId.has(id)) {
        out.set(id, byId.get(id));
        return;
      }
      var base;
      if (at && isFinite(at.x) && isFinite(at.y)) {
        base = at;
      } else if (neighbours.has(id)) {
        var list = neighbours.get(id);
        var sx = 0;
        var sy = 0;
        list.forEach(function (p) { sx += p.x; sy += p.y; });
        base = { x: sx / list.length, y: sy / list.length };
      } else {
        base = c;
      }
      var r = START_SPREAD * Math.sqrt(added);
      var a = added * 2.399963; // the golden angle, in radians
      out.set(id, { x: base.x + r * Math.cos(a), y: base.y + r * Math.sin(a) });
      added++;
    });
    return out;
  }

  // easeInOut(t) -> eased progress (cubic, slow at both ends), t in 0..1.
  function easeInOut(t) {
    var x = typeof t === 'number' && isFinite(t) ? Math.min(1, Math.max(0, t)) : 1;
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  /*
   * tweenView(from, to, t) -> { zoom, pan } part way (t in 0..1) between
   * two views. Zoom and pan go in a straight line, so every point of the
   * graph moves in a straight line on screen from where it was to where
   * it ends up.
   */
  function tweenView(from, to, t) {
    var x = Math.min(1, Math.max(0, t));
    function mix(a, b) { return a + (b - a) * x; }
    return {
      zoom: mix(from.zoom, to.zoom),
      pan: { x: mix(from.pan.x, to.pan.x), y: mix(from.pan.y, to.pan.y) }
    };
  }

  // inputText(s) -> what a one-line text box shows for s: browsers drop
  // line breaks from an <input>'s value.
  function inputText(s) {
    return String(s).replace(/[\r\n]/g, '');
  }

  /*
   * fieldError(error, ownName) -> { code, otherName, message }: the model's
   * name error (checkNodeName) as the panel shows it beside the Name box.
   * code: 'blank', 'duplicate', 'unencodable' or 'other'. ownName is the
   * node being renamed, or null for a new node; it decides the second
   * sentence.
   */
  function fieldError(error, ownName) {
    var e = error || {};
    var code = e.code === 'blank-name' ? 'blank'
      : e.code === 'duplicate-name' ? 'duplicate'
      : e.code === 'unencodable-name' ? 'unencodable' : 'other';
    var first;
    if (code === 'blank') first = 'Type a name. It can\'t be blank or only spaces.';
    else if (code === 'duplicate') first = 'There is already a node called ' + quoteName(e.otherName) + '. Names must differ by more than capital letters or spaces.';
    else if (code === 'unencodable') first = 'This name contains a broken character, so it can\'t be saved. Retype the name.';
    else first = typeof e.message === 'string' ? e.message : 'This name can\'t be used.';
    var second = typeof ownName === 'string'
      ? 'Until this is fixed, the node keeps the name ' + quoteName(ownName) + '. Escape puts it back.'
      : 'The node isn\'t added until the name is fixed. Escape cancels.';
    return { code: code, otherName: code === 'duplicate' ? e.otherName : null, message: first + ' ' + second };
  }

  /*
   * nameFieldError(doc, text, ownName) -> null when text can be used as
   * the name (of the node ownName, or of a new node when ownName is null),
   * else fieldError's { code, otherName, message }. Checks as the model
   * does: the text is trimmed; a node may keep its own name or change only
   * its case or spacing.
   */
  function nameFieldError(doc, text, ownName) {
    var own = typeof ownName === 'string' ? ownName : null;
    var typed = typeof text === 'string' ? text : '';
    var trimmed = typed.trim();
    if (own !== null && (typed === own || trimmed === own)) return null;
    var error = own === null ? Model.checkNodeName(doc, trimmed) : Model.checkNodeName(doc, trimmed, own);
    return error ? fieldError(error, own) : null;
  }

  /*
   * addedMessage(name, settled, remaining, blocked, mod) -> the message after
   * adding a node: 'Added node "Cat". Ctrl+Z undoes this.' When the new
   * node settles connections to a missing node, or makes other missing
   * names impossible to create (blocked, as for createdMessage), it says
   * so and how many connections to missing nodes are left.
   */
  function addedMessage(name, settled, remaining, blocked, mod) {
    var text = 'Added node ' + quoteName(name) + '.';
    var blockedText = blockedSentence(blocked, name);
    if (settled > 0) {
      text += ' ' + (settled === 1
        ? '1 connection that went to a missing node now goes to it.'
        : numberFormat.format(settled) + ' connections that went to a missing node now go to it.');
    }
    text += blockedText;
    if (settled > 0 || blockedText !== '') text += ' ' + remainingSentence(remaining);
    return text + ' ' + mod + '+Z undoes this.';
  }

  /*
   * renamedMessage(info, before, after, mod) -> the message after a rename.
   * info: renameNode's { oldName, name, updated, settled, merged }; before
   * and after: connections to missing nodes before and after (the
   * remaining sentence only when there were or are any).
   */
  function renamedMessage(info, before, after, mod) {
    var i = info || {};
    var parts = ['Renamed ' + quoteName(i.oldName) + ' to ' + quoteName(i.name) + '.'];
    if (i.updated > 0) {
      parts.push(i.updated === 1 ? '1 connection to it was updated.'
        : numberFormat.format(i.updated) + ' connections to it were updated.');
    }
    if (i.settled > 0) {
      parts.push((i.settled === 1 ? '1 connection that went to a missing node called '
        : numberFormat.format(i.settled) + ' connections that went to a missing node called ') +
        quoteName(i.name) + (i.settled === 1 ? ' now goes to it.' : ' now go to it.'));
    }
    if (i.merged > 0) {
      parts.push(i.merged === 1 ? '1 connection became an exact repeat of another and was removed.'
        : numberFormat.format(i.merged) + ' connections became exact repeats of others and were removed.');
    }
    if (before > 0 || after > 0) parts.push(remainingSentence(after));
    parts.push(mod + '+Z undoes this.');
    return parts.join(' ');
  }

  // describedMessage(name, description, mod) -> the message after the
  // description changed (to description).
  function describedMessage(name, description, mod) {
    return (description === '' ? 'Removed the description of ' : 'Changed the description of ') +
      quoteName(name) + '. ' + mod + '+Z undoes this.';
  }

  // pendingDroppedMessage(error) -> the message when a new node's form is
  // left with a name that can't be used (fieldError's error); null for a
  // blank name (nothing was typed worth mentioning).
  function pendingDroppedMessage(error) {
    var e = error || {};
    if (e.code === 'blank') return null;
    if (e.code === 'duplicate') return 'No node was added: there is already a node called ' + quoteName(e.otherName) + '.';
    if (e.code === 'unencodable') return 'No node was added, because the name has a broken character.';
    return 'No node was added, because the name can\'t be used.';
  }

  // renameDroppedMessage(oldName, error) -> the message when the panel
  // moves on while the Name box holds a name that can't be used: the typed
  // text is dropped.
  function renameDroppedMessage(oldName, error) {
    var e = error || {};
    var start = 'The name of ' + quoteName(oldName) + ' wasn\'t changed';
    if (e.code === 'duplicate') return start + ': there is already a node called ' + quoteName(e.otherName) + '.';
    if (e.code === 'blank') return start + ', because the box was left empty.';
    if (e.code === 'unencodable') return start + ', because the new name has a broken character.';
    return start + ', because the new name can\'t be used.';
  }

  // The message when Download waits for the Name box.
  function nameFirstMessage(ownName) {
    return typeof ownName === 'string'
      ? 'Fix the node\'s name first, or press Escape in the Name box to put back ' + quoteName(ownName) + '.'
      : 'Fix the new node\'s name first, or press Escape to cancel adding it.';
  }

  // ------------------------------------------- editing connections (Task 17)

  /*
   * carryConnection(ref, step, kind) -> the { from, to, label } ref the
   * panel holds after the step (null when its connection went): a rename
   * maps both ends (carryName); a label, target or direction change maps
   * the connection it changed; redoing an add and undoing a delete give
   * that connection (so it is selected again); undoing an add and making
   * or redoing a delete give null for it. A plain add keeps ref (the new
   * connection is not selected). Any other step gives ref back.
   */
  function sameRef(a, b) {
    return !!a && !!b && a.from === b.from && a.to === b.to && a.label === b.label;
  }

  function carryConnection(ref, step, kind) {
    if (!step) return ref;
    var info = step.info || {};
    if (info.changed === false) return ref;
    var undo = kind === 'undo';
    if (step.edit === 'renameNode') {
      return ref ? { from: carryName(ref.from, step, kind), to: carryName(ref.to, step, kind), label: ref.label } : ref;
    }
    if (step.edit === 'setConnectionLabel' || step.edit === 'setConnectionTarget' || step.edit === 'reverseConnection') {
      return sameRef(ref, undo ? info.connection : info.previous) ? (undo ? info.previous : info.connection) : ref;
    }
    if (step.edit === 'addConnection') {
      if (undo) return sameRef(ref, info.connection) ? null : ref;
      return kind === 'redo' ? info.connection : ref;
    }
    if (step.edit === 'deleteConnection') {
      if (undo) return info.connection || ref;
      return sameRef(ref, info.connection) ? null : ref;
    }
    return ref;
  }

  // resolvesToNode(doc, text) -> true when text names a node as the model
  // reads a typed target: the exact name, or the same name apart from
  // capitals and spacing (nameKey).
  function resolvesToNode(doc, text) {
    if (typeof text !== 'string') return false;
    var key = Model.nameKey(text);
    return doc.nodes.some(function (n) { return n.name === text || (key !== '' && Model.nameKey(n.name) === key); });
  }

  // ' labelled "is a"' or ' with no label'
  function labelWords(label) {
    return label === '' ? ' with no label' : ' labelled ' + quoteName(label);
  }

  // The sentence after a new node settles other connections to its name.
  function otherSettledSentence(n, name) {
    return n === 1
      ? ' 1 other connection that went to a missing node called ' + quoteName(name) + ' now goes to it.'
      : ' ' + numberFormat.format(n) + ' other connections that went to a missing node called ' + quoteName(name) + ' now go to it.';
  }

  // The sentence when a new node leaves other missing names remove-only.
  function blockedSentence(blocked, name) {
    var list = Array.isArray(blocked) ? blocked : [];
    if (list.length === 1) return ' ' + quoteName(list[0]) + ' can now only be removed, as a node called ' + quoteName(name) + ' exists.';
    if (list.length > 1) {
      return ' ' + numberFormat.format(list.length) + ' other missing names can now only be removed, as they clash with ' +
        quoteName(name) + '.';
    }
    return '';
  }

  /*
   * connAddedMessage(info, before, after, blocked, mod) -> the message
   * after adding a connection (addConnection's info), creating its target
   * too when info.created is set. before, after: connections to missing
   * nodes (said only when the count changed); blocked as for addedMessage.
   */
  function connAddedMessage(info, before, after, blocked, mod) {
    var i = info || {};
    var c = i.connection || {};
    if (typeof i.created !== 'string') {
      return 'Added a connection from ' + quoteName(c.from) + ' to ' + (c.from === c.to ? 'itself' : quoteName(c.to)) +
        labelWords(c.label) + '. ' + mod + '+Z undoes this.';
    }
    var text = 'Added node ' + quoteName(i.created) + ' and a connection from ' + quoteName(c.from) + ' to it' + labelWords(c.label) + '.';
    if (i.settled > 0) text += otherSettledSentence(i.settled, i.created);
    text += blockedSentence(blocked, i.created);
    if (after !== before) text += ' ' + remainingSentence(after);
    return text + ' ' + mod + (i.settled > 0 ? '+Z undoes all of this.' : '+Z undoes both.');
  }

  // connLabelMessage(info, mod) -> the message after a label was added,
  // changed or removed (setConnectionLabel's info).
  function connLabelMessage(info, mod) {
    var p = info.previous;
    var c = info.connection;
    var conn = 'the connection from ' + quoteName(p.from) + ' to ' + quoteName(p.to);
    var text = p.label === '' ? 'Labelled ' + conn + ' ' + quoteName(c.label) + '.'
      : c.label === '' ? 'Removed the label ' + quoteName(p.label) + ' from ' + conn + '.'
      : 'Changed the label of ' + conn + ' from ' + quoteName(p.label) + ' to ' + quoteName(c.label) + '.';
    return text + ' ' + mod + '+Z undoes this.';
  }

  // reversedMessage(info, mod) -> the message after Reverse direction.
  function reversedMessage(info, mod) {
    var c = info.connection;
    return 'Reversed the connection' + (c.label === '' ? '' : ' labelled ' + quoteName(c.label)) + ': it now goes from ' +
      quoteName(c.from) + ' to ' + quoteName(c.to) + '. ' + mod + '+Z undoes this.';
  }

  /*
   * retargetMessage(info, extra, mod) -> the message after the connection
   * was pointed at another node (setConnectionTarget's info). extra:
   * { wasMissing (the old target was a missing node), before, after
   * (connections to missing nodes), blocked, showing (the node the panel
   * switched to, or null) }.
   */
  function retargetMessage(info, extra, mod) {
    var x = extra || {};
    var p = info.previous;
    var old = (x.wasMissing ? 'the missing node ' : '') + quoteName(p.to);
    var start = 'The connection from ' + quoteName(p.from) + labelWords(p.label) + ' now goes to ';
    var created = typeof info.created === 'string';
    var text;
    if (created) {
      text = 'Added node ' + quoteName(info.created) + '. ' + start + 'it instead of ' + old + '.';
      if (info.settled > 0) text += otherSettledSentence(info.settled, info.created);
      text += blockedSentence(x.blocked, info.created);
    } else {
      text = start + quoteName(info.connection.to) + ' instead of ' + old + '.';
    }
    if (x.after !== x.before) text += ' ' + remainingSentence(x.after);
    if (typeof x.showing === 'string') text += ' Now showing ' + quoteName(x.showing) + '.';
    return text + ' ' + mod + (created ? '+Z undoes both.' : '+Z undoes this.');
  }

  // connDeletedMessage(ref, before, after, mod) -> the message after
  // deleting a connection.
  function connDeletedMessage(ref, before, after, mod) {
    var text = 'Deleted the connection from ' + quoteName(ref.from) + ' to ' + quoteName(ref.to) + labelWords(ref.label) + '.';
    if (after !== before) text += ' ' + remainingSentence(after);
    return text + ' ' + mod + '+Z undoes this.';
  }

  /*
   * connFieldError(error, kept) -> { field: 'label' | 'target', message }:
   * a refused connection edit's error as the connection form shows it,
   * beside the box the error names. kept: null in the Add form; in the
   * Edit form { label } or { to }, the stored value the box puts back.
   */
  var BROKEN_TARGET = 'This name contains a broken character, so no node can be created with it. Retype the name, or pick a node from the list.';

  function connFieldError(error, kept) {
    var e = error || {};
    var k = kept || {};
    var field = e.field === 'to' ? 'target' : 'label';
    var text;
    if (e.code === 'repeat-connection') {
      text = quoteName(e.from) + ' already has a connection to ' + quoteName(e.to) + (e.label === ''
        ? ' with no label. Give this one a label' : ' labelled ' + quoteName(e.label) + '. Give this one a different label') +
        ', or connect to a different node.';
    } else if (e.code === 'blank-name') {
      text = typeof k.to === 'string' ? 'Type the name of a node to connect to.'
        : 'Type the name of a node to connect to, or a new name to create one.';
    } else if (e.code === 'unencodable-name') {
      text = BROKEN_TARGET;
    } else {
      text = typeof e.message === 'string' ? e.message : 'This connection can\'t be made.';
    }
    if (field === 'label' && typeof k.label === 'string') {
      text += k.label === '' ? ' Until this is fixed, the connection keeps no label. Escape puts it back.'
        : ' Until this is fixed, the connection keeps the label ' + quoteName(k.label) + '. Escape puts it back.';
    }
    if (field === 'target' && typeof k.to === 'string') text += ' Escape puts back ' + quoteName(k.to) + '.';
    return { field: field, message: text };
  }

  // reverseError(error) -> the text beside Reverse direction when it is refused.
  function reverseError(error) {
    var e = error || {};
    if (e.code !== 'repeat-connection') return typeof e.message === 'string' ? e.message : 'This connection can\'t be reversed.';
    return 'Can\'t reverse: ' + quoteName(e.from) + ' already has a connection to ' + quoteName(e.to) + labelWords(e.label) +
      '. Change this connection\'s label first, or delete one of them.';
  }

  // editButtonLabel(list, label, other, self) -> the accessible name of a
  // row's Edit button. list: 'from' (other is the target) or 'to' (other
  // is the source); self: the connection is a loop.
  function editButtonLabel(list, label, other, self) {
    var start = 'Edit the connection ' + (label === '' ? 'with no label' : '"' + displayText(label) + '"');
    if (self) return start + ' to this node';
    return start + (list === 'to' ? ' from ' : ' to ') + displayText(other);
  }

  // connSelectedAnnouncement(ref) -> what #graph-live says when a click on
  // the graph selects a connection.
  function connSelectedAnnouncement(ref) {
    return 'Selected the connection from ' + shortText(ref.from, SPOKEN_TEXT_MAX) + ' to ' + shortText(ref.to, SPOKEN_TEXT_MAX) +
      (ref.label === '' ? ', with no label' : ', labelled ' + shortText(ref.label, SPOKEN_TEXT_MAX)) + '. Edit it in the panel.';
  }

  // connNoteText(ref) -> 'Selected: Dog -> Animal (is a)', the footer note
  // for a selected connection while labels are hidden (each part cut at 40).
  function connNoteText(ref) {
    return 'Selected: ' + shortText(ref.from, HEADING_NAME_MAX) + ' -> ' + shortText(ref.to, HEADING_NAME_MAX) +
      ' (' + (ref.label === '' ? 'no label' : shortText(ref.label, HEADING_NAME_MAX)) + ')';
  }

  /*
   * focusAfterSettle(before, action, after) -> where focus goes after a
   * fix, undo or redo, worked out from the problems list.
   *   before, after: groupMissingTargets lists before and after the change.
   *   action: { kind: 'remove', to, row } (row: index in its group),
   *           { kind: 'create', to }, or { kind: 'undo' | 'redo' }.
   * Returns { target: 'group', group, row } (group: index in after; row:
   * index of a Remove button in it, or -1 for the group's first button),
   * { target: 'download' } (nothing left to fix) or { target: 'none' }
   * (leave focus alone).
   *   - Remove, group still there: the Remove button now at the same row
   *     (the next one), or the last one if it was last.
   *   - Remove that empties the group, or Create: the first button of the
   *     next group, or of the previous group if there is none.
   *   - Undo or redo: the first button of the first group that came back.
   */
  function focusAfterSettle(before, action, after) {
    var b = Array.isArray(before) ? before : [];
    var a = Array.isArray(after) ? after : [];
    var act = action || {};
    function indexIn(list, to) {
      for (var i = 0; i < list.length; i++) if (list[i].to === to) return i;
      return -1;
    }
    if (act.kind === 'undo' || act.kind === 'redo') {
      for (var i = 0; i < a.length; i++) {
        if (indexIn(b, a[i].to) === -1) return { target: 'group', group: i, row: -1 };
      }
      return { target: 'none' };
    }
    if (a.length === 0) return { target: 'download' };
    if (act.kind === 'remove') {
      var same = indexIn(a, act.to);
      if (same !== -1) {
        var row = Math.min(Math.max(0, act.row | 0), a[same].rows.length - 1);
        return { target: 'group', group: same, row: row };
      }
    }
    // The group is gone; the others keep their order.
    var at = indexIn(b, act.to);
    if (at === -1) return { target: 'group', group: 0, row: -1 };
    return { target: 'group', group: Math.min(at, a.length - 1), row: -1 };
  }

  // ------------------------------------------------------------ zoom helpers

  // Below this size on screen (px) text is too small to read and is hidden.
  var MIN_READABLE_PX = 8;
  var NAMES_HIDDEN_BELOW = MIN_READABLE_PX / GRAPH_FONT_SIZE; // about 0.571
  var EDGE_LABELS_HIDDEN_BELOW = MIN_READABLE_PX / EDGE_FONT_SIZE; // about 0.667
  var HIDDEN_FONT_SIZE = 1000; // a min-zoomed-font-size no label reaches
  var ZOOM_MAX = 3;
  var ZOOM_STEP = 1.25; // one press of a zoom button or key
  var ZOOM_EPSILON = 1e-9; // relative; zooms this close count as equal

  /*
   * labelVisibility(zoom) -> { names, edgeLabels }: true for each kind of
   * text that is hidden at that zoom, because it would be drawn smaller
   * than MIN_READABLE_PX on screen. A zoom that is not a finite number
   * hides nothing.
   */
  function labelVisibility(zoom) {
    if (typeof zoom !== 'number' || !isFinite(zoom)) return { names: false, edgeLabels: false };
    return { names: zoom < NAMES_HIDDEN_BELOW, edgeLabels: zoom < EDGE_LABELS_HIDDEN_BELOW };
  }

  // zoomNoteText(hidden) -> the note under the graph for labelVisibility's
  // result ('' when everything can be read).
  function zoomNoteText(hidden) {
    var h = hidden || {};
    if (h.names) return 'Names and labels hidden at this zoom. Zoom in to read them.';
    if (h.edgeLabels) return 'Connection labels hidden at this zoom. Zoom in to read them.';
    return '';
  }

  /*
   * zoomLimits(fitZoom) -> { min, max }: how far the view may zoom, given
   * the zoom that fits the whole graph. min is the smaller of 0.5 and half
   * the fit zoom, so Fit to screen always shows every node; max is
   * ZOOM_MAX. A fit zoom that is not a positive number gives min 0.5.
   */
  function zoomLimits(fitZoom) {
    var fit = (typeof fitZoom === 'number' && isFinite(fitZoom) && fitZoom > 0) ? fitZoom : 1;
    return { min: Math.min(0.5, fit / 2), max: ZOOM_MAX };
  }

  /*
   * zoomStep(zoom, direction, limits) -> the zoom after one press of a
   * zoom button or key (direction 'in' or 'out': x or / ZOOM_STEP), kept
   * within limits ({ min, max }), or null when that changes nothing (the
   * view is already at the limit).
   */
  function zoomStep(zoom, direction, limits) {
    if (typeof zoom !== 'number' || !isFinite(zoom) || zoom <= 0) return null;
    var next = direction === 'in' ? zoom * ZOOM_STEP : direction === 'out' ? zoom / ZOOM_STEP : zoom;
    next = Math.min(limits.max, Math.max(limits.min, next));
    if (Math.abs(next - zoom) <= zoom * ZOOM_EPSILON) return null;
    return next;
  }

  // zoomAtLimits(zoom, limits) -> { out, in }: true when that zoom button
  // can go no further.
  function zoomAtLimits(zoom, limits) {
    return {
      out: zoom <= limits.min * (1 + ZOOM_EPSILON),
      in: zoom >= limits.max * (1 - ZOOM_EPSILON)
    };
  }

  /*
   * resizePan(oldSize, newSize) -> { x, y }: how far to pan so the point at
   * the centre of the graph area stays there when it changes from oldSize
   * to newSize ({ w, h } in px): half the change. null when the size has
   * not changed (Cytoscape also reports a "resize" when an attribute of the
   * graph's box changes) or either size is unknown.
   */
  function resizePan(oldSize, newSize) {
    function ok(s) { return s && isFinite(s.w) && isFinite(s.h); }
    if (!ok(oldSize) || !ok(newSize)) return null;
    if (oldSize.w === newSize.w && oldSize.h === newSize.h) return null;
    return { x: (newSize.w - oldSize.w) / 2, y: (newSize.h - oldSize.h) / 2 };
  }

  /*
   * zoomKey(e) -> 'in' for + or =, 'out' for - (or the minus sign), 'fit'
   * for 0, else null. Never with Ctrl, Cmd or Alt held (Ctrl/Cmd with these
   * keys zooms the browser's page), while an input method is composing, or
   * when the key goes to a text field or a SELECT (see isTextEntry). Shift
   * is allowed (+ is Shift+= on many keyboards), and so are a held key's
   * repeats. Never throws.
   */
  function zoomKey(e) {
    try {
      if (!e || e.ctrlKey || e.metaKey || e.altKey) return null;
      if (e.isComposing || e.keyCode === 229) return null;
      if (isTextEntry(e.target, true)) return null;
      switch (e.key) {
        case '+': case '=': return 'in';
        case '-': case '\u2212': return 'out';
        case '0': return 'fit';
        default: return null;
      }
    } catch (err) {
      return null;
    }
  }

  // -------------------------------------------------------------- layouts

  var LAYOUT_HIERARCHY = 'hierarchy';
  var LAYOUT_NETWORK = 'network';

  /*
   * drawnLabelCounts(doc) -> Map of label -> number of drawn connections
   * with exactly that label (case and spaces count; no label counts as '').
   * Drawn connections are those docToElements draws: between two nodes in
   * doc, exact repeats once.
   */
  function drawnLabelCounts(doc) {
    var counts = new Map();
    var docNodes = (doc && Array.isArray(doc.nodes)) ? doc.nodes : [];
    var names = new Set();
    docNodes.forEach(function (n) {
      if (n && typeof n.name === 'string') names.add(n.name);
    });
    var seen = new Set();
    docNodes.forEach(function (n) {
      if (!n || typeof n.name !== 'string' || !Array.isArray(n.connections)) return;
      n.connections.forEach(function (c) {
        if (!c || !names.has(c.to)) return;
        var label = typeof c.label === 'string' ? c.label : '';
        var id = edgeId(n.name, c.to, label);
        if (seen.has(id)) return;
        seen.add(id);
        counts.set(label, (counts.get(label) || 0) + 1);
      });
    });
    return counts;
  }

  // initialLayout(doc) -> 'hierarchy' if any drawn connection is labelled
  // exactly "is a", else 'network' (an empty doc too).
  function initialLayout(doc) {
    return drawnLabelCounts(doc).get(DEFAULT_RANK_LABEL) > 0 ? LAYOUT_HIERARCHY : LAYOUT_NETWORK;
  }

  // rankCount(doc, label) -> drawn connections labelled exactly label.
  function rankCount(doc, label) {
    return drawnLabelCounts(doc).get(label) || 0;
  }

  /*
   * rankLabelChoices(source, current) -> [{ label, text, count }], the
   * "Rank by" options. source is a doc or a drawnLabelCounts Map; current is
   * the chosen label, listed (with its count, maybe 0) even when no drawn
   * connection has it. "is a" always comes first, even at 0; the other
   * labels follow in Intl.Collator order, ties in code point order. A blank
   * label is never listed. text is the label cleaned (displayText), cut to
   * 40 characters with "…", then the count: 'is a (3)'. When two labels look
   * the same once cleaned (invisible characters, accents encoded
   * differently, or the same first 40 characters), the later ones get
   * " (2)", " (3)" before the count. Labels are given back exactly, so the
   * page maps an option to its label by position, never by text.
   */
  var RANK_TEXT_MAX = 40;
  var labelCollator = (typeof Intl !== 'undefined' && Intl.Collator)
    ? new Intl.Collator(undefined, { sensitivity: 'variant' })
    : null;

  function rankLabelChoices(source, current) {
    var counts = source instanceof Map ? source : drawnLabelCounts(source);
    var labels = [];
    counts.forEach(function (count, label) {
      if (label !== '' && label !== DEFAULT_RANK_LABEL) labels.push(label);
    });
    if (typeof current === 'string' && current !== '' && current !== DEFAULT_RANK_LABEL && !counts.has(current)) {
      labels.push(current);
    }
    labels.sort(function (a, b) {
      var c = labelCollator ? labelCollator.compare(a, b) : 0;
      if (c !== 0) return c;
      return a < b ? -1 : (a > b ? 1 : 0);
    });
    labels.unshift(DEFAULT_RANK_LABEL);
    var seen = new Map(); // cleaned text -> how many so far
    return labels.map(function (label) {
      var shown = cutGraphemes(displayText(label), RANK_TEXT_MAX);
      var key = shown.replace(INVISIBLE, '').normalize('NFC');
      var n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      var count = counts.get(label) || 0;
      return {
        label: label,
        count: count,
        text: shown + (n > 1 ? ' (' + numberFormat.format(n) + ')' : '') + ' (' + numberFormat.format(count) + ')'
      };
    });
  }

  /*
   * layoutEdges(edges) -> the edges the Network layout pulls on: the first
   * edge (in the given order) between each pair of different nodes, either
   * way round. Loops and further edges between the same pair would only
   * pull the same two nodes together again.
   */
  function layoutEdges(edges) {
    var seen = new Set();
    return (Array.isArray(edges) ? edges : []).filter(function (e) {
      var d = e && e.data;
      if (!d || d.source === d.target) return false;
      var key = d.source < d.target ? d.source + '\u0000' + d.target : d.target + '\u0000' + d.source;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /*
   * withSeededRandom(seed, fn) -> fn()'s result, with Math.random replaced
   * by a seeded generator (mulberry32) while fn runs, and put back
   * afterwards even if fn throws. The Network layout (fcose) uses
   * Math.random for its start and for placing leaves, so this makes the
   * same file give the same arrangement every time.
   */
  function withSeededRandom(seed, fn) {
    var original = Math.random;
    var a = seed >>> 0;
    Math.random = function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    try {
      return fn();
    } finally {
      Math.random = original;
    }
  }

  /*
   * graphKey(elements, layout, rankLabel) -> a string that is the same
   * exactly when two drawings are the same: the layout, the ranking label
   * (Hierarchy only: Network never depends on it), and the node and edge
   * ids in order (every drawn text and size follows from the names and
   * labels in the ids).
   */
  function graphKey(elements, layout, rankLabel) {
    return JSON.stringify([
      layout,
      layout === LAYOUT_HIERARCHY ? rankLabel : null,
      elements.nodes.map(function (n) { return n.data.id; }),
      elements.edges.map(function (e) { return e.data.id; })
    ]);
  }

  /*
   * separateNodes(nodes, gap) -> a copy of nodes ({ id, x, y, w, h }, x and
   * y the centre) moved so that no two boxes are closer than gap px. The
   * Network layout pulls nodes together by their centres and can leave
   * some boxes overlapping in a crowded graph. Each overlapping pair is
   * pushed apart, half each, along the axis where they overlap least (the
   * earlier node going left or up when the centres are level), in rounds
   * until nothing overlaps; pairs are found in a grid, in a fixed order.
   * Each push goes SEPARATE_EXTRA px further than needed: a pair left
   * exactly gap apart could count as overlapping by a rounding error and
   * keep the rounds going. In a dense crowd small pushes take many rounds, so after each
   * SEPARATE_BATCH rounds that still moved something, every node is moved
   * SEPARATE_SPREAD times further from the centre of them all (keeping the
   * arrangement's shape), at most SEPARATE_BATCHES times. Pure and
   * deterministic.
   */
  var SEPARATE_BATCH = 50;
  var SEPARATE_SPREAD = 1.2;
  var SEPARATE_BATCHES = 8;
  var SEPARATE_EXTRA = 1;
  var SEPARATE_TRIES = 200;

  function separateNodes(nodes, gap) {
    var g = (typeof gap === 'number' && gap > 0) ? gap : 0;
    var list = (Array.isArray(nodes) ? nodes : []).map(function (n) {
      return { id: n.id, x: n.x, y: n.y, w: n.w, h: n.h };
    });
    if (list.length < 2) return list;
    var cell = 1;
    list.forEach(function (n) { cell = Math.max(cell, n.w + g, n.h + g); });

    // Pushes a and b apart if they overlap; true if they did.
    function push(a, b) {
      var ox = (a.w + b.w) / 2 + g - Math.abs(a.x - b.x);
      var oy = (a.h + b.h) / 2 + g - Math.abs(a.y - b.y);
      if (ox <= 0 || oy <= 0) return false;
      if (ox <= oy) {
        var sx = a.x <= b.x ? -1 : 1;
        a.x += sx * (ox / 2 + SEPARATE_EXTRA);
        b.x -= sx * (ox / 2 + SEPARATE_EXTRA);
      } else {
        var sy = a.y <= b.y ? -1 : 1;
        a.y += sy * (oy / 2 + SEPARATE_EXTRA);
        b.y -= sy * (oy / 2 + SEPARATE_EXTRA);
      }
      return true;
    }

    // One round: pushes every overlapping pair apart once. Returns true if
    // anything moved.
    function round() {
      var grid = new Map();
      list.forEach(function (n, i) {
        var key = Math.floor(n.x / cell) + ',' + Math.floor(n.y / cell);
        var bucket = grid.get(key);
        if (bucket) bucket.push(i);
        else grid.set(key, [i]);
      });
      var moved = false;
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        var cx = Math.floor(a.x / cell);
        var cyy = Math.floor(a.y / cell);
        // The nine cells around a's cell, always in the same order.
        for (var dx = -1; dx <= 1; dx++) {
          for (var dy = -1; dy <= 1; dy++) {
            var bucket = grid.get((cx + dx) + ',' + (cyy + dy));
            if (!bucket) continue;
            for (var k = 0; k < bucket.length; k++) {
              if (bucket[k] > i && push(a, list[bucket[k]])) moved = true;
            }
          }
        }
      }
      return moved;
    }

    for (var batch = 0; batch < SEPARATE_BATCHES; batch++) {
      if (batch > 0) {
        var mx = 0;
        var my = 0;
        list.forEach(function (n) { mx += n.x; my += n.y; });
        mx /= list.length;
        my /= list.length;
        list.forEach(function (n) {
          n.x = mx + (n.x - mx) * SEPARATE_SPREAD;
          n.y = my + (n.y - my) * SEPARATE_SPREAD;
        });
      }
      for (var r = 0; r < SEPARATE_BATCH; r++) {
        if (!round()) return list;
      }
    }
    placeLeftovers();
    return list;

    // The rounds ran out with boxes still overlapping (only in a very
    // dense pile). The boxes that overlap nothing stay put; the others are
    // placed one at a time, in order of x then y, each at the free spot
    // nearest to where it is: beside a box it overlaps, or beside a box
    // in the way there, up to SEPARATE_TRIES spots tried. If none is free,
    // it goes just right of every box placed so far.
    function placeLeftovers() {
      var placed = new Map();
      function keyOf(x, y) { return Math.floor(x / cell) + ',' + Math.floor(y / cell); }
      function add(i) {
        var key = keyOf(list[i].x, list[i].y);
        var bucket = placed.get(key);
        if (bucket) bucket.push(i);
        else placed.set(key, [i]);
      }
      // The placed boxes that a's box at (x, y) would overlap.
      function blockers(a, x, y, from) {
        var out = [];
        var cx = Math.floor(x / cell);
        var cyy = Math.floor(y / cell);
        for (var dx = -1; dx <= 1; dx++) {
          for (var dy = -1; dy <= 1; dy++) {
            var bucket = from.get((cx + dx) + ',' + (cyy + dy));
            if (!bucket) continue;
            for (var k = 0; k < bucket.length; k++) {
              var b = list[bucket[k]];
              if (b === a) continue;
              if ((a.w + b.w) / 2 + g - Math.abs(x - b.x) > 0 &&
                  (a.h + b.h) / 2 + g - Math.abs(y - b.y) > 0) out.push(b);
            }
          }
        }
        return out;
      }

      var all = new Map();
      list.forEach(function (n, i) {
        var key = keyOf(n.x, n.y);
        var bucket = all.get(key);
        if (bucket) bucket.push(i);
        else all.set(key, [i]);
      });
      var crowded = [];
      list.forEach(function (n, i) {
        if (blockers(n, n.x, n.y, all).length > 0) crowded.push(i);
        else add(i);
      });
      crowded.sort(function (i, j) {
        return (list[i].x - list[j].x) || (list[i].y - list[j].y) || (i - j);
      });

      var right = -Infinity;
      list.forEach(function (n, i) {
        if (crowded.indexOf(i) === -1) right = Math.max(right, n.x + n.w / 2);
      });

      crowded.forEach(function (i) {
        var a = list[i];
        var x0 = a.x;
        var y0 = a.y;
        var open = [{ x: x0, y: y0, d: 0 }];
        var tried = new Set();
        var best = null;
        for (var t = 0; t < SEPARATE_TRIES && open.length > 0; t++) {
          // The nearest spot not yet tried (the first of equals).
          var pick = 0;
          for (var k = 1; k < open.length; k++) if (open[k].d < open[pick].d) pick = k;
          var spot = open.splice(pick, 1)[0];
          var bs = blockers(a, spot.x, spot.y, placed);
          if (bs.length === 0) { best = spot; break; }
          bs.forEach(function (b) {
            var sx = (a.w + b.w) / 2 + g + SEPARATE_EXTRA;
            var sy = (a.h + b.h) / 2 + g + SEPARATE_EXTRA;
            [[b.x + sx, spot.y], [b.x - sx, spot.y], [spot.x, b.y + sy], [spot.x, b.y - sy]].forEach(function (p) {
              var id = p[0] + ',' + p[1];
              if (tried.has(id)) return;
              tried.add(id);
              open.push({ x: p[0], y: p[1], d: (p[0] - x0) * (p[0] - x0) + (p[1] - y0) * (p[1] - y0) });
            });
          });
        }
        if (best) {
          a.x = best.x;
          a.y = best.y;
        } else {
          a.x = right + g + SEPARATE_EXTRA + a.w / 2;
        }
        right = Math.max(right, a.x + a.w / 2);
        add(i);
      });
    }
  }

  // ---------------------------------------------------- layout messages

  var NO_RANK_SENTENCE = 'No connections have that label, so all nodes are in one row. Choose another label in Rank by.';

  // arrangedMessage(layout, rankLabel, count) -> the message after
  // choosing a layout; count is the drawn connections with the ranking
  // label (Hierarchy only).
  function arrangedMessage(layout, rankLabel, count) {
    if (layout === LAYOUT_NETWORK) return 'Arranged as a network.';
    var text = 'Arranged as a hierarchy, ranked by ' + quoteName(rankLabel) + '.';
    return count > 0 ? text : text + ' ' + NO_RANK_SENTENCE;
  }

  // rankedMessage(rankLabel, count) -> the message after choosing another
  // label in Rank by.
  function rankedMessage(rankLabel, count) {
    var text = 'Ranked by ' + quoteName(rankLabel) + '.';
    return count > 0 ? text : text + ' ' + NO_RANK_SENTENCE;
  }

  // arrangeFailedMessage(change, lost) -> the message when the graph can't
  // be drawn after a choice, which is then undone. change: { layout } for a
  // layout choice, or { rankLabel, previous } for a Rank by choice. lost
  // as for drawFailedMessage.
  function arrangeFailedMessage(change, lost) {
    var c = change || {};
    if (typeof c.rankLabel === 'string') {
      return 'Couldn\'t rank the graph by ' + quoteName(c.rankLabel) + '.' +
        (lost ? '' : ' It is still ranked by ' + quoteName(c.previous) + '.');
    }
    return 'Couldn\'t arrange the graph as a ' + (c.layout === LAYOUT_NETWORK ? 'network' : 'hierarchy') + '.' +
      (lost ? '' : ' The previous arrangement is still shown.');
  }

  var NETWORK_MISSING = 'The Network layout library in lib/ could not be loaded, so the graph is arranged as a hierarchy.';

  // rankGoneSentence(label) -> added to an edit's message when the edit
  // leaves no drawn connection with the ranking label (Hierarchy only).
  function rankGoneSentence(label) {
    return 'No connections are labelled ' + quoteName(label) + ' now, so Hierarchy has nothing to rank by.';
  }

  /*
   * networkOpenedSentence(doc) -> the sentence added when a file opens in
   * Network: why, and, when a drawn label is "is a" apart from case or
   * spaces (such as "Is a"), that it doesn't count. When its only "is a"
   * connections go to missing nodes, it says so instead of saying there
   * are none. '' for an empty doc.
   */
  function networkOpenedSentence(doc) {
    var count = (doc && Array.isArray(doc.nodes)) ? doc.nodes.length : 0;
    if (count === 0) return '';
    var names = new Set();
    doc.nodes.forEach(function (n) {
      if (n && typeof n.name === 'string') names.add(n.name);
    });
    var missing = new Set();
    doc.nodes.forEach(function (n) {
      if (!n || typeof n.name !== 'string' || !Array.isArray(n.connections)) return;
      n.connections.forEach(function (c) {
        if (c && c.label === DEFAULT_RANK_LABEL && typeof c.to === 'string' && !names.has(c.to)) {
          missing.add(edgeId(n.name, c.to, c.label));
        }
      });
    });
    var text = missing.size === 0 ? 'Shown as a network, as it has no "is a" connections.'
      : missing.size === 1 ? 'Its "is a" connection goes to a missing node, so it is shown as a network.'
      : 'Its "is a" connections go to missing nodes, so it is shown as a network.';
    var near = null;
    drawnLabelCounts(doc).forEach(function (n, label) {
      if (near === null && label !== DEFAULT_RANK_LABEL &&
          label.replace(/\s+/g, ' ').trim().toLowerCase() === DEFAULT_RANK_LABEL) near = label;
    });
    if (near !== null) {
      text += ' Labels must match exactly, so ' + quoteName(near) +
        ' doesn\'t count. To rank by it, choose Hierarchy, then Rank by.';
    }
    return text;
  }

  // ------------------------------------------------- selection and details

  /*
   * plainText(s) -> text from the file shown in full (the panel, the tip):
   * line breaks kept (CR LF and CR become LF), tabs kept, bidirectional
   * controls removed, other control characters and DEL shown as U+FFFD.
   * displayText without its cut.
   */
  var SHOWN_AS_REPLACEMENT_IN_FULL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

  function plainText(s) {
    return String(s).replace(/\r\n?/g, '\n').replace(BIDI_CONTROLS, '').replace(SHOWN_AS_REPLACEMENT_IN_FULL, '\uFFFD');
  }

  // shortText(s, max) -> plainText(s) cut to max characters (grapheme
  // clusters) with "…".
  function shortText(s, max) {
    return cutGraphemes(plainText(s), max);
  }

  var SPOKEN_TEXT_MAX = 200;   // names and descriptions read out by #graph-live
  var TIP_NAME_MAX = 200;
  var TIP_DESCRIPTION_MAX = 300;
  var HEADING_NAME_MAX = 40;   // "Connections from <name>" and the footer note
  var NO_DESCRIPTION = 'No description.';
  var TIP_MORE = 'Select the node to read all of it.';
  var SELECTION_CLEARED = 'Selection cleared.';
  var SELECTION_NOTE_NARROW = ' (details below the graph)';

  function isBlank(s) {
    return typeof s !== 'string' || s.trim() === '';
  }

  /*
   * tipContent(name, description) -> { name, description, empty, cut }: the
   * text of the hover and focus tip. The name is cut at 200 characters and
   * the description at 300 (cut: true, and the tip adds "Select the node
   * to read all of it."); an empty description is "No description."
   * (empty: true).
   */
  function tipContent(name, description) {
    var shownName = shortText(typeof name === 'string' ? name : '', TIP_NAME_MAX);
    if (isBlank(description)) return { name: shownName, description: NO_DESCRIPTION, empty: true, cut: false };
    var full = plainText(description);
    var shown = cutGraphemes(full, TIP_DESCRIPTION_MAX);
    return { name: shownName, description: shown, empty: false, cut: shown !== full };
  }

  // Ends a sentence with a full stop unless it already ends with one (or
  // another sentence ending).
  function sentence(text) {
    return /[.!?\u2026\u3002]["')\]\u201D\u2019]*$/.test(text) ? text : text + '.';
  }

  // connectedTo(details, other) -> true when a connection runs between the
  // node of details (Model.nodeDetails) and the node named other.
  function connectedTo(details, other) {
    if (!details || typeof other !== 'string') return false;
    return details.from.some(function (c) { return c.to === other && !c.missing; }) ||
      details.to.some(function (c) { return c.from === other; });
  }

  /*
   * focusAnnouncement(details, selected) -> what #graph-live says when
   * keyboard focus moves to a node: 'Animal. A living thing that eats and
   * moves. 1 connection from it, 2 to it.' details is Model.nodeDetails for
   * the node; selected is the selected node's name or null. Adds
   * ' Selected.' when it is the selected node, or ' Connected to Dog.' when
   * it is connected to the selected node Dog. Names and descriptions are
   * cut at 200 characters.
   */
  function focusAnnouncement(details, selected) {
    if (!details) return '';
    var text = shortText(details.name, SPOKEN_TEXT_MAX) + '. ' +
      (isBlank(details.description) ? NO_DESCRIPTION : sentence(shortText(details.description, SPOKEN_TEXT_MAX).trim())) +
      ' ' + plural(details.from.length, 'connection', 'connections') + ' from it, ' +
      numberFormat.format(details.to.length) + ' to it.';
    if (typeof selected === 'string') {
      if (selected === details.name) text += ' Selected.';
      else if (connectedTo(details, selected)) text += ' Connected to ' + shortText(selected, SPOKEN_TEXT_MAX) + '.';
    }
    return text;
  }

  // selectedAnnouncement(name) -> 'Selected Animal. Its details are in the panel.'
  function selectedAnnouncement(name) {
    return 'Selected ' + shortText(name, SPOKEN_TEXT_MAX) + '. Its details are in the panel.';
  }

  // noNodeFurther(direction) -> 'No node further right.' (left, up, down).
  function noNodeFurther(direction) {
    return 'No node further ' + direction + '.';
  }

  // selectionNoteText(name) -> 'Selected: Dog' (the name cut at 40).
  function selectionNoteText(name) {
    return 'Selected: ' + shortText(name, HEADING_NAME_MAX);
  }

  // panelEmptyText(hasNodes) -> what the panel says with nothing selected.
  function panelEmptyText(hasNodes) {
    return hasNodes
      ? 'Nothing selected. Click a node or a connection to see and edit its details here. With the keyboard, Tab to the graph, use the arrow keys, then press Enter.'
      : 'Nothing selected. Press + Node to add a node.';
  }

  /*
   * nearestInDirection(points, fromId, direction) -> the id of the point to
   * move keyboard focus to from the point fromId, or null when there is
   * none. points: [{ id, x, y }] (screen axes: y grows downwards);
   * direction: 'left' | 'right' | 'up' | 'down'. Only points within 45
   * degrees of the direction count; the lowest score (distance along the
   * direction + 2 x distance across it) wins, ties going to the earlier
   * point. Never wraps round.
   */
  var DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

  function nearestInDirection(points, fromId, direction) {
    var d = Object.prototype.hasOwnProperty.call(DIRECTIONS, direction) ? DIRECTIONS[direction] : null;
    if (!d || !Array.isArray(points)) return null;
    var from = null;
    for (var i = 0; i < points.length; i++) {
      if (points[i] && points[i].id === fromId) {
        from = points[i];
        break;
      }
    }
    if (!from) return null;
    var best = null;
    var bestScore = Infinity;
    for (var j = 0; j < points.length; j++) {
      var p = points[j];
      if (!p || p.id === fromId) continue;
      var dx = p.x - from.x;
      var dy = p.y - from.y;
      var along = dx * d[0] + dy * d[1];
      var across = Math.abs(dx * d[1] - dy * d[0]);
      if (!(along > 0) || across > along) continue;
      var score = along + 2 * across;
      if (score < bestScore) {
        best = p.id;
        bestScore = score;
      }
    }
    return best;
  }

  /*
   * panToShow(box, size, margin) -> { x, y }: the smallest pan that brings
   * box ({ x1, y1, x2, y2 }, on screen) at least margin px inside a view of
   * size ({ w, h }); null when it already is. On an axis where the box
   * (plus margins) is larger than the view, the box is centred instead.
   */
  function panToShow(box, size, margin) {
    var m = (typeof margin === 'number' && margin > 0) ? margin : 0;
    function ok(v) { return typeof v === 'number' && isFinite(v); }
    if (!box || !size || !ok(box.x1) || !ok(box.x2) || !ok(box.y1) || !ok(box.y2) || !ok(size.w) || !ok(size.h)) return null;
    function axis(lo, hi, len) {
      if (hi - lo > len - 2 * m) return len / 2 - (lo + hi) / 2;
      if (lo < m) return m - lo;
      if (hi > len - m) return len - m - hi;
      return 0;
    }
    var x = axis(box.x1, box.x2, size.w);
    var y = axis(box.y1, box.y2, size.h);
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return null;
    return { x: x, y: y };
  }

  /*
   * tipPlacement(nodeBox, tipSize, areaSize, gap) -> { left, top, placement }:
   * where the tip goes, in the graph's own px. Centred above the node, gap
   * px clear of it (default 8); below it when there is no room above; kept
   * inside the area sideways. Only when there is room on neither side is
   * it put on the side with more room, kept inside the area.
   */
  function tipPlacement(nodeBox, tipSize, areaSize, gap) {
    var g = (typeof gap === 'number' && gap >= 0) ? gap : 8;
    var b = nodeBox;
    var left = (b.x1 + b.x2) / 2 - tipSize.w / 2;
    left = Math.max(0, Math.min(left, areaSize.w - tipSize.w));
    var above = b.y1 - g - tipSize.h;
    var below = b.y2 + g;
    var lowest = Math.max(0, areaSize.h - tipSize.h);
    if (above >= 0) return { left: left, top: Math.min(above, lowest), placement: 'above' };
    if (below + tipSize.h <= areaSize.h) return { left: left, top: below, placement: 'below' };
    if (b.y1 >= areaSize.h - b.y2) return { left: left, top: 0, placement: 'above' };
    return { left: left, top: Math.min(Math.max(0, below), lowest), placement: 'below' };
  }

  /*
   * focusStart(points, centre, selectedId, lastId) -> the id keyboard focus
   * goes to when the graph gets focus: the selected node, else the node
   * focused last, else the point nearest centre ({ x, y }; ties go to the
   * earlier point). null when there are no points.
   */
  function focusStart(points, centre, selectedId, lastId) {
    var list = Array.isArray(points) ? points.filter(Boolean) : [];
    function has(id) {
      return id !== null && id !== undefined && list.some(function (p) { return p.id === id; });
    }
    if (has(selectedId)) return selectedId;
    if (has(lastId)) return lastId;
    var best = null;
    var bestD = Infinity;
    var c = centre || { x: 0, y: 0 };
    list.forEach(function (p) {
      var d = (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y);
      if (d < bestD) {
        best = p.id;
        bestD = d;
      }
    });
    return best;
  }

  /*
   * The highlight's widths (GRAPH_STYLE's sel, hl and focus-ring rules)
   * and the least they may be on screen. Below about zoom 1 they would get
   * too thin to see, so zoomWidths(zoom) gives the widths (in graph px)
   * that keep them at least that wide on screen; the page sets them on the
   * few highlighted elements only.
   */
  var SELECTED_BORDER = 6;
  var FOCUS_OUTLINE = 3;
  var FOCUS_OFFSET = 4;
  var HIGHLIGHT_WIDTH = 3;
  var EDGE_WIDTH = 1.5;
  var EDGE_ARROW_SCALE = 1.2;

  // Cytoscape's arrowhead size for a line width (getArrowWidth in
  // lib/cytoscape.min.js): max((13.37 x width) ^ 0.9, 29) x arrow-scale.
  function arrowSize(width, scale) {
    return Math.max(Math.pow(13.37 * width, 0.9), 29) * scale;
  }

  // arrowScaleFor(width) -> the arrow-scale that draws the arrowhead of a
  // line that wide the same size as on an ordinary edge.
  function arrowScaleFor(width) {
    return arrowSize(EDGE_WIDTH, EDGE_ARROW_SCALE) / arrowSize(width, 1);
  }

  /*
   * widthZoom(zoom) -> the zoom the highlight's widths are worked out for:
   * 1 at zoom 1 and above, else the zoom rounded down to a step of a
   * quarter of a doubling (2 ^ -0.25, 2 ^ -0.5, ...). Rounding down keeps
   * the widths at least as wide on screen as zoomWidths asks; the steps
   * mean the widths change only now and then while zooming, not on every
   * frame (changing them makes Cytoscape redo the edges' shapes).
   */
  var WIDTH_STEPS_PER_DOUBLING = 4;

  function widthZoom(zoom) {
    if (typeof zoom !== 'number' || !isFinite(zoom) || zoom <= 0 || zoom >= 1) return 1;
    var step = Math.floor(Math.log(zoom) / Math.LN2 * WIDTH_STEPS_PER_DOUBLING + 1e-9);
    return Math.pow(2, step / WIDTH_STEPS_PER_DOUBLING);
  }

  /*
   * Connections whose width never changes with the highlight: loops (for
   * Cytoscape, changing a loop's width redoes every loop on that node,
   * which takes minutes with thousands of them), and every connection of a
   * node with more than WIDE_EDGE_LIMIT others (the same kind of work, and
   * so many lines are no clearer drawn thicker). Those are highlighted by
   * colour and by being drawn above the rest; the selected node's double
   * border and the fading of everything else still show the selection.
   * Likewise a node with more than WIDE_EDGE_LIMIT loops keeps its border
   * width when selected (any change to its size redoes all its loops
   * again): its border is dashed and dark instead (sel-thin), never only
   * a colour.
   */
  var WIDE_EDGE_LIMIT = 200;

  function zoomWidths(zoom) {
    var z = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : 1;
    var line = Math.max(HIGHLIGHT_WIDTH, 2.5 / z);
    return {
      border: Math.max(SELECTED_BORDER, 4 / z),
      outline: Math.max(FOCUS_OUTLINE, 3 / z),
      offset: Math.max(FOCUS_OFFSET, 2 / z),
      line: line,
      arrowScale: arrowScaleFor(line)
    };
  }

  // ------------------------------------------------------- graph settings

  var GRAPH_STYLE = [
    {
      selector: 'core',
      style: {
        'active-bg-opacity': 0,
        'selection-box-opacity': 0
      }
    },
    {
      selector: 'node',
      style: {
        'shape': 'round-rectangle',
        'width': 'data(w)',
        'height': 'data(h)',
        'padding': 0,
        'background-color': '#ddf4ff',
        'border-width': 2,
        'border-color': '#0969da',
        'label': 'data(label)',
        'color': '#1f2328',
        'font-family': GRAPH_FONT_FAMILY,
        'font-size': GRAPH_FONT_SIZE,
        'line-height': GRAPH_LINE_HEIGHT,
        'text-valign': 'center',
        'text-halign': 'center',
        'text-justification': 'center',
        'text-wrap': 'wrap',
        'text-max-width': '100000px', // lines are already wrapped by wrapLabel
        'overlay-opacity': 0
      }
    },
    {
      selector: 'edge',
      style: {
        'width': EDGE_WIDTH,
        'line-color': '#57606a',
        'target-arrow-color': '#57606a',
        'target-arrow-shape': 'triangle',
        'arrow-scale': EDGE_ARROW_SCALE,
        // Every edge is given its own shape (routeStyle). Edges between two
        // different nodes are drawn unbundled; Cytoscape always draws a loop
        // as 'bezier'. This must match routeStyle, or Cytoscape does slow
        // work for every edge between the same two nodes (see
        // drawRoutedEdges). Until an edge has its route it is drawn
        // straight (no bend).
        'curve-style': 'unbundled-bezier',
        'control-point-distances': 0,
        'label': 'data(label)',
        'color': '#1f2328',
        'font-family': GRAPH_FONT_FAMILY,
        'font-size': EDGE_FONT_SIZE,
        'line-height': EDGE_LINE_HEIGHT, // edgeLabelBox relies on this
        'text-rotation': 'none',
        'text-wrap': 'wrap',
        'text-max-width': '100000px', // lines are already wrapped by edgeLabelText
        'text-background-color': '#ffffff',
        'text-background-opacity': 1,
        'text-background-padding': EDGE_LABEL_PAD + 'px',
        'text-background-shape': 'roundrectangle',
        'text-events': 'yes', // Task 17: a click on a label selects its connection
        'overlay-opacity': 0
      }
    },
    {
      // What is drawn is the wrapped label (data.text); data.label stays the
      // label as stored, for ids and ranking.
      selector: 'edge[text]',
      style: {
        'label': 'data(text)'
      }
    },
    {
      // Until routeEdges sizes each loop: Cytoscape puts a loop's control
      // points 1.4 x this far from the node's centre, and they must be
      // outside the node. 1.4 x 80 = 112px clears the widest node (184px).
      selector: 'edge:loop',
      style: {
        'control-point-step-size': 80
      }
    },
    // The selection (Task 13): classes set by applyHighlight, never
    // Cytoscape's own selection. The selected node has a thick double
    // border (not only a colour), the connections touching it are thicker
    // and drawn above the rest, and everything else is faded. The focus
    // ring is an outline outside the node. Names stay at normal weight, as
    // node sizes are measured that way. These rules never set routing
    // properties (curve-style, control-point-*, loop-*, segment-*,
    // text-margin-*), which routeStyle sets edge by edge.
    {
      selector: 'node.dim',
      style: {
        'opacity': 0.3
      }
    },
    {
      selector: 'edge.dim-edge',
      style: {
        'opacity': 0.2
      }
    },
    {
      selector: 'node.sel',
      style: {
        'border-width': SELECTED_BORDER,
        'border-style': 'double',
        'border-color': '#0a3069'
      }
    },
    {
      // A selected node with many loops (see WIDE_EDGE_LIMIT): the same
      // border width as the node rule, so adding both classes at once
      // leaves its size as it was.
      selector: 'node.sel.sel-thin',
      style: {
        'border-width': 2,
        'border-style': 'dashed'
      }
    },
    {
      // At width 3 Cytoscape draws the arrowhead the same size as at 1.5
      // (see arrowSize), so arrow-scale stays as it is.
      selector: 'edge.hl',
      style: {
        'width': HIGHLIGHT_WIDTH,
        'line-color': '#1f2328',
        'target-arrow-color': '#1f2328',
        'arrow-scale': arrowScaleFor(HIGHLIGHT_WIDTH),
        'z-index': 10
      }
    },
    {
      // Highlighted connections that keep their width (see WIDE_EDGE_LIMIT):
      // the same width and arrow-scale as the edge rule, so adding both
      // classes at once leaves the width as it was.
      selector: 'edge.hl.hl-thin',
      style: {
        'width': EDGE_WIDTH,
        'arrow-scale': EDGE_ARROW_SCALE
      }
    },
    {
      // Task 17: the selected connection, a band around its line (and the
      // thicker line of the hl rule), not colour alone.
      selector: 'edge.csel',
      style: {
        'underlay-color': '#0b57d0',
        'underlay-padding': 6,
        'underlay-opacity': 0.35,
        'z-index': 20
      }
    },
    {
      selector: 'node.focus-ring',
      style: {
        'outline-width': FOCUS_OUTLINE,
        'outline-style': 'solid',
        'outline-color': '#0b57d0',
        'outline-offset': FOCUS_OFFSET
      }
    },
    {
      // Labels too small to read (see labelVisibility). Cytoscape draws a
      // label only when its font size on screen reaches min-zoomed-font-size,
      // so a size no label reaches hides the text and its white box, while
      // the element's size (and so the fit) stays the same. Classes rather
      // than a plain min-zoomed-font-size, whose result depends on the
      // screen's pixel ratio. routeStyle never sets this property.
      selector: 'node.names-hidden',
      style: {
        'min-zoomed-font-size': HIDDEN_FONT_SIZE
      }
    },
    {
      selector: 'edge.edge-labels-hidden',
      style: {
        'min-zoomed-font-size': HIDDEN_FONT_SIZE
      }
    }
  ];

  // Zoom, pan, dragging and selection. Wheel and pinch zoom and drag pans
  // (Cytoscape's own wheel speed: a custom wheelSensitivity makes it warn).
  // Nodes can't be grabbed, so dragging on a node pans too; dragging nodes
  // waits for Task 19. Cytoscape's own selection stays off: the page keeps
  // the selection itself and shows it with classes (applyHighlight).
  var GRAPH_OPTIONS = {
    autounselectify: true,
    boxSelectionEnabled: false,
    autoungrabify: true,
    userZoomingEnabled: true,
    userPanningEnabled: true,
    maxZoom: ZOOM_MAX
  };

  // Hierarchy: dagre, general concepts at the top (an "is a" connection
  // points up). No randomness, so the same file gives the same arrangement.
  var HIERARCHY_LAYOUT = {
    name: 'dagre',
    rankDir: 'BT',
    nodeSep: 40,
    rankSep: 80,
    edgeSep: 20,
    fit: false,
    animate: false
  };

  // Network: fcose, connected nodes close together. Its start is spectral
  // with randomness, so it runs inside withSeededRandom(NETWORK_SEED): the
  // same file always gives the same arrangement. Not animated and not
  // fitted (the page fits). idealEdgeLength (the gap between two connected
  // nodes' borders) is set per graph from the widest label (labelGap), as
  // for Hierarchy's nodeSep. The strong repulsion and weak edges keep boxes
  // apart (tuned on 500-node files); separateNodes clears what is left.
  var NETWORK_LAYOUT = {
    name: 'fcose',
    quality: 'default',
    randomize: true,
    animate: false,
    fit: false,
    nodeDimensionsIncludeLabels: false,
    nodeRepulsion: 400000,
    edgeElasticity: 0.05
  };
  var NETWORK_SEED = 20261224;
  var NETWORK_NODE_GAP = 16; // px between node boxes after separateNodes

  var FIT_PADDING = 40;
  var MAX_FIT_ZOOM = 1.25;

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = {
        statusText: statusText,
        countConnections: countConnections,
        nodeId: nodeId,
        edgeId: edgeId,
        wrapLabel: wrapLabel,
        docToElements: docToElements,
        labelGap: labelGap,
        hierarchyNodeSep: labelGap, // its name before Network used it too
        edgeLabelBox: edgeLabelBox,
        routeEdges: routeEdges,
        routeStyle: routeStyle,
        segmentHitsBox: segmentHitsBox,
        drawFailedMessage: drawFailedMessage,
        shownFailedMessage: shownFailedMessage,
        isJsonFileName: isJsonFileName,
        cleanFileName: cleanFileName,
        openingMessage: openingMessage,
        refusedMessage: refusedMessage,
        notJsonMessage: notJsonMessage,
        tooBigMessage: tooBigMessage,
        readFailedMessage: readFailedMessage,
        checkFailedMessage: checkFailedMessage,
        severalFilesMessage: severalFilesMessage,
        folderMessage: folderMessage,
        openedMessage: openedMessage,
        noticeContent: noticeContent,
        graphLabel: graphLabel,
        checkFileName: checkFileName,
        fileNameBoxSize: fileNameBoxSize,
        copyName: copyName,
        isSaveShortcut: isSaveShortcut,
        downloadTitle: downloadTitle,
        downloadedMessage: downloadedMessage,
        missingTargetsDownloadMessage: missingTargetsDownloadMessage,
        badNameDownloadMessage: badNameDownloadMessage,
        downloadFailedMessage: downloadFailedMessage,
        writeFailedMessage: writeFailedMessage,
        jsonAddedMessage: jsonAddedMessage,
        statusLineText: statusLineText,
        groupMissingTargets: groupMissingTargets,
        displayText: displayText,
        quoteName: quoteName,
        partsText: partsText,
        groupTitleParts: groupTitleParts,
        groupCountText: groupCountText,
        rowParts: rowParts,
        createLabel: createLabel,
        removeLabel: removeLabel,
        cannotCreateParts: cannotCreateParts,
        problemsHeading: problemsHeading,
        PROBLEMS_INTRO: PROBLEMS_INTRO,
        downloadNote: downloadNote,
        remainingSentence: remainingSentence,
        changeFailedMessage: changeFailedMessage,
        createdMessage: createdMessage,
        removedMessage: removedMessage,
        deletedMessage: deletedMessage,
        undoMessage: undoMessage,
        undoShortcut: undoShortcut,
        undoKeyKind: undoKeyKind,
        carryName: carryName,
        carryConnection: carryConnection,
        resolvesToNode: resolvesToNode,
        connAddedMessage: connAddedMessage,
        connLabelMessage: connLabelMessage,
        reversedMessage: reversedMessage,
        retargetMessage: retargetMessage,
        connDeletedMessage: connDeletedMessage,
        connFieldError: connFieldError,
        reverseError: reverseError,
        editButtonLabel: editButtonLabel,
        connSelectedAnnouncement: connSelectedAnnouncement,
        connNoteText: connNoteText,
        startPositions: startPositions,
        easeInOut: easeInOut,
        tweenView: tweenView,
        inputText: inputText,
        fieldError: fieldError,
        nameFieldError: nameFieldError,
        addedMessage: addedMessage,
        renamedMessage: renamedMessage,
        describedMessage: describedMessage,
        pendingDroppedMessage: pendingDroppedMessage,
        renameDroppedMessage: renameDroppedMessage,
        nameFirstMessage: nameFirstMessage,
        focusAfterSettle: focusAfterSettle,
        labelVisibility: labelVisibility,
        zoomNoteText: zoomNoteText,
        zoomLimits: zoomLimits,
        zoomStep: zoomStep,
        zoomAtLimits: zoomAtLimits,
        resizePan: resizePan,
        zoomKey: zoomKey,
        GRAPH_STYLE: GRAPH_STYLE,
        GRAPH_OPTIONS: GRAPH_OPTIONS,
        HIERARCHY_LAYOUT: HIERARCHY_LAYOUT,
        NETWORK_LAYOUT: NETWORK_LAYOUT,
        NETWORK_SEED: NETWORK_SEED,
        NETWORK_NODE_GAP: NETWORK_NODE_GAP,
        drawnLabelCounts: drawnLabelCounts,
        initialLayout: initialLayout,
        rankCount: rankCount,
        rankLabelChoices: rankLabelChoices,
        layoutEdges: layoutEdges,
        withSeededRandom: withSeededRandom,
        graphKey: graphKey,
        separateNodes: separateNodes,
        arrangedMessage: arrangedMessage,
        rankedMessage: rankedMessage,
        arrangeFailedMessage: arrangeFailedMessage,
        rankGoneSentence: rankGoneSentence,
        networkOpenedSentence: networkOpenedSentence,
        NETWORK_MISSING: NETWORK_MISSING,
        MAX_FILE_BYTES: MAX_FILE_BYTES,
        plainText: plainText,
        tipContent: tipContent,
        focusAnnouncement: focusAnnouncement,
        selectedAnnouncement: selectedAnnouncement,
        noNodeFurther: noNodeFurther,
        selectionNoteText: selectionNoteText,
        panelEmptyText: panelEmptyText,
        nearestInDirection: nearestInDirection,
        panToShow: panToShow,
        tipPlacement: tipPlacement,
        focusStart: focusStart,
        zoomWidths: zoomWidths,
        widthZoom: widthZoom,
        WIDE_EDGE_LIMIT: WIDE_EDGE_LIMIT,
        arrowScaleFor: arrowScaleFor,
        SELECTION_CLEARED: SELECTION_CLEARED,
        SELECTION_NOTE_NARROW: SELECTION_NOTE_NARROW,
        TIP_MORE: TIP_MORE
      };
    }
    return;
  }

  // ---------------------------------------------------------------- page

  // The one page state. Later tasks add search and neighbours here.
  var state = {
    history: null,
    fileName: DEFAULT_FILE_NAME,
    rankLabel: DEFAULT_RANK_LABEL,
    layout: LAYOUT_NETWORK, // 'hierarchy' | 'network'; a view choice, never an edit
    readToken: 0, // increases with every open attempt and New; a stale read is ignored
    drawnDoc: null, // the doc the graph shows
    drawnKey: null, // what the drawn elements are made of (graphKey); null while drawing
    problemsDoc: null, // the doc the problems list was built from
    problemsScrollReset: true, // the next build of the list scrolls it to the top
    problemGroups: [], // the list as built: [{ to, buttons: [first button, ...], removes: [button] }]
    viewMoved: false, // the user has zoomed or panned since the last fit (gestures, zoom buttons or keys)
    savedView: null, // { zoom, pan, size } of the graph before its last redraw, kept while the view is moved
    // The selected node and the node with keyboard focus in the graph (names,
    // or null). Cleared when a file opens and on New; dropped when the node
    // goes; kept across edits, undo, redo, layout changes and zooming.
    selected: null,
    focused: null,
    // Task 14: the "New node" form while it is open, else null:
    // { at: { x, y } (graph px, where the user double-clicked) | null,
    //   returnFocus: the element focus goes back to on Cancel,
    //   previousSelection: the node selected before, put back on Cancel }.
    pending: null,
    // Task 17: the selected connection, a { from, to, label } ref, or null.
    // A sub-selection of the node in the panel: when set, selected is its
    // source or its target. addingConn: the Add connection form is open.
    conn: null,
    addingConn: false
  };

  var el = {
    btnNew: document.getElementById('btn-new'),
    btnUpload: document.getElementById('btn-upload'),
    btnDownload: document.getElementById('btn-download'),
    fileInput: document.getElementById('file-input'),
    fileStatus: document.getElementById('file-status'),
    fileName: document.getElementById('file-name'),
    unsavedMark: document.getElementById('unsaved-mark'),
    messages: document.getElementById('messages'),
    notice: document.getElementById('open-notice'),
    noticeHeading: document.getElementById('open-notice-heading'),
    noticeList: document.getElementById('open-notice-list'),
    noticeFooter: document.getElementById('open-notice-footer'),
    btnCloseNotice: document.getElementById('btn-close-notice'),
    graphArea: document.getElementById('graph-area'),
    graph: document.getElementById('graph'),
    graphEmpty: document.getElementById('graph-empty'),
    statusLine: document.getElementById('status-line'),
    dropOverlay: document.getElementById('drop-overlay'),
    // Absent from the older tests' stand-in pages, so every use checks first.
    problems: document.getElementById('problems'),
    problemsHeading: document.getElementById('problems-heading'),
    problemsIntro: document.getElementById('problems-intro'),
    problemsList: document.getElementById('problems-list'),
    downloadNote: document.getElementById('download-note'),
    zoomNote: document.getElementById('zoom-note'),
    viewControls: document.getElementById('view-controls'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    btnZoomIn: document.getElementById('btn-zoom-in'),
    btnFit: document.getElementById('btn-fit'),
    groupLayout: document.getElementById('group-layout'),
    layoutHierarchy: document.getElementById('layout-hierarchy'),
    layoutNetwork: document.getElementById('layout-network'),
    rankBy: document.getElementById('rank-by'),
    rankLabel: document.getElementById('rank-label'),
    // Task 13: the selection, the tip and the node's details.
    graphLive: document.getElementById('graph-live'),
    nodeTip: document.getElementById('node-tip'),
    nodeTipName: document.getElementById('node-tip-name'),
    nodeTipDesc: document.getElementById('node-tip-desc'),
    nodeTipMore: document.getElementById('node-tip-more'),
    selectionNote: document.getElementById('selection-note'),
    panel: document.getElementById('panel'),
    panelHeading: document.getElementById('panel-heading'),
    panelEmpty: document.getElementById('panel-empty'),
    nodeDetails: document.getElementById('node-details'),
    nodeName: document.getElementById('node-name'),
    nodeDescription: document.getElementById('node-description'),
    outHeading: document.getElementById('out-heading'),
    outList: document.getElementById('out-list'),
    outNone: document.getElementById('out-none'),
    inHeading: document.getElementById('in-heading'),
    inList: document.getElementById('in-list'),
    inNone: document.getElementById('in-none'),
    // Task 14: adding and editing nodes. (Absent from the older tests'
    // stand-in pages, so every use checks first.)
    btnAddNode: document.getElementById('btn-add-node'),
    newNodeHeading: document.getElementById('new-node-heading'),
    nodeNameError: document.getElementById('node-name-error'),
    nodeNameHint: document.getElementById('node-name-hint'),
    newNodeActions: document.getElementById('new-node-actions'),
    btnAddConfirm: document.getElementById('btn-add-confirm'),
    btnAddCancel: document.getElementById('btn-add-cancel'),
    nodeDescriptionField: document.getElementById('node-description-field'),
    nodeConnections: document.getElementById('node-connections'),
    btnDeleteNode: document.getElementById('btn-delete-node'), // Task 15
    // Task 17: the connection form. (Absent from the older tests' stand-in
    // pages, so every use checks first.)
    btnAddConn: document.getElementById('btn-add-conn'),
    connForm: document.getElementById('conn-form'),
    connFormHeading: document.getElementById('conn-form-heading'),
    connLabel: document.getElementById('conn-label'),
    connLabelHint: document.getElementById('conn-label-hint'),
    connLabelError: document.getElementById('conn-label-error'),
    connTarget: document.getElementById('conn-target'),
    connTargetHint: document.getElementById('conn-target-hint'),
    connTargetError: document.getElementById('conn-target-error'),
    connAddActions: document.getElementById('conn-add-actions'),
    btnConnAdd: document.getElementById('btn-conn-add'),
    btnConnCancel: document.getElementById('btn-conn-cancel'),
    connEditActions: document.getElementById('conn-edit-actions'),
    btnConnReverse: document.getElementById('btn-conn-reverse'),
    connReverseHint: document.getElementById('conn-reverse-hint'),
    connReverseError: document.getElementById('conn-reverse-error'),
    btnConnDelete: document.getElementById('btn-conn-delete'),
    btnConnDone: document.getElementById('btn-conn-done'),
    connLabels: document.getElementById('conn-labels'),
    connTargets: document.getElementById('conn-targets')
  };

  var platformName = typeof navigator === 'undefined' ? '' :
    ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  var MOD = isMacPlatform(platformName) ? 'Cmd' : 'Ctrl'; // the modifier key named in messages

  // All writes to #messages must go through showMessage or clearMessage,
  // so a pending timer can never overwrite a newer message.
  var messageTimer = null;
  // True while the message line shows a problem with the typed file name,
  // which a usable name or Escape then clears.
  var fileNameErrorShown = false;

  // Sets or removes an inline min-height on the message line. (The Node
  // tests' stand-in element has no style object, hence the check.)
  function holdMessageHeight(px) {
    if (el.messages.style) el.messages.style.minHeight = px ? px + 'px' : '';
  }

  /*
   * Shows a message in the message line. It is cleared first and set a
   * moment later, so a screen reader announces it again even when the text
   * is the same as before. While the text is briefly empty the line keeps
   * its height (the has-message class reserves one line; a wrapped message
   * is held at its current height), so the layout does not jump.
   * options.error styles it as an error (it stays until the next message).
   * options.immediate sets the text at once, for a progress message that
   * must be painted before slow work starts.
   */
  function showMessage(text, options) {
    var opts = options || {};
    fileNameErrorShown = false;
    if (messageTimer !== null) clearTimeout(messageTimer);
    messageTimer = null;
    el.messages.className = opts.error ? 'has-message is-error' : 'has-message';
    if (opts.immediate) {
      holdMessageHeight(0);
      el.messages.textContent = text;
      return;
    }
    holdMessageHeight(el.messages.offsetHeight);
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
    fileNameErrorShown = false;
    if (messageTimer !== null) clearTimeout(messageTimer);
    messageTimer = null;
    holdMessageHeight(0);
    el.messages.className = '';
    el.messages.textContent = '';
  }

  function showFileNameError(text) {
    showMessage(text, { error: true });
    fileNameErrorShown = true;
  }

  // ------------------------------------------------------------ the graph

  var cy = null;
  var measureContexts = {};

  // measureWith(font)(text) -> width in px of text drawn in that font.
  function measureWith(font) {
    return function (text) {
      var ctx = measureContexts[font];
      if (!ctx) {
        ctx = measureContexts[font] = document.createElement('canvas').getContext('2d');
        ctx.font = font;
      }
      return ctx.measureText(text).width;
    };
  }

  var measureText = measureWith(GRAPH_FONT); // node names
  var measureEdgeText = measureWith(EDGE_FONT_SIZE + 'px ' + GRAPH_FONT_FAMILY); // edge labels

  /*
   * Cytoscape internals this file relies on (lib/cytoscape.min.js 3.35.1;
   * recheck all of these after a library upgrade, and time the par1000
   * (1,000 connections between two nodes) and loops3000 (3,000 loops on one
   * node) test files again):
   *   - a style set with .style() on an element of a collection made with
   *     { removed: true } survives restore() (drawRoutedEdges);
   *   - an edge outside the graph is treated as a loop, so setting the
   *     style of an edge between two different nodes there would make
   *     Cytoscape redo it as a loop; those styles are set after restore(),
   *     and the stylesheet's curve-style must match routeStyle's so that
   *     doing so is quick;
   *   - CY_LABEL_BOUNDS_MARGIN is the marginOfError of 2 that Cytoscape's
   *     bounds code (bounds.mjs) adds around a label;
   *   - destroy() and then a new instance in the same container works and
   *     leaves nothing of the old graph behind (syncGraph);
   *   - an exception thrown in a layout's stop callback is not caught by
   *     Cytoscape: it comes out of layout.run() (checked in Chrome), so a
   *     failure while drawing the edges reaches finishOpen, which puts the
   *     previous ontology back;
   *   - (Task 11) a label is not drawn at all while its font size times
   *     the zoom (rounded up to a power of two, times the pixel ratio) is
   *     below min-zoomed-font-size, and that property does not change an
   *     element's bounds (the label-hiding classes);
   *   - cy.fit() stops at minZoom and maxZoom (fitGraph lowers minZoom
   *     first), and cy.viewport() ignores a zoom outside them (syncGraph
   *     keeps a saved zoom inside);
   *   - only edges are pannable by default (syncGraph adds nodes with
   *     pannable: true); "scrollzoom", "pinchzoom" and "dragpan" are
   *     emitted only for the user's gestures, not for a plain click;
   *   - (Task 13) a click on a pannable node emits "tap" with the node as
   *     target (the core for empty space), and a drag that pans emits no
   *     "tap"; a click on the graph does not focus #graph; the outline-*
   *     node styles exist; arrowSize copies getArrowWidth; removeStyle with
   *     property names removes only those bypasses (the route styles stay);
   *   - (Task 13 fixes) "tapstart" and "tapend" come for every left-button
   *     press and release (tapend before tap); a press moved 4px or more
   *     gets no "tap", and panning starts only on the move after that
   *     (onPressEnd); restyling a loop, or any style change on its node,
   *     costs time that grows with the square of the loops on that node
   *     (recalculateRenderedStyle calls parallelEdges for each one), and
   *     a width change costs far more (WIDE_EDGE_LIMIT); a style change
   *     stops the cached layers being used until they are redrawn
   *     (scheduleZoomWidths).
   */

  // Creates the Cytoscape instance when it is needed (so the page starts
  // without drawing anything), with its listeners. Returns null if the
  // library is missing. With hasNodes false (an empty graph) the user can't
  // zoom or pan it, so there is no stray view to keep for the next graph;
  // every redraw makes a new instance, so they come back with the nodes.
  function ensureGraph(hasNodes) {
    if (cy) return cy;
    if (typeof window.cytoscape !== 'function') {
      showMessage('The graph library in lib/ could not be loaded.', { error: true });
      return null;
    }
    cy = window.cytoscape(Object.assign({
      container: el.graph,
      elements: [],
      style: GRAPH_STYLE
    }, GRAPH_OPTIONS, hasNodes ? {} : { userZoomingEnabled: false, userPanningEnabled: false }));
    labelsHidden = null; // a new instance has no label classes yet
    lastSize = graphSize();
    // Only the user's own gestures move the view; Fit, an open and New
    // put it back (see state.viewMoved). Only a view that is shown counts:
    // a gesture on an empty graph has nothing to keep.
    cy.on('scrollzoom pinchzoom dragpan', function () {
      if (viewShown()) state.viewMoved = true;
      press.moved = true;
      cancelHoverTip();
      // During the glide after an edit the user's gesture wins: the nodes
      // still glide, but the view stays where the user puts it.
      if (animation) animation.viewTo = null;
    });
    // Cytoscape watches its box and fires "resize" when the window, the
    // message line or the changes notice changes its size, and also when
    // an attribute of #graph changes (renderStatus sets its aria-label on
    // every render), so onGraphResize checks that the size really changed.
    cy.on('resize', onGraphResize);
    // Labels hide and show as the zoom crosses the readable size; this
    // does real work only when it does (see applyLabelVisibility). The
    // highlight's widths follow the zoom (see applyZoomWidths).
    cy.on('zoom', function () {
      applyLabelVisibility();
      scheduleZoomWidths();
    });
    // Task 13: selecting with a click or tap, the hover tip, and keeping
    // a shown tip beside its node as the view moves. (Two-argument on(),
    // with the target checked in the handler.)
    press = { cy: cy, target: null, active: false, moved: false, tapped: false };
    cy.on('tapstart', onPressStart);
    cy.on('tap', onGraphTap);
    cy.on('tapend', onPressEnd);
    cy.on('dbltap', onGraphDblTap);
    cy.on('mouseover', onNodeOver);
    cy.on('mouseout', onNodeOut);
    cy.on('viewport', scheduleTipPosition);
    return cy;
  }

  // The graph area's size in px, as Cytoscape sees it.
  function graphSize() {
    return { w: cy.width(), h: cy.height() };
  }

  // The size last seen by onGraphResize (or when the instance was made).
  var lastSize = null;

  // When the graph area really changes size: refit if the user hasn't
  // moved the view, else pan so the same point stays in the centre.
  function onGraphResize() {
    var size = graphSize();
    var d = resizePan(lastSize, size);
    lastSize = size;
    if (!d) return; // Cytoscape also fires "resize" with no change: the glide goes on
    finishAnimation();
    if (state.drawnKey === null) return; // still drawing
    if (state.viewMoved) {
      cy.panBy(d);
    } else {
      fitGraph();
      applyLabelVisibility();
    }
  }

  /*
   * Fits the whole graph in view, but never zooms in past MAX_FIT_ZOOM, so
   * a small graph is not drawn huge, and sets the zoom limits from that fit
   * (zoomLimits). Cytoscape's fit stops at minZoom, so that is lowered
   * first. Never calls cy.resize(), which fires "resize" and would call
   * this again.
   */
  function fitGraph() {
    if (cy.elements().length === 0) return;
    cy.minZoom(1e-50); // Cytoscape's own lowest zoom
    cy.fit(undefined, FIT_PADDING);
    if (cy.zoom() > MAX_FIT_ZOOM) {
      cy.zoom(MAX_FIT_ZOOM);
      cy.center();
    }
    cy.minZoom(zoomLimits(cy.zoom()).min);
  }

  // True when the graph is drawn and has nodes, so the view controls show.
  function viewShown() {
    return !!cy && state.drawnKey !== null && !!state.drawnDoc && state.drawnDoc.nodes.length > 0;
  }

  // The current zoom and pan, to put back after a redraw, with the size
  // of the graph area they were for (see syncGraph).
  function captureView() {
    var pan = cy.pan();
    return { zoom: cy.zoom(), pan: { x: pan.x, y: pan.y }, size: graphSize() };
  }

  // "Fit to screen" and the 0 key. Like the keys, nothing happens while a
  // file is opening.
  function onFit() {
    if (busyNow || !viewShown()) return;
    finishAnimation();
    state.viewMoved = false;
    fitGraph();
    applyLabelVisibility();
  }

  // The zoom buttons and keys: one step in or out about the centre of the
  // graph area. Nothing happens at a limit or while a file is opening.
  function zoomView(direction) {
    if (busyNow || !viewShown()) return;
    finishAnimation();
    var next = zoomStep(cy.zoom(), direction, { min: cy.minZoom(), max: cy.maxZoom() });
    if (next === null) return;
    state.viewMoved = true;
    var size = graphSize();
    cy.zoom({ level: next, renderedPosition: { x: size.w / 2, y: size.h / 2 } });
    applyLabelVisibility();
  }

  // The label classes on the current instance ({ names, edgeLabels }, as
  // labelVisibility gives), or null when it has none.
  var labelsHidden = null;

  /*
   * Hides or shows the node names and connection labels for the current
   * zoom (labelVisibility), and updates the note under the graph and the
   * zoom buttons. The classes change, in one batch, only when the zoom
   * crosses a threshold, so this is cheap on every zoom event. Does
   * nothing while the graph is being drawn.
   */
  function applyLabelVisibility() {
    if (!viewShown()) return;
    var now = labelVisibility(cy.zoom());
    var was = labelsHidden || { names: false, edgeLabels: false };
    if (now.names !== was.names || now.edgeLabels !== was.edgeLabels) {
      inBatch(function () {
        if (now.names !== was.names) {
          if (now.names) cy.nodes().addClass('names-hidden');
          else cy.nodes().removeClass('names-hidden');
        }
        if (now.edgeLabels !== was.edgeLabels) {
          if (now.edgeLabels) cy.edges().addClass('edge-labels-hidden');
          else cy.edges().removeClass('edge-labels-hidden');
        }
      });
    }
    labelsHidden = now;
    setZoomNote(zoomNoteText(now));
    renderZoomButtons();
    renderSelectionNote(); // a selected connection is named there while labels are hidden
  }

  // Sets an attribute only when it changes (null removes it).
  function setAttr(node, name, value) {
    if (node.getAttribute(name) === value) return;
    if (value === null) node.removeAttribute(name);
    else node.setAttribute(name, value);
  }

  function setZoomNote(text) {
    if (el.zoomNote && el.zoomNote.textContent !== text) el.zoomNote.textContent = text;
  }

  // At a zoom limit, its button says so and does nothing (aria-disabled,
  // not disabled, so it keeps focus and its tooltip).
  function renderZoomButtons() {
    if (!el.btnZoomOut || !el.btnZoomIn) return;
    var at = zoomAtLimits(cy.zoom(), { min: cy.minZoom(), max: cy.maxZoom() });
    setAttr(el.btnZoomOut, 'aria-disabled', at.out ? 'true' : null);
    setAttr(el.btnZoomIn, 'aria-disabled', at.in ? 'true' : null);
    var outTitle = at.out ? 'Zoomed out as far as it goes' : 'Zoom out (\u2212)';
    var inTitle = at.in ? 'Zoomed in as far as it goes' : 'Zoom in (+)';
    if (el.btnZoomOut.title !== outTitle) el.btnZoomOut.title = outTitle;
    if (el.btnZoomIn.title !== inTitle) el.btnZoomIn.title = inTitle;
  }

  // Shows the view controls only when there is a graph to move, with the
  // labels, note and buttons to match.
  function renderView() {
    var shown = viewShown();
    if (el.viewControls) el.viewControls.hidden = !shown;
    // The grab cursor (style.css) only when there is a graph to drag.
    setAttr(el.graph, 'data-movable', shown ? 'true' : null);
    // One Tab stop, only while there are nodes to move between.
    setAttr(el.graph, 'tabindex', shown ? '0' : null);
    // The note keeps its place in the footer while the graph is shown, even
    // with nothing selected, so selecting never changes the graph's size.
    if (el.selectionNote) el.selectionNote.hidden = !shown;
    if (shown) {
      applyLabelVisibility();
    } else {
      setZoomNote('');
      hideTip();
    }
  }

  // Runs fn inside cy.batch. Cytoscape's batch does not end its batch if
  // fn throws, which would leave the graph never redrawn, so the error is
  // caught inside and thrown again once the batch has ended.
  function inBatch(fn) {
    var failed = null;
    cy.batch(function () {
      try {
        fn();
      } catch (e) {
        failed = { error: e };
      }
    });
    if (failed) throw failed.error;
  }

  /*
   * Once the nodes are in place, works out every edge's shape (see
   * routeEdges) and draws all the edges (edgeDefs: docToElements edges, in
   * file order) with their shapes. Only the edges the layout pulls on are
   * in the graph before (Hierarchy's ranking edges, or Network's
   * layoutEdges); they are drawn again here, so the edges stay in file
   * order.
   *
   * Speed: Cytoscape recalculates every edge between the same two nodes
   * whenever it asks for an edge's label size, sets a loop's shape (or works
   * out its style for the first time) in the graph, so doing that edge by
   * edge takes time that grows with the square of the number of such edges
   * (minutes for thousands of loops on one node). So label sizes come from
   * edgeLabelBox; the edges are made outside the graph, where loops are
   * given their shapes, and then put in all at once. Edges between two
   * different nodes are given their shapes after that (Cytoscape treats an
   * edge outside the graph as a loop), which is quick as the stylesheet
   * already draws them unbundled, as their shapes do.
   */
  function drawRoutedEdges(edgeDefs) {
    var nodes = cy.nodes().map(function (n) {
      var p = n.position();
      return { id: n.id(), x: p.x, y: p.y, w: n.data('w'), h: n.data('h') };
    });
    var edges = edgeDefs.map(function (def) {
      var d = def.data;
      var box = edgeLabelBox(d.text, measureEdgeText);
      return { id: d.id, source: d.source, target: d.target, rank: d.rank, labelW: box.w, labelH: box.h };
    });
    var routes = routeEdges(nodes, edges);
    inBatch(function () {
      cy.edges().remove();
      var eles = cy.collection(edgeDefs, { removed: true });
      routes.forEach(function (r) {
        if (r.loop) eles.getElementById(r.id).style(routeStyle(r));
      });
      eles.restore();
      routes.forEach(function (r) {
        if (!r.loop) eles.getElementById(r.id).style(routeStyle(r));
      });
    });
  }

  // Throws the graph away. Removing elements from Cytoscape one bundle at a
  // time is slow for many edges between the same two nodes (about 4 s for
  // 3,000 loops), while a new instance takes a few ms.
  function destroyGraph() {
    cancelAnimation();
    if (!cy) return;
    var old = cy;
    cy = null;
    old.destroy();
  }

  // True when the Network layout library (fcose, with layout-base and
  // cose-base) loaded: it registers itself with Cytoscape as it loads.
  function networkAvailable() {
    return typeof window.cytoscapeFcose === 'function';
  }

  // Moves the nodes apart where their boxes overlap (separateNodes), after
  // the Network layout.
  function separateDrawnNodes() {
    var nodes = cy.nodes().map(function (n) {
      var p = n.position();
      return { id: n.id(), x: p.x, y: p.y, w: n.data('w'), h: n.data('h') };
    });
    var moved = new Map();
    separateNodes(nodes, NETWORK_NODE_GAP).forEach(function (n, i) {
      if (n.x !== nodes[i].x || n.y !== nodes[i].y) moved.set(n.id, { x: n.x, y: n.y });
    });
    if (moved.size === 0) return;
    inBatch(function () {
      cy.nodes().map(function (n) {
        var p = moved.get(n.id());
        if (p) n.position(p);
        return null;
      });
    });
  }

  /*
   * Redraws the graph from doc and arranges it in state.layout, in a new
   * Cytoscape instance (once the graph has been created, it always exists:
   * an empty doc gives an empty graph). Throws if the graph library fails;
   * the caller puts things back. If the user has moved the view, the
   * redrawn graph keeps its zoom and pan; otherwise it is fitted.
   *
   * Task 14 keeps recreating the instance for every edit rather than
   * changing the elements of the old one: edge ids contain names, so a
   * rename would change many elements anyway, and removing many edges from
   * an instance is slow (see destroyGraph). After an edit (adjust given,
   * only from commitHistory) the new instance starts where the old one
   * left off and glides to the new arrangement:
   *   adjust: { renamed: { from, to } | null, at: { x, y } | null,
   *             reveal: name | null }
   *   - every node starts at its old position (carried through a rename);
   *     a new node starts at `at`, else between its neighbours, else at
   *     the centre of the view (startPositions);
   *   - Network runs fcose from those positions (randomize: false, still
   *     seeded); Hierarchy runs dagre as always;
   *   - the edges are routed once, at the final positions;
   *   - the view: refitted if the user has not moved it, else kept, and
   *     panned to show adjust.reveal if that node would be off screen;
   *   - the nodes and the view are then put back where they were and
   *     glide to the end over ANIMATE_MS (startAnimation), all in this one
   *     task, so nothing is painted in between.
   * Opening, New, layout and Rank by changes, and redraws after a failure,
   * give no adjust: a fresh, seeded, fitted drawing with no glide.
   */
  function syncGraph(doc, adjust) {
    if (doc === state.drawnDoc) return;
    if (doc.nodes.length === 0 && !cy) {
      state.drawnDoc = doc;
      return;
    }
    var network = state.layout === LAYOUT_NETWORK;
    // Network ranks nothing (every edge has rank: false).
    var elements = docToElements(doc, network ? null : state.rankLabel, measureText, measureEdgeText);
    var key = graphKey(elements, state.layout, state.rankLabel);
    if (cy && key === state.drawnKey) {
      // Nothing drawn changes (such as removing a connection to a missing
      // node, which is not drawn, or a description), so the graph is kept
      // as it is.
      state.drawnDoc = doc;
      return;
    }
    finishAnimation();
    var adjusting = !!adjust && !!cy && state.drawnKey !== null && elements.nodes.length > 0 && cy.nodes().length > 0;
    var start = null; // Map of node id -> where it starts gliding from
    var startView = null;
    if (adjusting) {
      startView = captureView();
      start = startPositions(elements, capturePositions(adjust.renamed), adjust.at, viewCentre());
    }
    // The view to put back. A half-drawn graph (drawnKey null after a
    // failure) has no view worth keeping, so the one saved before stays.
    if (cy && state.drawnKey !== null) state.savedView = captureView();
    state.drawnDoc = null; // until the drawing is finished
    state.drawnKey = null;
    destroyGraph();
    if (!ensureGraph(elements.nodes.length > 0)) return;
    // The other edges are drawn once the layout is done (drawRoutedEdges).
    var pulling = network ? layoutEdges(elements.edges) : elements.edges.filter(function (e) { return e.data.rank; });
    inBatch(function () {
      // Nodes can't be grabbed, and dragging on one pans the view as on
      // empty space (Cytoscape makes only edges pannable by default).
      cy.add(elements.nodes.map(function (n) {
        var def = Object.assign({ pannable: true }, n);
        if (start) {
          var p = start.get(n.data.id);
          def.position = { x: p.x, y: p.y };
        }
        return def;
      }));
      cy.add(pulling);
    });
    var edgesDrawn = false;
    if (elements.nodes.length > 0 && network) {
      // Every node takes part, pulled by one edge per connected pair; the
      // gap along an edge leaves room for the widest label. The start is
      // random, so it is seeded. After an edit it starts from where the
      // nodes are (randomize: false), so they move as little as fcose lets
      // them.
      var networkLayout = Object.assign({}, NETWORK_LAYOUT, {
        idealEdgeLength: labelGap(elements.edges, measureEdgeText),
        // Runs before run() returns, as nothing is animated.
        stop: function () {
          if (edgesDrawn) return;
          edgesDrawn = true;
          separateDrawnNodes();
          drawRoutedEdges(elements.edges);
        }
      }, adjusting ? { randomize: false } : {});
      withSeededRandom(NETWORK_SEED, function () {
        cy.nodes().union(cy.edges()).layout(networkLayout).run();
      });
    } else if (elements.nodes.length > 0) {
      // Every node takes part; only the ranking edges shape the hierarchy.
      // The gap between nodes in a row leaves room for the other labels.
      var layout = Object.assign({}, HIERARCHY_LAYOUT, {
        nodeSep: labelGap(elements.edges, measureEdgeText),
        // Runs before run() returns, as nothing is animated.
        stop: function () {
          if (edgesDrawn) return;
          edgesDrawn = true;
          drawRoutedEdges(elements.edges);
        }
      });
      cy.nodes().union(cy.edges('[?rank]')).layout(layout).run();
    }
    // (Task 19: pinned nodes are put back at their pinned positions here,
    // before the edges are drawn.)
    if (!edgesDrawn) {
      // The layout did not call stop at once: draw all the edges anyway, in
      // file order, with the stylesheet's shapes.
      edgesDrawn = true;
      inBatch(function () {
        cy.edges().remove();
        cy.add(elements.edges);
      });
    }
    // The box may have changed since Cytoscape last looked. Done while
    // drawnKey is still null, so onGraphResize only notes the size (and
    // the zoom events below leave the labels to renderView).
    cy.resize();
    if (elements.nodes.length === 0) {
      // Nothing left to look at: the next graph starts fitted.
      state.viewMoved = false;
      state.savedView = null;
    }
    fitGraph(); // also sets the zoom limits
    if (state.viewMoved && state.savedView) {
      var v = state.savedView;
      var zoom = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), v.zoom));
      var pan = { x: v.pan.x, y: v.pan.y };
      var size = graphSize();
      var from = v.size || size;
      if (zoom !== v.zoom || from.w !== size.w || from.h !== size.h) {
        // The zoom was brought inside the new limits, or the graph area
        // has another size now (such as while the view controls are
        // hidden after a failed drawing; when they come back,
        // onGraphResize pans by half the change): keep the point that was
        // in the centre of the graph area there.
        var cx = (from.w / 2 - v.pan.x) / v.zoom;
        var cyy = (from.h / 2 - v.pan.y) / v.zoom;
        pan = { x: size.w / 2 - cx * zoom, y: size.h / 2 - cyy * zoom };
      }
      cy.viewport({ zoom: zoom, pan: pan });
      // After an edit, a node that would end up off screen (such as one
      // just added or renamed) is brought into view.
      if (adjusting && adjust.reveal !== null && adjust.reveal !== undefined) {
        var shown = nodeElement(adjust.reveal);
        var d = shown ? panToShow(renderedBox(shown), size, REVEAL_MARGIN) : null;
        if (d) cy.panBy(d);
      }
    } else if (adjust && elements.nodes.length > 0 && elements.nodes.length <= 2 && cy.zoom() > ADJUST_FIT_ZOOM) {
      // A first or second node added by an edit is not drawn huge.
      cy.zoom(ADJUST_FIT_ZOOM);
      cy.center();
    }
    // Last, so a failure above never leaves a glide running.
    if (adjusting && animationAllowed()) startAnimation(start, startView);
    state.drawnDoc = doc;
    state.drawnKey = key;
    // renderView then sets the label classes for this zoom.
  }

  // Every drawn node's name and centre (graph px), with a renamed node
  // under its new name (renamed: { from, to } or null).
  function capturePositions(renamed) {
    var known = new Map();
    cy.nodes().map(function (n) {
      var name = n.data('name');
      if (renamed && name === renamed.from) name = renamed.to;
      var p = n.position();
      known.set(name, { x: p.x, y: p.y });
      return null;
    });
    return known;
  }

  /*
   * The glide after an edit. ANIMATE_MS long, eased (easeInOut), one step
   * per animation frame (stepAnimation). Big graphs jump instead: when the
   * first frame comes more than ANIMATE_SLOW_MS after the glide was set
   * up, or the gap between the first two frames is longer than that, the
   * glide ends at once (finishAnimation). Never with reduced motion, in a
   * hidden tab, or where matchMedia or requestAnimationFrame is missing.
   * Anything that reads or sets the nodes' positions or the view first
   * ends a glide (finishAnimation).
   */
  var ANIMATE_MS = 300;
  var ANIMATE_SLOW_MS = 60;
  var ADJUST_FIT_ZOOM = 1;
  var animation = null; // { cy, from, to, viewFrom, viewTo, minZoom, frame, created, started, last }

  function animationAllowed() {
    try {
      if (typeof window.matchMedia !== 'function' || typeof requestAnimationFrame !== 'function') return false;
      if (document.hidden) return false;
      return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  // start: Map of node id -> { x, y } where each node starts; startView:
  // the view before the edit. The nodes are at their final positions and
  // the view is final when this is called; both are put back to the start
  // here, in one batch.
  function startAnimation(start, startView) {
    var to = new Map();
    cy.nodes().map(function (n) {
      var p = n.position();
      to.set(n.id(), { x: p.x, y: p.y });
      return null;
    });
    var pan = cy.pan();
    var viewTo = { zoom: cy.zoom(), pan: { x: pan.x, y: pan.y } };
    var minZoom = cy.minZoom();
    inBatch(function () {
      cy.nodes().map(function (n) {
        var p = start.get(n.id());
        if (p) n.position({ x: p.x, y: p.y });
        return null;
      });
    });
    cy.minZoom(Math.min(minZoom, startView.zoom));
    cy.viewport({ zoom: startView.zoom, pan: { x: startView.pan.x, y: startView.pan.y } });
    quietWarnings(true);
    animation = {
      cy: cy, from: start, to: to,
      viewFrom: { zoom: startView.zoom, pan: { x: startView.pan.x, y: startView.pan.y } }, viewTo: viewTo,
      minZoom: minZoom, frame: null, created: clock(), started: null, last: null
    };
    animation.frame = requestAnimationFrame(stepAnimation);
  }

  function stepAnimation() {
    var a = animation;
    if (!a) return;
    a.frame = null;
    if (a.cy !== cy || !cy) {
      cancelAnimation();
      return;
    }
    var now = clock();
    if (a.started === null) {
      // The first frame: slow to come means a big graph, which jumps.
      if (now - a.created > ANIMATE_SLOW_MS * 4) {
        finishAnimation();
        return;
      }
      a.started = now;
    } else if (a.last === a.started && now - a.last > ANIMATE_SLOW_MS) {
      finishAnimation();
      return;
    }
    a.last = now;
    var t = Math.min(1, (now - a.started) / ANIMATE_MS);
    if (t >= 1) {
      finishAnimation();
      return;
    }
    var e = easeInOut(t);
    inBatch(function () {
      cy.nodes().map(function (n) {
        var from = a.from.get(n.id());
        var to = a.to.get(n.id());
        if (from && to) n.position({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
        return null;
      });
    });
    if (a.viewTo) cy.viewport(tweenView(a.viewFrom, a.viewTo, e));
    a.frame = requestAnimationFrame(stepAnimation);
  }

  // Ends a glide at once: every node at its final position, the final view
  // (unless the user has moved it meanwhile), the zoom limits back, and the
  // labels, highlight widths and tip for that view.
  function finishAnimation() {
    var a = animation;
    if (!a) return;
    cancelAnimation();
    if (a.cy !== cy || !cy) return;
    inBatch(function () {
      cy.nodes().map(function (n) {
        var p = a.to.get(n.id());
        if (p) n.position({ x: p.x, y: p.y });
        return null;
      });
    });
    if (a.viewTo) cy.viewport({ zoom: a.viewTo.zoom, pan: { x: a.viewTo.pan.x, y: a.viewTo.pan.y } });
    cy.minZoom(a.minZoom);
    var z = cy.zoom();
    if (!a.viewTo && (z < cy.minZoom() || z > cy.maxZoom())) {
      // The user zoomed out past the restored limit mid-glide.
      cy.zoom({ level: Math.min(cy.maxZoom(), Math.max(cy.minZoom(), z)), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    }
    applyLabelVisibility();
    applyZoomWidths();
    positionTip();
  }

  // Stops a glide where it is (the graph is being thrown away).
  function cancelAnimation() {
    var a = animation;
    if (!a) return;
    animation = null;
    if (a.frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(a.frame);
    quietWarnings(false);
  }

  // Mid-glide two nodes may pass through each other, and Cytoscape then
  // warns in the console that an edge between them can't be drawn; that
  // is expected, so its warnings are off while a glide runs.
  function quietWarnings(quiet) {
    if (window.cytoscape && typeof window.cytoscape.warnings === 'function') window.cytoscape.warnings(!quiet);
  }

  // ------------------------------------------------------------ selection

  /*
   * The selected node (state.selected) is highlighted in the graph and
   * shown in the panel; the node with keyboard focus (state.focused) has a
   * ring while the graph has focus and the last input was a key (set on
   * any keydown, cleared on pointerdown), as :focus-visible does.
   */
  var keyboardMode = false;
  var lastPointerType = 'mouse';
  var pointerDown = false;
  var pressInGraph = false; // the press now down started on the graph
  var blurDeferred = false; // a panel box lost focus to that press; the tap applies its typing

  function docNow() {
    return Model.currentDoc(state.history);
  }

  function graphFocused() {
    return document.activeElement === el.graph;
  }

  // The graph node with that name (a collection), or null. Found by id,
  // never by a selector.
  function nodeElement(name) {
    if (!cy || typeof name !== 'string') return null;
    var n = cy.getElementById(nodeId(name));
    return n && n.length > 0 ? n : null;
  }

  function isNodeTarget(t) {
    return !!t && t !== cy && typeof t.isNode === 'function' && t.isNode();
  }

  // Every node's name and centre (graph px), in file order.
  function nodePoints() {
    return cy.nodes().map(function (n) {
      var p = n.position();
      return { id: n.data('name'), x: p.x, y: p.y };
    });
  }

  // The graph point at the centre of the view.
  function viewCentre() {
    var size = graphSize();
    var pan = cy.pan();
    var z = cy.zoom();
    return { x: (size.w / 2 - pan.x) / z, y: (size.h / 2 - pan.y) / z };
  }

  // A node's box on screen, in the graph's own px.
  function renderedBox(node) {
    return node.renderedBoundingBox({ includeLabels: false, includeOverlays: false });
  }

  /*
   * Pans, without animating, so the node is at least REVEAL_MARGIN px
   * inside the view (panToShow); with onlyIfHidden, only when part of it
   * is out of view. Panning counts as moving the view (viewMoved), except
   * with notMoved (focus coming into the graph shows its starting node
   * without that counting as the user moving the view).
   */
  var REVEAL_MARGIN = 40;

  function revealNode(name, onlyIfHidden, notMoved) {
    finishAnimation();
    var node = nodeElement(name);
    if (!node || !viewShown()) return;
    var box = renderedBox(node);
    var size = graphSize();
    if (onlyIfHidden && box.x1 >= 0 && box.y1 >= 0 && box.x2 <= size.w && box.y2 <= size.h) return;
    var d = panToShow(box, size, REVEAL_MARGIN);
    if (!d) return;
    if (!notMoved) state.viewMoved = true;
    cy.panBy(d);
  }

  /*
   * The highlight on the current instance: which node has the sel class,
   * which has the focus ring, the selected node's connections whose width
   * follows the highlight (wide: a collection, or null), and which have
   * zoom-scaled widths (styled). A new instance starts with none.
   */
  function noHighlight() {
    return { cy: cy, selected: null, ring: null, conn: null, wide: null, thinNode: false, styled: null, widthsKey: null, manyLoops: null };
  }

  var highlight = { cy: null, selected: null, ring: null, conn: null, wide: null, thinNode: false, styled: null, widthsKey: null, manyLoops: null };

  /*
   * The nodes with more than WIDE_EDGE_LIMIT loops, and those loops, on
   * this instance (worked out once). Any class change on such a node or
   * one of its loops makes Cytoscape redo all its loops (about 1 s for
   * 3,000), so they are never faded: only selecting the node itself
   * changes their classes.
   */
  function manyLoops() {
    if (highlight.manyLoops) return highlight.manyLoops;
    var counts = new Map();
    cy.edges().forEach(function (e) {
      var s = e.data('source');
      if (s === e.data('target')) counts.set(s, (counts.get(s) || 0) + 1);
    });
    var nodes = cy.nodes().filter(function (node) { return (counts.get(node.id()) || 0) > WIDE_EDGE_LIMIT; });
    var loops = cy.edges().filter(function (e) {
      var s = e.data('source');
      return s === e.data('target') && (counts.get(s) || 0) > WIDE_EDGE_LIMIT;
    });
    highlight.manyLoops = { nodes: nodes, loops: loops };
    return highlight.manyLoops;
  }

  /*
   * Shows the selection and the focus ring in the graph with classes (see
   * GRAPH_STYLE): sel on the selected node, hl on the connections touching
   * it (loops too), with hl-thin on those whose width stays (loops, and
   * all of them past WIDE_EDGE_LIMIT), sel-thin too on a selected node
   * with more loops than that, dim on every other node and
   * dim-edge on every other connection (also those between two
   * neighbours), except nodes with more loops than that and their loops
   * (see manyLoops); focus-ring on the focused node while the graph has
   * keyboard focus. Does nothing when neither has changed on this
   * instance; class changes are made in one batch, on only the elements
   * whose classes change.
   */
  /*
   * addClasses / removeClasses(elements, names) -> add or remove the
   * space-separated classes on only the elements that lack one of them /
   * have one of them. Cytoscape restyles every element it is given, even
   * one whose classes stay the same, and restyling one of a node's loops
   * redoes all of them (see WIDE_EDGE_LIMIT).
   */
  function addClasses(elements, names) {
    var list = names.split(' ');
    var change = elements.filter(function (e) {
      return list.some(function (k) { return !e.hasClass(k); });
    });
    if (change.length > 0) change.addClass(names);
  }

  function removeClasses(elements, names) {
    var list = names.split(' ');
    var change = elements.filter(function (e) {
      return list.some(function (k) { return e.hasClass(k); });
    });
    if (change.length > 0) change.removeClass(names);
  }

  function applyHighlight() {
    if (!viewShown()) return;
    if (highlight.cy !== cy) highlight = noHighlight();
    var selected = nodeElement(state.selected) ? state.selected : null;
    var ring = (graphFocused() && keyboardMode && nodeElement(state.focused)) ? state.focused : null;
    // Task 17: the selected connection's edge id (csel), when it is drawn.
    var conn = state.conn ? edgeId(state.conn.from, state.conn.to, state.conn.label) : null;
    if (conn !== null && cy.getElementById(conn).length === 0) conn = null;
    if (selected === highlight.selected && ring === highlight.ring && conn === highlight.conn) return;
    var was = { selected: highlight.selected, ring: highlight.ring, conn: highlight.conn };
    var wide = highlight.wide;
    var thinNode = highlight.thinNode;
    inBatch(function () {
      if (selected !== was.selected) {
        var node = nodeElement(selected);
        if (!node) {
          removeClasses(cy.elements(), 'sel sel-thin hl hl-thin dim dim-edge');
          wide = null;
          thinNode = false;
        } else {
          var keep = node.closedNeighborhood().nodes();
          var touching = node.connectedEdges();
          wide = touching.filter(function (e) { return e.data('source') !== e.data('target'); });
          var loops = touching.difference(wide);
          var thin = wide.length > WIDE_EDGE_LIMIT ? touching : loops;
          if (wide.length > WIDE_EDGE_LIMIT) wide = null;
          thinNode = loops.length > WIDE_EDGE_LIMIT;
          var old = nodeElement(was.selected);
          if (old) removeClasses(old, 'sel sel-thin');
          var unfaded = manyLoops();
          addClasses(cy.nodes().difference(keep).difference(unfaded.nodes), 'dim');
          removeClasses(keep, 'dim');
          addClasses(node, thinNode ? 'sel sel-thin' : 'sel');
          var others = cy.edges().difference(touching);
          removeClasses(others, 'hl hl-thin');
          addClasses(others.difference(unfaded.loops), 'dim-edge');
          // Both classes at once on the thin ones, so their width never
          // changes on the way.
          removeClasses(thin, 'dim-edge');
          addClasses(thin, 'hl hl-thin');
          var rest = touching.difference(thin);
          removeClasses(rest, 'dim-edge hl-thin');
          addClasses(rest, 'hl');
        }
      }
      if (ring !== was.ring) {
        var before = nodeElement(was.ring);
        if (before) removeClasses(before, 'focus-ring');
        var now = nodeElement(ring);
        if (now) addClasses(now, 'focus-ring');
      }
      if (conn !== was.conn) {
        if (was.conn !== null) removeClasses(cy.getElementById(was.conn), 'csel');
        if (conn !== null) addClasses(cy.getElementById(conn), 'csel');
      }
    });
    highlight.selected = selected;
    highlight.ring = ring;
    highlight.conn = conn;
    highlight.wide = wide;
    highlight.thinNode = thinNode;
    applyZoomWidths();
  }

  /*
   * Keeps the highlight visible when zoomed out: on only the selected
   * node (unless it is sel-thin), its connections whose width follows the
   * highlight (wide) and the
   * focused node, sets the widths that zoomWidths gives for widthZoom of
   * the zoom, as bypasses (removed again, by name, so the edges' route
   * styles stay), when they are wider than the class rules' own. Does
   * nothing when nothing would change, so while zooming the widths change
   * only when the zoom crosses a step of widthZoom.
   */
  function applyZoomWidths() {
    if (!cy || highlight.cy !== cy) return;
    var w = zoomWidths(widthZoom(cy.zoom()));
    var wantSel = (w.border > SELECTED_BORDER || w.line > HIGHLIGHT_WIDTH) ? highlight.selected : null;
    var wantBorder = wantSel !== null && !highlight.thinNode;
    var wantRing = w.outline > FOCUS_OUTLINE ? highlight.ring : null;
    var wantEdges = wantSel === null ? null : highlight.wide;
    var key = JSON.stringify([wantSel, wantBorder, wantRing, wantSel === null ? 0 : w.border, wantSel === null ? 0 : w.line,
      wantRing === null ? 0 : w.outline]);
    if (key === highlight.widthsKey) return;
    var styled = highlight.styled || { sel: null, border: false, ring: null, edges: null };
    inBatch(function () {
      var oldSel = styled.border ? nodeElement(styled.sel) : null;
      if (oldSel) oldSel.removeStyle('border-width');
      if (styled.edges) styled.edges.removeStyle('width arrow-scale');
      var oldRing = nodeElement(styled.ring);
      if (oldRing) oldRing.removeStyle('outline-width outline-offset');
      var sel = nodeElement(wantSel);
      if (sel && wantBorder) sel.style('border-width', w.border);
      if (sel && wantEdges && wantEdges.length > 0) wantEdges.style({ 'width': w.line, 'arrow-scale': w.arrowScale });
      var ring = nodeElement(wantRing);
      if (ring) ring.style({ 'outline-width': w.outline, 'outline-offset': w.offset });
    });
    highlight.styled = { sel: wantSel, border: wantBorder, ring: wantRing, edges: wantSel === null ? null : wantEdges };
    highlight.widthsKey = key;
  }

  /*
   * On zoom, the widths follow once the zoom has rested for
   * ZOOM_WIDTHS_DELAY_MS. Any style change makes Cytoscape stop drawing
   * from its cached layers until it has redrawn them, so changing widths
   * while the zoom is still moving would make every frame slow.
   */
  var ZOOM_WIDTHS_DELAY_MS = 150;
  var widthsTimer = null;

  function scheduleZoomWidths() {
    if (!cy || highlight.cy !== cy) return;
    var styled = highlight.styled || {};
    if (highlight.selected === null && highlight.ring === null && !styled.sel && !styled.ring) return;
    if (widthsTimer !== null) clearTimeout(widthsTimer);
    widthsTimer = setTimeout(function () {
      widthsTimer = null;
      applyZoomWidths();
    }, ZOOM_WIDTHS_DELAY_MS);
  }

  // Says text in #graph-live (a polite live region). The same text twice
  // in a row gets a no-break space, so it is read again.
  function announce(text) {
    if (!el.graphLive || !text) return;
    el.graphLive.textContent = el.graphLive.textContent === text ? text + '\u00A0' : text;
  }

  // The graph's accessible name, with the selected node (set only when it
  // changes: an attribute change on #graph makes Cytoscape check its size).
  function renderGraphLabel(doc) {
    setAttr(el.graph, 'aria-label', graphLabel(state.fileName, doc, state.layout, state.rankLabel, state.selected));
  }

  // "Selected: Dog" under the graph; on narrow screens (style.css) it adds
  // that the details are below.
  var selectionNoteShown = null;

  function renderSelectionNote() {
    if (!el.selectionNote) return;
    var text = state.selected === null ? ''
      : (state.conn && labelsHidden && labelsHidden.edgeLabels) ? connNoteText(state.conn) : selectionNoteText(state.selected);
    if (text === selectionNoteShown) return;
    selectionNoteShown = text;
    while (el.selectionNote.firstChild) el.selectionNote.removeChild(el.selectionNote.firstChild);
    if (text === '') return;
    el.selectionNote.appendChild(document.createTextNode(text));
    var where = document.createElement('span');
    where.className = 'narrow-only';
    where.textContent = SELECTION_NOTE_NARROW;
    el.selectionNote.appendChild(where);
  }

  // Everything that shows the selection, after it changes. fromGraph:
  // the change came from the graph (a tap or a key there), so if focus has
  // to move in the panel, the page does not scroll to it.
  function renderSelection(fromGraph) {
    var doc = docNow();
    renderGraphLabel(doc);
    renderSelectionNote();
    renderPanel(doc, fromGraph);
    applyHighlight();
  }

  // Typing left in the panel is applied (or dropped, with a message) first.
  function selectNode(name, fromGraph) {
    if (panelNeedsFlush()) {
      var f = flushPanel('leave');
      if (f.renamed) name = carryName(name, { edit: 'renameNode', info: f.renamed }, 'edit');
    }
    state.selected = name;
    state.focused = name;
    state.conn = null;
    state.addingConn = false;
    renderSelection(fromGraph);
  }

  function clearSelection(fromGraph) {
    if (panelNeedsFlush()) flushPanel('leave');
    state.selected = null;
    state.conn = null;
    state.addingConn = false;
    renderSelection(fromGraph);
    announce(SELECTION_CLEARED);
  }

  /*
   * Task 17: selects a connection (a click on its line or label, or its
   * Edit button), after typing left in the panel is applied. The node in
   * the panel stays when it is one of the ends, else the source is shown.
   * From the graph, #graph-live says what was selected.
   */
  function selectConnection(ref, fromGraph) {
    if (panelNeedsFlush()) {
      var f = flushPanel('leave');
      if (f.renamed) ref = carryConnection(ref, { edit: 'renameNode', info: f.renamed }, 'edit');
    }
    if (!Model.findConnection(docNow(), ref)) return;
    if (state.selected !== ref.from && state.selected !== ref.to) {
      state.selected = ref.from;
      state.focused = ref.from;
    }
    state.conn = { from: ref.from, to: ref.to, label: ref.label };
    state.addingConn = false;
    connBox.mode = null; // the boxes show this connection
    renderSelection(fromGraph);
    if (fromGraph) announce(connSelectedAnnouncement(ref));
  }

  // The { from, to, label } of a tapped edge (its id is edgeId's), or null.
  function edgeRefOf(t) {
    if (!t || t === cy || typeof t.isEdge !== 'function' || !t.isEdge()) return null;
    var parts = JSON.parse(t.id().slice(1));
    return { from: parts[0], to: parts[1], label: parts[2] };
  }

  /*
   * Every press on the graph either pans or acts as a tap. Cytoscape
   * stops counting a press as a tap once the pointer has moved
   * desktopTapThreshold (4px; touchTapThreshold, 8px, for touch), but it
   * only starts panning on the next move after that, so a press released
   * just past the threshold would do neither. So a press (tapstart to
   * tapend) that did not move the view and got no "tap" (which Cytoscape
   * emits straight after tapend) is treated as a tap on what it started
   * on, once Cytoscape has finished with the release.
   */
  var press = { cy: null, target: null, active: false, moved: false, tapped: false };

  function onPressStart(evt) {
    press = { cy: cy, target: evt ? evt.target : null, active: true, moved: false, tapped: false };
  }

  function onPressEnd() {
    var p = press;
    if (!p.active) return;
    p.active = false;
    Promise.resolve().then(function () {
      if (p.tapped || p.moved || p.cy !== cy || !p.target) return;
      tapOn(p.target);
    });
  }

  // A click or tap: on a node selects it, on empty space clears the
  // selection, on a connection (its line or label) selects that connection
  // (Task 17). Never moves the view (a drag pans and is not a tap).
  function onGraphTap(evt) {
    press.tapped = true;
    tapOn(evt && evt.target);
  }

  // Task 14: typing in the panel is applied first (flushPanel). A click
  // on the canvas does not take focus from the panel's boxes, so this is
  // where their typing is applied; that may redraw the graph, which must
  // never happen inside the instance's own tap handler, so it waits for a
  // microtask. The tapped node is read first and followed through a
  // rename.
  function tapOn(t) {
    if (busyNow || !viewShown()) return;
    var onCore = t === cy;
    var name = isNodeTarget(t) ? t.data('name') : null;
    var ref = edgeRefOf(t);
    if (!onCore && name === null && ref === null) return;
    blurDeferred = false;
    if (!panelNeedsFlush()) {
      finishTap(onCore, name, ref);
      return;
    }
    Promise.resolve().then(function () {
      if (busyNow) return;
      var f = flushPanel('leave');
      if (f.renamed) {
        var step = { edit: 'renameNode', info: f.renamed };
        name = carryName(name, step, 'edit');
        ref = carryConnection(ref, step, 'edit');
      }
      if (!viewShown()) return;
      finishTap(onCore, name, ref);
    });
  }

  function finishTap(onCore, name, ref) {
    if (onCore) {
      if (state.selected !== null) {
        state.selected = null;
        state.conn = null;
        state.addingConn = false;
        renderSelection(true);
      }
      return;
    }
    if (ref) selectConnection(ref, true);
    else if (name !== null && nodeElement(name)) selectNode(name, true);
  }

  // A double-click (or double-tap with a mouse or pen) on empty space
  // opens the "New node" form, the node to start where it was clicked. A
  // double-click on a node only selects it (its taps did); on a connection
  // it does nothing. Touch double-taps are ignored (editing on phones is
  // not supported). Waits for a microtask, like tapOn, as the form may
  // apply typing first.
  function onGraphDblTap(evt) {
    if (busyNow || lastPointerType === 'touch' || !evt || evt.target !== cy) return;
    var p = evt.position;
    var at = (p && isFinite(p.x) && isFinite(p.y)) ? { x: p.x, y: p.y } : null;
    Promise.resolve().then(function () { onAddNode(at, el.graph); });
  }

  // The same on the empty graph before there is anything drawn (no
  // instance, or one with no nodes, where Cytoscape's events are not used).
  function onGraphDblClick(e) {
    if (busyNow || viewShown()) return;
    if ((e && e.pointerType === 'touch') || lastPointerType === 'touch') return;
    onAddNode(null, el.btnAddNode);
  }

  // ------------------------------------------------------------------ tip

  /*
   * The tip (#node-tip) shows a node's name and description beside it: for
   * the mouse 400 ms after it rests on a node (at once when it moves
   * straight from one node to another), for keyboard focus at once, never
   * for touch (a tap selects). It is placed from the node's box on screen
   * (tipPlacement) and follows the node as the view moves, once per
   * animation frame. Nothing is set on #graph, whose attribute changes make
   * Cytoscape check its size.
   */
  var TIP_DELAY_MS = 400;
  var TIP_QUICK_MS = 500; // after a hover tip hides, the next comes at once within this time
  var TIP_GAP = 8;
  var tip = { name: null, source: null, timer: null, frame: null, hiddenAt: -Infinity, size: null };

  function clock() {
    return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
      ? performance.now() : Date.now();
  }

  function showTip(name, source) {
    if (!el.nodeTip) return;
    var details = Model.nodeDetails(docNow(), name);
    if (!details || !nodeElement(name)) {
      hideTip();
      return;
    }
    var c = tipContent(details.name, details.description);
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    el.nodeTipName.textContent = c.name;
    el.nodeTipDesc.textContent = c.description;
    el.nodeTipDesc.className = c.empty ? 'is-empty' : '';
    if (el.nodeTipMore) el.nodeTipMore.hidden = !c.cut;
    tip.name = name;
    tip.source = source;
    // Measured at the left edge, where nothing narrows it.
    el.nodeTip.style.left = '0px';
    el.nodeTip.style.top = '0px';
    el.nodeTip.style.visibility = 'hidden';
    el.nodeTip.hidden = false;
    tip.size = { w: el.nodeTip.offsetWidth || 0, h: el.nodeTip.offsetHeight || 0 };
    positionTip();
  }

  function hideTip() {
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    if (tip.source === 'hover') tip.hiddenAt = clock();
    tip.name = null;
    tip.source = null;
    if (el.nodeTip && !el.nodeTip.hidden) el.nodeTip.hidden = true;
  }

  // The mouse's tip goes, and one still waiting to show never does (after
  // a redraw or a gesture that moves the view); a tip for keyboard focus
  // stays and follows its node.
  function cancelHoverTip() {
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    if (tip.source !== 'focus') hideTip();
  }

  // Puts the tip beside its node; hidden (but kept) while the node is out
  // of view, and gone with the node.
  function positionTip() {
    if (!el.nodeTip || tip.name === null) return;
    var node = viewShown() ? nodeElement(tip.name) : null;
    if (!node) {
      hideTip();
      return;
    }
    // Hidden while the graph glides after an edit; placed again after.
    if (animation) {
      el.nodeTip.style.visibility = 'hidden';
      return;
    }
    var box = renderedBox(node);
    var size = graphSize();
    var out = box.x2 < 0 || box.y2 < 0 || box.x1 > size.w || box.y1 > size.h;
    if (out) {
      el.nodeTip.style.visibility = 'hidden';
      return;
    }
    var p = tipPlacement(box, tip.size || { w: 0, h: 0 }, size, TIP_GAP);
    el.nodeTip.style.left = Math.round(p.left + (el.graph.offsetLeft || 0)) + 'px';
    el.nodeTip.style.top = Math.round(p.top + (el.graph.offsetTop || 0)) + 'px';
    el.nodeTip.style.visibility = '';
  }

  function scheduleTipPosition() {
    if (tip.name === null || tip.frame !== null) return;
    tip.frame = requestAnimationFrame(function () {
      tip.frame = null;
      positionTip();
    });
  }

  // The mouse over a node: a pointer cursor (on #graph-area, see style.css)
  // and, after a rest, the tip. Not for touch, nor while a button is down
  // (dragging pans).
  function onNodeOver(evt) {
    var t = evt && evt.target;
    if (!isNodeTarget(t) || !viewShown()) return;
    setAttr(el.graphArea, 'data-over-node', 'true');
    if (lastPointerType === 'touch' || pointerDown) return;
    var name = t.data('name');
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    if (tip.source === 'hover' || clock() - tip.hiddenAt < TIP_QUICK_MS) {
      showTip(name, 'hover');
      return;
    }
    tip.timer = setTimeout(function () {
      tip.timer = null;
      if (viewShown() && !pointerDown) showTip(name, 'hover');
    }, TIP_DELAY_MS);
  }

  function onNodeOut(evt) {
    if (!isNodeTarget(evt && evt.target)) return;
    setAttr(el.graphArea, 'data-over-node', null);
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    if (tip.source === 'hover') hideTip();
  }

  function onPointerDown(e) {
    pointerDown = true;
    // Task 14: a press on the graph takes focus from a panel box; what was
    // typed there is applied by the tap (or after a pan), not by the blur
    // in the middle of the press (see onNameBlur).
    pressInGraph = !!(e && e.target && el.graph.contains(e.target));
    if (e && typeof e.pointerType === 'string' && e.pointerType !== '') lastPointerType = e.pointerType;
    // A press may start a drag (which pans): no tip waits for it.
    if (tip.timer !== null) clearTimeout(tip.timer);
    tip.timer = null;
    if (tip.source === 'focus' || lastPointerType === 'touch') hideTip();
    if (keyboardMode) {
      keyboardMode = false;
      applyHighlight();
    }
  }

  function onPointerUp() {
    pointerDown = false;
    if (!blurDeferred) return;
    // A press on the graph that was not a tap (a pan, or a graph with
    // nothing drawn): apply as leaving the box would, once Cytoscape has
    // finished with the release.
    setTimeout(function () {
      if (!blurDeferred) return;
      blurDeferred = false;
      if (applying > 0 || busyNow) return;
      applyName('blur');
      applyDescription();
      if (state.addingConn) flushAddConn('leave', { ok: true });
      applyConnLabel('blur');
      applyConnTarget('blur');
    }, 0);
  }

  function onPointerMove(e) {
    if (e && typeof e.pointerType === 'string' && e.pointerType !== '') lastPointerType = e.pointerType;
  }

  // ------------------------------------------------------ keyboard focus

  // Shows keyboard focus on state.focused: pans it into view, rings it,
  // shows its tip and says what it is. entering: focus has just come into
  // the graph, so the pan does not count as moving the view.
  function showFocus(entering) {
    if (state.focused === null || !nodeElement(state.focused)) return;
    revealNode(state.focused, false, entering);
    applyHighlight();
    showTip(state.focused, 'focus');
    announce(focusAnnouncement(Model.nodeDetails(docNow(), state.focused), state.selected));
  }

  // The graph gets focus: the selected node, else the node focused last,
  // else the one nearest the centre of the view (focusStart). Shown only
  // for the keyboard; a click focuses quietly (the tap selects).
  function onGraphFocus() {
    if (busyNow || !viewShown()) return;
    state.focused = focusStart(nodePoints(), viewCentre(), state.selected, state.focused);
    if (keyboardMode) showFocus(true);
  }

  function onGraphBlur() {
    if (tip.source === 'focus') hideTip();
    applyHighlight();
  }

  var ARROW_DIRECTIONS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

  function moveFocus(direction) {
    finishAnimation();
    var points = nodePoints();
    var from = state.focused;
    if (from === null || !nodeElement(from)) {
      state.focused = focusStart(points, viewCentre(), state.selected, null);
      showFocus();
      return;
    }
    var next = nearestInDirection(points, from, direction);
    if (next === null) {
      applyHighlight();
      announce(noNodeFurther(direction));
      return;
    }
    state.focused = next;
    showFocus();
  }

  // F2: selects the focused node (if it isn't already) and moves focus to
  // its Name box with the name selected, ready to type over.
  function editFocusedName() {
    var name = state.focused;
    if (name === null || !nodeElement(name) || !el.nodeName) return;
    if (state.selected !== name) selectNode(name, true);
    if (el.nodeDetails.hidden) return;
    el.nodeName.focus();
    if (typeof el.nodeName.setSelectionRange === 'function') {
      try {
        el.nodeName.setSelectionRange(0, el.nodeName.value.length);
      } catch (e) {
        // Focus is enough.
      }
    }
  }

  function selectFocused() {
    var name = state.focused;
    if (name === null || !nodeElement(name)) return;
    selectNode(name, true);
    announce(selectedAnnouncement(name));
  }

  /*
   * Keys pressed while the graph itself has focus. Returns true when the
   * key was used (and its default prevented). Arrow keys move keyboard
   * focus to the nearest node that way (nearestInDirection), panning just
   * enough to keep it in view; Enter or Space selects it; Delete or
   * Backspace deletes the selected node; Escape hides the
   * tip and clears the selection. Nothing while a file
   * is opening, without nodes, or with Ctrl, Cmd or Alt held.
   */
  function onGraphKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return false;
    if (busyNow || !viewShown()) return false;
    var direction = Object.prototype.hasOwnProperty.call(ARROW_DIRECTIONS, e.key) ? ARROW_DIRECTIONS[e.key] : null;
    if (direction) {
      e.preventDefault();
      moveFocus(direction);
      return true;
    }
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault(); // Space would scroll the page
      if (!e.repeat) selectFocused();
      return true;
    }
    if (e.key === 'F2') {
      // Task 14: edit the focused node's name in the panel.
      e.preventDefault();
      if (!e.repeat) editFocusedName();
      return true;
    }
    if (onDeleteKey(e)) return true;
    if (e.key === 'Escape') {
      if (tip.name === null && tip.timer === null && state.selected === null) return false;
      e.preventDefault();
      hideTip();
      if (state.conn) {
        // Task 17: the first Escape lets go of the connection, the next of the node.
        closeConnForm(false);
        announce(CONN_DESELECTED);
      } else if (state.selected !== null) {
        clearSelection(true);
      }
      return true;
    }
    return false;
  }

  /*
   * Task 15: Delete or Backspace on the graph, or with focus on the page
   * itself (a click on a node leaves it there), deletes the selected node,
   * or (Task 17) the selected connection when there is one. Returns true
   * when used.
   */
  function onDeleteKey(e) {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229 || busyNow) return false;
    e.preventDefault();
    if (e.repeat) return true;
    if (state.conn) onDeleteConnection(!!el.connForm && el.connForm.contains(e.target));
    else onDeleteNode();
    return true;
  }

  // Escape away from the graph clears the selection when focus is on the
  // page itself or in the panel (not in a text field, which keeps Escape).
  function escapeClearsSelection(target) {
    if (!target || target === document.body) return true;
    return !!el.panel && typeof el.panel.contains === 'function' && el.panel.contains(target) && !isTextEntry(target, true);
  }

  // ---------------------------------------------------------------- panel

  /*
   * The selected node's details in the panel (above the problems list):
   * its name and description in full, its connections and the connections
   * to it, in file order. The other node of a connection is a button that
   * selects it; a loop says "(this node)" and a missing target "(missing
   * node)", with no button. Rebuilt only when the doc or the selection
   * changes. Focus moves only when the element it was on is gone: after
   * a rebuild for the same node, to the same row's new button if there is
   * one, else to the name; when the selection is cleared with focus in the
   * details, to the panel's heading (without scrolling the page when the
   * change came from the graph). (Absent from the older tests' stand-in pages, hence the
   * check.)
   */
  var panelShown = { built: false, doc: null, selected: null, pending: false, lists: null, conn: '' };
  var panelLinkKeys = new Map(); // node-link button -> its row's key

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  // A list item for one connection; returns the inline span its parts go
  // in (so the row reads, and copies, as one line of text).
  function connRow() {
    var li = document.createElement('li');
    var row = document.createElement('span');
    row.className = 'conn-row';
    li.appendChild(row);
    return row;
  }

  function connLabelSpan(label) {
    var span = document.createElement('span');
    span.className = label === '' ? 'conn-label conn-no-label' : 'conn-label';
    span.textContent = label === '' ? '(no label)' : displayText(label);
    return span;
  }

  function connArrow() {
    var span = document.createElement('span');
    span.setAttribute('aria-hidden', 'true');
    span.textContent = '->';
    return span;
  }

  // A name with no button: "Person (this node)", "Cat (missing node)".
  function appendConnName(li, name, note) {
    var bdi = document.createElement('bdi');
    bdi.textContent = displayText(name);
    li.appendChild(bdi);
    li.appendChild(document.createTextNode(note));
  }

  function nodeLinkButton(name, key, byKey) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'node-link';
    b.setAttribute('aria-label', 'Select ' + displayText(name));
    var bdi = document.createElement('bdi');
    bdi.textContent = displayText(name);
    b.appendChild(bdi);
    b.addEventListener('click', function () { onNodeLink(name); });
    panelLinkKeys.set(b, key);
    byKey.set(key, b);
    return b;
  }

  // "Connections from <bdi>Dog</bdi>", the name cut at 40.
  function setConnHeading(h, words, name) {
    clearChildren(h);
    h.appendChild(document.createTextNode(words + ' '));
    var bdi = document.createElement('bdi');
    bdi.textContent = shortText(name, HEADING_NAME_MAX);
    h.appendChild(bdi);
  }

  // Moves focus; quietly (without scrolling the page) when asked.
  function focusElement(node, quiet) {
    if (quiet) node.focus({ preventScroll: true });
    else node.focus();
  }

  /*
   * Task 14: the details are a small form. The Name and Description boxes
   * stay in the page and are never rebuilt; a box is written only when the
   * node it shows, or the stored value, has changed since the page last
   * wrote it (nameBox, descBox), so a render never overwrites typing that
   * hasn't been applied, nor clears an error that is showing. Writing the
   * name clears its error. While the "New node" form is open
   * (state.pending) only the Name box shows, with Add node and Cancel.
   */
  var nameBox = { written: null, refused: null }; // written: the name last written; refused: text last refused
  var descBox = { node: null, written: null };     // written: the description last written (line breaks as \n)
  var nameError = null;                            // fieldError's error while one shows beside the Name box
  var applying = 0;                                // > 0 while an edit from the panel is being applied

  function setHidden(node, hidden) {
    if (node && node.hidden !== hidden) node.hidden = hidden;
  }

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  // The form as an edit of an existing node, or as the "New node" form.
  function showFormMode(isNew) {
    setHidden(el.newNodeHeading, !isNew);
    setHidden(el.newNodeActions, !isNew);
    setHidden(el.nodeDescriptionField, isNew);
    setHidden(el.nodeConnections, isNew);
    setHidden(el.btnDeleteNode, isNew);
    setText(el.nodeNameHint, isNew ? NEW_NAME_HINT : RENAME_HINT);
  }

  var RENAME_HINT = 'Press Enter to rename. Escape puts back the current name.';
  var NEW_NAME_HINT = 'Type a name, then press Enter. Escape cancels.';

  function writeNameBox(text) {
    el.nodeName.value = text;
    nameBox.written = text;
    nameBox.refused = null;
    clearNameError();
  }

  function writeDescBox(name, description) {
    var text = String(description).replace(/\r\n?/g, '\n');
    el.nodeDescription.value = text;
    descBox = { node: name, written: text };
  }

  function showNameError(error) {
    nameError = error;
    if (el.nodeNameError) {
      clearChildren(el.nodeNameError);
      var sign = document.createElement('span');
      sign.setAttribute('aria-hidden', 'true');
      sign.textContent = '\u26A0';
      el.nodeNameError.appendChild(sign);
      el.nodeNameError.appendChild(document.createTextNode(' ' + error.message));
    }
    setAttr(el.nodeName, 'aria-invalid', 'true');
  }

  function clearNameError() {
    nameError = null;
    if (el.nodeNameError && el.nodeNameError.firstChild) clearChildren(el.nodeNameError);
    if (el.nodeName) setAttr(el.nodeName, 'aria-invalid', null);
  }

  // The rows of the connection lists, as a key: the lists are rebuilt only
  // when it changes, so (for instance) renaming a node leaves its buttons
  // in place, and a click on one that blurred the Name box still lands.
  function listsKey(details) {
    return JSON.stringify([details.from.map(function (c) { return [c.to === details.name, c.to, c.label, c.missing]; }),
      details.to.map(function (c) { return [c.from === details.name, c.from, c.label]; })]);
  }

  function renderPanel(doc, quiet) {
    if (!el.nodeDetails) return;
    var pending = state.pending !== null;
    var conn = connShownKey();
    if (panelShown.built && doc === panelShown.doc && state.selected === panelShown.selected &&
        pending === panelShown.pending && conn === panelShown.conn) return;
    var sameNode = panelShown.built && !pending && state.selected !== null && state.selected === panelShown.selected;
    var lastLists = panelShown.lists;
    panelShown = { built: true, doc: doc, selected: state.selected, pending: pending, lists: null, conn: conn };
    var active = document.activeElement;
    var inside = !!active && active !== document.body && el.nodeDetails.contains(active);
    var focusedKey = panelLinkKeys.get(active);
    el.panelEmpty.textContent = panelEmptyText(doc.nodes.length > 0);
    if (pending) {
      showFormMode(true);
      renderConnForm(doc, null);
      el.panelEmpty.hidden = true;
      el.nodeDetails.hidden = false;
      return;
    }
    var details = state.selected === null ? null : Model.nodeDetails(doc, state.selected);
    if (!details) {
      showFormMode(false);
      renderConnForm(doc, null);
      panelLinkKeys = new Map();
      editRows = [];
      clearChildren(el.outList);
      clearChildren(el.inList);
      nameBox.written = null;
      descBox = { node: null, written: null };
      if (el.nodeName && el.nodeName.tagName === 'INPUT') clearNameError();
      el.nodeDetails.hidden = true;
      el.panelEmpty.hidden = false;
      if (inside && el.panelHeading) focusElement(el.panelHeading, quiet);
      return;
    }
    showFormMode(false);
    if (el.nodeName.tagName === 'INPUT') {
      if (nameBox.written !== details.name) writeNameBox(details.name);
      if (descBox.node !== details.name || descBox.written !== details.description.replace(/\r\n?/g, '\n')) {
        writeDescBox(details.name, details.description);
      }
    } else {
      // An older stand-in page, with the name and description as text.
      el.nodeName.textContent = plainText(details.name);
      el.nodeDescription.textContent = isBlank(details.description) ? NO_DESCRIPTION : plainText(details.description);
    }
    setConnHeading(el.outHeading, 'Connections from', details.name);
    setConnHeading(el.inHeading, 'Connections to', details.name);
    var lists = listsKey(details);
    panelShown.lists = lists;
    el.panelEmpty.hidden = true;
    el.nodeDetails.hidden = false;
    if (lists === lastLists) { // the same rows: the buttons stay, and so does focus
      renderConnForm(doc, details);
      return;
    }
    panelLinkKeys = new Map();
    editRows = [];
    clearChildren(el.outList);
    clearChildren(el.inList);
    var byKey = new Map();
    var out = document.createDocumentFragment();
    details.from.forEach(function (c) {
      var li = connRow();
      var self = c.to === details.name;
      li.appendChild(connLabelSpan(c.label));
      li.appendChild(document.createTextNode(' '));
      li.appendChild(connArrow());
      li.appendChild(document.createTextNode(' '));
      if (self) appendConnName(li, c.to, ' (this node)');
      else if (c.missing) appendConnName(li, c.to, ' (missing node)');
      else li.appendChild(nodeLinkButton(c.to, 'o' + JSON.stringify([c.to, c.label]), byKey));
      if (el.connForm) {
        li.parentNode.appendChild(editButton('from', c.to, c.label, self, 'co' + JSON.stringify([c.to, c.label]), byKey));
      }
      out.appendChild(li.parentNode);
    });
    el.outList.appendChild(out);
    el.outNone.hidden = details.from.length > 0;
    var into = document.createDocumentFragment();
    details.to.forEach(function (c) {
      var li = connRow();
      var self = c.from === details.name;
      if (self) appendConnName(li, c.from, ' (this node)');
      else li.appendChild(nodeLinkButton(c.from, 'i' + JSON.stringify([c.from, c.label]), byKey));
      li.appendChild(document.createTextNode(' '));
      li.appendChild(connLabelSpan(c.label));
      // A loop's Edit button is in the "from" list only.
      if (!self && el.connForm) {
        li.parentNode.appendChild(editButton('to', c.from, c.label, false, 'ci' + JSON.stringify([c.from, c.label]), byKey));
      }
      into.appendChild(li.parentNode);
    });
    el.inList.appendChild(into);
    el.inNone.hidden = details.to.length > 0;
    renderConnForm(doc, details);
    // Focus moves only when the element it was on has gone.
    if (!inside || el.nodeDetails.contains(active)) return;
    if (sameNode && focusedKey !== undefined && byKey.has(focusedKey)) focusElement(byKey.get(focusedKey), quiet);
    else focusElement(el.nodeName, quiet);
  }

  // ------------------------------------------------------ editing in the panel

  // True while a panel box holds typing that hasn't been applied (or shows
  // an error), or the "New node" form is open.
  function nameDirty() {
    if (!el.nodeName || el.nodeName.tagName !== 'INPUT' || nameBox.written === null) return false;
    return el.nodeName.value !== inputText(nameBox.written) || nameError !== null;
  }

  function descDirty() {
    if (!el.nodeDescription || el.nodeDescription.tagName !== 'TEXTAREA' || descBox.node === null) return false;
    return el.nodeDescription.value !== descBox.written;
  }

  function panelNeedsFlush() {
    return state.pending !== null || nameDirty() || descDirty() || state.addingConn || connDirty();
  }

  // True when the window has focus: a box losing focus because the user
  // switched to another window (Alt+Tab) keeps its typing for later.
  function windowHasFocus() {
    return typeof document.hasFocus !== 'function' || document.hasFocus();
  }

  function caretToEnd(box) {
    if (!box || typeof box.setSelectionRange !== 'function') return;
    var end = box.value.length;
    try {
      box.setSelectionRange(end, end);
    } catch (e) {
      // Focus is enough.
    }
  }

  // Runs an edit made from the panel; applying it re-renders the page,
  // which can blur a box, and that must not apply anything again.
  function asPanelEdit(fn) {
    applying++;
    try {
      return fn();
    } finally {
      applying--;
    }
  }

  /*
   * applyName(source) -> { status, info }: applies the text in the Name
   * box. source: 'enter', 'blur', 'button' (Add node) or 'flush'.
   * status: 'none' (nothing to do: the stored name is written back),
   * 'applied' (info: renameNode's or addNode's info), 'refused' (the text
   * stays, with its error beside the box; nothing else changes), or
   * 'failed' (the page couldn't be redrawn; commitHistory has put things
   * back). In the "New node" form a blank name left by blur is quietly
   * kept.
   */
  function applyName(source) {
    if (!el.nodeName || applying > 0) return { status: 'none' };
    if (state.pending) return applyPendingName(source);
    var name = state.selected;
    if (name === null || nameBox.written === null || Model.findNodeIndex(docNow(), name) === -1) return { status: 'none' };
    var text = el.nodeName.value;
    if (text === inputText(name)) {
      if (nameError) clearNameError();
      nameBox.refused = null;
      return { status: 'none' };
    }
    // Leaving the box after Enter refused the same text: already shown.
    if (source === 'blur' && nameError && text === nameBox.refused) return { status: 'refused' };
    var r = Model.applyEdit(state.history, 'renameNode', name, text);
    if (!r.ok) {
      nameBox.refused = text;
      showNameError(fieldError(r.error, name));
      return { status: 'refused' };
    }
    if (r.history === state.history) {
      writeNameBox(name);
      return { status: 'none' };
    }
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'renameNode', info: r.info }, 'edit');
    });
    if (!c) {
      // The typed name is kept, to try again (or Escape).
      if (state.selected === name) el.nodeName.value = text;
      return { status: 'failed' };
    }
    showMessage(renamedMessage(r.info, countRows(c.before), countRows(c.after), MOD) + c.note);
    return { status: 'applied', info: r.info };
  }

  function applyPendingName(source) {
    var p = state.pending;
    var text = el.nodeName.value;
    if (source === 'blur' && isBlank(text)) return { status: 'none' };
    if (source === 'blur' && nameError && text === nameBox.refused) return { status: 'refused' };
    var doc = docNow();
    var error = nameFieldError(doc, text, null);
    var r = error ? null : Model.applyEdit(state.history, 'addNode', text, '');
    if (r && !r.ok) error = fieldError(r.error, null);
    if (error) {
      nameBox.refused = text;
      showNameError(error);
      return { status: 'refused' };
    }
    clearNameError();
    nameBox.refused = null;
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'addNode', info: r.info }, 'edit',
        { at: p.at, select: r.info.name, pending: null });
    });
    if (!c) return { status: 'failed' };
    showMessage(addedMessage(r.info.name, r.info.settled, countRows(c.after), blockedBy(c), MOD) + c.note);
    return { status: 'applied', info: r.info };
  }

  // Missing names that could be created before an edit and now clash
  // with a node (only "Remove connection" is left for them).
  function blockedBy(c) {
    return c.after.filter(function (g) {
      return !g.canCreate && c.before.some(function (b) { return b.to === g.to && b.canCreate; });
    }).map(function (g) { return g.to; });
  }

  // Applies the Description box (on leaving it, or Ctrl/Cmd+Enter).
  function applyDescription() {
    if (applying > 0 || !descDirty()) return { status: 'none' };
    var name = descBox.node;
    var text = el.nodeDescription.value;
    if (Model.findNodeIndex(docNow(), name) === -1) return { status: 'none' };
    var r = Model.applyEdit(state.history, 'setDescription', name, text);
    if (!r.ok) {
      showMessage(r.error.message, { error: true });
      return { status: 'refused' };
    }
    if (r.history === state.history) {
      writeDescBox(name, Model.nodeDetails(docNow(), name).description);
      return { status: 'none' };
    }
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'setDescription', info: r.info }, 'edit');
    });
    if (!c) {
      if (descBox.node === name) el.nodeDescription.value = text;
      return { status: 'failed' };
    }
    showMessage(describedMessage(name, text.replace(/\r\n?/g, '\n'), MOD) + c.note);
    return { status: 'applied', info: r.info };
  }

  /*
   * flushPanel(mode) -> { ok, renamed, message }: applies typing in the
   * panel that hasn't been applied, before something else happens: a
   * dirty name, then a dirty description (separate edits). mode:
   *   'leave' (selecting another node, clicking the graph, + Node, undo
   *     from outside the boxes): a name that can't be used is dropped,
   *     with a message; the "New node" form closes, its node added if the
   *     name is usable, else dropped (with a message if text was typed);
   *   'download' (Download, Ctrl/Cmd+S): a name that can't be used stays
   *     with its error and ok is false (message says why); an empty "New
   *     node" form stays open and doesn't stop the download;
   *   'close' (the page is closing): only what can be applied is.
   * Then (Task 17) the connection form: an Add adds only to an existing
   * node ('leave' drops it otherwise, with a message if text was typed;
   * 'download' stops for a new name or refused text); the Edit boxes as
   * the Name box, a new target name never creating a node.
   * renamed: renameNode's info when the flush renamed the node; focus:
   * the box to fix when ok is false; dropped: connection typing was
   * dropped (with a message).
   */
  function flushPanel(mode) {
    var result = { ok: true, renamed: null, message: null, focus: null, dropped: false };
    if (!el.nodeName || el.nodeName.tagName !== 'INPUT' || applying > 0) return result;
    if (state.pending) {
      var text = el.nodeName.value;
      var error = isBlank(text) ? fieldError({ code: 'blank-name' }, null) : nameFieldError(docNow(), text, null);
      if (!error) {
        if (applyPendingName('flush').status === 'failed') result.ok = false;
      } else if (mode === 'leave') {
        dropPending(isBlank(text) ? null : pendingDroppedMessage(error));
      } else if (mode === 'download' && !isBlank(text)) {
        showNameError(error);
        nameBox.refused = text;
        result.ok = false;
        result.message = nameFirstMessage(null);
      }
      return result;
    }
    if (nameDirty()) {
      var owner = state.selected;
      var a = applyName('flush');
      if (a.status === 'applied') {
        result.renamed = a.info;
      } else if (a.status === 'failed') {
        result.ok = false;
      } else if (a.status === 'refused') {
        if (mode === 'leave') {
          var dropped = renameDroppedMessage(owner, nameError);
          writeNameBox(owner);
          showMessage(dropped, { error: true });
        } else if (mode === 'download') {
          result.ok = false;
          result.message = nameFirstMessage(owner);
        }
      }
    }
    if (descDirty() && applyDescription().status === 'failed') result.ok = false;
    if (!result.ok) return result;
    if (state.addingConn) flushAddConn(mode, result);
    else if (connDirty()) flushEditConn(mode, result);
    return result;
  }

  /*
   * The "New node" form. startPending(at, returnFocus) opens it (the
   * selection is cleared, and put back on Cancel); a second "+ Node" or
   * double-click while it is open only puts focus back in its Name box (a
   * double-click moves where the node will start).
   */
  function onAddNode(at, returnFocus) {
    if (busyNow || !el.nodeName || el.nodeName.tagName !== 'INPUT') return;
    if (state.pending) {
      if (at) state.pending.at = at;
      el.nodeName.focus();
      return;
    }
    flushPanel('leave');
    startPending(at, returnFocus);
  }

  function onAddNodeClick() {
    if (busyNow) return; // aria-disabled while a file is opening
    onAddNode(null, el.btnAddNode);
  }

  function startPending(at, returnFocus) {
    state.pending = { at: at || null, returnFocus: returnFocus || null, previousSelection: state.selected };
    state.selected = null;
    state.conn = null;
    state.addingConn = false;
    hideTip();
    el.nodeName.value = '';
    nameBox.written = null;
    nameBox.refused = null;
    clearNameError();
    renderSelection(true);
    el.nodeName.focus();
  }

  // Closes the form without adding anything; the earlier selection comes
  // back. message: shown as an error when given.
  function dropPending(message) {
    var p = state.pending;
    if (!p) return;
    state.pending = null;
    clearNameError();
    nameBox.refused = null;
    el.nodeName.value = '';
    var back = p.previousSelection;
    state.selected = (back !== null && Model.findNodeIndex(docNow(), back) !== -1) ? back : null;
    renderSelection(true);
    if (message) showMessage(message, { error: true });
    return p;
  }

  // Escape or Cancel: closes the form and puts focus back where it was
  // ("+ Node" or the graph).
  function cancelPending() {
    var p = dropPending(null);
    if (!p) return;
    var to = p.returnFocus;
    var usable = to && !to.hidden && (to !== el.graph || el.graph.getAttribute('tabindex') !== null);
    if (!usable) to = el.btnAddNode;
    if (to) to.focus();
  }

  // Escape in the Name box: puts back the stored name (when changed or
  // showing an error), or cancels the "New node" form. Returns true when
  // it did something.
  function onNameEscape() {
    if (state.pending) {
      cancelPending();
      return true;
    }
    if (nameBox.written === null || !nameDirty()) return false;
    writeNameBox(nameBox.written);
    caretToEnd(el.nodeName);
    return true;
  }

  function onNameInput() {
    // An error shows only once applied; once showing, it follows the text
    // and goes as soon as the name can be used.
    if (!nameError) return;
    var own = state.pending ? null : state.selected;
    var text = el.nodeName.value;
    var error = (state.pending && isBlank(text)) ? fieldError({ code: 'blank-name' }, null) : nameFieldError(docNow(), text, own);
    if (!error) clearNameError();
    else if (error.message !== nameError.message) showNameError(error);
  }

  // True when the blur comes from a press on the graph (see onPointerDown).
  function deferForGraphPress() {
    if (!pointerDown || !pressInGraph) return false;
    blurDeferred = true;
    return true;
  }

  function onNameBlur(e) {
    if (!windowHasFocus() || applying > 0 || deferForGraphPress()) return;
    var to = e && e.relatedTarget;
    // Moving to the form's own buttons, or to "+ Node" (which only puts
    // focus back here), applies nothing.
    if (state.pending && to && (to === el.btnAddConfirm || to === el.btnAddCancel || to === el.btnAddNode)) return;
    applyName('blur');
  }

  // Leaving the form's buttons for somewhere outside the form applies the
  // new node's name as leaving the Name box would.
  function onPendingButtonBlur(e) {
    if (!state.pending || !windowHasFocus() || applying > 0 || deferForGraphPress()) return;
    var to = e && e.relatedTarget;
    if (to && (to === el.nodeName || to === el.btnAddConfirm || to === el.btnAddCancel || to === el.btnAddNode)) return;
    applyName('blur');
  }

  function onDescriptionBlur() {
    if (!windowHasFocus() || applying > 0 || deferForGraphPress()) return;
    applyDescription();
  }

  function onAddConfirm() {
    if (!state.pending) return;
    var r = applyName('button');
    if (r.status === 'applied') {
      el.nodeName.focus();
      caretToEnd(el.nodeName);
    } else if (r.status === 'refused') {
      el.nodeName.focus();
    }
  }

  // Add node and Cancel keep focus in the Name box when pressed with the
  // mouse (mousedown's default would move focus, and the box's blur would
  // act first; Safari doesn't focus buttons on click anyway).
  function keepBoxFocus(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
  }

  /*
   * Where focus is in the details, to put it back after a change that
   * failed (panelFocusNow before render(), restorePanelFocus after the
   * previous state has been redrawn): render() may have moved it to the
   * heading, or off a row that comes back. null when focus is not in the
   * details.
   */
  function panelFocusNow() {
    var active = document.activeElement;
    if (!el.nodeDetails || !active || active === document.body || !el.nodeDetails.contains(active)) return null;
    return { element: active, key: panelLinkKeys.get(active) };
  }

  function restorePanelFocus(saved) {
    if (!saved || el.nodeDetails.hidden) return;
    var target = null;
    if (saved.key !== undefined) {
      panelLinkKeys.forEach(function (key, button) {
        if (key === saved.key && target === null) target = button;
      });
    } else if (el.nodeDetails.contains(saved.element)) {
      target = saved.element;
    }
    if (target === null) target = el.nodeName;
    if (document.activeElement !== target) focusElement(target, true);
  }

  // A node's name in the connection lists: selects that node, pans only if
  // it is out of view, and moves focus to the details' name.
  function onNodeLink(name) {
    var f = flushPanel('leave');
    if (f.renamed) name = carryName(name, { edit: 'renameNode', info: f.renamed }, 'edit');
    if (Model.findNodeIndex(docNow(), name) === -1) return;
    selectNode(name);
    revealNode(name, true);
    el.nodeName.focus();
  }

  // ------------------------------------------------- the connection form (Task 17)

  /*
   * One static form under the "Connections from" list, never rebuilt, so
   * typing survives a render. Add mode (state.addingConn): Label and
   * Connects to, with Add connection and Cancel. Edit mode (state.conn):
   * the same boxes filled from the connection, applied on Enter or on
   * leaving a box (a new target name only on Enter), with Reverse
   * direction, Delete connection and Done. A box is written only when the
   * mode changes or its stored value changes (connBox), as for the Name box.
   */
  var connBox = { mode: null, key: null, label: '', target: '', refused: { label: null, target: null } };
  var connErrors = { label: null, target: null, reverse: null }; // messages showing beside the boxes and Reverse
  var connOptionsKeys = { labels: null, targets: null };
  // The rows' Edit buttons, in list order: [{ button, list: 'from' | 'to',
  // other (the other end's name), label, self (a loop) }]. A row's ref is
  // worked out from the node shown (rowRef), so it follows a rename, which
  // leaves the rows in place.
  var editRows = [];

  var ADD_LABEL_HINT = 'Pick a label already used in this file, or type a new one. Leave it blank for no label.';
  var ADD_LABEL_HINT_NONE = 'Type a label, or leave it blank for no label.';
  var ADD_TARGET_HINT = 'Type the name of a node. A name that isn\'t in the file yet creates a new node.';
  var EDIT_CONN_HINT = 'Changes apply when you press Enter or leave a box. Escape puts back the current value.';
  var FINISH_ADDING = 'Finish adding the connection first: press Add node and connection, or press Escape to cancel it.';
  var CONN_DESELECTED = 'Connection deselected.';

  function connShownKey() {
    if (state.addingConn) return 'add';
    return state.conn ? JSON.stringify([state.conn.from, state.conn.to, state.conn.label]) : '';
  }

  function rowRef(row) {
    var me = state.selected;
    return row.list === 'from' ? { from: me, to: row.self ? me : row.other, label: row.label } : { from: row.other, to: me, label: row.label };
  }

  function editButton(list, other, label, self, key, byKey) {
    var b = document.createElement('button');
    var row = { button: b, list: list, other: other, label: label, self: self };
    b.type = 'button';
    b.className = 'conn-edit';
    b.textContent = 'Edit';
    b.setAttribute('aria-label', editButtonLabel(list, label, other, self));
    b.setAttribute('aria-controls', 'conn-form');
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('mousedown', keepBoxFocus); // a box's typing is applied by the click, not a blur first
    b.addEventListener('click', function () { onEditConn(rowRef(row)); });
    panelLinkKeys.set(b, key);
    byKey.set(key, b);
    editRows.push(row);
    return b;
  }

  function connBoxEl(which) {
    return which === 'label' ? el.connLabel : el.connTarget;
  }

  function showConnError(which, message) {
    connErrors[which] = message;
    var p = which === 'label' ? el.connLabelError : which === 'target' ? el.connTargetError : el.connReverseError;
    clearChildren(p);
    var sign = document.createElement('span');
    sign.setAttribute('aria-hidden', 'true');
    sign.textContent = '\u26A0';
    p.appendChild(sign);
    p.appendChild(document.createTextNode(' ' + message));
    if (which !== 'reverse') setAttr(connBoxEl(which), 'aria-invalid', 'true');
  }

  function clearConnError(which) {
    connErrors[which] = null;
    var p = which === 'label' ? el.connLabelError : which === 'target' ? el.connTargetError : el.connReverseError;
    if (p && p.firstChild) clearChildren(p);
    if (which !== 'reverse') setAttr(connBoxEl(which), 'aria-invalid', null);
  }

  function writeConnBox(which, text) {
    connBoxEl(which).value = inputText(text);
    connBox[which] = text;
    connBox.refused[which] = null;
    clearConnError(which);
  }

  function connBoxDirty(which) {
    return connBoxEl(which).value !== inputText(connBox[which]) || connErrors[which] !== null;
  }

  // True while the Edit form holds typing that hasn't been applied.
  function connDirty() {
    return !!el.connForm && state.conn !== null && connBox.mode === 'edit' && (connBoxDirty('label') || connBoxDirty('target'));
  }

  // A datalist's options, rebuilt only when the list changes; each option
  // is set through .value (never parsed as HTML).
  function fillOptions(list, values, which) {
    var key = JSON.stringify(values);
    if (!list || key === connOptionsKeys[which]) return;
    connOptionsKeys[which] = key;
    clearChildren(list);
    var frag = document.createDocumentFragment();
    values.forEach(function (v) {
      var option = document.createElement('option');
      option.value = v;
      frag.appendChild(option);
    });
    list.appendChild(frag);
  }

  // The rows' Edit buttons and the selected row, without rebuilding them.
  function markEditRows() {
    editRows.forEach(function (r) {
      var on = sameRef(rowRef(r), state.conn);
      setAttr(r.button, 'aria-expanded', on ? 'true' : 'false');
      var li = r.button.parentNode;
      if (li && li.className !== (on ? 'conn-selected' : '')) li.className = on ? 'conn-selected' : '';
    });
  }

  // The main button's words and the Connects to hint, which follow what is typed.
  function renderTargetWording() {
    if (!el.connForm || connBox.mode === null) return;
    var text = el.connTarget.value;
    var isNew = !isBlank(text) && !resolvesToNode(docNow(), text);
    if (connBox.mode === 'add') {
      setText(el.btnConnAdd, isNew ? 'Add node and connection' : 'Add connection');
      setText(el.connTargetHint, isNew ? 'There is no node called ' + quoteName(text.trim()) + ' yet. Adding creates it.' : ADD_TARGET_HINT);
      return;
    }
    var to = state.conn ? state.conn.to : '';
    setText(el.connTargetHint, !isNew ? ''
      : text === inputText(to) ? 'There is no node called ' + quoteName(to) + '. Type an existing node, or press Enter to create ' + quoteName(to) + '.'
      : 'There is no node called ' + quoteName(text.trim()) + ' yet. Press Enter to create it and connect to it.');
  }

  function renderConnForm(doc, details) {
    if (!el.connForm) return;
    markEditRows();
    var mode = !details ? null : state.conn ? 'edit' : state.addingConn ? 'add' : null;
    setHidden(el.btnAddConn, mode !== null);
    var key = connShownKey();
    if (key !== connBox.key) {
      connBox.key = key;
      clearConnError('reverse');
    }
    if (mode === null) {
      var active = document.activeElement;
      var had = !el.connForm.hidden && !!active && el.connForm.contains(active);
      setHidden(el.connForm, true);
      if (connBox.mode !== null) {
        connBox.mode = null;
        clearConnError('label');
        clearConnError('target');
      }
      if (had && details) focusElement(el.btnAddConn, true);
      return;
    }
    setHidden(el.connForm, false);
    var c = state.conn;
    if (connBox.mode !== mode) {
      connBox.mode = mode;
      writeConnBox('label', mode === 'edit' ? c.label : '');
      writeConnBox('target', mode === 'edit' ? c.to : '');
    } else if (mode === 'edit') {
      if (c.label !== connBox.label) writeConnBox('label', c.label);
      if (c.to !== connBox.target) writeConnBox('target', c.to);
    }
    setConnHeading(el.connFormHeading, mode === 'add' ? 'New connection from' : 'Connection from', mode === 'add' ? details.name : c.from);
    setHidden(el.connAddActions, mode !== 'add');
    setHidden(el.connEditActions, mode !== 'edit');
    var labels = Model.connectionLabels(doc);
    setText(el.connLabelHint, mode === 'edit' ? EDIT_CONN_HINT : labels.length > 0 ? ADD_LABEL_HINT : ADD_LABEL_HINT_NONE);
    fillOptions(el.connLabels, labels, 'labels');
    fillOptions(el.connTargets, doc.nodes.map(function (n) { return n.name; }), 'targets');
    renderTargetWording();
    if (mode === 'edit') {
      var loop = c.from === c.to;
      var missing = Model.findNodeIndex(doc, c.to) === -1;
      setHidden(el.btnConnReverse, loop || missing);
      setText(el.connReverseHint, loop ? '' : missing ? 'Can\'t be reversed until ' + quoteName(c.to) + ' exists.'
        : 'Reverse makes it go from ' + quoteName(c.to) + ' to ' + quoteName(c.from) + '.');
    }
  }

  // Focus to the Edit button of that connection's row, else "+ Add connection".
  function focusEditButton(ref) {
    for (var i = 0; i < editRows.length; i++) {
      if (sameRef(rowRef(editRows[i]), ref)) {
        editRows[i].button.focus();
        return;
      }
    }
    if (el.btnAddConn && !el.btnAddConn.hidden) el.btnAddConn.focus();
  }

  // Closes the form (dropping an unfinished Add) and lets go of the
  // connection; focusBack: focus goes to its row's Edit button, or to
  // "+ Add connection" after Add.
  function closeConnForm(focusBack) {
    var ref = state.conn;
    state.conn = null;
    state.addingConn = false;
    renderSelection(true);
    if (!focusBack) return;
    if (ref) focusEditButton(ref);
    else if (el.btnAddConn) el.btnAddConn.focus();
  }

  // An Edit button: selects its connection, the form in Edit mode, focus
  // in Label; pressed again, it closes the form.
  function onEditConn(ref) {
    if (busyNow) return;
    if (sameRef(state.conn, ref)) {
      flushPanel('leave'); // typing in the form is applied (or dropped, with a message) first
      closeConnForm(true);
      return;
    }
    selectConnection(ref, false);
    if (state.conn && !el.connForm.hidden) el.connLabel.focus();
  }

  /*
   * "+ Add connection" (and Task 18, with the target filled in): opens the
   * form in Add mode, focus in Label.
   */
  function startAddConnection(target) {
    if (busyNow || state.selected === null || !el.connForm) return;
    if (!state.addingConn) {
      flushPanel('leave');
      if (state.selected === null) return;
      state.conn = null;
      state.addingConn = true;
      renderSelection(false);
    }
    if (typeof target === 'string') {
      el.connTarget.value = inputText(target);
      renderTargetWording();
    }
    el.connLabel.focus();
  }

  /*
   * applyAddConn(source) -> { status, field? }: adds the connection typed
   * in the Add form. source 'enter' or 'button' may create the target; a
   * flush ('leave', 'close', 'download') adds only to an existing node.
   * status: 'none', 'applied', 'blank' (no target typed), 'new-name' (a
   * flush with a target that isn't a node), 'refused' (the error shows
   * beside the box field names) or 'failed'.
   */
  function applyAddConn(source) {
    if (!state.addingConn || !el.connForm || applying > 0) return { status: 'none' };
    var flush = source !== 'enter' && source !== 'button';
    var target = el.connTarget.value;
    if (isBlank(target)) {
      if (!flush) showConnError('target', connFieldError({ code: 'blank-name' }, null).message);
      return { status: flush ? 'blank' : 'refused', field: 'target' };
    }
    if (flush && !resolvesToNode(docNow(), target)) return { status: 'new-name' };
    var label = el.connLabel.value;
    var r = Model.applyEdit(state.history, 'addConnection', state.selected, target, label, { createTarget: true });
    if (!r.ok) {
      var e = connFieldError(r.error, null);
      showConnError(e.field, e.message);
      return { status: 'refused', field: e.field };
    }
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'addConnection', info: r.info }, 'edit', { addingConn: false });
    });
    if (!c) {
      if (state.addingConn) { // the redraw of the form put back empty boxes
        el.connLabel.value = label;
        el.connTarget.value = target;
        renderTargetWording();
      }
      return { status: 'failed' };
    }
    showMessage(connAddedMessage(r.info, countRows(c.before), countRows(c.after), blockedBy(c), MOD) + c.note);
    return { status: 'applied' };
  }

  // The Add form when the panel moves on (see flushPanel's modes).
  function flushAddConn(mode, result) {
    var from = state.selected;
    var target = el.connTarget.value;
    var a = applyAddConn(mode);
    if (a.status === 'failed') result.ok = false;
    if (a.status === 'none' || a.status === 'applied' || a.status === 'failed') return;
    if (mode === 'leave') {
      state.addingConn = false;
      renderSelection(true);
      if (a.status === 'new-name') {
        showMessage('No connection was added: there is no node called ' + quoteName(target.trim()) +
          ', and a new node is only created when you press Add node and connection.', { error: true });
      } else if (a.status === 'refused') {
        showMessage('No connection was added from ' + quoteName(from) + '.', { error: true });
      }
    } else if (mode === 'download' && a.status !== 'blank') {
      result.ok = false;
      result.message = FINISH_ADDING;
      result.focus = a.field === 'label' ? el.connLabel : el.connTarget;
    }
  }

  // A refused edit of the selected connection: the error beside its box,
  // or (the connection has gone) the model's message, the form closed.
  function connRefused(error, which, text, kept) {
    if (error && error.code === 'connection-not-found') {
      state.conn = null;
      renderSelection(true);
      showMessage(error.message, { error: true });
      return { status: 'gone' };
    }
    var e = connFieldError(error, kept);
    connBox.refused[which] = text;
    showConnError(e.field, e.message);
    return { status: 'refused', field: e.field };
  }

  // applyConnLabel(source) -> { status }: the Label box of the Edit form.
  function applyConnLabel(source) {
    var ref = state.conn;
    if (!ref || !el.connForm || connBox.mode !== 'edit' || applying > 0) return { status: 'none' };
    var text = el.connLabel.value;
    if (!connBoxDirty('label')) return { status: 'none' };
    if (source === 'blur' && connErrors.label && text === connBox.refused.label) return { status: 'refused' };
    var r = Model.applyEdit(state.history, 'setConnectionLabel', ref, text);
    if (!r.ok) return connRefused(r.error, 'label', text, { label: ref.label });
    if (r.history === state.history) {
      writeConnBox('label', ref.label);
      return { status: 'none' };
    }
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'setConnectionLabel', info: r.info }, 'edit');
    });
    if (!c) {
      if (sameRef(state.conn, ref)) el.connLabel.value = text;
      return { status: 'failed' };
    }
    showMessage(connLabelMessage(r.info, MOD) + c.note);
    return { status: 'applied' };
  }

  // applyConnTarget(source) -> { status }: the Connects to box of the Edit
  // form. Only Enter creates a node; otherwise a name that isn't a node
  // gives 'new-name' and stays in the box.
  function applyConnTarget(source) {
    var ref = state.conn;
    if (!ref || !el.connForm || connBox.mode !== 'edit' || applying > 0) return { status: 'none' };
    var text = el.connTarget.value;
    var doc = docNow();
    var wasMissing = Model.findNodeIndex(doc, ref.to) === -1;
    // Enter on a missing target's own name creates it.
    if (!connBoxDirty('target') && !(source === 'enter' && wasMissing)) return { status: 'none' };
    if (source === 'blur' && connErrors.target && text === connBox.refused.target) return { status: 'refused' };
    if (source !== 'enter' && !isBlank(text) && !resolvesToNode(doc, text)) return { status: 'new-name' };
    var r = Model.applyEdit(state.history, 'setConnectionTarget', ref, text, { createTarget: true });
    if (!r.ok) return connRefused(r.error, 'target', text, { to: ref.to });
    if (r.history === state.history) {
      writeConnBox('target', ref.to);
      renderTargetWording();
      return { status: 'none' };
    }
    var shown = state.selected;
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'setConnectionTarget', info: r.info }, 'edit');
    });
    if (!c) {
      if (sameRef(state.conn, ref)) el.connTarget.value = text;
      return { status: 'failed' };
    }
    showMessage(retargetMessage(r.info, {
      wasMissing: wasMissing, before: countRows(c.before), after: countRows(c.after), blocked: blockedBy(c),
      showing: state.selected !== shown ? state.selected : null
    }, MOD) + c.note);
    return { status: 'applied' };
  }

  // The Edit form when the panel moves on (see flushPanel's modes).
  function flushEditConn(mode, result) {
    var ref = state.conn;
    var a = applyConnLabel('flush');
    if (a.status === 'failed') result.ok = false;
    if (a.status === 'refused') {
      if (mode === 'download') {
        result.ok = false;
        result.message = 'Fix the connection\'s label first, or press Escape in the Label box to put back ' +
          (ref.label === '' ? 'no label.' : quoteName(ref.label) + '.');
        result.focus = el.connLabel;
        return;
      }
      if (mode === 'leave') {
        result.dropped = true;
        writeConnBox('label', ref.label);
        showMessage('The label of the connection from ' + quoteName(ref.from) + ' to ' + quoteName(ref.to) + ' wasn\'t changed.', { error: true });
      }
    }
    ref = state.conn;
    if (!ref) return;
    var t = applyConnTarget('flush');
    if (t.status === 'failed') result.ok = false;
    if (t.status !== 'refused' && t.status !== 'new-name') return;
    if (mode === 'download') {
      result.ok = false;
      result.message = 'Fix the connection\'s target first, or press Escape in the Connects to box to put back ' + quoteName(ref.to) + '.';
      result.focus = el.connTarget;
    } else if (mode === 'leave') {
      result.dropped = true;
      writeConnBox('target', ref.to);
      renderTargetWording();
      showMessage('The connection from ' + quoteName(ref.from) + ' still goes to ' + quoteName(ref.to) +
        (t.status === 'new-name' ? ': a new node is only created when you press Enter.' : '.'), { error: true });
    }
  }

  // Enter in a connection box.
  function onConnEnter(box) {
    if (connBox.mode === 'add') {
      if (box === el.connLabel && isBlank(el.connTarget.value)) {
        el.connTarget.focus();
        return;
      }
      var a = applyAddConn('enter');
      if (a.status === 'refused') connBoxEl(a.field).focus();
      return;
    }
    if (box === el.connLabel) applyConnLabel('enter');
    else applyConnTarget('enter');
  }

  // Escape in a connection box: puts back the stored value when it was
  // changed (Edit), else closes the form, focus back to where it opened.
  function onConnEscape(box) {
    var which = box === el.connLabel ? 'label' : 'target';
    if (connBox.mode === 'edit' && connBoxDirty(which)) {
      writeConnBox(which, connBox[which]);
      renderTargetWording();
      caretToEnd(box);
      return;
    }
    closeConnForm(true);
  }

  function onConnTargetInput() {
    if (connErrors.target) clearConnError('target');
    renderTargetWording();
  }

  function onConnLabelInput() {
    if (connErrors.label) clearConnError('label');
  }

  // Leaving a box: Edit applies it; leaving the Add form (not for another
  // part of it) adds or drops it.
  function onConnBoxBlur(e) {
    if (!windowHasFocus() || applying > 0 || deferForGraphPress()) return;
    var to = e && e.relatedTarget;
    // Within the Add form nothing happens; Download makes its own check (Finish adding…).
    if (connBox.mode === 'add' && to && (el.connForm.contains(to) || to === el.btnDownload)) return;
    if (connBox.mode === null) return;
    // Focus is moving to "to"; applying may rebuild the rows and remove it.
    var key = to ? panelLinkKeys.get(to) : undefined;
    var row = null;
    editRows.forEach(function (r) { if (r.button === to) row = r; });
    var own = row !== null && sameRef(rowRef(row), state.conn);
    if (connBox.mode === 'add') flushAddConn('leave', { ok: true });
    else if (e.target === el.connLabel) applyConnLabel('blur');
    else applyConnTarget('blur');
    if (!to || el.nodeDetails.hidden || el.nodeDetails.contains(to)) return;
    if (own) focusEditButton(state.conn); // its row's button, rebuilt with the new label or target
    else if (key !== undefined) restorePanelFocus({ element: to, key: key });
  }

  function onConnAdd() {
    var a = applyAddConn('button');
    if (a.status === 'refused') connBoxEl(a.field).focus();
  }

  function onConnDone() {
    flushPanel('leave');
    closeConnForm(true);
  }

  function onConnReverse() {
    if (busyNow) return;
    if (flushPanel('leave').dropped) return; // its message stays; nothing is reversed
    var ref = state.conn;
    if (!ref) return;
    clearConnError('reverse');
    var r = Model.applyEdit(state.history, 'reverseConnection', ref);
    if (!r.ok) {
      if (r.error.code === 'connection-not-found') connRefused(r.error);
      else showConnError('reverse', reverseError(r.error));
      return;
    }
    if (r.history === state.history) return;
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'reverseConnection', info: r.info }, 'edit');
    });
    if (!c) return;
    showMessage(reversedMessage(r.info, MOD) + c.note);
  }

  /*
   * "Delete connection", or Delete/Backspace with a connection selected:
   * one edit removing only it; the node stays selected. fromForm: focus
   * was in the form (which closes), so it goes to the Edit button of the
   * row now in that place (or the one before; if the list is empty, "+ Add
   * connection" or the "Connections to" heading); else focus stays.
   */
  function onDeleteConnection(fromForm) {
    if (busyNow) return;
    flushPanel('leave');
    var ref = state.conn;
    if (!ref) return;
    var list = ref.from === state.selected ? 'from' : 'to';
    var rows = editRows.filter(function (row) { return row.list === list; });
    var at = 0;
    rows.forEach(function (row, i) { if (sameRef(rowRef(row), ref)) at = i; });
    var r = Model.applyEdit(state.history, 'deleteConnection', ref);
    if (!r.ok) {
      connRefused(r.error);
      return;
    }
    var c = asPanelEdit(function () {
      return commitHistory(r.history, { edit: 'deleteConnection', info: r.info }, 'edit');
    });
    if (!c) return;
    showMessage(connDeletedMessage(ref, countRows(c.before), countRows(c.after), MOD) + c.note);
    if (!fromForm) return;
    rows = editRows.filter(function (row) { return row.list === list; });
    var next = rows[Math.min(at, rows.length - 1)];
    if (next) next.button.focus();
    else if (list === 'from') el.btnAddConn.focus();
    else el.inHeading.focus();
  }

  function isConnFormButton(t) {
    return !!t && !!el.connForm && (t === el.btnConnReverse || t === el.btnConnDelete || t === el.btnConnDone);
  }

  // ------------------------------------------------------- changes notice

  function setNotice(fileName, warnings) {
    var content = noticeContent(fileName, warnings);
    el.noticeHeading.textContent = content.heading;
    el.noticeFooter.textContent = content.footer;
    while (el.noticeList.firstChild) el.noticeList.removeChild(el.noticeList.firstChild);
    content.items.forEach(function (text) {
      var li = document.createElement('li');
      li.textContent = text;
      el.noticeList.appendChild(li);
    });
    el.noticeList.scrollTop = 0;
    el.notice.scrollTop = 0;
    el.notice.hidden = false;
  }

  function hideNotice() {
    el.notice.hidden = true;
  }

  function onCloseNotice() {
    hideNotice();
    el.btnUpload.focus();
  }

  // ----------------------------------------- connections to missing nodes

  // Each button in the problems list has a key (which button it is, from
  // the names in it), so a rebuild can put focus back on the same button.
  var problemButtonKeys = new Map(); // button -> key

  // Appends parts (see partsText) to parent: strings as text, each name in
  // its own <bdi>, so a right-to-left name cannot reorder the words round it.
  function appendParts(parent, parts) {
    parts.forEach(function (p) {
      if (typeof p === 'string') {
        parent.appendChild(document.createTextNode(p));
      } else {
        var bdi = document.createElement('bdi');
        bdi.className = 'file-text';
        bdi.textContent = displayText(p.name);
        parent.appendChild(bdi);
      }
    });
  }

  function problemButton(text, label, key, onClick, byKey) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    problemButtonKeys.set(b, key);
    byKey.set(key, b);
    return b;
  }

  /*
   * The model's reason no node can be created for a missing name, from a
   * trial edit whose result is thrown away. The reason depends only on the
   * name and the node names, so reasons are kept until the node names
   * change: removing a connection does not run the trial again for every
   * remove-only name. cannotCreateReasons(doc) gives the reasons kept for
   * doc's node names (call once per rebuild); cannotCreateError(doc, to,
   * reasons) gives the reason for `to`.
   */
  var cannotCreateCache = { namesKey: null, reasons: new Map() };

  function cannotCreateReasons(doc) {
    var namesKey = JSON.stringify(doc.nodes.map(function (n) { return n.name; }));
    if (namesKey !== cannotCreateCache.namesKey) {
      cannotCreateCache = { namesKey: namesKey, reasons: new Map() };
    }
    return cannotCreateCache.reasons;
  }

  function cannotCreateError(doc, to, reasons) {
    if (!reasons.has(to)) {
      var r = Model.createMissingTarget(doc, to);
      reasons.set(to, r.ok ? null : r.error);
    }
    return reasons.get(to);
  }

  /*
   * Builds the "Connections to missing nodes" list in the panel from
   * missing (Model.findMissingTargets(doc)), or hides it when there is
   * nothing to fix. Skipped when the list already shows doc, so a render
   * that changes nothing here (such as after a download) keeps focus where
   * it is. The list keeps its scroll position, except after a file opens or
   * on New, and focus stays on the same button if it is still there.
   */
  function renderProblems(doc, missing) {
    if (!el.problems || doc === state.problemsDoc) return;
    state.problemsDoc = doc;
    var list = el.problemsList;
    var focusedKey = problemButtonKeys.get(document.activeElement);
    var scroll = state.problemsScrollReset ? 0 : list.scrollTop;
    state.problemsScrollReset = false;
    while (list.firstChild) list.removeChild(list.firstChild);
    problemButtonKeys = new Map();
    state.problemGroups = [];
    var groups = groupMissingTargets(missing);
    if (groups.length === 0) {
      el.problems.hidden = true;
      return;
    }
    el.problemsHeading.textContent = problemsHeading(missing.length);
    el.problemsIntro.textContent = PROBLEMS_INTRO;
    var byKey = new Map();
    var reasons = cannotCreateReasons(doc);
    var frag = document.createDocumentFragment();
    groups.forEach(function (g) {
      var entry = { to: g.to, buttons: [], removes: [] };
      var li = document.createElement('li');
      li.className = 'problem-group';
      var title = document.createElement('div');
      title.className = 'problem-title';
      var h = document.createElement('h4');
      appendParts(h, groupTitleParts(g.to));
      title.appendChild(h);
      if (g.canCreate) {
        var create = problemButton('Create node', createLabel(g.to), 'c' + JSON.stringify(g.to),
          function () { onCreateNode(g.to); }, byKey);
        title.appendChild(create);
        entry.buttons.push(create);
      }
      li.appendChild(title);
      var countText = groupCountText(g.rows.length);
      if (countText) {
        var count = document.createElement('p');
        count.className = 'problem-count';
        count.textContent = countText;
        li.appendChild(count);
      }
      if (!g.canCreate) {
        var reason = document.createElement('p');
        reason.className = 'problem-reason';
        appendParts(reason, cannotCreateParts(cannotCreateError(doc, g.to, reasons)));
        li.appendChild(reason);
      }
      var rows = document.createElement('ul');
      rows.className = 'problem-rows';
      g.rows.forEach(function (row, i) {
        var item = document.createElement('li');
        var text = document.createElement('span');
        text.className = 'problem-row-text';
        appendParts(text, rowParts(row));
        item.appendChild(text);
        var remove = problemButton('Remove connection', removeLabel(row, g.to),
          'r' + JSON.stringify([row.from, g.to, row.label]),
          function () { onRemoveConnection(g.to, row, i); }, byKey);
        item.appendChild(remove);
        rows.appendChild(item);
        entry.buttons.push(remove);
        entry.removes.push(remove);
      });
      li.appendChild(rows);
      frag.appendChild(li);
      state.problemGroups.push(entry);
    });
    list.appendChild(frag);
    el.problems.hidden = false;
    list.scrollTop = scroll;
    if (focusedKey !== undefined && byKey.has(focusedKey)) byKey.get(focusedKey).focus();
  }

  function isInProblems(node) {
    return !!(el.problems && node && typeof el.problems.contains === 'function' && el.problems.contains(node));
  }

  function scrollToView(node) {
    if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }

  // Moves focus to the problems list's heading, when the list is shown.
  function focusProblemsHeading() {
    if (!el.problemsHeading || el.problems.hidden) return;
    el.problemsHeading.focus();
    scrollToView(el.problemsHeading);
  }

  // Moves focus as focusAfterSettle says.
  function applyFocus(f) {
    if (f.target === 'download') {
      el.btnDownload.focus();
    } else if (f.target === 'group') {
      var g = state.problemGroups[f.group];
      var b = g && (f.row < 0 ? g.buttons[0] : g.removes[f.row]);
      if (b) {
        b.focus();
        scrollToView(b);
      }
    }
  }

  // The missing-name groups of the current doc.
  function currentGroups() {
    return groupMissingTargets(Model.findMissingTargets(Model.currentDoc(state.history)));
  }

  function countRows(groups) {
    return groups.reduce(function (total, g) { return total + g.rows.length; }, 0);
  }

  /*
   * redrawRestored() -> after the previous state has been put back because
   * drawing failed, redraws it from scratch. Returns false if that fails
   * too (the graph cannot be drawn at all; the caller's message still shows).
   */
  function redrawRestored() {
    state.drawnDoc = null;
    state.drawnKey = null;
    try {
      render();
      return true;
    } catch (e) {
      return false;
    }
  }

  /*
   * commitHistory(history, step, kind, opts) -> puts history (after an
   * edit, undo or redo) in place and redraws the page, the graph gliding
   * from where it was (syncGraph's adjust). step: the { edit, info } just
   * made, undone or redone; kind: 'edit', 'undo' or 'redo'. The selection,
   * keyboard focus and drawn positions follow a renamed node (carryName).
   * opts: { at } where a new node starts, { select } a node to select
   * after it, { pending } the "New node" form to put back if this fails,
   * { addingConn } whether the Add connection form stays open. The
   * selected connection follows the step (carryConnection).
   * Returns { before, after, note }: the missing-name groups before and
   * after, and a sentence to add to the message. If the page can't be
   * redrawn, the previous history is put back and redrawn, focus goes back
   * to the list button it was on, the message line says so, and it
   * returns null.
   */
  function commitHistory(history, step, kind, opts) {
    var o = opts || {};
    var before = currentGroups();
    var previous = state.history;
    var ranked = state.layout === LAYOUT_HIERARCHY && rankCount(Model.currentDoc(previous), state.rankLabel) > 0;
    var focusedKey = problemButtonKeys.get(document.activeElement);
    var panelFocus = panelFocusNow();
    var saved = {
      selected: state.selected, focused: state.focused,
      pending: Object.prototype.hasOwnProperty.call(o, 'pending') ? state.pending : undefined,
      panelSelected: panelShown.selected, descNode: descBox.node,
      form: state.pending, back: state.pending && state.pending.previousSelection,
      conn: state.conn, addingConn: state.addingConn
    };
    var info = step && step.info;
    var renamed = null;
    if (step && step.edit === 'renameNode' && info && info.changed !== false) {
      renamed = kind === 'undo' ? { from: info.name, to: info.oldName } : { from: info.oldName, to: info.name };
    }
    state.selected = carryName(state.selected, step, kind);
    state.focused = carryName(state.focused, step, kind);
    panelShown.selected = carryName(panelShown.selected, step, kind);
    descBox.node = carryName(descBox.node, step, kind);
    state.conn = carryConnection(state.conn, step, kind);
    if (typeof o.addingConn === 'boolean') state.addingConn = o.addingConn;
    if (saved.form) saved.form.previousSelection = carryName(saved.back, step, kind);
    if (renamed && tip.name === renamed.from) hideTip();
    if (typeof o.select === 'string') {
      state.selected = o.select;
      state.focused = o.select;
    }
    if (Object.prototype.hasOwnProperty.call(o, 'pending')) state.pending = o.pending;
    // A held connection never overrides the Add form, the New node form or a node to select.
    if (state.pending || state.addingConn || typeof o.select === 'string') state.conn = null;
    state.history = history;
    try {
      render({ renamed: renamed, at: o.at || null, reveal: state.selected });
    } catch (e) {
      state.history = previous;
      // render() lets go of a node the new history lacks.
      state.selected = saved.selected;
      state.focused = saved.focused;
      if (saved.pending !== undefined) state.pending = saved.pending;
      panelShown.selected = saved.panelSelected;
      descBox.node = saved.descNode;
      state.conn = saved.conn;
      state.addingConn = saved.addingConn;
      if (saved.form) saved.form.previousSelection = saved.back;
      var redrawn = redrawRestored();
      problemButtonKeys.forEach(function (key, button) {
        if (key === focusedKey) button.focus();
      });
      restorePanelFocus(panelFocus);
      showMessage(changeFailedMessage(!redrawn), { error: true });
      return null;
    }
    // When the edit leaves Hierarchy nothing to rank by, its message says so.
    var gone = ranked && rankCount(Model.currentDoc(history), state.rankLabel) === 0;
    return { before: before, after: currentGroups(), note: gone ? ' ' + rankGoneSentence(state.rankLabel) : '' };
  }

  // "Create node": one edit that adds the node and settles every
  // connection to it.
  function onCreateNode(to) {
    flushPanel('leave');
    var r = Model.applyEdit(state.history, 'createMissingTarget', to);
    if (!r.ok) {
      showMessage(r.error.message, { error: true });
      return;
    }
    var c = commitHistory(r.history, { edit: 'createMissingTarget', info: r.info }, 'edit');
    if (!c) return;
    showMessage(createdMessage(to, r.info.settled, countRows(c.after), blockedBy(c), MOD) + c.note);
    applyFocus(focusAfterSettle(c.before, { kind: 'create', to: to }, c.after));
  }

  // "Remove connection": one edit that removes that connection only. row
  // is the connection's row in its group (index i).
  function onRemoveConnection(to, row, i) {
    flushPanel('leave');
    var r = Model.applyEdit(state.history, 'deleteConnection', { from: row.from, to: to, label: row.label });
    if (!r.ok) {
      showMessage(r.error.message, { error: true });
      return;
    }
    var c = commitHistory(r.history, { edit: 'deleteConnection', info: r.info }, 'edit');
    if (!c) return;
    showMessage(removedMessage(row.from, to, countRows(c.after), MOD) + c.note);
    applyFocus(focusAfterSettle(c.before, { kind: 'remove', to: to, row: i }, c.after));
  }

  /*
   * Task 15: "Delete node" or Delete/Backspace on the graph. One edit that
   * removes the selected node and every connection to or from it; no
   * confirmation, as undo brings it all back. The selection clears; focus
   * stays on the graph, or (from the button) goes to the panel's heading.
   */
  var NOTHING_TO_DELETE = 'Nothing is selected. Press Enter to select a node, then Delete.';

  function onDeleteNode() {
    if (busyNow) return; // the button is aria-disabled while a file opens
    if (state.selected === null) {
      showMessage(NOTHING_TO_DELETE);
      return;
    }
    flushPanel('leave');
    var name = state.selected; // read after the flush: a rename changes it
    var r = Model.applyEdit(state.history, 'deleteNode', name);
    if (!r.ok) {
      showMessage(r.error.message, { error: true });
      return;
    }
    var c = commitHistory(r.history, { edit: 'deleteNode', info: r.info }, 'edit');
    if (!c) return;
    showMessage(deletedMessage(name, r.info.removed, countRows(c.before), countRows(c.after), MOD) + c.note);
  }

  /*
   * Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z. Typing in the panel is applied first
   * (flushPanel), except when the keys come from an empty "New node" form
   * (keepPending), which stays open. When a missing name comes back into
   * the list and focus was in the list (or nowhere), focus goes to the
   * first button of the name that came back. If the focused button went
   * away, focus goes to the list's heading, or to Download when nothing is
   * left to fix. A Name or Description box with focus shows the value put
   * back, the caret at its end; if the node itself went (undoing adding
   * it), focus goes to "+ Node". Redoing an added node, or undoing a
   * deleted one, selects it again.
   * Otherwise focus stays where it is.
   */
  function onUndoRedo(kind, keepPending) {
    if (!keepPending) flushPanel('leave');
    var r = kind === 'redo' ? Model.redo(state.history) : Model.undo(state.history);
    if (!r.step) {
      showMessage(undoMessage(kind, null));
      return;
    }
    var active = document.activeElement;
    var nowhere = !active || active === document.body;
    var inList = isInProblems(active);
    var inBox = !!active && (active === el.nodeName || active === el.nodeDescription);
    var select;
    if (!keepPending && r.step.info && ((kind === 'redo' && r.step.edit === 'addNode') ||
        (kind === 'undo' && r.step.edit === 'deleteNode'))) select = r.step.info.name;
    var c = commitHistory(r.history, r.step, kind, { select: select });
    if (!c) return;
    showMessage(undoMessage(kind, r.step, countRows(c.before), countRows(c.after)) + c.note);
    var f = focusAfterSettle(c.before, { kind: kind }, c.after);
    if (f.target === 'group' && (nowhere || inList)) {
      applyFocus(f);
    } else if (inList && (c.after.length === 0 || !isInProblems(document.activeElement))) {
      if (c.after.length > 0) focusProblemsHeading();
      else el.btnDownload.focus();
    } else if (inBox) {
      if (!el.nodeDetails.hidden && (active === el.nodeName || !el.nodeDescriptionField || !el.nodeDescriptionField.hidden)) {
        if (document.activeElement !== active) focusElement(active, true);
        caretToEnd(active);
      } else if (el.btnAddNode) {
        el.btnAddNode.focus();
      }
    }
  }

  // ------------------------------------------------------------- opening

  // Shared by New and Upload. Later tasks also reset more view state here.
  // The file name box always shows the new name, even if something was
  // being typed in it.
  // The layout follows the file (initialLayout); Hierarchy when the Network
  // layout library is missing. Returns true when that happened.
  function openDoc(doc, fileName, unsaved) {
    state.history = Model.startHistory(doc, unsaved);
    state.fileName = fileName;
    state.rankLabel = DEFAULT_RANK_LABEL;
    state.layout = initialLayout(doc);
    // Without the library even an empty doc starts in Hierarchy, so later
    // edits never ask for Network; only a doc with nodes needs telling.
    var noNetwork = false;
    if (state.layout === LAYOUT_NETWORK && !networkAvailable()) {
      state.layout = LAYOUT_HIERARCHY;
      noNetwork = doc.nodes.length > 0;
    }
    state.drawnKey = null; // a file always gets a new drawing
    state.viewMoved = false; // and starts fitted
    state.savedView = null;
    state.problemsScrollReset = true;
    state.selected = null; // a new file starts with nothing selected
    state.focused = null;
    // Task 14: an open "New node" form closes, adding nothing, and the
    // panel's boxes show the new file's nodes.
    state.pending = null;
    state.conn = null; // Task 17
    state.addingConn = false;
    nameBox.written = null;
    nameBox.refused = null;
    descBox = { node: null, written: null };
    if (el.nodeName && el.nodeName.tagName === 'INPUT') {
      el.nodeName.value = '';
      clearNameError();
    }
    hideTip();
    resetFileNameBox();
    render();
    return noNetwork;
  }

  // Shows that a file is being opened (busy cursor, aria-busy on the graph).
  var busyNow = false;

  function setBusy(busy) {
    if (busy === busyNow) return;
    busyNow = busy;
    // "+ Node" does nothing while a file opens (aria-disabled, not
    // disabled, so it keeps focus and its tooltip).
    if (el.btnAddNode) setAttr(el.btnAddNode, 'aria-disabled', busy ? 'true' : null);
    if (el.btnDeleteNode) setAttr(el.btnDeleteNode, 'aria-disabled', busy ? 'true' : null);
    if (el.btnAddConn) setAttr(el.btnAddConn, 'aria-disabled', busy ? 'true' : null);
    if (busy) {
      el.graphArea.setAttribute('aria-busy', 'true');
      document.body.classList.add('is-opening');
    } else {
      el.graphArea.removeAttribute('aria-busy');
      document.body.classList.remove('is-opening');
    }
  }

  // Resolves after the browser has painted, so "Opening…" is visible
  // before the file is checked and laid out. A hidden tab paints no
  // frames, so a timer makes sure opening still goes ahead.
  function afterPaint() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () { setTimeout(resolve, 0); });
      setTimeout(resolve, 250);
    });
  }

  // A new open attempt (or New): any read still in progress is ignored.
  function newAttempt() {
    state.readToken++;
    setBusy(false);
    return state.readToken;
  }

  // Opens a file chosen with Upload or dropped on the page. Nothing changes
  // unless the model accepts the file and the graph is drawn. A file refused
  // before reading leaves a read already in progress alone.
  function openFile(file) {
    var name = file.name;
    if (!isJsonFileName(name)) {
      showMessage(notJsonMessage(name), { error: true });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showMessage(tooBigMessage(name, file.size), { error: true });
      return;
    }
    if (!okToDiscard('Open ' + cleanFileName(name) + '?')) return;
    var askedAt = state.history; // edits made while the file is read are asked about again
    var token = newAttempt();
    showMessage(openingMessage(name), { immediate: true });
    setBusy(true);
    var reading;
    try {
      reading = file.text();
    } catch (e) {
      reading = Promise.reject(e);
    }
    var historyBefore = state.history;
    reading.then(function (text) {
      return afterPaint().then(function () { return text; });
    }).then(function (text) {
      if (token !== state.readToken) return;
      historyBefore = state.history;
      flushPanel('close'); // typing done while the file was read counts as an edit
      historyBefore = state.history;
      if (state.history !== askedAt && !okToDiscard('Open ' + cleanFileName(name) + '?')) {
        setBusy(false);
        showMessage('Did not open ' + cleanFileName(name) + '.' + UNCHANGED);
        return;
      }
      try {
        finishOpen(name, text);
      } finally {
        setBusy(false);
      }
    }, function () {
      if (token !== state.readToken) return;
      setBusy(false);
      showMessage(readFailedMessage(name), { error: true });
    }).catch(function () {
      // Anything else that went wrong (finishOpen already puts the previous
      // graph back if drawing fails). If the new file was already open when
      // it went wrong, it stays open, and the message must not say otherwise.
      if (token !== state.readToken) return;
      setBusy(false);
      var opened = state.history !== historyBefore;
      showMessage(opened ? shownFailedMessage(name) : drawFailedMessage(name), { error: true });
    });
  }

  function finishOpen(name, text) {
    var r;
    try {
      r = Model.parseOntology(text);
    } catch (e) {
      // Nothing has changed yet.
      showMessage(checkFailedMessage(name), { error: true });
      return;
    }
    if (!r.ok) {
      showMessage(refusedMessage(name, r.error), { error: true });
      return;
    }
    var before = {
      history: state.history, fileName: state.fileName, rankLabel: state.rankLabel,
      layout: state.layout, viewMoved: state.viewMoved, selected: state.selected, focused: state.focused,
      savedView: (cy && state.drawnKey !== null) ? captureView() : state.savedView
    };
    var panelFocus = panelFocusNow();
    var noNetwork;
    try {
      noNetwork = openDoc(r.doc, name, r.changed);
    } catch (e) {
      // The graph library failed: put the previous ontology back, with
      // its view.
      state.history = before.history;
      state.fileName = before.fileName;
      state.rankLabel = before.rankLabel;
      state.layout = before.layout;
      state.viewMoved = before.viewMoved;
      state.savedView = before.savedView;
      state.selected = before.selected;
      state.focused = before.focused;
      var redrawn = redrawRestored();
      restorePanelFocus(panelFocus);
      showMessage(drawFailedMessage(name, !redrawn), { error: true });
      return;
    }
    // The graph refits itself when the notice changes its height.
    if (r.warnings.length > 0) setNotice(name, r.warnings);
    else hideNotice();
    if (!cy && r.doc.nodes.length > 0) return; // ensureGraph has said the library is missing
    var missing = Model.findMissingTargets(r.doc).length;
    var opened = openedMessage(name, r.doc, missing, r.warnings.length > 0, state.layout);
    if (noNetwork) showMessage(opened + ' ' + NETWORK_MISSING, { error: true });
    else showMessage(opened);
  }

  // Applies panel typing, then asks before unsaved edits would be lost.
  function okToDiscard(question) {
    flushPanel('close'); // refused typing stays in its box, in case of Cancel
    if (!Model.isUnsaved(state.history)) return true;
    return window.confirm(question + ' Your unsaved changes to ' + state.fileName + ' will be lost. To keep them, press Cancel, then Download.');
  }

  function onNew() {
    if (!okToDiscard('Start a new, empty ontology?')) return;
    newAttempt();
    hideNotice();
    openDoc({ nodes: [] }, DEFAULT_FILE_NAME, false);
    showMessage('Started a new, empty ontology called ' + DEFAULT_FILE_NAME + '.');
  }

  function onUploadClick() {
    el.fileInput.click();
  }

  function onFileChosen() {
    var files = el.fileInput.files;
    if (files && files.length > 0) openFile(files[0]);
    el.fileInput.value = '';
  }

  // ------------------------------------------------------- drag and drop

  // Only drags that carry files are handled; dragged text is left alone.
  function isFileDrag(e) {
    var types = e.dataTransfer && e.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') !== -1;
  }

  // Counts dragenter minus dragleave, so moving between elements inside
  // the page does not make the overlay flicker.
  var dragDepth = 0;

  // Browsers fire dragover repeatedly while a drag is over the page. If
  // none arrives for a while, the drag has ended without a dragleave (for
  // example when Escape cancels it), so the overlay is hidden.
  var DRAG_IDLE_MS = 1000;
  var dragIdleTimer = null;

  function showOverlay(show) {
    if (dragIdleTimer !== null) clearTimeout(dragIdleTimer);
    dragIdleTimer = null;
    if (show) {
      dragIdleTimer = setTimeout(function () {
        dragIdleTimer = null;
        dragDepth = 0;
        el.dropOverlay.hidden = true;
      }, DRAG_IDLE_MS);
    }
    el.dropOverlay.hidden = !show;
  }

  function onDragEnter(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    showOverlay(true);
  }

  function onDragOver(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (dragDepth === 0) dragDepth = 1;
    showOverlay(true);
  }

  function onDragLeave(e) {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) showOverlay(false);
  }

  function onDrop(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault(); // never let the browser open the file itself
    dragDepth = 0;
    showOverlay(false);
    var files = e.dataTransfer.files;
    if (!files || files.length === 0) return;
    if (files.length > 1) {
      showMessage(severalFilesMessage(files.length), { error: true });
      return;
    }
    var items = e.dataTransfer.items;
    var entry = null;
    if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
      try {
        entry = items[0].webkitGetAsEntry();
      } catch (err) {
        entry = null;
      }
    }
    if (entry && entry.isDirectory) {
      showMessage(folderMessage(entry.name || files[0].name), { error: true });
      return;
    }
    openFile(files[0]);
  }

  // ------------------------------------------------------- the file name

  /*
   * Takes the name typed in the file name box into use. The text is
   * trimmed (the box shows the trimmed text), then checked (checkFileName).
   * A usable name becomes the file name, with ".json" added if missing; it
   * is not an edit, so it is not undone and does not mark the file
   * unsaved. A name that can't be used stays in the box, which is marked
   * invalid, and nothing else changes; the problem is shown unless quiet.
   * Returns checkFileName's result.
   */
  var lastCommitText = null; // the box text that needs no check when the box is left

  function commitFileName(quiet) {
    var typed = el.fileName.value;
    var text = typed.trim();
    if (text !== typed) setFileNameBox(text);
    lastCommitText = text;
    var r = checkFileName(text, state.fileName);
    if (!r.ok) {
      el.fileName.setAttribute('aria-invalid', 'true');
      if (!quiet) showFileNameError(r.error.message);
      return r;
    }
    el.fileName.removeAttribute('aria-invalid');
    if (r.name !== text) {
      setFileNameBox(r.name);
      lastCommitText = r.name;
    }
    if (r.name !== state.fileName) {
      state.fileName = r.name;
      writtenName = r.name;
      renderFileName();
      renderGraphLabel(Model.currentDoc(state.history));
    }
    if (r.added) showMessage(jsonAddedMessage(r.name));
    else if (fileNameErrorShown) clearMessage();
    return r;
  }

  // Enter or leaving the box. (Enter is also handled in onKeyDown, before
  // this; the same text is not checked twice.)
  function onFileNameChange() {
    if (el.fileName.value === lastCommitText) return;
    commitFileName(false);
  }

  function onFileNameInput() {
    el.fileName.size = fileNameBoxSize(el.fileName.value);
  }

  // Escape in the box puts back the name in use, if anything was changed.
  // Returns true if it did.
  function restoreFileName() {
    var invalid = el.fileName.getAttribute('aria-invalid') === 'true';
    if (el.fileName.value === state.fileName && !invalid) return false;
    setFileNameBox(state.fileName);
    lastCommitText = state.fileName;
    el.fileName.removeAttribute('aria-invalid');
    if (fileNameErrorShown) clearMessage();
    return true;
  }

  // Puts focus in the file name box with the caret at the end.
  function focusFileName() {
    el.fileName.focus();
    var end = el.fileName.value.length;
    if (typeof el.fileName.setSelectionRange === 'function') {
      try {
        el.fileName.setSelectionRange(end, end);
      } catch (e) {
        // Some inputs do not support a selection; focus is enough.
      }
    }
  }

  // ------------------------------------------------------------ download

  // Hands text to the browser as a download called fileName: a Blob (UTF-8,
  // no byte order mark), an object URL and a temporary <a download>. The
  // URL is freed after a minute, long after the download has started.
  function startDownload(text, fileName) {
    var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    var a = null;
    try {
      a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
    } finally {
      if (a && a.parentNode) a.parentNode.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  }

  /*
   * Download button and Ctrl/Cmd+S. The typed file name is taken into use
   * first; if it can't be used, nothing is downloaded and focus goes to the
   * box. While connections go to missing nodes, nothing is downloaded and
   * focus goes to the problems list's heading. The file counts as saved
   * once the download has started: whether the user then cancels a "save
   * as" dialog can't be known.
   */
  function onDownload() {
    // Typing in the panel is applied first; a name that can't be used
    // stops the download (Task 14).
    var flushed = flushPanel('download');
    if (!flushed.ok) {
      if (flushed.message) showMessage(flushed.message, { error: true }); // else the redraw failure stays
      (flushed.focus || el.nodeName).focus();
      return;
    }
    var name = commitFileName(true);
    if (!name.ok) {
      showFileNameError(badNameDownloadMessage(name.error, state.fileName));
      focusFileName();
      return;
    }
    var doc = Model.currentDoc(state.history);
    var r = Model.saveOntology(doc);
    if (!r.ok) {
      if (r.error.code === 'missing-targets') {
        showMessage(missingTargetsDownloadMessage(state.fileName, r.error.count), { error: true });
        focusProblemsHeading();
      } else {
        showMessage(writeFailedMessage(state.fileName), { error: true });
      }
      return;
    }
    try {
      startDownload(r.text, state.fileName);
    } catch (e) {
      showMessage(downloadFailedMessage(state.fileName), { error: true });
      return;
    }
    state.history = Model.markSaved(state.history);
    render();
    showMessage(downloadedMessage(state.fileName, doc));
  }

  // ------------------------------------------------------------ shortcuts

  /*
   * Ctrl/Cmd+S downloads, wherever focus is (in the file name box, the
   * typed name is taken into use first). The browser's own save dialog is
   * always prevented, even when the download is refused or the key is
   * held down; a held key downloads only once. Ctrl+Shift+S is left to the
   * browser. In the file name box, Enter takes the name into use and
   * Escape puts back the name in use. Ctrl/Cmd+Z undoes the last edit and
   * Ctrl/Cmd+Shift+Z redoes it, once for a held key and not while a file
   * is opening; in the file name box (and any text field) they are left to
   * the box's own text undo (see isTextEntry). The keys + (or =), - and 0
   * zoom in, zoom out and fit the graph (see zoomKey); a held key repeats.
   * With the graph focused, the arrow keys, Enter, Space and Escape move
   * between and select nodes (onGraphKey); Escape also clears the
   * selection from the page or the panel (escapeClearsSelection).
   */
  function onKeyDown(e) {
    // Any key shows the focus ring again (see applyHighlight).
    if (!keyboardMode) {
      keyboardMode = true;
      applyHighlight();
    }
    if (isSaveShortcut(e)) {
      e.preventDefault();
      if (e.repeat) return;
      onDownload();
      return;
    }
    // Task 14: smart undo in the panel's Name and Description boxes. While
    // a box holds typing that hasn't been applied, the box's own text undo
    // runs; otherwise the keys undo and redo edits, and the box shows the
    // value put back.
    var boxKind = (el.nodeName && (e.target === el.nodeName || e.target === el.nodeDescription)) ? undoKeyKind(e) : null;
    if (boxKind) {
      if (e.target === el.nodeName ? (state.pending ? el.nodeName.value !== '' : nameDirty()) : descDirty()) return;
      e.preventDefault();
      if (e.repeat || busyNow) return;
      onUndoRedo(boxKind, !!state.pending);
      return;
    }
    // Task 17: the same in the connection boxes (an Add form stays open).
    var connKind = (el.connForm && (e.target === el.connLabel || e.target === el.connTarget)) ? undoKeyKind(e) : null;
    if (connKind) {
      if (connBoxDirty(e.target === el.connLabel ? 'label' : 'target')) return;
      e.preventDefault();
      if (e.repeat || busyNow) return;
      onUndoRedo(connKind, state.addingConn);
      return;
    }
    var undoKind = undoShortcut(e);
    if (undoKind) {
      e.preventDefault();
      // While a file is opening, the keys do nothing (the file replaces
      // the history anyway), so "Opening…" stays.
      if (e.repeat || busyNow) return;
      onUndoRedo(undoKind);
      return;
    }
    var zoomKind = zoomKey(e);
    if (zoomKind) {
      // Not while a file is opening, nor without a graph to move.
      if (busyNow || !viewShown()) return;
      e.preventDefault();
      if (zoomKind === 'fit') onFit();
      else zoomView(zoomKind);
      return;
    }
    if (e.target === el.graph && onGraphKey(e)) return;
    // Task 17: also on the connection form's own buttons (a narrow exception).
    if (((state.selected !== null && (!e.target || e.target === document.body)) || (state.conn && isConnFormButton(e.target))) &&
        onDeleteKey(e)) return;
    if (el.connForm && (e.target === el.connLabel || e.target === el.connTarget) && !e.isComposing && e.keyCode !== 229 &&
        !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'Enter') onConnEnter(e.target);
      else onConnEscape(e.target);
      return;
    }
    if (el.nodeName && e.target === el.nodeName && !e.isComposing && e.keyCode !== 229 &&
        !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.repeat) return;
        var applied = applyName('enter');
        if (applied.status === 'applied' && document.activeElement === el.nodeName) caretToEnd(el.nodeName);
        return;
      }
      if (e.key === 'Escape') {
        if (onNameEscape()) e.preventDefault();
        return;
      }
    }
    if (el.nodeDescription && e.target === el.nodeDescription && e.key === 'Enter' && (e.ctrlKey || e.metaKey) &&
        !e.altKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      applyDescription();
      return;
    }
    if (e.key === 'Escape' && state.pending && !e.isComposing && e.keyCode !== 229 && el.nodeDetails &&
        el.nodeDetails.contains(e.target) && !isTextEntry(e.target, true)) {
      // Escape on the form's buttons cancels it too.
      e.preventDefault();
      cancelPending();
      return;
    }
    if (e.key === 'Escape' && (state.conn || state.addingConn) && !busyNow && !e.isComposing && e.keyCode !== 229 &&
        !e.ctrlKey && !e.metaKey && !e.altKey && escapeClearsSelection(e.target)) {
      // Task 17: the first Escape closes the connection form or lets go of the connection.
      e.preventDefault();
      var had = state.conn !== null;
      closeConnForm(!!el.connForm && el.connForm.contains(e.target));
      if (had) announce(CONN_DESELECTED);
      return;
    }
    if (e.key === 'Escape' && state.selected !== null && !busyNow && !e.isComposing && e.keyCode !== 229 &&
        !e.ctrlKey && !e.metaKey && !e.altKey && escapeClearsSelection(e.target)) {
      e.preventDefault();
      clearSelection();
      return;
    }
    if (e.target !== el.fileName || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      commitFileName(false);
    } else if (e.key === 'Escape') {
      if (restoreFileName()) e.preventDefault();
    }
  }

  // ------------------------------------------------------------ arranging

  /*
   * Choosing a layout or a ranking label. This is a view choice, not an
   * edit: it is not undoable and leaves the unsaved mark alone. The graph
   * is redrawn and fitted. A change event only notes that the controls
   * changed; the choice is read from them a moment later, so when the
   * browser fires several changes while an arrangement runs (arrow keys
   * on a select, on Windows), only the latest is arranged.
   */
  var arrangeTimer = null;

  function onArrangeControl() {
    if (arrangeTimer !== null) return;
    arrangeTimer = setTimeout(applyArrangeControls, 0);
  }

  function applyArrangeControls() {
    arrangeTimer = null;
    var doc = Model.currentDoc(state.history);
    var layout = el.layoutNetwork.checked ? LAYOUT_NETWORK : LAYOUT_HIERARCHY;
    var rankLabel = state.rankLabel;
    if (layout === LAYOUT_HIERARCHY && el.rankLabel.selectedIndex >= 0 &&
        el.rankLabel.selectedIndex < rankOptionLabels.length) {
      rankLabel = rankOptionLabels[el.rankLabel.selectedIndex];
    }
    var layoutChanged = layout !== state.layout;
    var rankChanged = !layoutChanged && layout === LAYOUT_HIERARCHY && rankLabel !== state.rankLabel;
    // Not while a file is opening (it brings its own layout), and only
    // for a real change; the controls go back to what is shown.
    if (busyNow || (!layoutChanged && !rankChanged)) {
      renderLayoutControls(doc);
      return;
    }
    if (layout === LAYOUT_NETWORK && !networkAvailable()) {
      renderLayoutControls(doc);
      showMessage(NETWORK_MISSING, { error: true });
      return;
    }
    var before = {
      layout: state.layout, rankLabel: state.rankLabel, viewMoved: state.viewMoved,
      savedView: (cy && state.drawnKey !== null) ? captureView() : state.savedView
    };
    state.layout = layout;
    state.rankLabel = rankLabel;
    state.viewMoved = false; // a new arrangement starts fitted
    state.savedView = null;
    state.drawnDoc = null;
    try {
      render();
    } catch (e) {
      state.layout = before.layout;
      state.rankLabel = before.rankLabel;
      state.viewMoved = before.viewMoved;
      state.savedView = before.savedView;
      var redrawn = redrawRestored();
      var change = rankChanged ? { rankLabel: rankLabel, previous: before.rankLabel } : { layout: layout };
      showMessage(arrangeFailedMessage(change, !redrawn), { error: true });
      return;
    }
    var count = rankCount(doc, state.rankLabel);
    showMessage(rankChanged ? rankedMessage(state.rankLabel, count) : arrangedMessage(state.layout, state.rankLabel, count));
  }

  // ------------------------------------------------------------- render

  // The name last written into the file name box. The box is only written
  // when state.fileName has changed since, so a render never overwrites
  // what is being typed.
  var writtenName = null;

  function setFileNameBox(text) {
    el.fileName.value = text;
    el.fileName.size = fileNameBoxSize(text);
  }

  // Makes the next render write state.fileName into the box, and clears
  // any problem shown on it.
  function resetFileNameBox() {
    writtenName = null;
    lastCommitText = null;
    el.fileName.removeAttribute('aria-invalid');
  }

  function renderFileName() {
    if (writtenName !== state.fileName) {
      setFileNameBox(state.fileName);
      writtenName = state.fileName;
      // The name in use counts as checked, so leaving the box unchanged
      // shows no problem, but any other text (even text checked before
      // this file opened) is checked when the box is left.
      lastCommitText = state.fileName;
    }
    // The tooltip shows the name in use (not what is being typed), in full
    // when the box cuts it short.
    el.fileStatus.title = state.fileName;
    var unsaved = Model.isUnsaved(state.history);
    if (el.unsavedMark) el.unsavedMark.textContent = unsaved ? '(unsaved)' : '';
    document.title = state.fileName + (unsaved ? ' (unsaved)' : '') + ' \u2013 ' + APP_TITLE;
  }

  function renderStatus(doc, missingCount) {
    el.statusLine.textContent = statusLineText(doc, missingCount);
    el.graphEmpty.hidden = doc.nodes.length > 0;
    renderGraphLabel(doc);
    if (el.downloadNote) {
      if (missingCount > 0) {
        el.downloadNote.textContent = downloadNote(missingCount);
        el.btnDownload.setAttribute('aria-describedby', 'download-note');
      } else {
        el.downloadNote.textContent = '';
        el.btnDownload.removeAttribute('aria-describedby');
      }
    }
  }

  // The "Rank by" options as last built: the exact label of each option, by
  // position, and a key of the list, so the options are rebuilt (which can
  // disturb a select in use) only when the list changes.
  var rankOptionLabels = [];
  var rankOptionsKey = null;

  /*
   * The layout controls: hidden while the graph has no nodes; the chosen
   * layout checked; "Rank by" shown in Hierarchy only, listing the labels
   * (rankLabelChoices) with the ranking label chosen. (Absent from the
   * older tests' stand-in pages, hence the check.)
   */
  function renderLayoutControls(doc) {
    if (!el.groupLayout) return;
    el.groupLayout.hidden = doc.nodes.length === 0;
    el.layoutHierarchy.checked = state.layout === LAYOUT_HIERARCHY;
    el.layoutNetwork.checked = state.layout === LAYOUT_NETWORK;
    el.rankBy.hidden = state.layout !== LAYOUT_HIERARCHY;
    var choices = rankLabelChoices(doc, state.rankLabel);
    var key = JSON.stringify(choices.map(function (c) { return [c.label, c.text]; }));
    if (key !== rankOptionsKey) {
      var list = document.createDocumentFragment();
      choices.forEach(function (c, i) {
        var option = document.createElement('option');
        option.value = String(i);
        option.textContent = c.text;
        list.appendChild(option);
      });
      while (el.rankLabel.firstChild) el.rankLabel.removeChild(el.rankLabel.firstChild);
      el.rankLabel.appendChild(list);
      rankOptionLabels = choices.map(function (c) { return c.label; });
      rankOptionsKey = key;
    }
    var at = rankOptionLabels.indexOf(state.rankLabel);
    if (el.rankLabel.selectedIndex !== at) el.rankLabel.selectedIndex = at;
  }

  // Redraws the page from state. Later tasks add renderToolbar. adjust:
  // after an edit, how the graph glides from where it was (see syncGraph).
  function render(adjust) {
    var doc = Model.currentDoc(state.history);
    var missing = Model.findMissingTargets(doc);
    // A selected or focused node that is gone (such as after undo) is let go.
    if (state.selected !== null && Model.findNodeIndex(doc, state.selected) === -1) state.selected = null;
    if (state.focused !== null && Model.findNodeIndex(doc, state.focused) === -1) state.focused = null;
    // Task 17: a selected connection that is gone is let go; one that no
    // longer touches the node shown (retargeted) shows its source instead.
    if (state.conn !== null && !Model.findConnection(doc, state.conn)) state.conn = null;
    if (state.conn !== null && state.selected !== state.conn.from && state.selected !== state.conn.to) state.selected = state.conn.from;
    if (state.selected === null) state.addingConn = false;
    renderFileName();
    renderStatus(doc, missing.length);
    renderLayoutControls(doc);
    renderSelectionNote();
    // The panel first, so it matches the doc even if drawing the graph fails.
    renderPanel(doc);
    renderProblems(doc, missing);
    var drawnBefore = cy;
    try {
      syncGraph(doc, adjust);
    } finally {
      renderView();
      // A new instance has no highlight yet, and the tip follows its node.
      applyHighlight();
      if (cy !== drawnBefore) {
        setAttr(el.graphArea, 'data-over-node', null);
        cancelHoverTip();
      }
      positionTip();
    }
  }

  el.btnNew.addEventListener('click', onNew);
  el.btnUpload.addEventListener('click', onUploadClick);
  el.btnDownload.addEventListener('click', onDownload);
  el.fileInput.addEventListener('change', onFileChosen);
  el.fileName.addEventListener('change', onFileNameChange);
  el.fileName.addEventListener('input', onFileNameInput);
  el.btnCloseNotice.addEventListener('click', onCloseNotice);
  if (el.btnZoomOut) el.btnZoomOut.addEventListener('click', function () { zoomView('out'); });
  if (el.btnZoomIn) el.btnZoomIn.addEventListener('click', function () { zoomView('in'); });
  if (el.btnFit) el.btnFit.addEventListener('click', onFit);
  // Task 14: adding and editing nodes.
  if (el.btnAddNode) el.btnAddNode.addEventListener('click', onAddNodeClick);
  if (el.nodeName && el.nodeName.tagName === 'INPUT') {
    el.nodeName.addEventListener('input', onNameInput);
    el.nodeName.addEventListener('blur', onNameBlur);
    el.nodeDescription.addEventListener('blur', onDescriptionBlur);
  }
  if (el.btnAddConfirm) {
    el.btnAddConfirm.addEventListener('mousedown', keepBoxFocus);
    el.btnAddConfirm.addEventListener('click', onAddConfirm);
    el.btnAddConfirm.addEventListener('blur', onPendingButtonBlur);
    el.btnAddCancel.addEventListener('mousedown', keepBoxFocus);
    el.btnAddCancel.addEventListener('click', cancelPending);
    el.btnAddCancel.addEventListener('blur', onPendingButtonBlur);
  }
  if (el.btnDeleteNode) {
    el.btnDeleteNode.title = 'Delete this node and every connection to or from it. ' + MOD + '+Z puts them back.';
    el.btnDeleteNode.addEventListener('click', onDeleteNode);
  }
  // Task 17: the connection form.
  if (el.connForm) {
    // A press on the form's buttons or its empty parts keeps focus where it
    // is, so it never counts as leaving a box; the buttons apply typing first.
    el.connForm.addEventListener('mousedown', function (e) {
      if (e.target.tagName !== 'INPUT') keepBoxFocus(e); // a caption's click still focuses its box
    });
    el.btnAddConn.addEventListener('click', function () { startAddConnection(); });
    el.connLabel.addEventListener('input', onConnLabelInput);
    el.connTarget.addEventListener('input', onConnTargetInput);
    el.connLabel.addEventListener('blur', onConnBoxBlur);
    el.connTarget.addEventListener('blur', onConnBoxBlur);
    [el.btnConnAdd, el.btnConnCancel].forEach(function (b) {
      b.addEventListener('blur', onConnBoxBlur);
    });
    el.btnConnAdd.addEventListener('click', onConnAdd);
    el.btnConnCancel.addEventListener('click', function () { closeConnForm(true); });
    el.btnConnReverse.addEventListener('click', onConnReverse);
    el.btnConnDelete.title = 'Delete this connection only. ' + MOD + '+Z puts it back.';
    el.btnConnDelete.addEventListener('click', function () { onDeleteConnection(true); });
    el.btnConnDone.addEventListener('click', onConnDone);
  }
  el.graph.addEventListener('dblclick', onGraphDblClick);
  // Typing that hasn't been applied is applied when the page closes, and
  // the browser asks first when there are unsaved edits (its own wording).
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', function (e) {
      try {
        flushPanel('close');
      } finally {
        if (Model.isUnsaved(state.history)) {
          e.preventDefault();
          e.returnValue = '';
        }
      }
    });
    window.addEventListener('pagehide', function () { flushPanel('close'); });
  }
  if (el.groupLayout) {
    el.layoutHierarchy.addEventListener('change', onArrangeControl);
    el.layoutNetwork.addEventListener('change', onArrangeControl);
    el.rankLabel.addEventListener('change', onArrangeControl);
  }
  document.addEventListener('dragenter', onDragEnter);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', onDragLeave);
  document.addEventListener('drop', onDrop);
  // The one keydown listener for every shortcut.
  document.addEventListener('keydown', onKeyDown);
  // Keyboard focus on the graph's nodes, and which input was used last.
  el.graph.addEventListener('focus', onGraphFocus);
  el.graph.addEventListener('blur', onGraphBlur);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);

  el.btnDownload.title = downloadTitle(platformName);

  // Start-up: as if New had been pressed, but without the message (D1).
  openDoc({ nodes: [] }, DEFAULT_FILE_NAME, false);

  // Then the example opens as an upload would (without the wait). It stays empty, silently, if
  // the example can't be fetched (as from disk) or checked, or the user has
  // already edited, renamed, opened a file or begun a new node.
  if (typeof fetch === 'function') {
    var startHistory = state.history;
    fetch(EXAMPLE_FILE_NAME).then(function (res) {
      return res.ok ? res.text() : Promise.reject(new Error(res.status));
    }).then(function (text) {
      // The box, not state.fileName: a name typed but not yet committed counts.
      if (state.history !== startHistory || state.readToken !== 0 || el.fileName.value !== DEFAULT_FILE_NAME ||
          state.pending || !Model.parseOntology(text).ok) return;
      finishOpen(EXAMPLE_FILE_NAME, text); // same tick as the check, so no edit can slip in between
    }).catch(function () {});
  }
})();

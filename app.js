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
    // No character that can be seen is under 0.8px wide, so no more than
    // LABEL_LINE_GRAPHEMES graphemes a line can ever show: the rest is cut
    // before wrapping. This keeps the time linear when the text is full of
    // characters with no width (such as U+200B).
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
   * hierarchyNodeSep(edges, measure) -> px between nodes in the same row.
   * dagre only knows the ranking edges, so it cannot leave room for the
   * labels of the others. Every gap is made wide enough for the widest such
   * label (its widest drawn line, as measured by measure(string) at the
   * 12px label font, capped by the 120px wrap width) plus its box and
   * LABEL_SIDE_ROOM on each side: max(40, min(widest, 120) + 4 + 2 * 16).
   * edges are docToElements edges (data.text is used when present, else the
   * label is wrapped here); ranking edges and loops are left out.
   */
  function hierarchyNodeSep(edges, measure) {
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

  function drawFailedMessage(fileName) {
    return couldNotOpen(fileName) + ' Something went wrong while drawing the graph.' + UNCHANGED;
  }

  // When something fails after the file is already open.
  function shownFailedMessage(fileName) {
    return 'Opened ' + cleanFileName(fileName) + ', but something went wrong while showing it.';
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
      ? '1 connection goes to a node that is not in the file, so it is not drawn.'
      : numberFormat.format(missingCount) + ' connections go to nodes that are not in the file, so they are not drawn.';
  }

  // openedMessage(fileName, doc, missingCount, changed) ->
  // "Opened animals.json: 4 nodes, 4 connections." plus a sentence about
  // connections to missing nodes, then one about the changes notice.
  function openedMessage(fileName, doc, missingCount, changed) {
    var text = 'Opened ' + cleanFileName(fileName) + ': ' + statusText(doc) + '.';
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

  // The graph's accessible name.
  function graphLabel(fileName, doc) {
    var count = (doc && Array.isArray(doc.nodes)) ? doc.nodes.length : 0;
    if (count === 0) return 'Graph of ' + cleanFileName(fileName) + ': no nodes yet.';
    return 'Graph of ' + cleanFileName(fileName) + ', arranged as a hierarchy: ' + statusText(doc) + '.';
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
        'width': 1.5,
        'line-color': '#57606a',
        'target-arrow-color': '#57606a',
        'target-arrow-shape': 'triangle',
        'arrow-scale': 1.2,
        // Every edge is given its own shape (routeStyle). Edges between two
        // different nodes are drawn unbundled; Cytoscape always draws a loop
        // as 'bezier'. This must match routeStyle, or Cytoscape does slow
        // work for every edge between the same two nodes (see
        // drawRoutedEdges).
        'curve-style': 'unbundled-bezier',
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
    }
  ];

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
        hierarchyNodeSep: hierarchyNodeSep,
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
        GRAPH_STYLE: GRAPH_STYLE,
        HIERARCHY_LAYOUT: HIERARCHY_LAYOUT,
        MAX_FILE_BYTES: MAX_FILE_BYTES
      };
    }
    return;
  }

  // ---------------------------------------------------------------- page

  // The one page state. Later tasks add selection, layout, search and
  // neighbours here.
  var state = {
    history: null,
    fileName: DEFAULT_FILE_NAME,
    rankLabel: DEFAULT_RANK_LABEL,
    readToken: 0, // increases with every open attempt and New; a stale read is ignored
    drawnDoc: null // the doc the graph shows
  };

  var el = {
    btnNew: document.getElementById('btn-new'),
    btnUpload: document.getElementById('btn-upload'),
    fileInput: document.getElementById('file-input'),
    fileName: document.getElementById('file-name'),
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
    dropOverlay: document.getElementById('drop-overlay')
  };

  // All writes to #messages must go through showMessage or clearMessage,
  // so a pending timer can never overwrite a newer message.
  var messageTimer = null;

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
    if (messageTimer !== null) clearTimeout(messageTimer);
    messageTimer = null;
    holdMessageHeight(0);
    el.messages.className = '';
    el.messages.textContent = '';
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

  // Creates the Cytoscape instance the first time it is needed (so the page
  // starts without drawing anything). Returns null if the library is
  // missing.
  function ensureGraph() {
    if (cy) return cy;
    if (typeof window.cytoscape !== 'function') {
      showMessage('The graph library in lib/ could not be loaded.', { error: true });
      return null;
    }
    // Zoom, pan, dragging and selection stay off until later tasks.
    cy = window.cytoscape({
      container: el.graph,
      elements: [],
      style: GRAPH_STYLE,
      autounselectify: true,
      boxSelectionEnabled: false,
      autoungrabify: true,
      userZoomingEnabled: false,
      userPanningEnabled: false
    });
    // Cytoscape watches its box and fires "resize" when the window, the
    // message line or the changes notice changes its size; the graph is
    // fitted again each time. Task 11 must stop refitting here once the
    // user has zoomed or panned. Note that Cytoscape also fires "resize"
    // when an attribute of #graph changes, and renderStatus sets its
    // aria-label on every render, so Task 11 must not treat every resize
    // as a real change of size. (The Node tests' stand-in has no events.)
    if (typeof cy.on === 'function') cy.on('resize', fitGraph);
    return cy;
  }

  // Fits the whole graph in view, but never zooms in past MAX_FIT_ZOOM, so
  // a small graph is not drawn huge. Never calls cy.resize(), which fires
  // "resize" and would call this again.
  function fitGraph() {
    if (cy.elements().length === 0) return;
    cy.fit(undefined, FIT_PADDING);
    if (cy.zoom() > MAX_FIT_ZOOM) {
      cy.zoom(MAX_FIT_ZOOM);
      cy.center();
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
   * file order) with their shapes. Only the ranking edges are in the graph
   * before (for the layout); they are drawn again here, so the edges stay in
   * file order.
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

  // Redraws the graph from doc and arranges it as a hierarchy. Task 14
  // replaces remove-all/add-all with a diff; element ids stay stable.
  // Throws if the graph library fails; the caller puts things back.
  function syncGraph(doc) {
    if (doc === state.drawnDoc) return;
    if (doc.nodes.length === 0 && !cy) {
      state.drawnDoc = doc;
      return;
    }
    if (!ensureGraph()) return;
    state.drawnDoc = null; // until the drawing is finished
    var elements = docToElements(doc, state.rankLabel, measureText, measureEdgeText);
    // The other edges are drawn once the layout is done (drawRoutedEdges).
    inBatch(function () {
      cy.elements().remove();
      cy.add(elements.nodes);
      cy.add(elements.edges.filter(function (e) { return e.data.rank; }));
    });
    var edgesDrawn = false;
    if (elements.nodes.length > 0) {
      // Every node takes part; only the ranking edges shape the hierarchy.
      // The gap between nodes in a row leaves room for the other labels.
      var layout = Object.assign({}, HIERARCHY_LAYOUT, {
        nodeSep: hierarchyNodeSep(elements.edges, measureEdgeText),
        // Runs before run() returns, as nothing is animated.
        stop: function () {
          if (edgesDrawn) return;
          edgesDrawn = true;
          drawRoutedEdges(elements.edges);
        }
      });
      cy.nodes().union(cy.edges('[?rank]')).layout(layout).run();
    }
    if (!edgesDrawn) {
      // The layout did not call stop at once: draw the other edges anyway,
      // with the stylesheet's shapes.
      edgesDrawn = true;
      inBatch(function () {
        cy.add(elements.edges.filter(function (e) { return !e.data.rank; }));
      });
    }
    state.drawnDoc = doc;
    cy.resize(); // the box may have changed since Cytoscape last looked
    fitGraph();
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

  // ------------------------------------------------------------- opening

  // Shared by New and Upload. Later tasks also reset the view state here.
  function openDoc(doc, fileName, unsaved) {
    state.history = Model.startHistory(doc, unsaved);
    state.fileName = fileName;
    state.rankLabel = DEFAULT_RANK_LABEL;
    render();
  }

  // Shows that a file is being opened (busy cursor, aria-busy on the graph).
  var busyNow = false;

  function setBusy(busy) {
    if (busy === busyNow) return;
    busyNow = busy;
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
    var before = { history: state.history, fileName: state.fileName, rankLabel: state.rankLabel };
    try {
      openDoc(r.doc, name, r.changed);
    } catch (e) {
      // The graph library failed: put the previous ontology back.
      state.history = before.history;
      state.fileName = before.fileName;
      state.rankLabel = before.rankLabel;
      state.drawnDoc = null;
      try {
        render();
      } catch (e2) {
        // The graph cannot be drawn at all; the message below still shows.
      }
      showMessage(drawFailedMessage(name), { error: true });
      return;
    }
    // The graph refits itself when the notice changes its height.
    if (r.warnings.length > 0) setNotice(name, r.warnings);
    else hideNotice();
    if (!cy && r.doc.nodes.length > 0) return; // ensureGraph has said the library is missing
    var missing = Model.findMissingTargets(r.doc).length;
    showMessage(openedMessage(name, r.doc, missing, r.warnings.length > 0));
  }

  function onNew() {
    // Task 16 asks first when there are unsaved edits.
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

  // ------------------------------------------------------------- render

  function renderFileName() {
    el.fileName.textContent = state.fileName;
    el.fileName.parentNode.title = state.fileName;
    document.title = state.fileName + ' \u2013 ' + APP_TITLE;
  }

  function renderStatus(doc) {
    el.statusLine.textContent = statusText(doc);
    el.graphEmpty.hidden = doc.nodes.length > 0;
    el.graph.setAttribute('aria-label', graphLabel(state.fileName, doc));
  }

  // Redraws the page from state. Later tasks add renderToolbar and
  // renderPanel.
  function render() {
    var doc = Model.currentDoc(state.history);
    renderFileName();
    renderStatus(doc);
    syncGraph(doc);
  }

  el.btnNew.addEventListener('click', onNew);
  el.btnUpload.addEventListener('click', onUploadClick);
  el.fileInput.addEventListener('change', onFileChosen);
  el.btnCloseNotice.addEventListener('click', onCloseNotice);
  document.addEventListener('dragenter', onDragEnter);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', onDragLeave);
  document.addEventListener('drop', onDrop);

  // Later: one keydown listener on document for the undo, redo and save
  // shortcuts.

  // Start-up: as if New had been pressed, but without the message (D1).
  openDoc({ nodes: [] }, DEFAULT_FILE_NAME, false);
})();

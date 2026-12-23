# Ontology graph editor: software specification

23 December 2026

## Purpose and scope

The tool is a single web page for drawing, reading and editing an ontology as a graph. Each ontology is one plain JSON file, and the page arranges the graph itself.

**In scope**

- Open, create, edit and save an ontology held in a static JSON file
- Show nodes and their named, directed connections, arranged automatically
- Run from any static web host, with no server code, database or login

**Out of scope**

- Extra node fields such as types, colours, tags, dates or positions
- Reasoning, inference or class rules, and OWL or RDF import and export
- Several people editing the same file at once

## Data model and file format

A node holds three things only: a name, a description and its outgoing connections. The name is also the node's identifier, so no separate ID is stored.

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `name` | text | Yes | Not blank; unique in the file, ignoring case and surrounding spaces. Spaces at the start and end are removed when a name is entered in the panel |
| `description` | text | Yes, may be empty | Plain text; line breaks allowed |
| `connections` | list | Yes, may be empty | Outgoing connections only |
| `connections[].to` | text | Yes | Exact name of a node in the same file |
| `connections[].label` | text | No | The relationship, such as "is a" or "part of" |

```json
{
  "nodes": [
    {
      "name": "Living thing",
      "description": "Anything that is or was alive.",
      "connections": []
    },
    {
      "name": "Animal",
      "description": "A living thing that eats and moves.",
      "connections": [{ "to": "Living thing", "label": "is a" }]
    },
    {
      "name": "Dog",
      "description": "A domesticated animal.",
      "connections": [{ "to": "Animal", "label": "is a" }]
    },
    {
      "name": "Person",
      "description": "A human being.",
      "connections": [
        { "to": "Animal", "label": "is a" },
        { "to": "Dog", "label": "owns" }
      ]
    }
  ]
}
```

**Connection rules**

- A connection runs from the node that stores it to the node named in `to`. Incoming connections are worked out, never stored.
- Two nodes may have several connections if the labels differ. An exact repeat (same source, target and label) is rejected.
- Loops are allowed, including a node connected to itself, such as Person "knows" Person.
- A blank label is saved by leaving out `label`; a file with `"label": ""` is read as having no label. Spaces at the start and end of a label are removed when it is read or entered, so a label of only spaces is blank. `to` must match a node's name exactly, including case and spaces.

**Checks when a file opens**

| Problem | What the tool does |
| --- | --- |
| Invalid JSON, a missing or wrongly typed required field, or duplicate names | Refuses to open the file and says what is wrong; for invalid JSON it gives the line where possible, and for other problems the node's position and name; the current graph stays open |
| A connection to a node that does not exist | Opens the file and lists each one, offering "Create node" or "Remove connection"; saving waits until all are settled. Settling a problem is an edit and can be undone; undoing it lists the problem again and blocks saving |
| An exact repeat of a connection | Opens the file, keeps one copy and says so |
| Fields not in this format | Opens the file, names the fields and warns that saving will remove them |

## Display and layout

The graph arranges itself whenever a file opens, and nobody has to place a node by hand.

Main screen, with a node selected for editing beside the graph:

```text
+--------------------------------------------------------------------------------+
| New  Upload  Download | + Node | Hierarchy / Network | Rearrange | Search      |
|                                                         animals.json (unsaved) |
+---------------------------------------------------+----------------------------+
|                                                   | Name                       |
|                 [ Living thing ]                  | [ Dog                    ] |
|                         ^                         |                            |
|                         | is a                    | Description                |
|                         |                         | [ A domesticated animal. ] |
|                    [ Animal ]                     |                            |
|                     ^      ^                      | Connections from Dog       |
|               is a /        \ is a                |   is a -> Animal           |
|                   /          \                    |   + Add connection         |
|             [[ Dog ]] <---- [ Person ]            |                            |
|                        owns                       | Connections to Dog         |
|                                                   |   Person owns              |
|                                                   |                            |
| 4 nodes, 4 connections                            | Delete node                |
+---------------------------------------------------+----------------------------+
```

**Arranging the graph**

1. Two layouts are offered. **Hierarchy** puts general concepts at the top and specific ones below; **Network** spreads nodes so that connected ones sit close together.
2. Hierarchy ranks nodes by one chosen label, defaulting to "is a". Other connections are drawn but do not affect the ranking. The ranking label resets to "is a" whenever a file opens, and labels are compared exactly, including case.
3. A file opens in Hierarchy if it contains any "is a" connections, and in Network otherwise.
4. After an edit, the graph adjusts from its current positions with a short animation, so the reader keeps their place.
5. Dragging a node pins it until the file closes or **Rearrange** is pressed. Positions are never saved.
6. The same file, opened in the same layout, always starts with the same arrangement.

**Reading the graph**

1. Nodes show their name, and connections show an arrow, plus their label if they have one. Nodes do not overlap, and long names wrap.
2. Hovering over a node or moving keyboard focus to it shows its description.
3. Selecting a node highlights it and its direct neighbours, and dims the rest.
4. Search matches names and descriptions. Choosing a result selects the node and centres it.
5. The view zooms, pans and has a "Fit to screen" button. Labels hide when zoomed out too far to read.
6. A "Neighbours only" switch limits the view to the selected node and those within one, two or three connections. Distance counts connections in either direction.

## Editing

Every edit is made on the graph or in the side panel, and every edit can be undone.

| Action | How | Result |
| --- | --- | --- |
| Add a node | "+ Node", or double-click empty space | The panel opens with the name field ready; the node is created once the name is valid |
| Rename a node | Edit the name in the panel | Every connection to that node is updated in the same step. A node may be renamed to a different case or spacing of its own name |
| Edit a description | Edit the text in the panel | Applied when the field loses focus |
| Add a connection | Drag from a node's edge handle to another node, or "+ Add connection" in the panel | Offers an optional label, suggesting those already used in the file; it can be left blank |
| Create while connecting | Type a new name as the connection's target | Creates the node and the connection as one step |
| Edit a connection | Select it | Its label can be added, changed or cleared, and its direction or target changed. Reversing or retargeting a connection to a new source places it last in that node's connections |
| Delete a connection | Select it and press Delete | Removes that connection only |
| Delete a node | Select it and press Delete | Removes the node and every connection to or from it, stating how many went |
| Undo and redo | Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z | Covers all edits since the file opened |

Deletes need no confirmation box because undo restores them. An invalid name shows its error beside the field and changes nothing.

## Opening and saving files

Files are opened by upload and saved by download, in the same way in every browser. An uploaded file is read inside the page and is never sent to a server.

| Action | How | Result |
| --- | --- | --- |
| Upload | "Upload" button, or drag a `.json` file onto the page | The file is checked, then replaces the current graph |
| Download | "Download" button, or Ctrl/Cmd+S | The browser downloads the ontology under its current file name |
| New | "New" button | Starts an empty ontology called `ontology.json` |

- When the page first opens, it starts an empty ontology called `ontology.json`, as if New had been pressed.
- The file name can be changed in the toolbar before downloading.
- A download is a new copy; the uploaded original is not changed. The browser may add a number to the name, such as `animals (1).json`, if one already exists.
- The toolbar shows whether there are edits since the last upload or download. Uploading another file, starting a new one or closing the page with such edits asks first. A file opens as unsaved if the open-time checks changed it (repeats removed or unknown fields dropped). Undoing back to the last uploaded or downloaded state clears the unsaved mark.
- Files are written as UTF-8 with two-space indentation. Node and connection order is kept and new items go last, so versions are easy to compare. Keys are written in the order `name`, `description`, `connections`, and `to`, `label`; lines end with LF; the file ends with one newline. Each connection is written on one line. An empty list is written `[]`; a single connection stays on the same line as `connections`; two or more are each written on their own line.

## Technical design

The tool is plain HTML, CSS and JavaScript with no build step. Cytoscape.js is the suggested graph library, with its dagre extension for Hierarchy and its fcose extension for Network. Its edgehandles extension is suggested for drawing connections by dragging.

```text
index.html          page structure
style.css           appearance
model.js            model: data, file checks, edit rules, undo, reading and writing file text
app.js              page: upload and download, graph and panel
lib/                graph libraries, stored locally
animals.json        example ontology
tests/              model tests run in Node, and the 500-node test file; not needed to run the tool
```

- **Model first.** Edits change an in-memory model, and the graph and panel redraw from it. File checks and edit rules live in the model, so they can be tested without a browser.
- **No outside requests.** Libraries are served from `lib/`, so the tool works offline and ontology content stays on the user's computer.
- **Safe text.** Names, descriptions and labels are always shown as text, never as HTML.
- **Repeatable layout.** Hierarchy is calculated first and supplies the starting positions for Network, which avoids random starts.

**Quality targets**

| Area | Target |
| --- | --- |
| Size | 500 nodes and 1,000 connections |
| Speed at that size | First arrangement within 2 seconds on a typical laptop; panning and zooming stay smooth |
| Browsers | Current Chrome, Edge, Firefox and Safari on desktop. On phones, files can be uploaded and viewed; editing is not supported or tested |
| Accessibility | All editing possible by keyboard through search and the panel; meaning never shown by colour alone |

## Acceptance criteria

The first version is complete when all of these pass.

1. Opening the example file shows four nodes and four labelled connections, with Living thing at the top and no overlaps.
2. Opening and saving a file that follows the saved formatting, without edits, produces an identical file.
3. A saved file contains only the fields in the data model, even after nodes have been dragged.
4. Renaming Animal to Creature updates the connections from Dog and Person, and one undo reverses all of it.
5. Deleting Animal removes the node and its three connections, and one undo restores them.
6. Adding a second node called "dog" is refused with a clear message.
7. A file with a connection to a missing node opens, lists the problem and cannot be saved until it is settled.
8. Opening invalid JSON shows an error and leaves the current graph untouched.
9. In every supported browser, a downloaded file can be uploaded again and shows the same nodes, descriptions, connections and labels.
10. Copying the folder to a static host is enough to run the tool.
11. A test file of 500 nodes and 1,000 connections meets the speed target.
12. A name containing `<script>` appears as those characters and runs nothing.

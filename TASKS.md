# Ontology graph editor: first version tasks

Source of truth: `simple-ontology-specification.md` (called SPEC.md below). Numbers in brackets such as (AC 4) are the spec's acceptance criteria 1 to 14.

Build order follows the spec's "Model first" rule. Tasks 1 to 6 build the model (data, file checks, edit rules, undo), with automated tests that run in Node and need no browser. Tasks 7 onwards build the page on top of the model. Every task leaves the tool working: the page opens without errors and all earlier checks still pass.

**Library approval:** Task 8 is the first task that needs Cytoscape.js, cytoscape-dagre and cytoscape-fcose in `lib/`. Downloading them needs the user's approval, so ask before Task 8 starts. Task 7 and the tasks before it need no libraries. Decision D7 below may add a fourth library, needed from Task 18.

**Manual checks:** AC 9 (every browser), AC 10 (static host) and AC 11 (speed on a typical laptop) cannot be fully automated. Task 23 covers AC 11, and Task 24 covers AC 9 and AC 10. A person must run each one by hand and record the result.

Key for each task:
- **UX design:** Yes means the user sees the change, so the UX designer should plan it first.
- **Very small:** Yes means the architect can be skipped.

---

## Task 1: Folder skeleton, example file and round trip of a valid file

Status: Done (23 December 2026). 40 model tests pass with `node --test`. The page was checked in headless Chrome and Edge: no network requests and no console errors. Firefox and Safari not checked. Code review: nothing to fix.

- **User can:** open `index.html` and get a blank page with no errors. The page cannot do anything yet. Developers can run the model tests in Node.
- **Spec:** Technical design (file list; "Model first"; "No outside requests"); Data model and file format (field table, example JSON); Opening and saving files (last bullet: UTF-8, two-space indentation, order kept).
- **Checks:**
  - The files `index.html`, `style.css`, `model.js`, `app.js` and `animals.json` exist. `animals.json` matches the spec's example.
  - A Node test loads `animals.json` into the model and writes it back. The output is byte-for-byte identical to the input (model half of AC 2).
  - Node and connection order are kept on output.
  - The model code runs in Node with no browser objects present.
  - Opening `index.html` makes no network requests and logs no console errors.
- **UX design:** No. **Very small:** No. The architect should decide how `app.js` can be loaded both by the page and by Node tests.

## Task 2: File checks that refuse a file

Status: Done (23 December 2026). Every Task 2 check passed in testing, including 30,000 fuzzed inputs comparing the line scanner with `JSON.parse`. Code review: nothing to fix. `node --test` gives 112 of 113: "animals.json matches the example in the spec" fails because the spec's example is now JSON-LD. Task 2b fixes this.

- **User can:** nothing new in the page yet. The model refuses bad files with clear messages.
- **Spec:** Data model and file format (field table rules); "Checks when a file opens", row 1.
- **Checks:** Node tests cover each of these cases.
  - Invalid JSON is refused with a message that says what is wrong and where (model half of AC 8).
  - These are each refused, and the message names the node and the field: a missing `nodes` list; a missing or wrongly typed `name`, `description`, `connections`, `connections[].to`; a `connections[].label` that is present but not text.
  - A blank name is refused.
  - Duplicate names are refused, including names that differ only in case or surrounding spaces, such as "Dog" and " dog " (model side of AC 6).
  - After any refusal, the model already loaded is unchanged (AC 8).
- **Carried over from Task 1 testing and review:**
  - Check the raw `JSON.parse` result before mapping it to a doc. Remove the reader's quiet fix-ups (`n || {}`, a non-list `connections` becoming `[]`, a `null` label becoming `''`). A `null` label must be refused, because the spec refuses a label that is present but not text.
  - Today a node missing `name` gets through and is written as `"name": undefined`, which is invalid JSON.
  - Write the invalid-JSON message in our own words, without copying file text. Find the line when the parser's message doesn't give one.
  - Agree the error shape: `{ message, line?, nodeIndex?, nodeName?, field? }`.
  - Delete the fragile word-search test in `tests/task1.test.js` ("model.js source mentions no browser objects"). The bare-VM test already covers it.
- **UX design:** No. **Very small:** No.

## Task 2b: JSON-LD file format

Status: Done (23 December 2026). 175 of 175 tests pass with `node --test`. jsonld.js 9.0.0 (test-only, in `tests/lib/`, hash-checked) confirms AC 13 at model level, with a base address supplied and no fetches. Code review: nothing to fix. Optional test tidying left for later: share the jsonld.js loading and triple checker between `tests/jsonld.test.js` and `tests/task2b-tester.test.js`, and add the `bad-reference` and `unencodable-name` faults to the seeded fault test in `tests/task2.test.js`. Added 23 December 2026, when the user chose JSON-LD with each node's `@id` worked out from its name.

- **User can:** nothing new in the page. Every file the model writes is valid JSON-LD, and only files in this format open.
- **Spec:** Purpose and scope; Data model and file format (file paragraph, field table, example, "Web addresses", connection rules); "Checks when a file opens", rows 1 to 5 and the last row; Opening and saving files, bullets 3 and 5; Technical design ("No outside requests").
- **Checks:**
  - `animals.json` is replaced with the spec's new example, and it round-trips byte for byte (model half of AC 2).
  - The empty ontology is written with the standard `@context`.
  - Node references follow "Web addresses": `#` plus `encodeURIComponent(name)`, both for `@id` and `to`. Tricky names give back the same name: spaces, `#`, `%`, `/`, `:`, `<script>`, emoji.
  - A file without `@context` is refused with the agreed message, and nothing changes (AC 14).
  - A `to` that doesn't start with `#`, or can't be decoded, is refused, naming the node and connection.
  - A name with an unpaired surrogate is refused.
  - A different `@context` gives a warning, is reported as changed, and is written with the standard context.
  - A missing or mismatched node `@id` gives a warning, is reported as changed, and is rewritten from the name.
  - A `to` that is valid but not encoded the standard way is accepted, reported as changed and rewritten.
  - All Task 1 and Task 2 checks still pass in the new format.
  - The `@context` check comes before any node check, so a plain-JSON file always gets the "not in this tool's JSON-LD format" message.
  - Messages that show the old format are rewritten for JSON-LD: in `model.js`, the not-ontology and nodes messages and the connection and `to` messages (`"#Animal"`, "reference" rather than "name").
  - AC 13: the files the model writes are valid JSON-LD with the expected triples. They are checked in the tests with jsonld.js, a test-only library in `tests/` that is never shipped with the tool and never fetches anything. The user approved downloading it on 23 December 2026.
  - `nameKey` also applies Unicode NFC, so "Café" with a composed é and "Café" with e plus a combining accent are duplicates. Names are still saved exactly as typed.
- **UX design:** No. **Very small:** No.

## Task 3: File checks that open a file with warnings

Status: Done (23 December 2026). 234 of 234 tests pass with `node --test`. Fix round 1: unknown fields from different levels could merge into one entry; they are now listed as `{ level, name }`. Code review: nothing to fix.

- **User can:** nothing new in the page yet. The model opens imperfect files and reports what it found.
- **Spec:** "Checks when a file opens", rows 2, 3 and 4; Connection rules (exact repeats; loops allowed).
- **Checks:** Node tests cover each of these cases.
  - Each connection to a missing node is listed, giving its source, target and label. While any are listed, the model reports that saving is blocked (model half of AC 7).
  - An exact repeat (same source, target and label) is reduced to one copy, and the repeat is reported.
  - Unknown fields at any level are named in a warning, and they are absent from the saved output (model half of AC 3). This includes JSON-LD keywords such as `@type` and `@graph`, but not `@context` or a node's `@id`.
  - Labels are trimmed before repeats are looked for, so "is a" and "is a " count as a repeat.
  - A file whose labels were trimmed opens as changed, with a warning saying how many labels had spaces removed.
  - A self-loop such as Person "knows" Person opens with no warning.
  - Two connections between the same nodes with different labels are both kept.
  - A `to` that differs from a node's name only by case, spaces or NFC form is listed as a missing target, because `to` must match exactly.
  - A `"#"` reference opens with an empty target name. It is listed as missing, and Task 5 must offer only "Remove connection" for it, not "Create node".
  - JSON-LD keywords in the wrong place, such as `@type` on a node or `@id` on a connection, are named in the unknown-fields warning. `@context` at the top level and `@id` on a node are not.
- **UX design:** No. **Very small:** No.

## Task 4: Model edit rules for nodes

Status: Done (23 December 2026). 308 of 308 tests pass with `node --test`. Follow-up and two fix rounds:
- An unchanged name with surrounding spaces is no longer renamed.
- The user approved fuller name matching: invisible characters are ignored except joiners, variation selectors and tags; full case matching, so ẞ, ß and SS match; a name of only invisible characters is blank.
- Final review: nothing to fix.

Accepted limits:
- Turkish ı matches i, and İ doesn't match i. The user chose to leave this.
- A name with a kept joiner or variation selector, such as `Dog\u200D`, can sit beside "Dog" and look the same.

Optional follow-ups:
- Also strip a zero-width joiner or non-joiner at the very start or end of a name.
- Correct the comment about surrogates in `nameKey`.
- Decide whether to keep the Mongolian variation selectors (U+180B–U+180D, U+180F).

- **User can:** nothing new in the page yet.
- **Spec:** Editing table rows "Add a node", "Rename a node", "Edit a description", "Delete a node"; paragraph after the table ("An invalid name ... changes nothing"); Opening and saving files (new items go last).
- **Checks:** Node tests cover each of these cases.
  - Adding a node with a valid name puts it last.
  - Add and rename refuse a name that `isEncodableName` rejects (an unpaired surrogate), so the writer can never throw. This also applies to "Create while connecting" in Task 5.
  - Adding "dog" when "Dog" exists is refused with a clear message, and the model is unchanged (AC 6, model half).
  - Blank names are refused.
  - Renaming Animal to Creature updates the connections from Dog and Person (AC 4, without undo).
  - Editing a description keeps line breaks.
  - Deleting Animal removes the node and its three connections, and reports the number 3 (AC 5, without undo).
  - Incoming connections are worked out, not stored.
- **UX design:** No. **Very small:** No.

## Task 5: Model edit rules for connections

Status: Done. 392 of 392 tests pass (`tests/task5.test.js` and `tests/task5-tester.test.js`). The reviewer found no "Must fix" items; one "Should fix" item and the nits were fixed in one round and re-reviewed clean.

- New model functions: `addConnection`, `setConnectionLabel`, `setConnectionTarget`, `reverseConnection`, `deleteConnection`, `createMissingTarget`, `connectionLabels`, `findConnection`. Options are `{ createTarget: true }`; `info.connection` and `info.previous` are refs; `info.created` and `info.settled` are set only when a node was created.
- The "target-not-found" error offers "create a new node" only when `canCreate` is true.
- Noted for later tasks, allowed by the spec:
  - Adding a connection to "cat" with creation on, when "Cat" is a missing target, creates a separate "cat", which leaves "Cat" remove-only. The Task 17 panel could point this out.
  - A label made only of invisible characters (such as a zero-width space) counts as a real label.
  - A label containing a lone surrogate is accepted, and it round-trips.

- **User can:** nothing new in the page yet.
- **Spec:** Connection rules; Editing table rows "Add a connection", "Create while connecting", "Edit a connection", "Delete a connection"; "Checks when a file opens", row 2 ("Create node" or "Remove connection").
- **Checks:** Node tests cover each of these cases.
  - Adding a connection with or without a label puts it last in the source's list.
  - An exact repeat is refused.
  - A self-loop is allowed.
  - The model returns the labels already used in the file, for suggestions.
  - Creating a new target while connecting adds both the node and the connection as one step.
  - A connection's label can be added, changed and cleared, and its target and direction can be changed. All of these respect the repeat rule.
  - Deleting a connection removes only that connection.
  - Settling a missing target works both ways: "Create node" adds a node with that name, and "Remove connection" deletes the connection. Once every problem is settled, saving is unblocked (model half of AC 7).
  - "Create node" is refused when `findMissingTargets` gives `canCreate: false` (a blank target, or one that clashes with an existing node's name). Only "Remove connection" works then.
  - Edits identify a connection by `{ from, to, label }`, not by index, so a held reference stays valid across undo and redo.
  - "Create node" uses the exact `to` text, without trimming, so the connection is settled. Test a target with surrounding spaces, such as `" Cat "`.
  - Creating one missing target can make others with the same `nameKey` (such as `"Cat"` and `"cat"`) uncreatable. `findMissingTargets` is worked out again after each edit, so those then show `canCreate: false`.
  - Save code must check `canSave` before calling `serializeOntology`, which throws if a `to` can't be encoded.
- **UX design:** No. **Very small:** No.

## Task 6: Undo, redo and the unsaved flag in the model

Status: Done. 504 of 504 tests pass (`tests/task6.test.js` and `tests/task6-tester.test.js`). The tester found one failing test: a hand-built history holding something that isn't a doc made `applyEdit` crash instead of refusing it. It was fixed in one round, and the reviewer found nothing to fix before or after.

- AC 4 and AC 5 are checked from file text: one undo gives back the original bytes.
- For the page: treat the `info` and `step` that history functions return as read-only, because they are shared with the history. Keep only `history` and read the doc through `currentDoc`. Call `markSaved` after a download has started (after `canSave` passes). On upload, call `startHistory(r.doc, r.changed)`; on New, call `startHistory({ nodes: [] })`.
- Manual checks for the page tasks (from the tester):
  1. Open `animals.json`, rename Animal to Creature, press Ctrl+Z once. Animal and both incoming connections come back, and "(unsaved)" disappears.
  2. Add node X, then delete it. "(unsaved)" stays.
  3. Open a file with a connection to a missing node, click Create node, press Ctrl+Z. The problem is listed again and Download is blocked.

- **User can:** nothing new in the page yet.
- **Spec:** Editing intro ("every edit can be undone") and row "Undo and redo"; Opening and saving files, third bullet (edits since the last upload or download).
- **Checks:** Node tests cover each of these cases.
  - Rename Animal to Creature, then undo once: the name and both incoming connections are restored (AC 4).
  - Delete Animal, then undo once: the node, its three connections and the original order are restored (AC 5).
  - Redo reapplies each change.
  - Every edit from Tasks 4 and 5 can be undone, including "Create while connecting" as one step and the settling of missing targets.
  - Undo history starts empty whenever a file is opened or created.
  - The model reports whether there are edits since the last open or save (see decision D5).
  - A refused edit adds nothing to the undo history.
  - A no-op edit (one returning `ok` with the same doc, such as renaming a node to its own name) adds nothing to the undo history either: push only when `ok && result.doc !== current`.
- **Decisions (user, Task 6):**
  - "Unsaved" clears only when undo or redo returns to the step last uploaded or downloaded, not when new edits happen to recreate the same content.
  - Undo history has no limit.
  - Changing the file name in the toolbar is not an edit. It can't be undone and doesn't mark the file unsaved (affects Tasks 9 and 16).
- **Design:** history of doc snapshots in `model.js`: `startHistory`, `currentDoc`, `applyEdit(history, editName, ...args)`, `undo`, `redo`, `canUndo`, `canRedo`, `isUnsaved`, `markSaved`. The page holds only `history` and reads the doc through `currentDoc`. After undo or redo, the page maps held names and refs using the step's `info` (`oldName`, `previous`), then checks them with `findNodeIndex` or `findConnection`.
- **UX design:** No. **Very small:** No.

## Task 7: Page shell with New

Status: Done. 558 of 558 tests pass (`tests/task7.test.js` and `tests/task7-tester.test.js`). Checked in headless Chrome and Edge, both by `file://` and over http from a local server. The tester found no bugs. One fix round dealt with the review's Should fix items: the layout jumping when a message repeats, a message timer that could overwrite a later message (`clearMessage` added), and a forced 16px font size. The re-review found nothing more to fix.

- All writes to `#messages` must go through `showMessage` or `clearMessage`.
- Manual checks for the user:
  - A screen reader (NVDA or Narrator with Edge, or VoiceOver with Safari) announces the New message on every press and never reads the status line by itself.
  - In Firefox and Safari, opened both by double-click and from a server: no console errors, no page scroll at wide sizes, the layout stacks below 768px, and Tab reaches only New with a visible ring.
  - At 200% zoom and on a real phone, the narrow layout appears.
- Left for later tasks:
  - Task 8 must update the "exactly one button" tests in `tests/task7.test.js` and `tests/task7-tester.test.js`.
  - Task 9 must update the "no `<input>`" tests. It must also point the file-name tooltip at `#file-status` by id rather than `parentNode`, and change the tester's test "file-status tooltip carries the full file name" to match.

- **User can:** open the page and see the main screen: the toolbar, the file name, an empty graph area, the side-panel area and the status line "0 nodes, 0 connections". Pressing New starts an empty ontology called `ontology.json`.
- **Spec:** Display and layout (main-screen sketch); Opening and saving files, row "New".
- **Checks:**
  - The layout matches the sketch's areas.
  - The toolbar shows only controls that work, so it shows only New at this stage.
  - The file name is shown as `ontology.json`.
  - The status line shows the correct counts.
  - No network requests are made and no console errors appear.
  - The starting state follows decision D1.
- **UX design:** Yes. **Very small:** No. The architect sets the page structure that later tasks build on.
- **Decisions (user, Task 7):**
  - The page must also work when `index.html` is opened by double-clicking it, so it uses classic scripts and no ES modules.
  - Page helpers live in `app.js` and are tested in Node. The spec's `tests/` line now says "model and page-helper tests".
- **Design:**
  - `app.js` keeps one `state` object, holding `history` and `fileName`, and one `render()`.
  - `openDoc(doc, fileName, unsaved)` is shared by New and Upload.
  - The pure helpers `statusText` and `countConnections` are exported to Node.
  - The page has a hidden `h1`, a header with the toolbar groups and the file name as plain text, and a message line (`role="status"`). `main` has two sections, Graph and Details.
  - On narrow screens the panel sits below the graph.
- **Growth plan for the wording** (from the ux-designer):
  - The empty-graph message gains an Upload line in Task 8 and a "+ Node or double-click" line in Task 14.
  - The panel text grows in Tasks 13 and 20.
  - The file name becomes an input in Task 9, and " (unsaved)" is added after it in Task 16.
  - The page title becomes `name (unsaved) – Ontology graph editor` in Task 16.
- Recommended for Task 10: the status line counts every stored connection, including ones to missing nodes. Settle the wording in Task 10's UX design.

## Task 8: Upload a file and see it as a hierarchy

Status: Done. 726 of 726 tests pass (`tests/task8.test.js` and `tests/task8-tester.test.js`). Checked in headless Chrome and Edge, by `file://` and over http.

- **Results:**
  - AC 1, AC 8, AC 12 (graph part) and AC 14 pass.
  - The 500-node test file opens in about 0.55 s on this machine (AC 11). A timing on a typical laptop is still needed (Task 23).
- **Fix rounds:** three rounds plus one extra round the user approved. They fixed:
  - labels squeezed against or hidden under nodes, and the spacing between nodes in a row;
  - self-loops vanishing on wide nodes, and loops drawn on top of each other;
  - edges running behind other nodes, which are now rerouted;
  - labels breaking mid-word, which are now wrapped by our own code at spaces, capped at 3 lines with "…";
  - several slow cases: a regex on long runs of spaces, zero-width text, and many parallel edges or loops;
  - wrong or stuck error messages.
- **Known limitations:**
  - Opening 3,000 self-loops on one node takes about 3.7 s, and opening another file after that takes about 4.5 s. The remaining cost is inside Cytoscape.
  - In dense hubs, some lines pass behind other connections' labels.
  - At fit zoom, the 500-node file has some labels touching other boxes. Zoom arrives in Task 11.
- **Follow-ups (reviewer "should fix", not blocking), to do early in a later task:**
  - Destroy and recreate the Cytoscape instance when a new file opens (removing a large loop bundle takes about 4 s, recreating about 4 ms).
  - Add a test for an error thrown inside the layout's `stop` callback.
  - List the Cytoscape internals relied on: styles set on removed elements survive `restore()`, removed edges count as loops, and `CY_LABEL_BOUNDS_MARGIN` comes from `bounds.mjs`. After a library upgrade, recheck the par1000 and loops3000 timings.
  - Add `'control-point-distances': 0` to the edge style, and add fallback edges in file order.
  - Comment nits: labels can be as narrow as 0.6 px per grapheme, and leading zero-width text counts towards the cut.
- **For Task 11:** Cytoscape fires `resize` when an attribute of `#graph` changes, and the page refits on every resize. Stop refitting once the user has zoomed or panned. Route edges again when the layout changes, or remove the per-edge styles.
- **For Task 14:** route from the final positions before animating. The remove-all/add-all redraw needs a different approach for large bundles.
- **Manual checks for the user:**
  1. In Chrome, Edge and Firefox (opened by double-click), upload `animals.json`. Expect 4 nodes with Living thing at the top, 4 labelled arrows, and "4 nodes, 4 connections".
  2. Drag a file onto the page: the overlay should appear. A `.txt` file should be refused.
  3. A file with a broken comma should show a red error giving its line, and the old graph should stay.
  4. On a typical laptop, a 500-node file should open in under 2 s.
  5. Uploading the same file twice should give an identical picture.
  6. With a screen reader, the "Opening…" and "Opened…" messages and the graph's label should be read out.

The user approved the libraries, which are now in `lib/`. Both were copied unchanged from npm and match its published integrity hashes; `lib/** -text` is set in `.gitattributes`.

- `lib/cytoscape.min.js`: Cytoscape.js 3.35.1, MIT. Licence in `lib/LICENSE-cytoscape`.
- `lib/cytoscape-dagre.min.js` and its `.map` file: cytoscape-dagre 4.1.0, MIT, with dagre v3 built in. Licence in `lib/LICENSE-cytoscape-dagre`.

The Network layout libraries (cytoscape-fcose 2.2.0, cose-base 2.2.0 and layout-base 2.0.1, all MIT) need the user's approval before Task 12. cytoscape-edgehandles needs approval before Task 18.

**Decisions (user, Task 8):**

- Refuse files whose names don't end in `.json` (ignoring case), and files over 10 MB, before reading them.
- Long node names wrap at about 160px and show at most 5 lines, ending in "…". The full name appears in the panel and on hover (Task 13).
- Until Task 10, connections to missing nodes are not drawn. They are still counted in the status line, and the open message mentions them.
- Zoom, pan, dragging and selection stay off until Task 11 (Fit to screen) and Tasks 13 and 19.
- When several files are dropped at once, open none (the designers' recommendation).

**Design:**

- Upload button and hidden file input; drop anywhere on the page, with an overlay.
- `file.text()`, then `parseOntology`, then `openDoc`.
- Refusals go in the message line and leave everything unchanged.
- Warnings go in a closable `#open-notice`.
- The graph uses `docToElements`, with ids `'n'+name` and `'e'+JSON.stringify([from,to,label])`, and our own `wrapLabel` with measured sizes.
- dagre runs with `rankDir: 'BT'` on all nodes plus only the edges labelled exactly `state.rankLabel`.

- **User can:** upload a `.json` file, using the Upload button or by dragging the file onto the page, and see it drawn as a hierarchy. If the file is refused, the user sees why and keeps the current graph. Any warnings about repeats or unknown fields are shown.
- **Spec:** Opening and saving files, row "Upload", and the sentence "An uploaded file is read inside the page"; "Checks when a file opens", rows 1, 3 and 4 shown to the user; Arranging the graph, items 1 (Hierarchy only), 2 (default label "is a") and 6; Reading the graph, item 1; Technical design ("No outside requests", "Safe text", "Repeatable layout", Hierarchy part).
- **Checks:**
  - Opening `animals.json` shows four nodes and four labelled connections, with arrows. Living thing is at the top and nothing overlaps (AC 1).
  - Long names wrap.
  - Uploading invalid JSON shows an error, and the graph already open stays unchanged (AC 8).
  - Opening the same file twice gives the same arrangement (layout item 6).
  - A node named `<script>alert(1)</script>` shows those characters and runs nothing (AC 12, graph part).
  - The libraries load from `lib/` and the page makes no network requests.
  - The status line counts are correct, and the file name shown is the uploaded file's name.
- **UX design:** Yes. **Very small:** No.

## Task 9: Download

Status: Done. The Task 8 follow-ups are included.

**Decisions (user, Task 9):**

- Invalid file names are refused with a clear error, never fixed automatically. The text stays in the box, which is marked red, and the message says what's wrong. Escape puts back the last good name, and Download is refused until the name is fixed.
- Agreed design points:
  - `.json` is added when missing, with a short message (`animals` becomes `animals.json`, `notes.txt` becomes `notes.txt.json`).
  - A typed name takes effect on Enter or blur, and before every download.
  - Ctrl/Cmd+S works wherever focus is, never opens the browser's own dialog, and holding it down downloads only once.
  - Download stays enabled and explains a refusal when there are connections to missing nodes.
  - `markSaved` is called after a download has started. A cancelled browser "save as" dialog can't be detected.

**Design:**

- `Model.saveOntology(doc)` returns `{ok, text}` or `{ok:false, error}` and never throws.
- The download uses a Blob, an object URL and a temporary `<a download>`; the URL is revoked after 60 s.
- One `keydown` listener on `document`, using the helper `isSaveShortcut(e)`.
- `#file-name` becomes a labelled text input. Its tooltip is on `#file-status`, by id.
- Task 8 follow-ups:
  - destroy and recreate the Cytoscape instance on a full redraw;
  - a test for a throw inside `stop`;
  - the internals comment;
  - `control-point-distances: 0` in the edge style, and fallback edges in file order;
  - the comment nits.

- **User can:** save the ontology by pressing Download or Ctrl/Cmd+S, and rename the file in the toolbar before saving.
- **Spec:** Opening and saving files, row "Download", and bullets 1, 2 and 4.
- **Checks:**
  - Upload `animals.json`, then download it with no edits: the downloaded file is identical to the original (AC 2).
  - A file opened with unknown fields downloads without those fields (AC 3, first half).
  - Renaming the file in the toolbar changes the downloaded file's name.
  - Ctrl/Cmd+S downloads the file and does not open the browser's own save dialog.
  - The output is UTF-8 with two-space indentation.
  - Start of AC 9: a downloaded file uploads again in Chrome and shows the same content. All other browsers are checked in Task 24.
- **UX design:** Yes. **Very small:** No.

**Results (Task 9):**

- `node --test`: 820 tests, all pass.
- The tester's browser script passed 46/46 in Chrome and Edge, with the page opened both as a file and over http. The layout has no sideways scroll at 360, 320 or 767 px.
- Passed: AC 2, AC 3 (unknown fields part) and the Chrome and Edge part of AC 9.
- Fix rounds:
  - Round 1: the last committed name now resets when a file opens, Escape advice is no longer offered for an unusable uploaded name, and a 15 px sideways scroll at 360 px is gone.
  - Round 2: Escape advice is now dropped whenever the name in use fails the checks, bidi controls included.
- The code reviewer found no Must fix.

**Known limits:**

- A cancelled browser "save as" dialog still counts as saved.
- While an IME is composing, Ctrl+S may open the browser's own save dialog.

**Check by hand:**

- Firefox and Safari, done in Task 24.
- A browser set to ask where to save each file.
- A screen reader announcing the file name box and its errors.

## Task 10: Settle connections to missing nodes

Status: Done

**Decisions (user, Task 10):**

- Basic Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z arrive now and are ignored in text fields. Task 14 extends them.
- Problems are grouped by missing name: one "Create node" button per group, and one "Remove connection" button per connection.

**Decisions (lead, from the design):**

- The list sits at the top of the side panel (`#problems`), not in a banner, so the graph doesn't resize after each fix.
- Connections to missing nodes stay undrawn while they are listed.
- The status line reads like "4 nodes, 5 connections (1 to a missing node)".
- No model changes. The reason a node can't be created comes from a trial call to `createMissingTarget`.
- A full graph redraw after each fix is accepted until Task 14.

- **User can:** open a file that has connections to missing nodes, see each problem listed, and settle each one with "Create node" or "Remove connection". Download is refused, with a reason, until every problem is settled.
- **Spec:** "Checks when a file opens", row 2.
- **Checks:**
  - A file with a missing target opens and lists the problem (AC 7).
  - When a target can't be created (`canCreate: false`), only "Remove connection" is offered.
  - "Create node" calls `createMissingTarget`, and "Remove connection" calls `deleteConnection`.
  - While a problem is listed, both Download and Ctrl/Cmd+S are refused with a message (AC 7).
  - After every problem is settled, Download works (AC 7).
  - Settling a problem can be undone, which blocks saving again (see decision D6).
- **UX design:** Yes. **Very small:** No.

**Results (Task 10):**

- `node --test`: 884 tests, all pass (on 3 runs in a row).
- The tester's browser script passed in Chrome 159 and Edge 159, with the page opened both as a file and over http. It checked AC 7, Create node and Remove connection, Download and Ctrl/Cmd+S refused and then allowed, undo and redo, focus after each fix, and unusual names (bidi, NFC variants, `<script>`). It checked 14 window sizes for overlap, sideways scroll and focus rings. The only failures were the two layout limits below.
- An injected draw failure after Create, undo or redo puts the earlier state back and shows a message.
- Passed: AC 7 (page half). Chrome and Edge only.
- Three fix rounds:
  - Round 1: a failed redraw now undoes the change; reasons are cached for big files; groups take less height; at 1280×800 only the list scrolls; clearer clash wording; the Dvorak shortcut fixed.
  - Round 2: focus rings in the scrolling list, the double-failure message wording, all Latin letters excluded from the shortcut key-position fallback, flaky timing tests changed to best of 3.
  - Round 3: a simpler panel layout (subgrid, plus a breakpoint at 35rem tall); the hidden box now stays hidden on wide screens.
- After round 3 the user accepted the remaining layout points as known limits. The Task 8 timing limit was raised to 1500 ms and two comments were fixed.

**Known limits (revisit in Task 22):**

- In wide windows 560 to about 650 px tall, the problem list shows only one whole group at a time. The list height jumps when the window crosses 560 px.
- A very tall group (one missing name with many connections) can't be seen whole in some short windows, such as 1280×560–600, 1366×450 and 667×375, even where it would fit. Nothing overlaps, and everything can be scrolled to.
- The reason a node can't be created is cached per name. It is worked out again only when the node names change.
- Long right-to-left names that are cut show the "…" on the left.

**Check by hand:**

- Firefox and Safari (Task 24), and browsers without subgrid (they fall back to a scrolling panel).
- A screen reader reading the list, the buttons and the messages after a fix.
- Real input methods, non-Latin keyboard layouts, and Cmd+Z on a Mac.

## Task 11: Zoom, pan and Fit to screen

Status: Done

**Decisions (user, Task 11):**

- Zoom out and zoom in buttons (− and +) sit next to "Fit to screen", with the keys −, + (or =) and 0. The keys are ignored in text fields and when Ctrl, Cmd or Alt is held.
- A large file opens fitted, with names hidden and the note "Names and labels hidden at this zoom. Zoom in to read them." under the graph.

**Decisions (lead, from the design):**

- The view controls sit in a row under the graph, to the right of the status counts. They are not in the toolbar or over the graph.
- The wheel zooms (Cytoscape's default, no custom `wheelSensitivity`) and dragging pans. Two-finger trackpad scrolling also zooms. Keyboard panning waits for Task 22.
- Labels hide through classes switched when the zoom crosses a threshold, not a fixed `min-zoomed-font-size`, which depends on the screen's pixel ratio. Connection labels hide below 8 px on screen (zoom about 0.67), and node names below 8 px (about 0.57).
- `state.viewMoved` is set only by the user's gestures and the zoom buttons or keys. Resize refits until the view is moved; after that it keeps the centre. Fit, opening a file and New refit and clear the flag. A redraw after an edit keeps the zoom and pan if the view was moved.
- The zoom limits are worked out from the fit (min = the smaller of 0.5 and half the fit zoom; max 3), so Fit always shows every node.


- **User can:** zoom and pan the graph, press "Fit to screen" to see the whole graph, and find that labels hide when zoomed out too far to read.
- **Spec:** Reading the graph, item 5.
- **Checks:**
  - Zooming and panning work with the mouse and the trackpad.
  - Fit to screen shows every node.
  - Labels hide below a readable zoom level and come back when zoomed in.
- **UX design:** Yes. **Very small:** Yes.

**Results (Task 11):**

- `node --test`: 947 tests, all pass.
- The tester's browser script passed 99 of 100 checks in each of Chrome 159 and Edge 159, both by file:// and over http. The one failure is the known limit below. Checked:
  - wheel and Ctrl+wheel zoom (the page itself never zooms);
  - drag to pan, including from a node (the node doesn't move or get selected);
  - buttons and keys, including held keys and the cases where keys are ignored;
  - the zoom limits and `aria-disabled`;
  - Fit showing every node (animals.json and two 500-node files);
  - label hiding at the exact thresholds, measured from canvas pixels;
  - the note, resizing, edit redraws keeping the view, New and open refitting;
  - the footer at 320, 360, 767 and 1280 px, no console warnings, and no Task 10 regressions.
- Smoothness in headless Chrome without a GPU on the 500-node files: median frame 16.7 ms. The label class switch takes 3–4 ms.
- Passed: spec "Reading the graph" item 5 (Chrome and Edge).
- Fix round 1:
  - an empty graph has zoom and pan off, and no grab cursor;
  - a saved zoom brought inside new limits keeps its centre;
  - the buttons do nothing while a file is opening;
  - valid `aria-keyshortcuts` values.

**Known limits:**

- When an edit changes the graph area's height (for example, undo brings the problems list back), the view keeps its pan, so the centre shifts by about half the height change (around 15 px). Revisit with Task 14's animated adjust.
- Two-finger trackpad scrolling zooms rather than pans (Cytoscape's behaviour).
- A realistic 500-node "is a" tree lays out as one very wide, thin band (fit zoom about 0.01). Fit shows every node, but as a thin line. The cause is the Hierarchy layout, which puts about 300 nodes in its bottom row. Decide in Task 12 or Task 23 whether to change the layout.
- Moving the view doesn't update the zoom limits, so after a big window shrink the wheel may stop before the whole graph fits. Fit still works.
- For Task 19: nodes are added with `pannable: true`, so dragging a node pans the view. Node dragging must remove that, together with `autoungrabify`.

**Check by hand:**

- Real trackpad pinch and two-finger scroll in Chrome, Edge, Firefox and Safari; touch pinch on a phone.
- Ctrl+0, Ctrl+= and Ctrl+wheel over the footer zoom the browser page, not the graph.
- Smoothness on a typical laptop with a GPU (Task 23), and screen readers.

## Task 12: Network layout and layout switching

Status: Done

**Decisions (user, Task 12):**

- Network starts from fcose's normal spectral start with a fixed seed (a seeded `Math.random` during the run), not from the Hierarchy positions. A browser check confirmed both problems with starting from Hierarchy. Trees kept the Hierarchy shape (y correlation 0.96–0.999, the wide band remained), and a 500-node file with no "is a" stayed a line. So the spec's "Repeatable layout" line was changed (with the user's approval) to: "Network uses a fixed seed for the layout's start, so the same file always gives the same arrangement."
- The wide-band Hierarchy limit for big trees (Task 11) is left for Task 23. Network is the workaround.

**Decisions (lead, from the design):**

- **Layout control:** a toolbar group after the file group: Hierarchy / Network as native radios styled as a two-part button. The chosen part has a ✓, a dark fill and bold text. Next to it is a "Rank by" `<select>`, shown only in Hierarchy. The group is hidden while the graph has no nodes.
- **Rank by options:**
  - Every distinct label on drawn connections, compared exactly, with counts such as `is a (3)`.
  - "is a" always comes first, even at (0). The rest are sorted with `Intl.Collator`, with code-point order as the tie-break. Blank labels are never listed.
  - Option text is cleaned and cut at 40 graphemes. Values are matched by index, not by text.
  - A chosen label that disappears stays chosen and is shown as (0) until the next open.
- **What decides the layout:**
  - Opening a file uses Hierarchy if any drawn connection is labelled exactly "is a", otherwise Network. The ranking label resets to "is a". New gives Network.
  - There is no automatic switch after edits.
  - Network never depends on the ranking label.
- **Switching:**
  - Switching the layout or the ranking label is not an edit: it is not undoable, doesn't mark the file unsaved, and doesn't animate.
  - It redraws, refits and clears `viewMoved`. If drawing fails, the previous value is restored. Changes are ignored while busy, and rapid select changes are merged.
- Edges are routed with `routeEdges` in both layouts. In Network every edge has `rank: false`.


- **User can:** switch between Hierarchy and Network, and choose which label Hierarchy ranks by. Files open in the right layout automatically.
- **Spec:** Arranging the graph, items 1, 2, 3 and 6; Technical design ("Repeatable layout": Network starts from a fixed seed, per the spec change in Task 12).
- **Checks:**
  - `animals.json` opens in Hierarchy. A file with no "is a" connections opens in Network.
  - Switching the layout rearranges the graph.
  - Choosing another ranking label changes the ranks, and connections with other labels are still drawn.
  - Network gives the same arrangement every time for the same file (layout item 6).
  - Nodes do not overlap in either layout.
- **UX design:** Yes. **Very small:** No.

**Results (Task 12):**

- `node --test`: 1018 tests, all pass.
- The tester's browser script passed 116 of 116 checks in each of Chrome 159 and Edge 159, both by file:// and over http. Checked:
  - which layout each file opens in, including look-alikes of "is a" and "is a" only on connections to missing nodes;
  - switching both ways and refitting;
  - Rank by: changing the ranks, keeping all connections drawn, the (0) entries, and keyboard use;
  - exact messages and the graph's accessible name;
  - repeatability: open A, B, A; switch round trips; a page reload; 500-node files;
  - no node overlaps in either layout on 21 files (stars, complete graphs, isolated nodes, 500-node files);
  - switching is not an edit (undo skips it);
  - forced colours (emulated), a missing fcose library, the toolbar at 320–1280 px, message wrapping;
  - no regressions in Tasks 10 and 11.
- Speed at 500 nodes and 1,000 connections (headless, no GPU): opening takes 0.56–1.64 s and switching 0.95–1.84 s. The slowest was while the CPU was busy with other work.
- Passed: spec "Arranging the graph", items 1, 2, 3 and 6 (Chrome and Edge).
- Spec change: the "Repeatable layout" line, approved by the user after the browser check.
- Fix round 1:
  - undo, redo and zoom keys work while a layout radio has focus;
  - the open sentence when every "is a" connection goes to a missing node;
  - `separateNodes` guarantees no overlaps;
  - messages wrap long unbroken text;
  - `packComponents` removed;
  - `hierarchyNodeSep` renamed `labelGap`, with the old name kept;
  - the toolbar fits on one row at 1280 px.

**Known limits:**

- The wide-band Hierarchy limit for big trees remains (decision: Task 23). Network is the workaround: fit zoom is about 0.17, against about 0.01 in Hierarchy.
- In made-up dense piles that fcose never produces, `separateNodes` can stretch the graph into a long tail or a tall column. It takes about 0.2–1.2 s at 500 boxes. Real layouts never reach its fallback.
- At 768 px and wider, the Rank by box is 16rem, so a long chosen label is cut off without "…". The full text shows in the open list and in the message.
- Switching layout takes up to about 1.8 s at 500 nodes on a busy machine, close to the 2 s target. Recheck in Task 23 on a typical laptop.

**Check by hand:**

- Firefox and Safari, real forced-colours (High Contrast) mode, and a screen reader on the radios, the select and the messages.
- A real Windows select changed rapidly with the arrow keys.
- Speed on a typical laptop.

## Task 13: Select a node, read its description and view it in the panel

Status: Done

**Decisions (lead; both designers agreed, and the spec needs keyboard focus on nodes):**

- **Keyboard:**
  - The graph becomes one Tab stop (`tabindex="0"`, `role="application"`, `aria-roledescription="graph"`).
  - Arrow keys move a focus ring to the nearest node in that direction (a 45° cone, scored as along + 2 × across, no wrap). Enter or Space selects; Escape clears the selection and hides the tip.
  - The view pans just enough to keep the focused node in view, which sets `viewMoved`.
  - Arrow keys are kept for moving between nodes, never for panning (this settles the question for Task 22).
  - A second live region, `#graph-live`, announces focus and selection, so `#messages` stays for file messages.
- **Selecting with the mouse:** a click or tap on a node selects it (a drag still pans), and a click on empty space clears the selection. Clicking never moves the view.
- **The panel:**
  - Node details go above `#problems`.
  - In the connection lists, the other node's name is a button that selects it. It pans only if that node is off screen, and moves focus to the name.
  - Loops show "(this node)" and missing targets show "(missing node)", with no button for either.
- **Highlight:**
  - Our own classes, with Cytoscape selection kept off. The selected node gets a thick double border, and edges touching it are drawn thicker. Everything else is dimmed.
  - The border, outline and highlighted-edge widths are bypassed with zoom-scaled values, so they stay visible at low zoom.
  - The class rules never set routing properties.
- **Labels when zoomed out:** names and labels stay hidden even when selected. The tooltip, the panel and the footer note ("Selected: Dog") give the name.
- **Tooltip:** `#node-tip` is an HTML overlay (`aria-hidden`, `pointer-events: none`) that shows the name and description, cut at 300 graphemes.
  - It appears 400 ms after the mouse rests on a node, straight away for keyboard focus, and never on touch.
  - It is positioned from `renderedBoundingBox`. No attributes that change on hover are put on `#graph`, because they fire `resize`.
- **Keeping the selection:** it is cleared on Upload and New. It is kept across undo, redo, edits, layout or Rank by changes, zoom and Fit, as long as the node still exists.


- **User can:** hover over a node, or move keyboard focus to it, to read its description. Selecting a node highlights it and its direct neighbours, dims the rest, and shows the node's name, description, outgoing connections and incoming connections in the side panel. Editing is not possible yet.
- **Spec:** Reading the graph, items 2 and 3; main-screen sketch (panel sections "Connections from" and "Connections to"); Quality targets, Accessibility (colour alone never carries meaning).
- **Checks:**
  - Hovering or focusing a node shows its description.
  - Selecting Dog shows "is a -> Animal" under "Connections from Dog" and "Person owns" under "Connections to Dog".
  - The highlight is shown by more than colour alone.
  - A description containing HTML shows as plain text (AC 12, panel part).
- **UX design:** Yes. **Very small:** No.
- **Note from Task 10:** the "Connections to missing nodes" list (`#problems`) sits at the top of the panel. Put the node details above it, or let the list collapse, so keyboard users needn't Tab past hundreds of Remove buttons to reach them.

**Results (Task 13):**

- `node --test`: 1112 tests, all pass. New model function: `Model.nodeDetails`.
- The tester's browser scripts ran in headless Chrome and Edge, both by file:// and over http:
  - drive.js: 92 of 93 in each of the four setups. The one fail is the accepted "realistic 500-node file in Hierarchy at fit" (see Known limits).
  - misc.js: 23 of 23.
  - press.js: each of 72 presses of different lengths and movements did exactly one thing (select, clear or pan), in each browser.
- Passed: spec "Reading the graph" items 2 and 3, and the panel part of AC 12 (a description containing HTML shows as plain text). The highlight uses a double border, thicker edges and dimming, so it is not shown by colour alone.
- Fix round 1:
  - The stress file with 3,000 loops on one node froze for about 100 s; loop edge widths no longer change.
  - Zooming a 1,000-edge file was slow; widths now update in steps, 150 ms after zooming stops.
  - A stale hover tip after a redraw.
  - Presses that moved 4–4.5 px did nothing.
  - The selection was lost after a failed redraw.
  - Panel focus could scroll the page.
  - One Escape now hides the tip and clears the selection.
  - Tabbing into the graph no longer counts as moving the view.
  - Escape is ignored while busy.
- Fix round 2:
  - The view came back 24 px off after a failed open with a zoomed view; it now comes back exactly.
  - Selection changes only touch elements whose classes change. In the 3,000-loop file, selecting or clearing an ordinary node went from about 1 s to about 0.2–0.4 s.
  - A test for the 150 ms delay.
  - After a failed change or open, focus goes back to the same element in the details instead of the panel heading.
- Code review: nothing to fix after either round.

**Known limits:**

- **Spec exception, accepted by the user:** a node with more than 200 loops, and its loops, are not dimmed when another node is selected. Spec "Reading the graph" item 3 says "dims the rest". This keeps clicks fast in the 3,000-loop stress file. Normal files dim as specified.
- In the 3,000-loop stress file, anything involving the node with the loops is slow:
  - selecting it, clearing it or switching to and from it: 1–2.2 s;
  - moving keyboard focus onto it: 0.9–1.4 s;
  - zoom keys while it is selected and focused: about 2 s.
  
  The file is well beyond the spec's size targets.
- In the realistic 500-node file in Hierarchy at fit zoom, nodes are about 2 px wide, so the highlight can't be seen. This is the wide-band limit from Task 11, left for Task 23. Network is the workaround.
- After an undo or redo, successful or failed, the panel or page scrolls to bring the focused connection button into view. This is minor.
- Two-finger trackpad scrolling zooms instead of panning (Cytoscape's behaviour).
- At 360 px wide, a long focus tip can cover its node.

**Check by hand:**

- Firefox and Safari.
- A screen reader on the graph (focus and selection announcements) and on the panel.
- Touch on a real phone or tablet: tap to select, no tooltip.
- Hover tooltip timing with a real mouse.
- Real forced-colours (High Contrast) mode: the highlight should still show.

## Task 14: Add and edit nodes, with undo and redo

Status: Done

**Decisions (user, Task 14):**

- **Smart undo in the panel boxes:** in the Name and Description boxes, Ctrl/Cmd+Z runs the box's own text undo while the box holds typing that hasn't been applied. When the box matches the stored value, it undoes the last edit (and Ctrl/Cmd+Shift+Z redoes). The file-name box keeps its old behaviour.
- **F2:** on the graph, F2 selects the focused node and moves to its Name box with the name selected.

**Decisions (lead, from the designs):**

- **Drawing:** the graph is still recreated for each edit, not diffed. The edge ids contain names, and removing many edges from an instance is slow. The new instance starts at the old positions, carried through a rename, and animates (300 ms) to the final layout with our own frame loop. Opening, New, layout switches and redraws after a failure stay fresh, seeded and fitted, with no animation. There is no animation with reduced motion, or when the first frame is slow (big graphs jump instead).
- **Network after an edit:** fcose with `randomize: false` from the current positions, all nodes free to move. Hierarchy uses dagre as now.
- **Names apply on Enter or on leaving the box, never per keystroke.** A refused name keeps the typed text, with the error beside the box (`aria-invalid`, a thicker border, ⚠ and text). The error is rechecked while typing only once it is showing. Escape puts back the stored name.
- **The description applies on leaving the box.** Enter adds a line, and Escape does nothing special.
- **New node:** "+ Node" (its own toolbar group, after the file group) or a double-click on empty space opens a "New node" form with Add node and Cancel buttons. Nothing is created until the name is valid. Leaving the form with a blank or invalid name drops it, with a message if text was typed. A double-click starts the node at the click point, and "+ Node" starts it at the view's centre. Touch double-taps are ignored.
- **Download, Ctrl/Cmd+S and closing the page apply typing that hasn't been applied first.** A name that can't be used stops the download, with a message.
- **Wording:** the page uses shorter field errors than the model's messages (by error code), and new messages for add, rename, description and their undo or redo.

- **Note from Task 10:** basic Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z already work (`undoShortcut` in `onKeyDown`, ignored in text fields and while composing, once for a held key). Task 14 extends `undoMessage` with wording for its edits and extends the focus handling in `onUndoRedo` (and `focusAfterSettle`) to the panel and graph.
- **Note from Task 11:** labels hide through the classes `names-hidden` (nodes) and `edge-labels-hidden` (edges), switched by `applyLabelVisibility` only when the zoom crosses a threshold (`labelsHidden` records what the current instance has). When the graph is updated instead of recreated, new elements must be given the current label classes. A redraw keeps the zoom and pan while `state.viewMoved` is set (`state.savedView`).

- **User can:** add a node with "+ Node" or by double-clicking empty space, rename a node, and edit a description. Ctrl/Cmd+Z undoes a change and Ctrl/Cmd+Shift+Z redoes it. After each edit the graph adjusts smoothly from its current positions.
- **Spec:** Editing table rows "Add a node", "Rename a node", "Edit a description", "Undo and redo"; paragraph after the table (errors shown beside the field); Arranging the graph, item 4.
- **Checks:**
  - Renaming Animal to Creature in the panel updates both connections. One Ctrl/Cmd+Z reverses all of it (AC 4).
  - Adding "dog" is refused with a clear message beside the field, and nothing changes (AC 6).
  - A new node is created only once its name is valid.
  - A description change applies when the field loses focus.
  - The graph animates from its current positions after an edit instead of jumping.
  - A rename carries the node's position, pin and selection over to the new name, using `info.oldName` from `renameNode`.
  - The status line counts update.
- **UX design:** Yes. **Very small:** No.

**Results (Task 14):**

- `node --test`: 1175 tests, all pass (new: `tests/task14.test.js`, `tests/task14-tester.test.js`).
- The tester's browser scripts ran in headless Chrome and Edge, both by file:// and over http:
  - editing: 104 of 105 checks pass (the one fail is the accepted double-click limit below);
  - glide: 49 of 49 by file://, 45 of 45 over http;
  - fix-round checks: 34 of 34;
  - other checks: 11 of 11.
- Passed:
  - AC 4, by mouse and by keyboard. One Ctrl+Z reverses all of it, and the file is byte-identical afterwards.
  - AC 6.
  - AC 12 for names typed in the panel.
  - The spec rows "Add a node", "Rename a node" (including case-only renames, settling missing targets, and removing repeats), "Edit a description" and "Undo and redo".
  - Arranging item 4. The glide takes about 320 ms over 18–19 frames, and no frame moves more than 16% of the way.
  - Repeatability still holds: the same edits give the same positions, and opening positions match Task 13.
- Fix round 1:
  - the glide jumped about 90% of the way in one frame, because a resize with no size change ended it;
  - refused or unapplied typing was lost when the selection changed from the graph by keyboard or by a click on a connection;
  - Download went ahead after a failed redraw;
  - redo inside the New node form selected a node;
  - the earlier selection was not carried through a rename undo;
  - the zoom limit was not restored after a user zoom during the glide;
  - one test could not fail.
- Code review: nothing to fix after round 1.
- Speed at 500 nodes (headless Edge, information for Task 23):
  - rename, undo and add take 1.0–1.3 s, except the file with no "is a" in Hierarchy, at 1.7–2.0 s;
  - description edits take 0.13 s.

**Known limits:**

- A double-click on empty space while the New node form holds a valid name adds the node but opens no second form.
- The first node in an empty graph shows at zoom 1.25, not about 1.
- After a redraw has already failed:
  - a tap on a node tries the failed change a second time;
  - a tap on empty space drops the typed text;
  - Download moves focus to the Name box even when the description was the problem;
  - the screen-reader announcement after Enter on the graph can use the node's old name.
- Edits redraw the whole graph, as opening does (see the speed figures above).

**Check by hand:**

- Firefox and Safari, especially Cancel and Download in Safari, where buttons don't take focus when clicked.
- Input methods that compose text (Enter while composing must not apply), and leaving the window with Alt+Tab while typing.
- A real page close with typing that hasn't been applied.
- A screen reader on the field errors and edit messages, real forced-colours mode, and touch double-taps (they should do nothing).
- Smoothness of the glide on a typical laptop.

## Task 15: Delete a node

Status: Done

**Decisions (lead, from the UX design; no architect, as the task is very small):**

- A "Delete node" button sits at the bottom of the node details, above the problems list. It is hidden in the New node form and `aria-disabled` while busy.
- Delete or Backspace deletes the selected node when focus is on the graph, or on the page itself after a mouse click (as Escape already works). It never acts in text fields or on panel buttons. A held key deletes once. With nothing selected, the graph route shows a message saying how to select; the page route leaves the key alone. (Corrected after testing: at first the key only worked with focus on the graph, so a node clicked with the mouse could not be deleted by key.)
- Unapplied typing is applied first, as for other edits.
- Undo brings the node back selected. After the key route focus stays on the graph; after the button route it goes to the panel heading.
- Messages: `Deleted node "Animal" and 3 connections to or from it.` / `… It had no connections.`, plus the missing-node sentence when the count changes, then the undo hint. Undo and redo: `Undid deleting node "Animal" and 3 connections.`

- **User can:** select a node and press Delete, or use "Delete node" in the panel. The node and all its connections go, the tool says how many connections went, and undo brings everything back.
- **Spec:** Editing table row "Delete a node"; paragraph after the table (no confirmation box).
- **Checks:**
  - Deleting Animal removes the node and three connections and says so. One undo restores all of it (AC 5).
  - No confirmation box appears.
  - Pressing Delete while typing in a panel field deletes text, not the node.
- **UX design:** Yes. **Very small:** Yes.

**Results (Task 15):**

- `node --test`: 1202 tests, all pass (new: `tests/task15.test.js`, `tests/task15-tester.test.js`).
- The tester's browser script passed 77 of 77 checks in headless Chrome and Edge, both by file:// and over http.
- Passed:
  - AC 5 by the button and by the key. One undo restores the node and its connections, selected, and the download after undo is byte-identical.
  - No confirmation box.
  - Delete or Backspace in the Name, Description and file-name boxes only edits text. Backspace never navigates back.
  - Loops, connections to missing nodes, the last node, `<script>` names, and the glide after deleting a hub.
- Fix round 1: Delete did nothing after selecting a node with the mouse, because a click leaves focus on the page, not the graph. The key now also works from the page.
- Fix round 2: from the page, the key acts only when a node is selected.
- Code review: nothing to fix after round 2. Task 14's checks still pass.

**Known limits:**

- After a button delete on a narrow screen, the page scrolls to the panel heading. The heading, message and graph stay in view.
- At 1280×800, "Delete node" can sit below the fold of the panel for nodes with several connections. The Delete key is the quick route.
- If typing is applied just before a delete (a pending new node, or a refused name that is dropped), only the "Deleted…" message stays on screen, so undo may take two steps without a word about the first.

**Check by hand:**

- Backspace on a real Mac keyboard, and the Cmd wording in the button's tooltip.
- Firefox and Safari, and a screen reader on the delete messages.

## Task 16: Unsaved indicator and warning before losing edits

Status: Done

**Decisions (lead, from the UX design; no architect, as the task is very small):**

- **The mark:** "(unsaved)" appears as a word beside the file-name box (`#unsaved-mark`, linked with `aria-describedby`) and in the window title. It is not a live region, because every edit already has its own message.
- **What counts:** New starts as saved. Renaming the file in the toolbar does not count. A file the open-time checks changed opens as unsaved (this already works).
- **Asking:** New, Upload and dropping a file ask with the browser's `confirm()`. A file is asked about after it is chosen, so the question can name it, and a refused or cancelled pick asks nothing. Unapplied panel typing is applied first, so it counts.
- **Closing the page:** `beforeunload` applies typing, then warns if there are unsaved edits. The browser's own wording is used.
- **Downloads:** a failed download keeps the mark (this already works).

- **User can:** see in the toolbar whether there are edits since the last upload or download. The tool asks before Upload, New or closing the page would throw those edits away.
- **Spec:** Opening and saving files, bullet 3; main-screen sketch ("animals.json (unsaved)").
- **Checks:**
  - After an edit, "(unsaved)" appears. After a download it goes away.
  - With unsaved edits, Upload, New and closing the tab each ask first. Cancelling keeps the current graph.
  - With no unsaved edits, none of these ask.
  - The behaviour follows decision D5.
- **UX design:** Yes. **Very small:** Yes.

**Results (Task 16):**

- `node --test`: 1259 tests, all pass (new: `tests/task16.test.js`, `tests/task16-tester.test.js`).
- The tester's browser script passed 62 of 62 checks in headless Chrome (file:// and http) and Edge (http); the round 1 version passed in all four combinations.
- The toolbar layout check passed 15 of 15 at 1280, 768 and 360 px, at the widths 200% zoom gives, and with long and right-to-left file names.
- Passed:
  - Spec bullet 3 and D5. The mark appears after any edit and goes after a download or an undo back to the saved step. A file changed on open can't be cleared by undo, only by Download.
  - New, Upload and a real file drop ask with unsaved edits, and Cancel keeps everything. A refused file or a cancelled picker asks nothing.
  - A real tab close and navigating away show the browser's warning only with unsaved edits.
  - Failed downloads keep the mark, and renaming the file never changes it.
- Fix round 1:
  - edits applied while a file was being read were lost without asking;
  - Cancel threw away a refused panel name;
  - the close warning could be skipped if applying typing threw.
- Fix round 2: typing not yet applied during a slow open was lost without asking.
- Code review: nothing to fix after round 2.

**Known limits:**

- A refused panel name with no other unsaved edits doesn't trigger a question on New, Upload or close, because it can't be saved anyway.
- If the user cancels a browser "Save as" dialog, the file still counts as saved.
- At 360 px with 200% zoom, the page scrolls sideways by about 56 px. This comes from earlier header text, not the mark.

**Check by hand:**

- In Chrome or Edge, opened by double-click: delete a node, then close the tab, and expect "Leave site?". Press Upload, then Cancel in the file picker, and expect no question. Upload another file, press Cancel, and expect focus back on Upload.
- The same in Firefox and Safari.
- A screen reader reading "(unsaved)" with the file-name box, and the window title.

## Task 17: Add, edit and delete connections in the panel

Status: Done

**Decisions (lead, from the architect and UX designs; the model needs no changes):**

- **Selecting a connection:** an "Edit" button at the end of each row in the panel, or a click on the line or its label in the graph. The connection is a sub-selection of the node shown in the panel. A selected line gets a band around it, and its row gets a left border and bold text. The arrow keys stay node-only.
- **One connection form in a fixed place,** under the "Connections from" list, used in two modes. "+ Add connection" opens Add mode. Selecting a connection opens Edit mode, with Label and Connects to boxes (with suggestions), plus Reverse direction, Delete connection and Done.
- **Creating a node by typing a new target:** the main button changes to "Add node and connection" and the hint says the node will be created. A node is only ever created by Enter or that button, never by leaving the form. One undo removes the node and the connection.
- **Leaving the Add form** adds the connection only if its target is an existing node and the connection is valid. Otherwise it is dropped, with a message if text was typed.
- **Edit boxes** apply on Enter or on leaving them, as the Name box does. A new target name applies only on Enter.
- **Delete key:** it deletes the selected connection if there is one, otherwise the node. It also works on the form's own buttons, a narrow exception to Task 15's rule.
- **After an undo or redo:** undoing a delete or redoing an add selects that connection again. After a plain add the form closes and focus returns to "+ Add connection".
- **Retargeting:** if a target change means the connection no longer touches the node in the panel, the panel switches to the source node and says so.
- **Task 18** will open this form in Add mode, with the target filled in, for its label step.

- **User can:** use "+ Add connection" to add a connection with an optional label, picking from labels already used in the file. The user can type a new target name to create the node and the connection in one step. Selecting a connection allows its label, direction or target to be changed. Pressing Delete removes it.
- **Spec:** Editing table rows "Add a connection" (panel route), "Create while connecting", "Edit a connection", "Delete a connection"; Connection rules.
- **Checks:**
  - A connection can be added with or without a label.
  - Label suggestions list the labels already in the file.
  - An exact repeat is refused with a message.
  - A self-loop can be added and is drawn.
  - Typing a new target name creates the node and the connection, and one undo removes both.
  - Changing a label, reversing direction and changing the target all work, and each can be undone.
  - A connection the panel is holding is a `{ from, to, label }` ref. After a rename, map it through `info.oldName`, and after undo or redo check it with `findConnection`.
  - Deleting a connection removes only that connection.
  - A label containing `<script>` shows as text (AC 12, label part).
- **UX design:** Yes. **Very small:** No.

**Results (Task 17):**

- `node --test`: 1305 tests, all pass (new: `tests/task17.test.js`, `tests/task17-tester.test.js`).
- The tester's browser scripts (s1–s7, p7, p9, p31b, p8) passed in headless Chrome and Edge, both by file:// and over http, with real mouse and keyboard input. Task 16's script still passes 62 of 62.
- Passed:
  - The spec rows "Add a connection" (panel route), "Create while connecting" (one undo removes both), "Edit a connection" (label, reverse going last, target keeping its place) and "Delete a connection".
  - The connection rules: repeats refused, loops allowed, labels trimmed, blank meaning no label.
  - AC 12, label part.
  - Selecting by clicking lines and labels: curved, parallel, two-way and loop edges, at zoom 1, 0.4 and 0.15.
  - Delete-key routing and the Escape layers.
  - The layout at 360 and 1280 px with long and right-to-left names, and emulated forced colours.
- Fix round 1:
  - undo or redo with the Add form open could later add an unwanted connection, or select the wrong node;
  - presses on the form's heading, captions or hints counted as leaving it;
  - keyboard focus was lost after a box applied on blur;
  - Done or another row's Edit could miss its click when the panel moved;
  - pressing the same Edit again, or clicking Download with an unfinished Add, dropped typing without the right message;
  - a failed redraw while adding lost the typed text;
  - Reverse hid the "dropped" message.
- Fix round 2 changed tests only: two tests passed even without their fix.
- Code review: nothing to fix after round 2.
- Speed at 500 nodes (information for Task 23): a connection edit takes about 0.55–0.85 s, about the same as a node rename.
- Commit note: the app code was committed mid-round as 1b07304 (work in progress), at the user's request. It already held every round 1 fix. Only the tests changed after it.

**Known limits:**

- After a mouse click on Reverse, focus stays in the box it was in, a side effect of the click fix. Keyboard Enter on Reverse keeps focus on Reverse.
- Lines show the "grab" cursor, not a pointer.
- Hint and error text in the connection form can't be selected with the mouse.
- After Ctrl+S with a valid Add form, only the "Downloaded…" message shows, not "Added…".
- Undoing a problems-list "Remove connection" switches the panel to that connection's source.
- An error in a connection box clears on the first keystroke instead of being rechecked as you type.
- Selecting a loop on a node with more than 200 loops takes about 1 s (the Task 13 stress-file limit).

**Check by hand:**

- Datalist and Enter: in a normal window, open "+ Add connection", type `Pe` in "Connects to", press ArrowDown, then Enter. It should fill in "Person", not create a node "Pe". Headless browsers don't open the list.
- Firefox and Safari (datalist looks and behaves differently), real forced-colours mode, a screen reader on the form, and touch.

## Task 18: Draw a connection by dragging from an edge handle

Status: Not started. This task may need an extra library; see decision D7.

- **User can:** drag from a node's edge handle to another node to create a connection, then give it an optional label as in Task 17.
- **Spec:** Editing table row "Add a connection" (drag route).
- **Checks:**
  - Dragging from Dog to Living thing creates a connection and offers a label with suggestions.
  - Leaving the label blank creates the connection without a label.
  - Dragging onto the same node creates a self-loop.
  - Undo removes the connection.
- **UX design:** Yes. **Very small:** No.

## Task 19: Drag to pin nodes, and Rearrange

Status: Not started

- **User can:** drag a node to a new place, where it stays pinned through later edits. Pressing Rearrange releases every pinned node and arranges the graph again.
- **Spec:** Arranging the graph, item 5.
- **Checks:**
  - A dragged node keeps its place after another edit.
  - Rearrange releases pinned nodes.
  - Opening another file or pressing New clears all pins.
  - After nodes have been dragged, the downloaded file contains only the fields in the data model (AC 3, second half).
- **UX design:** Yes. **Very small:** Yes.

## Task 20: Search

Status: Not started

- **User can:** search names and descriptions, choose a result, and have that node selected and centred.
- **Spec:** Reading the graph, item 4; Quality targets, Accessibility (search is the keyboard route to editing).
- **Checks:**
  - Searching "domesticated" finds Dog.
  - Choosing a result selects the node and centres it.
  - The results list can be used with the keyboard alone.
  - Results show names as text (AC 12, search part).
- **UX design:** Yes. **Very small:** No.

## Task 21: Neighbours only

Status: Not started

- **User can:** turn on "Neighbours only" to limit the view to the selected node and the nodes within one, two or three connections of it.
- **Spec:** Reading the graph, item 6.
- **Checks:**
  - With Dog selected at depth 1, the view shows Dog, Animal and Person.
  - Depths 2 and 3 widen the view correctly (see decision D10 on direction).
  - Turning the switch off shows everything again.
- **UX design:** Yes. **Very small:** Yes.

## Task 22: Keyboard and accessibility pass

Status: Not started

- **User can:** do every edit by keyboard alone, through search and the panel. Nothing relies on colour alone to carry meaning. Phones can view files.
- **Spec:** Quality targets, rows Accessibility and Browsers (phone viewing); Reading the graph, item 2 (keyboard focus).
- **Checks:**
  - Using only the keyboard, a tester can add, rename, describe, connect, relabel, delete, undo and download.
  - Selection, dimming, errors and unsaved state are each shown by more than colour.
  - The page opens and displays `animals.json` on a phone-sized screen (see decision D9).
- **UX design:** Yes. **Very small:** No.

## Task 23: Performance at 500 nodes and 1,000 connections

Status: Not started

- **User can:** work smoothly with a large ontology.
- **Spec:** Quality targets, rows Size and Speed.
- **Checks:**
  - A test file with 500 nodes and 1,000 connections opens with no errors (see decision D8 on where it is stored).
  - **Manual check:** first arrangement within 2 seconds, and smooth panning and zooming, on a typical laptop in each layout. Record the machine and the timings (AC 11).
- **UX design:** No. **Very small:** No.

## Task 24: Release checks across browsers and on a static host

Status: Not started

- **User can:** rely on the tool in every supported browser, from any static host.
- **Spec:** Purpose and scope (static host); Opening and saving files (same in every browser); Quality targets, row Browsers; Technical design ("No outside requests", "Safe text").
- **Checks:**
  - **Manual check (AC 9):** in current Chrome, Edge, Firefox and Safari on desktop, download a file, upload it again, and confirm the nodes, descriptions, connections and labels are the same.
  - **Manual check (AC 10):** copy the folder unchanged to a static host and confirm the tool runs. Confirm in the network panel that no outside requests are made.
  - Rerun the AC 12 check in every place where text appears: graph, panel, search, messages and suggestions.
  - Recheck AC 13 on a file saved from the page after edits, including a rename.
  - All automated model tests pass. AC 1 to 8 are rerun once in the page.
- **UX design:** No. **Very small:** No.

---

## Acceptance criteria coverage

| AC | Covered by |
| --- | --- |
| 1 | Task 8, rechecked in Task 12 |
| 2 | Task 1 (model), Task 9 (page) |
| 3 | Task 3 (model), Task 9 (unknown fields), Task 19 (after dragging) |
| 4 | Task 4, Task 6 (model), Task 14 (page) |
| 5 | Task 4, Task 6 (model), Task 15 (page) |
| 6 | Task 2, Task 4 (model), Task 14 (page) |
| 7 | Task 3, Task 5 (model), Task 10 (page) |
| 8 | Task 2 (model), Task 8 (page) |
| 9 | Task 9 (Chrome), Task 24 (all browsers; manual) |
| 10 | Task 24 (manual) |
| 11 | Task 23 (manual) |
| 12 | Tasks 8, 13, 17 and 20, with a full sweep in Task 24 |
| 13 | Task 2b (model), Task 24 (file saved from the page) |
| 14 | Task 2b (model), Task 8 (message in the page) |

**Acceptance criteria not covered by any task:** none.

**Spec items with no acceptance criterion.** Tasks cover these, but nothing in the spec's acceptance list tests them, so their checks above are the only proof:
- Network layout
- Hover descriptions
- Neighbours only
- Search
- Fit to screen
- Hiding labels when zoomed out
- Pinning and Rearrange
- Edge-handle drag
- Unsaved warnings
- Keyboard-only editing
- Phone viewing

The user may want to add criteria for some of these. That is the user's decision.

---

## Decisions (accepted)

The user accepted all 13 proposals on 23 December 2026, and their wording has been added to SPEC.md. They are kept here for reference.

**D1. What the page shows when it first opens.** The spec does not say whether the page starts empty or with the example file.
Proposed addition to "Opening and saving files", after the table: "When the page first opens, it starts an empty ontology called `ontology.json`, as if New had been pressed."

**D2. Blank labels and surrounding spaces in names.** It is unclear whether a cleared label is saved as `"label": ""` or left out, and whether `""` counts as a different label from no label when checking repeats. It is also unclear whether names are trimmed when entered, and whether `to` must match case exactly given that uniqueness ignores case.
Proposed addition to "Connection rules": "A blank label is saved by leaving out `label`; a file with `"label": ""` is read as having no label. `to` must match a node's name exactly, including case and spaces." Proposed addition to the `name` rule: "Spaces at the start and end are removed when a name is entered in the panel."

**D3. Renaming a node to a different case of its own name.** Renaming "Dog" to "dog" could be refused as a duplicate of itself.
Proposed addition to the "Rename a node" row: "A node may be renamed to a different case or spacing of its own name."

**D4. What "follows the saved formatting" means for AC 2.** The spec does not fix key order, line endings or a final newline, and AC 2 depends on all three.
Proposed addition to the formatting bullet in "Opening and saving files": "Keys are written in the order `name`, `description`, `connections`, and `to`, `label`; lines end with LF; the file ends with one newline."

**D5. When the toolbar shows "unsaved".** The spec does not say what happens when undo returns to the last saved state, or whether fixes made when a file opens count as edits. Those fixes are removing repeats and dropping unknown fields.
Proposed addition to bullet 3: "A file opens as unsaved if the open-time checks changed it (repeats removed or unknown fields dropped). Undoing back to the last uploaded or downloaded state clears the unsaved mark."

**D6. Undoing the settlement of a missing node.** The spec says every edit can be undone, but it does not say that settling is an edit, or what happens to the save block when a settlement is undone.
Proposed addition to row 2 of "Checks when a file opens": "Settling a problem is an edit and can be undone; undoing it lists the problem again and blocks saving."

**D7. Library for dragging connections from an edge handle.** The spec names only three libraries. Dragging from an edge handle usually needs the cytoscape-edgehandles extension or code written for the purpose.
Proposed change to "Technical design", first paragraph, adding a sentence: "Its edgehandles extension is suggested for drawing connections by dragging." Otherwise, change the "Add a connection" row to read: "'+ Add connection' in the panel, or drag from a node to another node."

**D8. Where tests and the large test file live.** The file list has no place for the Node tests or the 500-node test file.
Proposed addition to the file list:
```text
tests/              model tests run in Node, and the 500-node test file; not needed to run the tool
```

**D9. What "viewing only on phones" means.** It is unclear whether editing must be blocked on phones or is simply not supported or tested, and whether upload is expected to work there.
Proposed rewording of the Browsers target: "Current Chrome, Edge, Firefox and Safari on desktop. On phones, files can be uploaded and viewed; editing is not supported or tested."

**D10. How Neighbours only counts distance.** The spec does not say whether distance follows connection direction.
Proposed addition to Reading the graph, item 6: "Distance counts connections in either direction."

**D11. Ranking label and layout choice when a file opens.** It is unclear whether the label chosen for Hierarchy ranking is kept between files, and whether matching "is a" ignores case. Nothing can be saved, because files hold no settings.
Proposed addition to Arranging the graph, item 2: "The ranking label resets to 'is a' whenever a file opens, and labels are compared exactly, including case."

**D12. Order after reversing a connection.** Reversing a connection moves it into another node's stored list, and the spec does not say where it goes.
Proposed addition to the "Edit a connection" row: "Reversing or retargeting a connection to a new source places it last in that node's connections."

**D13. Where an error is located.** Browsers report JSON errors differently, so "says ... where" may not be possible in the same way everywhere.
Proposed rewording of row 1 of "Checks when a file opens": "Refuses to open the file and says what is wrong; for invalid JSON it gives the line where possible, and for other problems the node's position and name; the current graph stays open."

All three protected decisions are unchanged by this plan: a node stores only its name, description and connections; the name identifies the node and positions are never saved; and files are opened by upload and saved by download, with no server.

# CLAUDE.md

Context for AI agents working on this repository. Read this before changing anything.

## What this is

**Threadpad** is a VS Code extension that shows a markdown notes view (named **Notes**, in the
Explorer) whose content follows the focused tab:

- each **file** has its own note;
- each **Claude Code conversation** opened as an editor tab has its own note;
- focusing anything else (terminal, settings, the notes view itself, an untitled file) keeps the current note.

Each note is a **tree of pages**, one per turn (see "Pages" below), drawn as a graph at the top of the view.

The main use case is drafting the next prompt beside a Claude Code conversation while reading the last reply,
marking it sent once pasted (which starts the next page), and forking side threads into sibling pages that
can be handed off to new conversations.

License: MIT. `media/markdown.css` is from VS Code's markdown preview (MIT, Microsoft); keep its notice.

Repository: https://github.com/afdaniele/vscode-threadpad. Publisher id in `package.json`: `afdaniele`.

## Status (as of 2026-11-28)

- Implemented, unit tested (67 mocha tests), lint clean, packaged as `threadpad-1.0.0.vsix`, and
  installed locally by the owner. Pages (the tree, graph, forks, handoffs) were added on 2026-11-27 and are
  not released yet (CHANGELOG "Unreleased"); they changed the storage layout without migrating old notes, on
  the owner's request.
- **Not yet exercised in a live VS Code window by an agent.** Tab following, the file watcher, the
  webview and Claude tab detection are typechecked but only the pure modules have tests. Expect bugs there
  first. For pages, the agent that wrote them also (outside the repo, not committed) rendered the bundled
  webview in headless Chrome with a stub `acquireVsCodeApi`, and drove the compiled `NotesController` under a
  stub `vscode` module through new conversation -> mark sent -> pending migration -> fork -> hand off ->
  land in another conversation -> links -> split -> delete -> external edit. Real VS Code focus, watcher and
  QuickPick behavior remain unverified.
- **Send to Claude Code** (2026-11-28, not released): the Send button and
  the companion Claude Code mod in `claude-plugin/` (see "Sending to Claude Code"). Unit tested (outbox) and
  mod tested with `claude plugin test`; the controller was driven under a stub `vscode` with a fake mod
  answering the outbox (submit -> sent, no mod -> clipboard, failure, fill then cancel, pending note).
  **Submit mode verified live** by the owner on 2026-11-28 (VS Code 1.146, Claude Code 2.1.332, mod installed
  with `claude plugin install threadpad --marketplace <repo path>`): the VS Code conversation loaded
  the mod, the prompt arrived (transcript `origin: {kind: plugin, name: threadpad, asUser: true}`),
  the page became `sent` ~0.1 s later and the outbox was cleaned. **Fill mode verified live** the same day:
  the draft appeared in the panel's prompt box, the owner pressed Enter (transcript `origin: {kind: human}`,
  plain text, no `<pasted_content>` wrapper), the page became `sent` ~0.06 s later. So a prompt typed in the
  VS Code panel reaches the mod's `prompt.submit` hook with an origin in `PERSON` (or none); the exact kind was
  not logged.
- Show a page's turn (2026-11-28, unreleased): unit tested; the preview itself (TextDocumentContentProvider +
  `markdown.showPreviewToSide`) is not exercised live yet. A first design that scrolled the Claude Code
  conversation through a Claude Code plugin was built, tested live and dropped; see "Show a page's turn".
- Not published to any marketplace. `.github/workflows/ci.yml` only lints, tests, packages and uploads the
  `.vsix` as an artifact. Do not add publishing without the owner asking.

## Commands

```sh
npm install
npm test           # tsc -> out/, then mocha 'out/test/**/*.test.js' (pure modules only, no VS Code needed)
npm run lint       # eslint + prettier rules on src/
npm run typecheck
npm run build      # webpack: dist/extension.js (node) + dist/webview.js (web)
npm run watch      # rebuild on change; F5 ("Run Extension") builds once and opens an Extension Development Host
npx vsce package   # -> threadpad-<version>.vsix
code --install-extension threadpad-<version>.vsix
```

Format with `npx prettier --write src media/main.js media/tasks.js media/graph.js media/main.css claude-plugin/hooks` (config in `.prettierrc.js`:
single quotes, no trailing commas, width 120). Node 20 is what CI uses.

When installing the `.vsix`, the `code` CLI prints a Node `DEP0169 url.parse()` deprecation warning. It
comes from VS Code's CLI, not this extension (the bundle only requires `fs`, `os`, `path`, `crypto`, `vscode`).

## Layout

```
src/
  extension.ts        activate(): wires everything, registers the view and the commands
  notesController.ts  follows the active tab, switches notes and pages, runs page actions, saves, watches the
                      note folder, moves pending notes, fixes handoff links, handles renames
  targets.ts          TargetResolver: Tab -> NoteTarget (file note, Claude note, pending Claude note), and note
                      folder -> NoteTarget (for links); vscode API
  claudeSessions.ts   ClaudeSessionIndex: tab label -> Claude Code session id, by reading transcripts (no vscode import)
  notePaths.ts        where note folders live (no vscode import)
  noteStore.ts        serialized reads/writes/removes/moves of page files and note folders (no vscode import)
  pages.ts            page file format: header parse/serialize, ids, titles, links (no vscode import)
  pageTree.ts         tree of a note's pages: main line, forks, navigation, delete plans, the page model (no vscode)
  pageNote.ts         PageNote: one note in memory, real pages + in-memory empty drafts, all page writes (no vscode)
  branches.ts         split a draft into fork items: top-level sections or list items (no vscode import)
  handoffs.ts         HandoffRegistry: handoffs waiting for a conversation, in workspaceState (no vscode import)
  transcriptPrompts.ts PromptIndex: the person's prompts of a transcript; linkPrompts(): sent page -> message (no vscode)
  turnView.ts         TurnDocuments: read-only `threadpad-turn:` documents shown in the markdown preview
  notesView.ts        NotesViewProvider: the webview view, its HTML and the message protocol
  capture.ts          reads the selection of the focused Claude conversation (via the clipboard) or text editor
  snippets.ts         formats captured text as markdown (quote, fenced code block), appendBlock (no vscode import)
  claudeOutbox.ts     the outbox shared with the Claude Code mod: request/ack files, waitForSend (no vscode import)
  test/*.test.ts      mocha unit tests for the pure modules and media/tasks.js
claude-plugin/        the companion Claude Code mod (a plugin with a hooks module), see "Sending to Claude Code"
  .claude-plugin/plugin.json
  hooks/hooks.json, hooks/register.ts, hooks/register.test.ts
.claude-plugin/marketplace.json   makes this repository a Claude Code marketplace listing that mod
media/
  main.js             webview script (ES module, bundled by webpack into dist/webview.js)
  graph.js            layoutGraph(): page graph lanes, rows and folds (CommonJS so tests can require it)
  tasks.js            toggleTask(): flip the n-th markdown task checkbox (CommonJS so tests can require it)
  main.css            all of the view's own styles (base, header, pages, editor), loaded after markdown.css
  markdown.css        markdown preview styles from VS Code (MIT, Microsoft)
images/icon.svg       source of images/icon.png (128 px, rendered with headless Chrome)
```

`claudeSessions.ts`, `notePaths.ts`, `noteStore.ts`, `snippets.ts`, `pages.ts`, `pageTree.ts`, `pageNote.ts`,
`branches.ts`, `handoffs.ts` and `claudeOutbox.ts` must not import `vscode`, so they stay testable with plain mocha. Put new logic that can be pure in modules like these, and add tests.

## Architecture and data flow

1. `NotesController` listens to `window.tabGroups.onDidChangeTabs` / `onDidChangeTabGroups` (and
   configuration, workspace-folder and rename events). Each event schedules a debounced (50 ms) `refresh()`.
2. `refresh()` asks `TargetResolver.forTab(activeTab)` for a `NoteTarget`:
   - `TabInputText`, `TabInputCustom`, `TabInputNotebook` -> their `uri`; `TabInputTextDiff`,
     `TabInputNotebookDiff` -> `modified`. Only `file:` URIs get notes. A URI inside any notes root (a
     note file opened in an editor) returns `undefined`.
   - `TabInputWebview` whose `viewType` *includes* `claudeVSCodePanel` -> Claude target (see below).
   - anything else -> `undefined`, meaning "keep the current note".
   A sequence number discards stale async results. When the view is locked, refresh does nothing.
3. If the note folder differs from the current one (or the target carries `migrateFrom`), `doSwitch()` runs.
   Everything that switches notes or pages, page actions and appends run through one promise queue
   (`run()`; never call `run()` from inside a queued task, it would deadlock):
   `view.flush()` (webview sends unsaved typing) -> move the pending note's pages if `migrateFrom` (and fix
   handoff links) -> `PageNote.load()` -> pick the page (requested, else last shown in this note, else the
   current draft) -> `view.show()` -> watch the note folder -> schedule a retry if `target.unsettled`.
   If only the title changed (same note folder), `view.updateTarget()` posts a `meta` message that updates
   the header without touching the textarea (keeps cursor and undo).
4. The webview posts `save {key, pageId, content}` (300 ms debounce, also on blur/pagehide); the controller
   writes through `PageNote`, but only for keys it issued (`issuedKeys`) and only for editable pages (drafts,
   or the one sent page unlocked with "Edit anyway"). Saves are not queued (the queue may be waiting on a
   flush that needs them).
5. Buttons, graph clicks and graph arrow keys post `action {key, pageId, name, arg}`; the controller drops it
   if the view moved to another page since, else flushes and runs it. The palette commands run the same
   actions on the page shown.

### `NoteTarget`

```ts
{ kind: 'file' | 'claude' | 'claude-pending', noteDir, root, title, detail, tab?, migrateFrom?, unsettled? }
```

`noteDir` (absolute) is the note's identity and the `key` used in webview messages; pages are identified by
`key` + `pageId`.

### Webview message protocol (`notesView.ts` <-> `media/main.js`)

Host -> webview: `load {key, pageId, kind, title, detail, content, locked, model}`,
`meta {key, kind, title, detail}`, `model {key, pageId, model}` (graph and page bar only, keeps the editor),
`external {key, pageId, content}` (page changed on disk; applied only if the webview has no unsaved typing),
`append {key, pageId, block}` (captured text: appended to what the webview shows, unsaved typing included,
then saved), `focusEditor`, `locked {locked}`, `flush {id}`, `togglePreview`.

Webview -> host: `ready` (host replies with `load` of the current state), `save {key, pageId, content}`,
`action {key, pageId, name, arg?}`, `flushed {id}`.

`model` (`ViewModel` in `notesView.ts`) = `pageModel()` from `pageTree.ts` (`nodes` in preorder for the graph,
`page` with label, state, `editable`, available `actions`, `nav` flags) + `links` (handoff links of the page),
`handoffs` (handoffs this empty conversation note can start from), `sendLabel` and `sending` (`{mode, status}`
while the page shown is being sent to Claude Code). The controller adds the `send` / `cancelSend` actions
(they depend on the target, which `pageModel` does not know). The webview shows only the buttons in
`page.actions`; the controller re-checks every action anyway.

The webview remembers the editor/preview mode and whether the graph is collapsed (`vscode.setState`), and
which folds of the graph were expanded (in memory). It is registered with
`retainContextWhenHidden: true`. `flush()` waits at most 1 s for `flushed`.

### Invariants: do not break these

- **Every save carries its key and page id.** A debounced save can arrive after the host switched notes or
  pages; without them it would overwrite the wrong page.
- **Flush before switching pages or notes, moving notes, or running an action.** `doSwitch`, `action`,
  `deleteNote`, `onRenamed` and `pageFileForEditing` call `flush()` first.
- **An empty (whitespace-only) draft with no children has no file.** `PageNote` keeps it in memory
  ("virtual"), with its id, while the extension runs, so focusing files never litters the disk.
  `openNoteFile` gives the page a file (`materialize`) only so it can be opened.
- **The main line always ends with a draft.** `PageNote.tree()` adds an in-memory continuation when the last
  main-line page is not a draft (and an in-memory root for an empty note).
- **Sent, handed-off and dropped pages are read-only** for saves (host-side check), except the one page
  unlocked with "Edit anyway" until the view leaves it.
- **Writes to one file are serialized** (`NoteStore.enqueue`). `isOwnWrite()` lets the watcher ignore echoes
  of our own writes. `PageNote` changes memory synchronously and enqueues the write in the same tick, so a
  flush followed by `idleUnder(noteDir)` sees every save.
- **Focusing a tab with no note keeps the current note.** Users click into the notes view constantly, and
  that must never blank it.

## Note storage

`notePaths.ts`. A notes root per workspace folder:

- setting `threadpad.notesDirectory` relative (default `.notes`) -> `<folder>/<setting>`;
- absolute or `~/...` -> `<setting>/<encoded folder path>` (encoding = `projectDirName`, same as Claude Code's);
- no workspace open -> `<globalStorage>/no-workspace`.

Inside a root, one folder per note:

```
files/<path relative to the folder>.pages/   file notes (suffix keeps them apart from folder paths)
external/<encoded absolute path>.pages/      files outside all workspace folders (stored in the first folder's root)
claude/<sessionId>/                          Claude conversation notes (root of the folder whose transcript dir matched)
claude/.pending/<uuid>/                      notes of a conversation not identified yet (always in the default root)
```

The default root is the first workspace folder's root. Renames inside VS Code (`onDidRenameFiles`) move
`files/<old>.pages/` and, for folders, the `files/<old>/` directory; the move is skipped if the destination
exists. Deleted files keep their notes (orphans are intentional). Single-file notes of an earlier
layout (`files/<path>.md`, `claude/<id>.md`) are ignored: no migration, by the owner's choice.

## Pages

A note folder holds `<pageId>.md` files; `pageId` = `YYYYMMDD-HHMMSS-<6 hex>` (UTC creation time). Each file
starts with a header (`pages.ts`), then the markdown body:

```
---
parent: <pageId>          absent for a root
fork: true                absent for the main line's continuation
state: draft | sent | handed-off | dropped
created: <ISO>            orders siblings (PageNote makes it strictly increasing)
sentAt: <ISO>
title: ...                optional, overrides the first line
from: <note ref>#<pageId>       handoff source (on the first page of the receiving note)
handoffTo: <note ref>#<pageId>  handoff destination (on the handed-off fork)
transcript: <sessionId>#<uuid>  the transcript user message a sent page was sent as (written by Show turn)
---
```

Unknown header keys are kept as they are (`extra`). `transcript: <sessionId>#<message uuid>` links a sent page
to its user message in the Claude Code transcript; the `showTurn` action writes it (see "Show a page's turn"). A note ref is the note folder relative to its notes root with `/`
(`claude/<sessionId>`, `files/src/a.ts.pages`); links are resolved against every root in use.

Tree rules (`pageTree.ts`): a node's continuation is its first non-fork child (by `created`, then id);
other children are forks. The main line is the main root (first non-fork root) and its continuations; its
last page is the current draft. Pages whose parent is missing (and cycles) become extra roots. Forks are
offered only from the latest sent page (`forkParent`, the one place to relax that later). Only the current
draft can be marked sent; only forks can be handed off or dropped; "Undo sent" works while the continuation
is empty and alone. Deleting asks (modal); with real pages below, it offers "delete the subtree" or "keep the
children" (they move to the parent, the continuation inherits the deleted page's fork flag).

Handoffs: "Hand off" marks the fork `handed-off`, copies it and records it in `HandoffRegistry`
(workspaceState). A Claude note with no page files lists the waiting handoffs; "land" creates its root page
(`sent`, `from` = the fork) and, if the note already has a session, sets the fork's `handoffTo`. For a pending
note that happens in `migrate()`, which rewrites the links of moved pages to the session folder. Following a
link (`openLink`) locks the view on the linked note.

Graph (`media/graph.js`): columns are depths; the main lane is row 0; each fork chain is a lane packed into
the first free row below its parent (interval `[parentCol + 0.5, lastCol]`). Runs of >= 4 sent pages without
forks, away from the current page, the root and the last two pages, fold into one counted cell.

## Claude Code integration: how it works and what it depends on

This is the fragile part. It relies on **undocumented internals of the Claude Code VS Code extension**,
checked against `anthropic.claude-code` **2.1.332** (Linux), with VS Code 1.146.0.

### What another extension can see

- Conversation editor tabs are webview panels created with
  `createWebviewPanel("claudeVSCodePanel", ...)`. In the Tab API this shows up as `TabInputWebview` whose
  `viewType` contains `claudeVSCodePanel` (VS Code may prefix it; Claude Code itself checks with
  `.includes`). `claudePlanPreview` panels are a different type and are ignored.
- The **session id is not exposed**. The only per-conversation information is `tab.label`, which is the
  conversation title:
  - placeholder `"Claude Code"` before the conversation has a title;
  - when a tab is created: the title truncated to 24 characters plus `…` if longer than 25 (`Ppe()` in their bundle);
  - on rename (`rename_tab` message): the title truncated to 200 code points, no ellipsis (`Ju()`/`hk()`).
- Claude Code's own title precedence for a session: `custom-title` > `ai-title` > `last-prompt` (then summary
  or first prompt).
- The Claude Code **sidebar** view (`claudeVSCodeSidebar*`) and the **CLI in a terminal** are not tabs that
  identify a conversation, so they are unsupported (they keep the current note).
- One panel can start a new conversation (the label goes back to the placeholder).

### Transcripts

`<configDir>/projects/<projectDirName(cwd)>/<sessionId>.jsonl`, where `configDir` is the setting
`threadpad.claudeCode.configDir`, else `$CLAUDE_CONFIG_DIR`, else `~/.claude`, and
`projectDirName(p) = p.replace(/[^a-zA-Z0-9]/g, '-')`. (Claude Code truncates and hashes very long paths;
not handled, but the fallback search below covers it.) Relevant JSONL records, appended over time:

```json
{"type":"ai-title","aiTitle":"...","sessionId":"..."}
{"type":"custom-title","customTitle":"...","sessionId":"..."}      // written on user rename
{"type":"last-prompt","lastPrompt":"... (truncated with …)","leafUuid":"...","sessionId":"..."}
```

Subagent transcripts live in subfolders and are not scanned (only top-level `*.jsonl`).

### `ClaudeSessionIndex` (`claudeSessions.ts`)

- `find(label, {projectPaths, exclude})`: scans the transcript dirs of the workspace folders first; if
  nothing matches, every other project dir, skipping transcripts older than 30 days that are not cached.
- Reads incrementally: per file it caches `size`, `mtimeMs` and the byte `offset` after the last complete
  line, and only reads appended bytes. It splits on `\n` bytes (safe in UTF-8), skips lines over 64 KB
  without buffering them, and pre-filters with `Buffer.includes` before `JSON.parse`. A top-level `type`
  check makes look-alike strings inside messages harmless.
- Scoring: `matchScore` = 3 equal (whitespace-normalized), 2 if one is a truncation of the other (ignoring a
  trailing `…`/`...`, min 3 chars), 0 otherwise. `sessionScore` = 10x the match against the current display
  title, or 10x-5 against any older title kind. Best score wins, then newest mtime; sessions attached to other
  open tabs (`exclude`) are used only if nothing else matches.

### `TargetResolver.forClaudeTab` (`targets.ts`)

- `WeakMap<Tab, sessionId>` and `WeakMap<Tab, pendingId>`. This relies on VS Code reusing the same `Tab`
  object for a tab's lifetime and `label` being a live getter. Verified in VS Code 1.146's extension host
  (`_reconcileTabs` reuses tabs by id; `apiObject` is cached). Moving a tab to another group creates a new
  object.
- Placeholder label -> forget the tab's session, return a `claude-pending` target (new uuid per tab).
- Known session still matching strongly (score >= 20) -> keep it. Otherwise look the label up again; if
  nothing matches but the tab had a session, keep it and mark `unsettled` (likely a rename the
  transcript has not recorded yet).
- Resolving a tab that has a pending note sets `migrateFrom`; the controller merges it (appending to an
  existing note) and then calls `pendingMerged(tab)`. The mapping is cleared only after the merge, so a
  discarded refresh cannot lose it.
- `unsettled` targets (pending, or kept-after-mismatch) are re-resolved every 3 s while focused.

### Capturing a conversation selection (`capture.ts`)

Command `threadpad.addSelection`. The conversation webview's DOM and selection are not reachable from
another extension, but VS Code (1.146 workbench, `webview.contribution`) overrides
`editor.action.clipboardCopyAction` to call `copy()` on the focused webview, also when run from a context
menu item. So: save the clipboard text, write a random marker, run Copy, poll the clipboard (750 ms) until it
differs from the marker, restore the saved text. If nothing changed, it runs
`workbench.action.focusActiveEditorGroup` (the webview keeps its selection) and tries once more. Unchanged
clipboard = nothing selected. Non-text clipboard contents are lost (restored as text only).

- Entry points: `webview/context` menu with `webviewId =~ /claudeVSCodePanel/` (Claude Code does not block
  the context menu nor set `preventDefaultContextMenuItems`), `editor/context`, and keybinding `alt+n`
  (`cmd+alt+n` on macOS) gated on `activeWebviewPanelId =~ /claudeVSCodePanel/ && !focusedView ...`.
  Both context keys hold the unprefixed view type (`providedViewType`).
- If the active tab is a Claude tab it captures from the webview, else from `activeTextEditor`
  (code block under `path:line`). `NotesController.append` runs in the controller queue; it targets the page
  shown if it is a draft, else the current draft. The view appends (`append` message) or, if the webview is
  not resolved or shows another page, the controller writes the page.
- `addSelectionToNewFork` (`NotesController.appendToNewFork`) writes the capture as a new fork page and only
  refreshes the graph (`model` message): the view stays on the page shown. The fork's parent is
  `siblingForkParent()`: a sibling of the page shown when it can be forked from (the current draft or a fork
  of the latest sent page), else a sibling of the current draft; nothing while no page was sent.
- Not yet verified live: the focus timing of the context-menu path, and whether copy from Claude's
  rendered markdown gives sensible plain text.

### Sending to Claude Code (`claudeOutbox.ts`, `claude-plugin/`)

**Send** puts the current draft of a conversation note into that conversation. Why it needs a mod: Claude
Code 2.1.332 gives other extensions no way to type into a conversation. `claude-vscode.editor.open(session,
prompt)` / `primaryEditor.open` and the URI `vscode://anthropic.claude-code/open?session=&prompt=` only
pre-fill a *new* panel (for a session that already has a tab they show "Session is already open. Your
prompt was not applied"); `focus` / `insertAtMention` / `addToChat` only deliver @-mentions built from the
active editor. Clipboard + `editor.action.clipboardPasteAction` into the focused webview would fill the
box but cannot submit; the owner chose the mod instead (no paste fallback: without the mod, Send copies).

A Claude Code mod (plugin hooks module, early-access API) can: `$.prompt.submit({text, asUser: true})`
submits as the person's words (queued until the session is idle; the transcript still names the plugin),
`$.prompt.fill` puts text in the prompt box (the VS Code panel attaches as a UI host answering
`ui_prompt_fill` / `ui_prompt_read`), `$.session.id()` is the transcript name, `$.env.get`, `$.fs`
(read/write/exists/stat/list, no delete) and `$.clock.every`.

The protocol, in `<configDir>/threadpad/outbox/` (`configDir` = the `claudeCode.configDir`
setting or `$CLAUDE_CONFIG_DIR` or `~/.claude`; the mod finds it from `CLAUDE_CONFIG_DIR`, `HOME`,
`USERPROFILE`):

- extension writes `<sessionId>.request.json` = `{v: 1, id, mode: 'submit'|'fill', text, created}`
  (temp file + rename);
- the mod of that session polls every second (timer started in `session.start`), skips a request whose id
  `<sessionId>.ack.json` already carries (so a mod reload never sends twice), and writes the ack
  `{v: 1, id, status, reason?, at}`: `accepted`, then `sent` (submit resolved) or `failed` (dropped, threw,
  fill refused); in fill mode `filled`, then `sent` on the next `prompt.submit` whose origin is the person
  (`composer`, `sdk`, `bridge`, `unclassified`, or none; not a slash command or meta prompt);
- `NotesController.followSend` polls the ack (`waitForSend`, 500 ms): no ack in 5 s = `unanswered` (copy to
  the clipboard, offer the install steps); `sent` -> `markSentByClaude` sets `state: sent`, `sentAt` = the
  mod's time, and moves the view to the next draft without focusing it; taken but no `sent` in 30 min =
  `expired`. Then it removes both files (`clearSend`, which leaves a newer request alone).

While a draft is being sent (`sends` map, one per note, in memory only) it is read-only (saves refused,
`editable: false`), appends and `send` / `markSent` / `split` / `copyToDraft` / deleting it are refused, and
the model carries `sending`. **Cancel send** stops waiting and clears the files; a submit the mod already
took may still go in (it cannot be recalled), and its late `sent` is ignored. Pending notes (no session id
yet) cannot be sent: the draft is copied with an explanation.

Linking a sent page to its transcript message (`transcript:` header) is done lazily by **Turn** (see "Show a
page's turn"), for pages sent with Send and by hand alike. Unverified live: see "Status".

Mod checks (the `claude` on PATH may be older than the VS Code extension's; `validate` and `test` worked
with 2.1.304): `claude plugin validate claude-plugin`, `claude plugin validate .` (the marketplace),
`claude plugin test claude-plugin` (in-memory outbox through `fs.*` / `session.id` / `prompt.*` test hooks
and `mock.clock`). Type-check: `tsc` with the tsconfig from the header of the types file the
`plugin-authoring` skill writes (outside the mod folder). The validator requires `$` to be passed only to
top-level functions. Formatted with the repo's prettier.

### Show a page's turn (`transcriptPrompts.ts`, `turnView.ts`)

The page action `showTurn` (button **Turn**, command `showTurn`; Claude notes of kind `claude` only):

1. `turnSource()` in `pageTree.ts` picks the page whose turn to show: the page itself if `sent`, else (forks
   and the pages after them in their lane) the nearest `sent` ancestor; none for the main line's drafts. A
   handed-off fork's landed root is `sent` in its own note, so it shows that conversation's first turn.
2. `PromptIndex` reads the person's prompts from the transcript (incremental, 8 MB line limit, with each
   record's byte `offset`): `user` records with `origin.kind: "human"`, or Send's (`origin: {kind: "plugin",
   name: "threadpad", asUser: true}`, text as a plain string), or no `origin`; not `isMeta`,
   `isSidechain`, `isCompactSummary`, no `tool_result` block. `linkPrompts()` links every unlinked sent page of
   the note, in `sentAt` order, to the best prompt not linked yet (`promptScore`: 3 equal, 2 containment, 1
   word overlap >= 0.8; compared without `<pasted_content …>` tags and with whitespace collapsed; ties:
   closest to `sentAt`; Send's `sentAt` is ~0.1 s after the transcript timestamp), and the controller writes `transcript:` headers. Existing links are kept while their
   uuid exists. A page marked sent but never sent as written gets no link and the action says so.
3. `readTurn()` reads from the prompt's offset to the next prompt's offset: main-line `assistant` records (one
   content block each) become text blocks and runs of tool names (`replyOfRecords`); thinking is dropped.
   `turnMarkdown()` renders heading, detail, `## You`, `## Claude`.
4. `TurnDocuments.show()` stores the markdown under a `threadpad-turn:/<label>.md?<session>/<uuid>`
   URI (last 20 kept in memory) and runs `markdown.showPreviewToSide` (falls back to the text document). The
   preview tab is a webview of another type, so the notes view keeps its note.

**Why not scroll the conversation instead** (tried 2026-11-28 with Claude Code 2.1.332, dropped by the
owner's choice): Claude Code has no command to scroll its view to a message, and VS Code gives no extension a
way into another's webview. Claude Code mods can call `$.ui.scroll({ to: { requestId } })` from a press on
their own button. A separate mod (not the Send mod in `claude-plugin/`) that read a request file written by
the extension and drew a Jump button above the prompt was built and loaded live. Findings: in the `vscode` surface a `UserMessage` row's render `requestId` is
`u` + the transcript `uuid`; the press counted as person-initiated, but every scroll resolved `{ deny:
'transcript not scrollable here' }`, so the VS Code surface does not scroll its transcript for mods. None of it was
committed. If a later Claude Code allows it, the shape was: request file `<root>/claude/.jump/<sessionId>.json`, mod polling it with `$.clock.every`, band on `AbovePrompt`.

### Re-verifying after a Claude Code update

If conversation notes stop working, check these in the installed extension
(`~/.vscode/extensions/anthropic.claude-code-*/extension.js`, minified):

```sh
E=$(ls -d ~/.vscode/extensions/anthropic.claude-code-* | sort -V | tail -1)/extension.js
grep -oE 'createWebviewPanel\("[a-zA-Z]+"' "$E" | sort -u        # panel viewType still claudeVSCodePanel?
grep -oE 'function Ppe\(e\)\{.{0,120}' "$E"                       # tab title truncation, placeholder
grep -oE '"custom-title":"customTitle","ai-title":"aiTitle"' "$E" # title record names
grep -h '"type":"ai-title"' ~/.claude/projects/*/*.jsonl | head -3  # transcript record shape
grep -c 'preventDefaultContextMenuItems\|data-vscode-context' "$(dirname "$E")/webview/index.js"  # 0: our context menu item still shows
```

Then a quick end-to-end check of matching against real transcripts:

```sh
npm test >/dev/null && node -e "
const {ClaudeSessionIndex}=require('./out/claudeSessions.js');
new ClaudeSessionIndex().find(process.argv[1],{projectPaths:[process.cwd()]}).then(s=>console.log(s))" "<a tab label>"
```

## Settings and commands

Settings (`threadpad.*`): `notesDirectory` (`.notes`), `claudeCode.enabled` (`true`),
`claudeCode.configDir` (empty), `claudeCode.sendMode` (`submit` | `fill`), `leftMargin` (`false`).

Commands: `togglePreview`, `lock` / `unlock` (context key `threadpad.locked` swaps the title-bar icon),
`openNoteFile` (the page shown), `deleteNote` (all pages, modal confirm), `revealNotesFolder`. All are in the
view title bar (`navigation` group) or its `…` menu (`more` group). Page commands (palette only, no default
keys; `PAGE_COMMANDS` in `extension.ts` maps them to actions): `sendToClaude`, `cancelSend` (Send is also
`Ctrl/Cmd+Enter` in the webview's editor), `markSent`, `undoSent`, `fork`,
`splitIntoForks`, `handOff`, `copyPage`, `deletePage`, `previousTurn`, `nextTurn`, `previousSibling`,
`nextSibling`, `goToDraft`, `showTurn`. `addSelection` is in the Claude conversation and editor context
menus and bound to `alt+n` / `cmd+alt+n`; `addSelectionToNewFork` sits next to it in both menus and is bound
to `shift+alt+n` / `shift+cmd+alt+n` (same `when`).

## Webview details

- Markdown: `marked` 12.0.2 with its default renderer (`gfm`, `breaks`), output through DOMPurify 3. No
  renderer overrides: after rendering, `renderBody()` enables the (disabled) task checkboxes on editable
  pages and marks task items and lists with the `task` / `tasks` classes. So marked can be upgraded as long as
  it still renders task markers as `<input type="checkbox">` in source order.
- Checkboxes in the preview are clickable: the n-th rendered checkbox flips the n-th task marker in the
  source (`media/tasks.js`, skipping fenced code), so duplicate task text works.
- Elements are shown and hidden with the `hidden` attribute (`[hidden] { display: none !important }`).
- Double-click the preview to edit; Tab inserts two spaces via `execCommand('insertText')` (keeps undo).
- CSP: scripts by nonce only; images allowed from the webview source, `https:` and `data:`.

## Testing

- `npm test` covers `claudeSessions.ts` (matching, incremental reads, partial and huge lines, exclusion,
  fallback, placeholder, lookup by id), `notePaths.ts`, `noteStore.ts` (ordering, deletion when empty, list,
  move, remove, rename), `pages.ts`, `pageTree.ts`, `branches.ts`, `pageNote.ts` (on disk), `handoffs.ts`,
  `claudeOutbox.ts` (request/ack files, `waitForSend` with a scripted clock), `layoutGraph`, `toggleTask` and
  `transcriptPrompts.ts` (prompt records incl. Send's, scoring, linking, incremental reads, replies, turn
  markdown). Tests use temp dirs under `os.tmpdir()`. The mod has its own tests (`claude plugin test
  claude-plugin`).
- Headless rendering works in the sandbox with Playwright's `chrome-headless-shell`
  (`~/.cache/ms-playwright/chromium_headless_shell-*/`, run with `HOME` and `--user-data-dir` in a writable
  temp dir and `--no-sandbox`); the system `google-chrome` aborts there.
- There is no integration test with a real VS Code. Adding `@vscode/test-electron` tests for `TargetResolver`/`NotesController` would be valuable; they need a
  display (xvfb was not available on the owner's machine, and launching VS Code on the owner's desktop
  without asking is intrusive).
- Manual check: F5 or install the `.vsix`, open files and Claude Code conversation tabs, and check that the
  header (kind badge, title, detail) and content follow. Type in a brand-new conversation before Claude replies
  and check the pages move to `claude/<sessionId>/` once the title appears. Mark sent, fork, split, hand off a
  fork and land it in a new conversation; check both pages link to each other.

## Known limitations and ideas

- Claude Code sidebar and terminal CLI conversations cannot be identified (see above). A possible route is a
  Claude Code hook (e.g. `SessionStart` / `UserPromptSubmit`) writing the session id somewhere the extension
  reads, but it still would not know which one is focused.
- Two open conversations with the same title: the second gets the next-newest matching session.
- Orphaned `claude/.pending/<id>/` folders remain if a conversation tab is closed before it ever gets a title.
- In-memory pages (empty drafts and empty forks) are lost when VS Code reloads; empty pages of a pending note
  are not carried over when it moves to its session.
- A handoff landed in a conversation whose tab closes before it gets a title leaves the fork "waiting"
  (cancel the hand-off to fix it).
- Not done yet (deferred by the owner): moving a page to another parent, forking from older turns,
  marking pages sent automatically from the transcript (pages sent with **Send** are marked by the mod;
  pasted by hand they are not), searching across notes.
- Send: a new conversation's first draft cannot be sent (no session id until it has a title); a send in
  flight is forgotten when VS Code reloads (its files stay, and the mod will not send it twice).
- Show turn previews the turn; it does not scroll the Claude Code conversation (not possible in Claude
  Code 2.1.332's VS Code view, see "Show a page's turn"). It reads the transcript's file order, so after a
  rewind the reply shown may mix branches.
- Notes of files outside VS Code renames/deletes are not moved or cleaned up.
- Ideas: let Claude Code read/write the conversation note (it is a plain file at a predictable path); a
  command to list/search all notes; per-line or per-symbol notes; showing note presence as a file
  decoration in the Explorer.

## History of this work

1. Feasibility study of how Claude Code exposes conversations (it does not expose session ids;
   transcripts record titles).
2. Per-target notes stored as files, the tab-following controller, Claude session resolution, pending-note
   migration, lock, open, delete and reveal commands, rename following. Toolchain: TypeScript 5, webpack 5,
   eslint 8 + prettier 3, `@vscode/vsce` 3, `@types/vscode` ~1.75, engine `^1.75.0`, npm `marked` /
   `dompurify` bundled with webpack.
3. Pages (2026-11-27): planned with the owner (see "Pages"), then implemented in one go: storage as one
   folder per note, the page tree, mark sent/undo, forks and split, handoffs with links, the graph.
4. `extensionKind` is `["workspace"]`, so in remote setups the extension runs where the files and the
   Claude Code transcripts are. `virtualWorkspaces` are not supported (it uses Node `fs`).
5. Send to Claude Code (2026-11-28): researched what Claude Code exposes (see "Sending to Claude Code"); the
   owner picked "mod only" and left the transcript matcher to the "jump to turn" work.


# Release Notes

## Unreleased

- **Send to Claude Code.** **Send** (`Ctrl+Enter` / `Cmd+Enter` in the editor) submits the current draft of a
  conversation note as your prompt, or puts it in the prompt box (setting `claudeCode.sendMode`), and marks
  the page sent once the prompt is in the conversation. Needs the new companion Claude Code mod in
  `claude-plugin/` (install with `/plugin install threadpad --marketplace afdaniele/vscode-threadpad`);
  without it the draft is copied to the clipboard.
- **See the turn of a page.** **Turn** on a sent page of a Claude Code conversation note (or on a fork: the
  page it branches off) opens that turn beside the conversation, read from the transcript: your message and
  Claude's reply. Sent pages remember their message in the new header key `transcript`.
- **Pages.** Each note is now a tree of pages, one per turn: **Mark sent** freezes the page and starts the next
  draft; **Fork** and **Split…** add sibling branches; forks can be handed off to a new Claude Code
  conversation, which links back to them. A graph at the top of the view shows the pages; buttons, the graph
  and new commands move between them. Sent pages are read-only unless you choose **Edit anyway**.
- **Add Selection to New Fork** (`Shift+Alt+N`, `Shift+Cmd+Alt+N` on macOS, also in the right-click menus):
  the selection becomes a new fork next to the page shown, and the view stays on that page.
- **Breaking: new storage layout.** A note is now a folder with one markdown file per page
  (`files/<path>.pages/`, `claude/<session-id>/`). Notes stored as single `.md` files by earlier versions are
  not read anymore (they stay on disk).

- **Add Selection to Note** (`Alt+N`, also in the right-click menu of Claude Code conversations and editors):
  appends the selected conversation text as a quote, or the selected file text as a code block with its
  `path:line` reference.

## 1.0.0

First release.

- Each file has its own note; the view follows the active editor tab.
- Each Claude Code conversation tab has its own note, keyed by session id.
- Notes are stored as markdown files (setting `threadpad.notesDirectory`, default `.notes`).
- Lock a note to stop following the active tab.
- Open the note file in an editor, delete a note, reveal the notes folder.
- Notes follow files and folders renamed inside VS Code.
- Markdown preview with clickable task checkboxes (toggled by position, so duplicate task text works).
- Tab indents in the editor.
- Setting `threadpad.leftMargin` aligns the view with other sidebar content.
- Requires VS Code 1.75 or newer.

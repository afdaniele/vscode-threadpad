/**
 * Shows a conversation turn (the prompt and Claude's reply, as markdown) in a read-only preview beside the
 * conversation. The turn is a virtual document of the scheme `threadpad-turn`, so nothing is
 * written to disk, and a preview tab is not a note target: the notes view keeps the note it shows.
 */
import * as vscode from 'vscode';

export const TURN_SCHEME = 'threadpad-turn';

/** Documents kept for previews still open; older ones are dropped. */
const MAX_DOCUMENTS = 20;

export class TurnDocuments implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly documents = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly registration = vscode.workspace.registerTextDocumentContentProvider(TURN_SCHEME, this);

  provideTextDocumentContent(uri: vscode.Uri): string {
    return (
      this.documents.get(uri.toString()) ?? '_This turn is no longer available. Show it again from the notes view._\n'
    );
  }

  /**
   * Opens the markdown preview of a turn. `key` identifies the turn (the same key reuses its document);
   * `name` is the file name the preview tab shows.
   */
  async show(key: string, name: string, markdown: string): Promise<void> {
    const uri = vscode.Uri.from({ scheme: TURN_SCHEME, path: `/${safeName(name)}.md`, query: key });
    const id = uri.toString();
    this.documents.delete(id);
    this.documents.set(id, markdown);
    while (this.documents.size > MAX_DOCUMENTS) {
      this.documents.delete(this.documents.keys().next().value as string);
    }
    this.changed.fire(uri);
    try {
      await vscode.commands.executeCommand('markdown.showPreviewToSide', uri);
    } catch {
      // The built-in markdown extension is disabled: show the source instead.
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
    }
  }

  dispose(): void {
    this.registration.dispose();
    this.changed.dispose();
  }
}

function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|#?%]/g, '-').slice(0, 80) || 'Turn';
}

/**
 * Finds where a sent page was sent in its Claude Code conversation: the user message of the transcript
 * (`<configDir>/projects/<encoded cwd>/<sessionId>.jsonl`) whose text is the page, and reads that turn
 * (the message and Claude's reply) back as markdown.
 *
 * The person's prompts are `user` records with `origin.kind: "human"`, or prompts that this extension's
 * Claude Code mod submitted for the person with Send (`origin: { kind: "plugin", name: "threadpad",
 * asUser: true }`), with text (tool results, meta records, compact summaries and subagent records are not
 * prompts). Claude Code wraps pasted text in
 * `<pasted_content>` / `<pasted_content id="…">` tags, so the text is compared without those tags and
 * with whitespace collapsed.
 *
 * No vscode import, so it can be tested with plain mocha.
 */
import { promises as fs } from 'fs';

import { readLines } from './claudeSessions';

/** A prompt or a reply block can be large; a longer line is skipped without buffering it. */
const MAX_LINE_BYTES = 8 * 1024 * 1024;

export interface Prompt {
  /** The record's `uuid`: the message's id in the transcript. */
  uuid: string;
  /** ISO timestamp of the record. */
  timestamp: string;
  /** The text as typed or pasted, paste tags included. */
  text: string;
}

/** A prompt as `PromptIndex` lists it: with where its record starts in the transcript. */
export interface IndexedPrompt extends Prompt {
  /** Byte offset of the record's line. */
  offset: number;
}

const PASTE_TAG = /<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g;

/** The text as compared: without paste tags, whitespace collapsed. */
export function normalizePrompt(text: string): string {
  return text.replace(PASTE_TAG, ' ').replace(/\s+/g, ' ').trim();
}

/** The Claude Code mod of this extension (`claude-plugin/`), whose Send submits a draft for the person. */
const SEND_PLUGIN = 'threadpad';

/** Typed by the person, or submitted for them by Send. Other plugins' prompts are not the person's. */
function isPersonsOrigin(origin: unknown): boolean {
  if (typeof origin !== 'object' || origin === null) {
    return false;
  }
  const o = origin as { kind?: unknown; name?: unknown; asUser?: unknown };
  return o.kind === 'human' || (o.kind === 'plugin' && o.name === SEND_PLUGIN && o.asUser === true);
}

/** The prompt a transcript record holds, or undefined if it is not a prompt the person sent. */
export function promptOfRecord(record: unknown): Prompt | undefined {
  if (typeof record !== 'object' || record === null) {
    return undefined;
  }
  const r = record as Record<string, unknown>;
  if (r.type !== 'user' || typeof r.uuid !== 'string' || r.isSidechain || r.isMeta || r.isCompactSummary) {
    return undefined;
  }
  if (r.origin !== undefined && !isPersonsOrigin(r.origin)) {
    return undefined;
  }
  const content = (r.message as { content?: unknown } | undefined)?.content;
  let text: string;
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    if (content.some((block) => block?.type === 'tool_result')) {
      return undefined;
    }
    text = content
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text as string)
      .join('\n');
  } else {
    return undefined;
  }
  if (text.trim() === '') {
    return undefined;
  }
  return { uuid: r.uuid, timestamp: typeof r.timestamp === 'string' ? r.timestamp : '', text };
}

/**
 * How well a page matches a prompt: 3 when equal, 2 when one contains the other (the person sent the page
 * with something added, or a part of it), 1 when most of their words are the same (edited before sending),
 * 0 otherwise. Short pages only match a prompt about as short, so "ok" does not match every prompt.
 */
export function promptScore(pageBody: string, promptText: string): number {
  const a = normalizePrompt(pageBody);
  const b = normalizePrompt(promptText);
  if (a === '' || b === '') {
    return 0;
  }
  if (a === b) {
    return 3;
  }
  const comparable = (inner: string, outer: string) => inner.length >= 40 || inner.length * 2 >= outer.length;
  if ((b.includes(a) && comparable(a, b)) || (a.includes(b) && comparable(b, a))) {
    return 2;
  }
  return wordOverlap(a, b) >= 0.8 ? 1 : 0;
}

/** Shared words over the words of the longer text, counting repeats; 0 for texts under 5 words. */
function wordOverlap(a: string, b: string): number {
  const wa = a.toLowerCase().split(' ');
  const wb = b.toLowerCase().split(' ');
  if (wa.length < 5 || wb.length < 5) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const w of wa) {
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  let shared = 0;
  for (const w of wb) {
    const n = counts.get(w) ?? 0;
    if (n > 0) {
      shared++;
      counts.set(w, n - 1);
    }
  }
  return shared / Math.max(wa.length, wb.length);
}

export interface SentPage {
  id: string;
  body: string;
  created?: string;
  sentAt?: string;
  /** The prompt uuid this page is already linked to. */
  linked?: string;
}

/**
 * Links sent pages to prompts. Pages already linked to a prompt that still exists keep it; each other
 * page, in the order it was sent, takes the best matching prompt no page holds yet (ties: the prompt sent
 * closest to when the page was marked sent). Returns the new links only: page id -> prompt uuid.
 */
export function linkPrompts(pages: SentPage[], prompts: Prompt[]): Map<string, string> {
  const known = new Set(prompts.map((p) => p.uuid));
  const used = new Set<string>();
  for (const page of pages) {
    if (page.linked && known.has(page.linked)) {
      used.add(page.linked);
    }
  }
  const links = new Map<string, string>();
  const unlinked = pages
    .filter((page) => !(page.linked && known.has(page.linked)))
    .sort((a, b) => (a.sentAt ?? a.created ?? '').localeCompare(b.sentAt ?? b.created ?? ''));
  for (const page of unlinked) {
    const anchor = Date.parse(page.sentAt ?? page.created ?? '');
    let best: { uuid: string; score: number; distance: number } | undefined;
    for (const prompt of prompts) {
      if (used.has(prompt.uuid)) {
        continue;
      }
      const score = promptScore(page.body, prompt.text);
      if (score === 0) {
        continue;
      }
      const distance = Math.abs(Date.parse(prompt.timestamp) - anchor);
      const d = Number.isNaN(distance) ? Number.MAX_VALUE : distance;
      if (!best || score > best.score || (score === best.score && d < best.distance)) {
        best = { uuid: prompt.uuid, score, distance: d };
      }
    }
    if (best) {
      links.set(page.id, best.uuid);
      used.add(best.uuid);
    }
  }
  return links;
}

interface CacheEntry {
  size: number;
  mtimeMs: number;
  offset: number;
  prompts: IndexedPrompt[];
}

/** The prompts of transcripts, read incrementally: only bytes appended since the last read are parsed. */
export class PromptIndex {
  private readonly cache = new Map<string, CacheEntry>();

  async prompts(file: string): Promise<IndexedPrompt[]> {
    const stat = await fs.stat(file);
    let entry = this.cache.get(file);
    if (entry && entry.size === stat.size && entry.mtimeMs === stat.mtimeMs) {
      return entry.prompts;
    }
    if (!entry || stat.size < entry.offset) {
      entry = { size: 0, mtimeMs: 0, offset: 0, prompts: [] };
      this.cache.set(file, entry);
    }
    const target = entry;
    target.offset = await readLines(
      file,
      target.offset,
      stat.size,
      (line, offset) => {
        if (!line.includes('"type":"user"')) {
          return;
        }
        let record: unknown;
        try {
          record = JSON.parse(line.toString('utf8'));
        } catch {
          return;
        }
        const prompt = promptOfRecord(record);
        if (prompt) {
          target.prompts.push({ ...prompt, offset });
        }
      },
      MAX_LINE_BYTES
    );
    target.size = stat.size;
    target.mtimeMs = stat.mtimeMs;
    return target.prompts;
  }
}

// ---- reading a turn back --------------------------------------------------------------------------------

/** What Claude answered to a prompt, in order: its text, and the runs of tool calls in between. */
export type ReplyBlock = { kind: 'text'; text: string } | { kind: 'tools'; names: string[] };

export interface Turn {
  prompt: Prompt;
  reply: ReplyBlock[];
}

/**
 * Claude's reply to `prompt` from the records that follow it (in file order, up to the next prompt):
 * main-conversation assistant records, one content block each. Thinking is left out; tool calls are kept
 * by name only.
 */
export function replyOfRecords(records: unknown[]): ReplyBlock[] {
  const reply: ReplyBlock[] = [];
  for (const record of records) {
    if (typeof record !== 'object' || record === null) {
      continue;
    }
    const r = record as Record<string, unknown>;
    if (r.type !== 'assistant' || r.isSidechain) {
      continue;
    }
    const content = (r.message as { content?: unknown } | undefined)?.content;
    for (const block of Array.isArray(content) ? content : []) {
      const last = reply[reply.length - 1];
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
        reply.push({ kind: 'text', text: block.text.trim() });
      } else if (block?.type === 'tool_use' && typeof block.name === 'string') {
        if (last?.kind === 'tools') {
          last.names.push(block.name);
        } else {
          reply.push({ kind: 'tools', names: [block.name] });
        }
      }
    }
  }
  return reply;
}

/**
 * Reads the turn of `prompt` from its transcript: the records from the prompt's line up to `end` (the
 * offset of the next prompt, or the end of the file).
 */
export async function readTurn(file: string, prompt: IndexedPrompt, end?: number): Promise<Turn> {
  const size = (await fs.stat(file)).size;
  const records: unknown[] = [];
  await readLines(
    file,
    prompt.offset,
    Math.min(end ?? size, size),
    (line) => {
      if (!line.includes('"type":"assistant"')) {
        return;
      }
      try {
        records.push(JSON.parse(line.toString('utf8')));
      } catch {
        // A partial or broken line: skip it.
      }
    },
    MAX_LINE_BYTES
  );
  return { prompt, reply: replyOfRecords(records) };
}

/** The turn as a markdown document: a heading, the prompt, then the reply. */
export function turnMarkdown(turn: Turn, heading: string, detail: string): string {
  const prompt = turn.prompt.text
    .replace(PASTE_TAG, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const lines = [`# ${heading}`, '', `_${detail}_`, '', '## You', '', prompt, '', '## Claude', ''];
  if (turn.reply.length === 0) {
    lines.push('_No reply in the transcript yet._', '');
  }
  for (const block of turn.reply) {
    if (block.kind === 'text') {
      lines.push(block.text, '');
    } else {
      lines.push(`_${toolSummary(block.names)}_`, '');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** "Used Bash ×3, Read": tool names in first-use order, with their counts. */
function toolSummary(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return `Used ${[...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ')}`;
}

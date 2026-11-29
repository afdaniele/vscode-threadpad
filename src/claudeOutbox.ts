/**
 * Sending a page to a Claude Code conversation, through the companion Claude Code mod
 * (`claude-plugin/` in this repository).
 *
 * The extension cannot type into a conversation: Claude Code exposes no API for that. The mod, which runs
 * inside every Claude Code session it is installed in, can (`$.prompt.submit`, `$.prompt.fill`). The two
 * meet in a folder both can find without settings, `<Claude config dir>/threadpad/outbox/`:
 *
 * - the extension writes `<sessionId>.request.json` (`SendRequest`), atomically;
 * - the mod of that session polls for it every second, and answers in `<sessionId>.ack.json` (`SendAck`):
 *   `accepted` as soon as it took the request, then `sent` once the prompt entered the conversation
 *   (submit mode, or the person's next prompt after a fill), `filled` when the text is in the input box
 *   waiting for the person's Enter, or `failed` with a reason.
 *
 * The mod cannot delete files, so the extension removes both once the request is settled. The mod skips a
 * request whose id the ack already carries, so a request left behind is never sent twice.
 *
 * No vscode import.
 */
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

/** Bumped when the files change shape; the mod ignores versions it does not know. */
export const OUTBOX_VERSION = 1;

/** `submit`: the mod submits the text as the person's prompt. `fill`: it puts the text in the input box. */
export type SendMode = 'submit' | 'fill';

export interface SendRequest {
  v: typeof OUTBOX_VERSION;
  id: string;
  mode: SendMode;
  text: string;
  /** ISO time the request was written. */
  created: string;
}

export type SendStatus = 'accepted' | 'filled' | 'sent' | 'failed';

export interface SendAck {
  v: typeof OUTBOX_VERSION;
  /** Id of the request this answers. */
  id: string;
  status: SendStatus;
  /** Why it failed. */
  reason?: string;
  /** ISO time of the answer. */
  at: string;
}

/** How a send ended, as `waitForSend` reports it. */
export type SendOutcome =
  /** The prompt entered the conversation; `at` is when, by the mod's clock. */
  | { kind: 'sent'; at: string }
  | { kind: 'failed'; reason: string }
  /** Nothing took the request: the mod is not installed or not loaded, or the session is not running. */
  | { kind: 'unanswered' }
  /** Taken, but no `sent` came in time (e.g. a fill the person never submitted). */
  | { kind: 'expired' }
  /** The caller stopped waiting (`signal`). */
  | { kind: 'cancelled' };

export function outboxDir(claudeConfigDir: string): string {
  return path.join(claudeConfigDir, 'threadpad', 'outbox');
}

export function requestFile(dir: string, sessionId: string): string {
  return path.join(dir, `${sessionId}.request.json`);
}

export function ackFile(dir: string, sessionId: string): string {
  return path.join(dir, `${sessionId}.ack.json`);
}

/** Session ids are uuids; anything else could escape the folder. */
export function isSessionId(id: string): boolean {
  return /^[A-Za-z0-9-]{1,64}$/.test(id);
}

/** Writes a request for the mod of `sessionId` (replacing one not taken yet) and returns it. */
export async function writeRequest(
  dir: string,
  sessionId: string,
  text: string,
  mode: SendMode,
  now = new Date()
): Promise<SendRequest> {
  if (!isSessionId(sessionId)) {
    throw new Error(`not a session id: ${sessionId}`);
  }
  const request: SendRequest = { v: OUTBOX_VERSION, id: randomUUID(), mode, text, created: now.toISOString() };
  await fs.mkdir(dir, { recursive: true });
  const file = requestFile(dir, sessionId);
  // Write then rename, so the mod never reads half a request.
  const tmp = `${file}.${request.id}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(request), 'utf8');
  await fs.rename(tmp, file);
  return request;
}

/** The mod's latest answer for the session, or undefined (none, unreadable, or half written). */
export async function readAck(dir: string, sessionId: string): Promise<SendAck | undefined> {
  let text: string;
  try {
    text = await fs.readFile(ackFile(dir, sessionId), 'utf8');
  } catch {
    return undefined;
  }
  try {
    const value = JSON.parse(text) as Partial<SendAck>;
    if (value && value.v === OUTBOX_VERSION && typeof value.id === 'string' && isStatus(value.status)) {
      return {
        v: OUTBOX_VERSION,
        id: value.id,
        status: value.status,
        reason: typeof value.reason === 'string' ? value.reason : undefined,
        at: typeof value.at === 'string' ? value.at : new Date().toISOString()
      };
    }
  } catch {
    // Half written: read again on the next poll.
  }
  return undefined;
}

/** Removes the request, if it is still request `id` (a newer one is left alone), and the ack. */
export async function clearSend(dir: string, sessionId: string, id: string): Promise<void> {
  const file = requestFile(dir, sessionId);
  try {
    const current = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<SendRequest>;
    if (current.id === id) {
      await fs.rm(file, { force: true });
    }
  } catch {
    // Gone already, or unreadable: nothing to do.
  }
  const ack = await readAck(dir, sessionId);
  if (!ack || ack.id === id) {
    await fs.rm(ackFile(dir, sessionId), { force: true });
  }
}

export interface WaitOptions {
  /** How long the mod has to take the request (it polls every second). */
  pickupMs: number;
  /** How long to wait for `sent` once the request was taken. */
  sentMs: number;
  pollMs: number;
  /** Called on each new status of this request. */
  onStatus?: (ack: SendAck) => void;
  signal?: { readonly aborted: boolean };
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Polls `read` for the answers to request `id` until it settles. Answers carrying another id (an older
 * request's) are ignored.
 */
export async function waitForSend(
  read: () => Promise<SendAck | undefined>,
  id: string,
  options: WaitOptions
): Promise<SendOutcome> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const start = now();
  let takenAt: number | undefined;
  let last: SendStatus | undefined;
  for (;;) {
    if (options.signal?.aborted) {
      return { kind: 'cancelled' };
    }
    const ack = await read();
    if (ack && ack.id === id && ack.status !== last) {
      last = ack.status;
      options.onStatus?.(ack);
      if (ack.status === 'sent') {
        return { kind: 'sent', at: ack.at };
      }
      if (ack.status === 'failed') {
        return { kind: 'failed', reason: ack.reason || 'Claude Code refused the prompt.' };
      }
      takenAt ??= now();
    }
    if (takenAt === undefined && now() - start >= options.pickupMs) {
      return { kind: 'unanswered' };
    }
    if (takenAt !== undefined && now() - takenAt >= options.sentMs) {
      return { kind: 'expired' };
    }
    await sleep(options.pollMs);
  }
}

function isStatus(value: unknown): value is SendStatus {
  return value === 'accepted' || value === 'filled' || value === 'sent' || value === 'failed';
}

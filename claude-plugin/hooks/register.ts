/**
 * Companion mod of the Threadpad VS Code extension: sends a note's draft to this conversation.
 *
 * The extension writes `<config dir>/threadpad/outbox/<sessionId>.request.json`
 * (`{ v: 1, id, mode, text, created }`). This mod polls for the request of its own session every second,
 * and answers in `<sessionId>.ack.json` (`{ v: 1, id, status, reason?, at }`):
 *
 * - `accepted` as soon as it takes the request;
 * - mode `submit`: submits the text as the person's own prompt, then `sent` (or `failed`);
 * - mode `fill`: puts the text in the prompt box, `filled`, then `sent` when the person next submits a
 *   prompt in this conversation.
 *
 * It never deletes files (a mod cannot): the extension removes both once the request is settled, and a
 * request whose id the ack already carries is skipped, so a reload of this mod never sends twice.
 * See `src/claudeOutbox.ts` in the extension for the other side.
 */
import type { EngineInterface, PromptOrigin, Register, Timer } from 'claude-code';

const VERSION = 1;
const POLL_MS = 1000;

type Mode = 'submit' | 'fill';
type Status = 'accepted' | 'filled' | 'sent' | 'failed';

interface Request {
  v: number;
  id: string;
  mode: Mode;
  text: string;
}

interface Waiting {
  dir: string;
  session: string;
  id: string;
}

/** What the hooks share while the module is loaded (a reload starts it over). */
interface State {
  timer?: Timer;
  /** A poll is running: one request at a time. */
  busy: boolean;
  /** Request whose text was put in the prompt box, waiting for the person's Enter. */
  filled?: Waiting;
}

/** Prompts the person submitted, by whatever surface: what a `fill` waits for. */
const PERSON: ReadonlySet<PromptOrigin['kind']> = new Set(['composer', 'sdk', 'bridge', 'unclassified']);

export const register: Register = (on) => {
  const state: State = { busy: false };

  on('session.start', async ($, e, next) => {
    const result = await next(e);
    await start($, state);
    return result;
  });

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e);
    const wait = state.filled;
    // No origin: the prompt is the person's own.
    const byPerson = e.origin === undefined || PERSON.has(e.origin.kind);
    if (wait && result.drop === undefined && byPerson && !e.command && !e.isMeta) {
      state.filled = undefined;
      // Never fail the person's prompt over the outbox: the extension times out instead.
      await answer($, wait, 'sent').catch(() => undefined);
    }
    return result;
  });
};

async function start($: EngineInterface, state: State): Promise<void> {
  const dir = await outboxDir($);
  state.timer?.cancel();
  state.timer = dir === undefined ? undefined : $.clock.every(POLL_MS, () => void poll($, state, dir));
}

async function poll($: EngineInterface, state: State, dir: string): Promise<void> {
  if (state.busy) {
    return;
  }
  state.busy = true;
  try {
    const session = await $.session.id();
    const request = await readRequest($, `${dir}/${session}.request.json`);
    if (!request || (await lastAnswered($, dir, session)) === request.id) {
      return;
    }
    const to: Waiting = { dir, session, id: request.id };
    await answer($, to, 'accepted');
    try {
      if (request.mode === 'fill') {
        await fill($, state, to, request.text);
      } else {
        const submitted = await $.prompt.submit({ text: request.text, asUser: true });
        await (submitted.drop === undefined ? answer($, to, 'sent') : answer($, to, 'failed', submitted.drop));
      }
    } catch (err) {
      await answer($, to, 'failed', String(err));
    }
  } catch {
    // The outbox is unreadable for now (or the session is closing): try again on the next tick.
  } finally {
    state.busy = false;
  }
}

async function fill($: EngineInterface, state: State, to: Waiting, text: string): Promise<void> {
  // Keep what the person already typed: the draft goes after it.
  const box = await $.prompt.read();
  const done =
    box.text.trim() === ''
      ? await $.prompt.fill({ text, mode: 'replace' })
      : await $.prompt.fill({ text: `\n\n${text}`, mode: 'append' });
  if (!done.isFilled) {
    const why =
      done.refusal === 'dialog'
        ? 'a dialog is open in the conversation'
        : done.refusal === 'no_composer'
          ? 'the conversation has no prompt box'
          : 'the prompt box did not answer';
    await answer($, to, 'failed', `Could not fill the prompt box: ${why}.`);
    return;
  }
  state.filled = to;
  await answer($, to, 'filled');
}

/** `<config dir>/threadpad/outbox`, the config dir found the way Claude Code finds it. */
async function outboxDir($: EngineInterface): Promise<string | undefined> {
  const configured = await $.env.get('CLAUDE_CONFIG_DIR');
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'));
  const config = configured || (home ? `${home}/.claude` : undefined);
  return config ? `${config.replace(/[\\/]+$/, '')}/threadpad/outbox` : undefined;
}

async function readRequest($: EngineInterface, file: string): Promise<Request | undefined> {
  if (!(await $.fs.exists(file))) {
    return undefined;
  }
  try {
    const value = JSON.parse(await $.fs.read(file)) as Partial<Request>;
    const valid =
      value.v === VERSION &&
      typeof value.id === 'string' &&
      typeof value.text === 'string' &&
      value.text.trim() !== '' &&
      (value.mode === 'submit' || value.mode === 'fill');
    return valid ? (value as Request) : undefined;
  } catch {
    return undefined;
  }
}

/** Id of the request the ack answers, so a request already taken is not taken again. */
async function lastAnswered($: EngineInterface, dir: string, session: string): Promise<string | undefined> {
  const file = `${dir}/${session}.ack.json`;
  if (!(await $.fs.exists(file))) {
    return undefined;
  }
  try {
    const value = JSON.parse(await $.fs.read(file)) as { id?: unknown };
    return typeof value.id === 'string' ? value.id : undefined;
  } catch {
    return undefined;
  }
}

async function answer($: EngineInterface, to: Waiting, status: Status, reason?: string): Promise<void> {
  const at = new Date(await $.clock.now()).toISOString();
  const ack = { v: VERSION, id: to.id, status, ...(reason === undefined ? {} : { reason }), at };
  await $.fs.write(`${to.dir}/${to.session}.ack.json`, JSON.stringify(ack));
}

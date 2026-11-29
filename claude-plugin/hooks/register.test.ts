import { expect, mock, test } from 'claude-code/testing';
import type { On } from 'claude-code';

const OUTBOX = '/home/u/.claude/threadpad/outbox';
const SESSION = 's1';
const REQUEST = `${OUTBOX}/${SESSION}.request.json`;
const ACK = `${OUTBOX}/${SESSION}.ack.json`;

/** The world beneath the mod: a session, an outbox in memory, and what reached the prompt. */
function world(on: On) {
  const files = new Map<string, string>();
  const submitted: { text: string; origin: string }[] = [];
  const filled: string[] = [];
  const acks: string[] = [];
  const clock = mock.clock(on, { now: Date.parse('2026-11-28T12:00:00Z') });
  mock.env(on, { HOME: '/home/u' });
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('session.id', () => ({ value: SESSION }));
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }));
  on('fs.read', (_, e) => {
    const text = files.get(e.path);
    if (text === undefined) {
      throw new Error(`ENOENT ${e.path}`);
    }
    return { value: text };
  });
  on('fs.write', (_, e) => {
    files.set(e.path, e.text);
    if (e.path === ACK) {
      acks.push(JSON.parse(e.text).status);
    }
    return { value: undefined };
  });
  on('prompt.submit', (_, e) => {
    submitted.push({ text: e.text, origin: e.origin?.kind ?? 'person' });
    return { text: e.text, origin: e.origin };
  });
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }));
  on('prompt.fill', (_, e) => {
    filled.push(e.text);
    return { isFilled: true };
  });
  const request = (id: string, mode: 'submit' | 'fill', text = 'Draft prompt') =>
    files.set(REQUEST, JSON.stringify({ v: 1, id, mode, text, created: '2026-11-28T12:00:00.000Z' }));
  const ack = () => JSON.parse(files.get(ACK) ?? 'null');
  return { files, submitted, filled, acks, clock, request, ack };
}

test('submits a request of its own session once, as the person', async ($, on) => {
  const w = world(on);
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true });

  await w.clock.advance(1000);
  expect(w.submitted).toEqual([]);

  w.request('r1', 'submit');
  await w.clock.advance(1000);
  expect(w.submitted).toEqual([{ text: 'Draft prompt', origin: 'plugin' }]);
  expect(w.acks).toEqual(['accepted', 'sent']);
  expect(w.ack()).toEqual({ v: 1, id: 'r1', status: 'sent', at: '2026-11-28T12:00:02.000Z' });

  // The extension has not removed the request yet: it is not sent again.
  await w.clock.advance(3000);
  expect(w.submitted.length).toBe(1);

  w.request('r2', 'submit', 'Next one');
  await w.clock.advance(1000);
  expect(w.submitted.map((s) => s.text)).toEqual(['Draft prompt', 'Next one']);
});

test('ignores requests it cannot read', async ($, on) => {
  const w = world(on);
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true });
  w.files.set(REQUEST, '{"v":1,"id":"r1",');
  await w.clock.advance(1000);
  w.files.set(REQUEST, JSON.stringify({ v: 2, id: 'r1', mode: 'submit', text: 'x' }));
  await w.clock.advance(1000);
  w.files.set(REQUEST, JSON.stringify({ v: 1, id: 'r1', mode: 'submit', text: '  ' }));
  await w.clock.advance(1000);
  expect(w.submitted).toEqual([]);
  expect(w.acks).toEqual([]);
});

test('fills the prompt box, then reports sent on the next prompt', async ($, on) => {
  const w = world(on);
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true });
  w.request('r1', 'fill');
  await w.clock.advance(1000);
  expect(w.filled).toEqual(['Draft prompt']);
  expect(w.submitted).toEqual([]);
  expect(w.acks).toEqual(['accepted', 'filled']);

  // Another plugin's prompt is not the person's Enter.
  await $.prompt.submit({ text: 'from a plugin', wait: false, origin: { kind: 'plugin', name: 'other' } });
  expect(w.acks).toEqual(['accepted', 'filled']);

  // The person's Enter, as the engine raises it.
  await $.prompt.submit({ text: 'Draft prompt, edited', wait: false, origin: { kind: 'composer' } });
  expect(w.submitted.at(-1)).toEqual({ text: 'Draft prompt, edited', origin: 'composer' });
  expect(w.acks).toEqual(['accepted', 'filled', 'sent']);

  // Only the first prompt after the fill counts.
  await $.prompt.submit({ text: 'Something else', wait: false, origin: { kind: 'sdk' } });
  expect(w.acks).toEqual(['accepted', 'filled', 'sent']);
});

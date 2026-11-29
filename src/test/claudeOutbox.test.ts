import * as assert from 'assert';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  ackFile,
  clearSend,
  outboxDir,
  readAck,
  requestFile,
  SendAck,
  waitForSend,
  writeRequest
} from '../claudeOutbox';

const SESSION = '3f1d6481-57ae-4274-956b-9767bef38565';

function ack(id: string, status: SendAck['status'], extra: Partial<SendAck> = {}): SendAck {
  return { v: 1, id, status, at: '2026-11-28T12:00:00.000Z', ...extra };
}

/** A clock that only moves when the waiter sleeps, and a script of answers by poll number. */
function scripted(answers: (SendAck | undefined)[]) {
  let time = 0;
  let polls = 0;
  return {
    read: async () => answers[Math.min(polls++, answers.length - 1)],
    sleep: async (ms: number) => {
      time += ms;
    },
    now: () => time,
    polls: () => polls
  };
}

describe('claudeOutbox', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sfn-outbox-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('lives in the Claude config dir', () => {
    assert.strictEqual(outboxDir('/home/u/.claude'), path.join('/home/u/.claude', 'threadpad', 'outbox'));
  });

  it('writes a request the mod can read, creating the folder', async () => {
    const out = path.join(dir, 'a', 'b');
    const request = await writeRequest(out, SESSION, 'Hello\n\nworld', 'submit', new Date('2026-11-28T12:00:00Z'));
    const read = JSON.parse(await fs.readFile(requestFile(out, SESSION), 'utf8'));
    assert.deepStrictEqual(read, request);
    assert.strictEqual(read.v, 1);
    assert.strictEqual(read.mode, 'submit');
    assert.strictEqual(read.text, 'Hello\n\nworld');
    assert.strictEqual(read.created, '2026-11-28T12:00:00.000Z');
    assert.deepStrictEqual(await fs.readdir(out), [`${SESSION}.request.json`]); // no temp file left
  });

  it('refuses session ids that could leave the folder', async () => {
    await assert.rejects(writeRequest(dir, '../x', 'hi', 'submit'));
  });

  it('reads acks, ignoring missing, half written and unknown ones', async () => {
    assert.strictEqual(await readAck(dir, SESSION), undefined);
    await fs.writeFile(ackFile(dir, SESSION), '{"v":1,"id":"r1","sta');
    assert.strictEqual(await readAck(dir, SESSION), undefined);
    await fs.writeFile(ackFile(dir, SESSION), JSON.stringify({ v: 2, id: 'r1', status: 'sent' }));
    assert.strictEqual(await readAck(dir, SESSION), undefined);
    await fs.writeFile(ackFile(dir, SESSION), JSON.stringify({ v: 1, id: 'r1', status: 'weird' }));
    assert.strictEqual(await readAck(dir, SESSION), undefined);
    await fs.writeFile(ackFile(dir, SESSION), JSON.stringify(ack('r1', 'failed', { reason: 'busy' })));
    assert.deepStrictEqual(await readAck(dir, SESSION), ack('r1', 'failed', { reason: 'busy' }));
  });

  it('clears its own request and ack, but not a newer request', async () => {
    const first = await writeRequest(dir, SESSION, 'one', 'submit');
    await fs.writeFile(ackFile(dir, SESSION), JSON.stringify(ack(first.id, 'sent')));
    await clearSend(dir, SESSION, first.id);
    assert.deepStrictEqual(await fs.readdir(dir), []);

    const older = await writeRequest(dir, SESSION, 'two', 'submit');
    const newer = await writeRequest(dir, SESSION, 'three', 'submit');
    await fs.writeFile(ackFile(dir, SESSION), JSON.stringify(ack(newer.id, 'accepted')));
    await clearSend(dir, SESSION, older.id);
    assert.deepStrictEqual((await fs.readdir(dir)).sort(), [`${SESSION}.ack.json`, `${SESSION}.request.json`]);
  });

  describe('waitForSend', () => {
    const options = { pickupMs: 4000, sentMs: 60000, pollMs: 500 };

    it('reports sent, with every status on the way', async () => {
      const s = scripted([undefined, ack('r', 'accepted'), ack('r', 'accepted'), ack('r', 'sent')]);
      const seen: string[] = [];
      const outcome = await waitForSend(s.read, 'r', { ...options, ...s, onStatus: (a) => seen.push(a.status) });
      assert.deepStrictEqual(outcome, { kind: 'sent', at: '2026-11-28T12:00:00.000Z' });
      assert.deepStrictEqual(seen, ['accepted', 'sent']);
    });

    it('ignores answers to an older request', async () => {
      const s = scripted([ack('old', 'sent'), ack('old', 'sent'), ack('r', 'failed', { reason: 'no' })]);
      assert.deepStrictEqual(await waitForSend(s.read, 'r', { ...options, ...s }), { kind: 'failed', reason: 'no' });
    });

    it('gives up when nothing takes the request', async () => {
      const s = scripted([undefined]);
      assert.deepStrictEqual(await waitForSend(s.read, 'r', { ...options, ...s }), { kind: 'unanswered' });
      assert.strictEqual(s.polls(), 9); // 0, 500, ..., 4000 ms
    });

    it('waits longer once the request was taken, then expires', async () => {
      const s = scripted([undefined, ack('r', 'filled')]);
      const outcome = await waitForSend(s.read, 'r', { ...options, ...s });
      assert.deepStrictEqual(outcome, { kind: 'expired' });
      assert.ok(s.now() >= 60000);
    });

    it('stops when cancelled', async () => {
      const signal = { aborted: false };
      const s = scripted([ack('r', 'accepted')]);
      const sleep = async (ms: number) => {
        await s.sleep(ms);
        signal.aborted = true;
      };
      assert.deepStrictEqual(await waitForSend(s.read, 'r', { ...options, ...s, sleep, signal }), {
        kind: 'cancelled'
      });
    });
  });
});

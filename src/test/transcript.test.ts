import * as assert from 'assert';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  linkPrompts,
  normalizePrompt,
  Prompt,
  PromptIndex,
  promptOfRecord,
  promptScore,
  readTurn,
  replyOfRecords,
  SentPage,
  turnMarkdown
} from '../transcriptPrompts';

/** A user record as Claude Code writes it for a prompt typed in the VS Code extension. */
function human(uuid: string, text: string, timestamp = '2026-11-28T10:00:00.000Z'): Record<string, unknown> {
  return {
    parentUuid: null,
    isSidechain: false,
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    uuid,
    timestamp,
    origin: { kind: 'human' },
    promptSource: 'sdk',
    sessionId: 's1'
  };
}

function prompt(uuid: string, text: string, timestamp = '2026-11-28T10:00:00.000Z'): Prompt {
  return { uuid, text, timestamp };
}

describe('transcript prompts', () => {
  it('compares text without paste tags and extra whitespace', () => {
    assert.strictEqual(
      normalizePrompt('Look:\n\n<pasted_content id="e804">\n> quoted\n</pasted_content id="e804">\n'),
      'Look: > quoted'
    );
    assert.strictEqual(normalizePrompt('<pasted_content>a</pasted_content>  b'), 'a b');
  });

  it('reads only the prompts the person sent', () => {
    assert.deepStrictEqual(promptOfRecord(human('u1', 'Hello there')), {
      uuid: 'u1',
      text: 'Hello there',
      timestamp: '2026-11-28T10:00:00.000Z'
    });
    const toolResult = { ...human('u2', ''), message: { content: [{ type: 'tool_result', content: 'ok' }] } };
    assert.strictEqual(promptOfRecord(toolResult), undefined);
    assert.strictEqual(promptOfRecord({ ...human('u3', 'x'), isMeta: true }), undefined);
    assert.strictEqual(promptOfRecord({ ...human('u4', 'x'), isSidechain: true }), undefined);
    assert.strictEqual(promptOfRecord({ ...human('u5', 'x'), origin: { kind: 'task-notification' } }), undefined);
    assert.strictEqual(promptOfRecord({ ...human('u6', 'x'), type: 'assistant' }), undefined);
    assert.strictEqual(promptOfRecord(human('u7', '   ')), undefined);
    const sent = {
      type: 'user',
      origin: { kind: 'plugin', name: 'threadpad', asUser: true },
      message: { role: 'user', content: 'The draft text, sent with Send' },
      uuid: 'u9',
      timestamp: '2026-11-28T10:00:00.000Z'
    };
    assert.strictEqual(promptOfRecord(sent)?.text, 'The draft text, sent with Send', "Send's prompts are the person's");
    const other = { ...sent, origin: { kind: 'plugin', name: 'other-mod', asUser: true } };
    assert.strictEqual(promptOfRecord(other), undefined, "another plugin's prompt is not");
    const notAsUser = { ...sent, origin: { kind: 'plugin', name: 'threadpad' } };
    assert.strictEqual(promptOfRecord(notAsUser), undefined);
    const plain = { type: 'user', uuid: 'u8', message: { content: 'typed as a string' } };
    assert.strictEqual(promptOfRecord(plain)?.text, 'typed as a string', 'records before origin stamps count');
  });

  it('scores equal, contained and edited texts, and not short pages inside long prompts', () => {
    assert.strictEqual(promptScore('Fix  the\nparser', 'Fix the parser'), 3);
    assert.strictEqual(promptScore('Fix the parser', '<pasted_content>Fix the parser</pasted_content>'), 3);
    const page = 'Refactor the session index so it reads transcripts incrementally';
    assert.strictEqual(promptScore(page, `${page}. Also add tests.`), 2);
    assert.strictEqual(promptScore(page, page.replace('incrementally', 'in pieces')), 1);
    assert.strictEqual(promptScore('ok', 'ok, now rebase the branch on main and push it'), 0);
    assert.strictEqual(promptScore('Rebase', 'Rebase it'), 2);
    assert.strictEqual(promptScore('', 'anything'), 0);
  });

  it('links each sent page to its own prompt, keeping links already made', () => {
    const prompts = [
      prompt('m1', 'First prompt', '2026-11-28T10:00:05.000Z'),
      prompt('m2', 'Continue', '2026-11-28T10:05:00.000Z'),
      prompt('m3', 'Continue', '2026-11-28T10:20:00.000Z'),
      prompt('m4', 'Something unrelated to every page', '2026-11-28T10:30:00.000Z')
    ];
    const pages: SentPage[] = [
      { id: 'p1', body: 'First prompt', sentAt: '2026-11-28T10:00:10.000Z' },
      { id: 'p3', body: 'Continue', sentAt: '2026-11-28T10:19:00.000Z' },
      { id: 'p2', body: 'Continue', sentAt: '2026-11-28T10:04:00.000Z' },
      { id: 'p4', body: 'Never sent as written', sentAt: '2026-11-28T10:31:00.000Z' }
    ];
    const links = linkPrompts(pages, prompts);
    assert.deepStrictEqual(Object.fromEntries(links), { p1: 'm1', p2: 'm2', p3: 'm3' });

    const kept = linkPrompts([{ ...pages[0], linked: 'm4' }, pages[1]], prompts);
    assert.strictEqual(kept.has('p1'), false, 'a link to a prompt that exists is kept');
    assert.strictEqual(kept.get('p3'), 'm3');
    const stale = linkPrompts([{ ...pages[0], linked: 'gone' }], prompts);
    assert.strictEqual(stale.get('p1'), 'm1', 'a link to a prompt that is gone is made again');
  });

  describe('PromptIndex', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-prompts-'));
    });
    afterEach(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    it('reads appended prompts and skips other records and a partial last line', async () => {
      const file = path.join(dir, 's1.jsonl');
      const lines = [
        JSON.stringify({ type: 'ai-title', aiTitle: 'Title', sessionId: 's1' }),
        JSON.stringify(human('u1', 'one')),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a1',
          message: { content: [{ type: 'text', text: '"type":"user"' }] }
        })
      ];
      await fs.writeFile(file, `${lines.join('\n')}\n${JSON.stringify(human('u2', 'two')).slice(0, 20)}`);
      const index = new PromptIndex();
      assert.deepStrictEqual(
        (await index.prompts(file)).map((p) => p.uuid),
        ['u1']
      );
      await fs.writeFile(file, `${lines.join('\n')}\n${JSON.stringify(human('u2', 'two'))}\n`);
      assert.deepStrictEqual(
        (await index.prompts(file)).map((p) => p.text),
        ['one', 'two']
      );
    });
  });
});

/** An assistant record: Claude Code writes one content block per record. */
function assistant(block: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'assistant', uuid: `a-${Math.random()}`, message: { id: 'msg_1', content: [block] }, ...extra };
}

describe('turns', () => {
  it('keeps the reply text in order and groups tool calls by run, without thinking or subagents', () => {
    const reply = replyOfRecords([
      assistant({ type: 'thinking', thinking: 'hmm' }),
      assistant({ type: 'text', text: 'I will look.' }),
      assistant({ type: 'tool_use', name: 'Bash', input: {} }),
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
      assistant({ type: 'tool_use', name: 'Read', input: {} }),
      assistant({ type: 'tool_use', name: 'Bash', input: {} }),
      assistant({ type: 'text', text: 'Subagent words' }, { isSidechain: true }),
      assistant({ type: 'text', text: '  Done.  ' })
    ]);
    assert.deepStrictEqual(reply, [
      { kind: 'text', text: 'I will look.' },
      { kind: 'tools', names: ['Bash', 'Read', 'Bash'] },
      { kind: 'text', text: 'Done.' }
    ]);
  });

  it('renders the turn as markdown, without paste tags', () => {
    const markdown = turnMarkdown(
      {
        prompt: prompt('u1', 'See:\n<pasted_content id="x">\nquoted\n</pasted_content id="x">'),
        reply: [
          { kind: 'text', text: 'Looking.' },
          { kind: 'tools', names: ['Bash', 'Read', 'Bash'] },
          { kind: 'text', text: 'Fixed.' }
        ]
      },
      'Turn 2: See',
      'A conversation'
    );
    assert.strictEqual(
      markdown,
      [
        '# Turn 2: See',
        '',
        '_A conversation_',
        '',
        '## You',
        '',
        'See:',
        '',
        'quoted',
        '',
        '## Claude',
        '',
        'Looking.',
        '',
        '_Used Bash ×2, Read_',
        '',
        'Fixed.',
        ''
      ].join('\n')
    );
    assert.ok(
      turnMarkdown({ prompt: prompt('u1', 'Hi'), reply: [] }, 'T', 'd').includes('No reply in the transcript yet')
    );
  });

  it('reads a turn from its prompt up to the next prompt', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-turns-'));
    try {
      const file = path.join(dir, 's1.jsonl');
      const lines = [
        assistant({ type: 'text', text: 'Before the prompt' }),
        human('u1', 'First'),
        assistant({ type: 'text', text: 'Reply one' }),
        human('u2', 'Second'),
        assistant({ type: 'text', text: 'Reply two' })
      ].map((r) => JSON.stringify(r));
      await fs.writeFile(file, `${lines.join('\n')}\n`);
      const prompts = await new PromptIndex().prompts(file);
      const first = await readTurn(file, prompts[0], prompts[1].offset);
      assert.deepStrictEqual(first.reply, [{ kind: 'text', text: 'Reply one' }]);
      const last = await readTurn(file, prompts[1]);
      assert.deepStrictEqual(last.reply, [{ kind: 'text', text: 'Reply two' }]);
      assert.strictEqual(last.prompt.text, 'Second');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

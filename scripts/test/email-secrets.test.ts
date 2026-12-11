import { describe, expect, it } from 'vitest';
import { setEmailSecrets, type Questions } from '../lib/email-secrets.ts';

function fake(answers: string[]) {
  const calls: Array<{ args: string[]; input: string | undefined }> = [];
  const logs: string[] = [];
  const io: Questions = {
    ask: async () => answers.shift() ?? '',
    gh: async (args, input) => {
      calls.push({ args, input });
    },
    log: (line) => logs.push(line),
  };
  return { io, calls, logs };
}

describe('setEmailSecrets', () => {
  it('stores the values in dev and prod-jobs through stdin, printing none', async () => {
    const { io, calls, logs } = fake([' sender@gmail.com ', 'abcd efgh ijkl mnop', 'me@example.com']);
    await setEmailSecrets(io);
    for (const env of ['dev', 'prod-jobs']) {
      const of = calls.filter((call) => call.args.includes(env));
      expect(of.map((call) => [call.args[0], call.args[2], call.input])).toEqual([
        ['secret', 'SMTP_USER', 'sender@gmail.com'],
        ['secret', 'SMTP_APP_PASSWORD', 'abcdefghijklmnop'],
        ['secret', 'ADMIN_EMAIL', 'me@example.com'],
        ['variable', 'ADMIN_URL', undefined],
      ]);
    }
    const everything = [...calls.flatMap((call) => call.args), ...logs].join(' ');
    expect(everything).not.toContain('abcdefghijklmnop');
    expect(everything).not.toContain('me@example.com');
  });

  it('asks again after a wrong answer', async () => {
    const { io, calls, logs } = fake(['nope', 's@gmail.com', 'short', 'abcdefghijklmnop', 'a@b.com, c@d.com', 'me@example.com']);
    await setEmailSecrets(io);
    expect(calls).toHaveLength(8);
    expect(logs).toContain('It has to be 16 letters.');
  });

  it('saves nothing after three wrong answers', async () => {
    const { io, calls } = fake([]);
    await expect(setEmailSecrets(io)).rejects.toThrow('nothing was saved');
    expect(calls).toEqual([]);
  });
});

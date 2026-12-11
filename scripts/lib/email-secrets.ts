/**
 * The settings of the email notices (block 8), asked on Pol's PC and stored in
 * the GitHub environments publish.yml runs in. Values go to `gh` through
 * stdin and are never printed.
 */
export const ADMIN_URLS = {
  dev: 'https://coffee-db-admin-dev.remembrew.workers.dev',
  'prod-jobs': 'https://coffee-db-admin-prod.remembrew.workers.dev',
} as const;

const REPO = 'PolRecasensSarra/coffee-db';
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export interface Questions {
  /** Reads one value without showing it. */
  ask(question: string): Promise<string>;
  gh(args: string[], input?: string): Promise<void>;
  log(line: string): void;
}

async function askUntil(io: Questions, question: string, read: (raw: string) => string | null, wrong: string): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const value = read(await io.ask(question));
    if (value !== null) return value;
    io.log(wrong);
  }
  throw new Error('Three wrong answers: nothing was saved.');
}

const email = (raw: string) => (EMAIL.test(raw.trim()) ? raw.trim() : null);
/** Google shows the 16 letters in four groups: the spaces are not part of it. */
const appPassword = (raw: string) => {
  const joined = raw.replace(/\s/g, '');
  return /^[a-zA-Z]{16}$/.test(joined) ? joined : null;
};

export async function setEmailSecrets(io: Questions): Promise<void> {
  const secrets = {
    SMTP_USER: await askUntil(io, 'Gmail address of the project (the sender): ', email, 'That is not an email address.'),
    SMTP_APP_PASSWORD: await askUntil(io, 'App password of that account (16 letters): ', appPassword, 'It has to be 16 letters.'),
    ADMIN_EMAIL: await askUntil(io, 'Your email, where the admin notices arrive: ', email, 'That is not an email address.'),
  };
  for (const [env, adminUrl] of Object.entries(ADMIN_URLS)) {
    for (const [name, value] of Object.entries(secrets)) await io.gh(['secret', 'set', name, '--env', env, '--repo', REPO], value);
    await io.gh(['variable', 'set', 'ADMIN_URL', '--env', env, '--repo', REPO, '--body', adminUrl]);
  }
  io.log(`Done: saved in the GitHub environments ${Object.keys(ADMIN_URLS).join(' and ')}.`);
}

/**
 * The private repositories (coffee-db-assets): one branch per environment.
 * The checkout step of the job gives the deploy key; these only run git.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const AUTHOR = ['-c', 'user.name=remembrew-bot', '-c', 'user.email=bot@remembrew.invalid'];

function git(dir: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** `ls-remote --exit-code` answers 2 when the branch is not there; anything else is an error. */
function remoteHas(dir: string, branch: string): boolean {
  const { status } = spawnSync('git', ['-C', dir, 'ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${branch}`], { stdio: 'ignore' });
  if (status === 0) return true;
  if (status === 2) return false;
  throw new Error('Could not read the remote repository');
}

export type Checkout = 'checkedOut' | 'created' | 'absent';

/**
 * Leaves `dir` on the latest commit of the environment's branch. A branch that
 * does not exist yet is made empty when `create`; otherwise nothing was ever
 * published there.
 */
export function checkoutBranch(dir: string, branch: 'dev' | 'prod', create: boolean, history = false): Checkout {
  if (remoteHas(dir, branch)) {
    git(dir, ['fetch', ...(history ? [] : ['--depth', '1']), 'origin', branch]);
    git(dir, ['checkout', '-B', branch, 'FETCH_HEAD']);
    return 'checkedOut';
  }
  if (!create) return 'absent';
  git(dir, ['checkout', '--orphan', branch]);
  git(dir, ['rm', '-rf', '--quiet', '--ignore-unmatch', '.']);
  writeFileSync(join(dir, 'README.md'), `# Published files of ${branch}\n`);
  git(dir, ['add', '-A']);
  git(dir, [...AUTHOR, 'commit', '--quiet', '-m', `start ${branch}`]);
  git(dir, ['push', '--quiet', 'origin', branch]);
  return 'created';
}

/** Commits and pushes everything; false when there is nothing new. */
export function commitAll(dir: string, message: string): boolean {
  git(dir, ['add', '-A']);
  const { status } = spawnSync('git', ['-C', dir, 'diff', '--cached', '--quiet'], { stdio: 'ignore' });
  if (status === 0) return false;
  git(dir, [...AUTHOR, 'commit', '--quiet', '-m', message]);
  git(dir, ['push', '--quiet', 'origin', 'HEAD']);
  return true;
}

export const headOf = (dir: string) => git(dir, ['rev-parse', 'HEAD']);

/** False when `commit` is no longer part of the branch: its history was rewritten. */
export function isAncestor(dir: string, commit: string): boolean {
  return spawnSync('git', ['-C', dir, 'merge-base', '--is-ancestor', commit, 'HEAD'], { stdio: 'ignore' }).status === 0;
}

/** Forgets the deploy key the checkout left in the repository's config. */
export function dropCredentials(dir: string): void {
  spawnSync('git', ['-C', dir, 'config', '--unset-all', 'core.sshCommand'], { stdio: 'ignore' });
}

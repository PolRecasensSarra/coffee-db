import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { environment, job, mode, need } from '../lib/args.ts';
import { copyContent } from '../lib/content.ts';
import { listFiles, prune, writeFile } from '../lib/files.ts';
import { checkoutBranch, commitAll, dropCredentials } from '../lib/git.ts';
import { folder } from './fake.ts';

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A "remote" with a main branch, and a clone of it, like the Action's checkout. */
function repos() {
  const remote = folder();
  git(remote, 'init', '--bare', '--quiet', '-b', 'main');
  const seed = folder();
  git(seed, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), 'x\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '--quiet', '-m', 'init');
  git(seed, 'push', '--quiet', remote, 'main');
  const clone = () => {
    const dir = folder();
    git(dir, 'clone', '--quiet', remote, '.');
    return dir;
  };
  return { remote, clone };
}

describe('private repository', () => {
  it('creates the environment branch empty, then pushes to it', () => {
    const { remote, clone } = repos();
    const first = clone();
    expect(checkoutBranch(first, 'dev', false)).toBe('absent');
    expect(checkoutBranch(first, 'dev', true)).toBe('created');
    expect(listFiles(first).filter((f) => !f.startsWith('.git/'))).toEqual(['README.md']);
    writeFile(join(first, 'data', 'version.json'), '{}');
    expect(commitAll(first, 'publish v1')).toBe(true);
    expect(commitAll(first, 'publish v1')).toBe(false);
    expect(git(remote, 'log', '--format=%an %s', '-1', 'dev')).toBe('remembrew-bot publish v1');

    const second = clone();
    expect(checkoutBranch(second, 'dev', false)).toBe('checkedOut');
    expect(existsSync(join(second, 'data', 'version.json'))).toBe(true);
  });

  it('does not mistake an unreachable repository for a missing branch', () => {
    const { clone } = repos();
    const dir = clone();
    git(dir, 'remote', 'set-url', 'origin', join(dir, 'nowhere'));
    expect(() => checkoutBranch(dir, 'prod', false)).toThrow('remote');
  });

  it('forgets the key of the checkout', () => {
    const dir = repos().clone();
    git(dir, 'config', 'core.sshCommand', 'ssh -i key');
    dropCredentials(dir);
    expect(() => git(dir, 'config', 'core.sshCommand')).toThrow();
  });
});

describe('copyContent', () => {
  it('copies data and img only, replacing the old ones and keeping ping.json', () => {
    const assets = folder();
    const publicDir = folder();
    writeFile(join(assets, 'data', 'version.json'), '{}');
    writeFile(join(assets, 'private', 'state.json'), 'secret');
    writeFile(join(publicDir, 'data', 'ping.json'), 'ping');
    writeFile(join(publicDir, 'data', 'coffees-1.json.gz'), 'old');
    writeFile(join(publicDir, 'data', 'patches', 'a.gz'), 'old');
    writeFile(join(publicDir, 'img', 'a', 'front.webp'), 'old');
    copyContent(assets, publicDir);
    expect(listFiles(publicDir)).toEqual(['data/ping.json', 'data/version.json']);
    expect(readFileSync(join(publicDir, 'data', 'ping.json'), 'utf8')).toBe('ping');
  });

  it('works when nothing was ever published', () => {
    const publicDir = folder();
    mkdirSync(join(publicDir, 'other'));
    copyContent(folder(), publicDir);
    expect(listFiles(publicDir)).toEqual([]);
  });
});

describe('files and arguments', () => {
  it('prunes files and the folders left empty', () => {
    const dir = folder();
    writeFile(join(dir, 'a', 'b', 'c.txt'), '1');
    writeFile(join(dir, 'keep.txt'), '1');
    prune(dir, new Set(['keep.txt']));
    expect(existsSync(join(dir, 'a'))).toBe(false);
    expect(listFiles(join(dir, 'missing'))).toEqual([]);
  });

  it('checks the command line', () => {
    expect(environment('dev')).toBe('dev');
    expect(mode('')).toBe('publish');
    expect(job('daily')).toBe('daily');
    expect(() => environment('local')).toThrow('--env');
    expect(() => need(undefined, '--dir')).toThrow('Missing --dir');
  });
});

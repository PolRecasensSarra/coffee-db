import { readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';

interface D1 { binding: string; database_name: string; migrations_dir: string }
interface Section { vars: Record<string, string>; d1_databases: D1[]; triggers?: { crons: string[] } }
const config = parse(readFileSync(`${import.meta.dirname}/../wrangler.jsonc`, 'utf8')) as Section & {
  name: string;
  env: Record<'dev' | 'prod', Section>;
};

describe('apps/api wrangler.jsonc', () => {
  it('is the coffee-db-api Worker', () => {
    expect(config.name).toBe('coffee-db-api');
  });

  it('runs locally as ENV=local without a cron', () => {
    expect(config.vars.ENV).toBe('local');
    expect(config.triggers).toBeUndefined();
  });

  it.each(['dev', 'prod'] as const)('%s binds DB and LIBRARY to its own EU databases', (name) => {
    const section = config.env[name];
    expect(section.vars.ENV).toBe(name);
    expect(section.d1_databases.map((d) => [d.binding, d.database_name, d.migrations_dir])).toEqual([
      ['DB', `coffee-db-${name}`, '../../migrations/catalog'],
      ['LIBRARY', `library-${name}`, '../../migrations/library'],
    ]);
  });

  it.each(['dev', 'prod'] as const)('%s has the 10-minute cron and only internal-ping as OIDC caller', (name) => {
    const section = config.env[name];
    expect(section.triggers?.crons).toEqual(['*/10 * * * *']);
    expect(section.vars.GITHUB_OIDC_WORKFLOWS).toBe('internal-ping.yml');
    expect(section.vars.GITHUB_REPOSITORY).toBe('PolRecasensSarra/coffee-db');
    expect(section.vars.FIREBASE_PROJECT_ID).toBe(`remembrew-${name}`);
  });

  it('never puts a secret in the config', () => {
    for (const section of [config, config.env.dev, config.env.prod]) {
      expect(Object.keys(section.vars)).not.toContain('GITHUB_APP_PRIVATE_KEY');
    }
  });
});

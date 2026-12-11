import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = (name: string) => readFileSync(`${import.meta.dirname}/../../../.github/workflows/${name}`, 'utf8').replaceAll('\r\n', '\n');

describe('daily.yml and lockdown.yml (block 7)', () => {
  it('backs up with the full history, in prod without a reviewer', () => {
    const text = workflow('daily.yml');
    expect(text).toContain('fetch-depth: 0');
    expect(text).toContain("inputs.environment == 'prod' && 'prod-jobs' || 'dev'");
    expect(text.indexOf('scripts/backup-commit.ts')).toBeGreaterThan(text.indexOf('scripts/backup.ts '));
  });

  it('asks for the approval of prod to switch lockdown', () => {
    expect(workflow('lockdown.yml')).toContain('environment: ${{ inputs.environment }}\n');
  });
});

describe('workflows that deploy the content Worker (block 7)', () => {
  it.each([
    ['publish.yml', 'content-${{ inputs.environment }}'],
    ['deploy-dev.yml', 'content-dev'],
    ['deploy-prod.yml', 'content-prod'],
  ])('%s copies the published files before deploying and shares the group', (name, group) => {
    const text = workflow(name);
    expect(text).toContain(`group: ${group}\n`);
    expect(text).toContain('repository: PolRecasensSarra/coffee-db-assets');
    const copy = text.indexOf('node scripts/copy-content.ts --assets assets');
    const deploy = text.indexOf('wrangler deploy', copy);
    expect(copy).toBeGreaterThan(0);
    expect(deploy).toBeGreaterThan(copy);
  });

  it('publish.yml tells the API only after the deploy, and runs prod without a reviewer', () => {
    const text = workflow('publish.yml');
    expect(text.indexOf('scripts/publish-complete.ts')).toBeGreaterThan(text.indexOf('wrangler deploy'));
    expect(text).toContain("inputs.environment == 'prod' && 'prod-jobs' || 'dev'");
    expect(text).not.toContain('pull_request');
  });
});

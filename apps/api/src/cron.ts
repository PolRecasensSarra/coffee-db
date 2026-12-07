import { dispatchWorkflow, type Fetcher } from './github-app.ts';
import type { Env } from './app.ts';

export interface CronDeps {
  fetcher?: Fetcher;
}

export type CronOutcome = 'idle' | 'dispatched' | 'misconfigured' | 'failed';

/**
 * The `scheduled` handler (every 10 minutes). Block 7 fills in the real
 * jobs; in block 2 it only starts `CRON_DISPATCH_WORKFLOW` when that is set,
 * to prove the GitHub App works. It never throws: a cron failure must not
 * affect the API (Part 0-A) and is only logged, without secrets.
 */
export async function runCron(env: Env, deps: CronDeps = {}): Promise<CronOutcome> {
  const workflow = env.CRON_DISPATCH_WORKFLOW?.trim();
  if (workflow === undefined || workflow === '') return 'idle';
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_INSTALLATION_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    console.error('cron: GitHub App not configured');
    return 'misconfigured';
  }
  try {
    await dispatchWorkflow({
      appId: env.GITHUB_APP_ID,
      installationId: env.GITHUB_APP_INSTALLATION_ID,
      privateKey: env.GITHUB_APP_PRIVATE_KEY,
      repository: env.GITHUB_REPOSITORY,
      workflow,
      inputs: { environment: env.ENV },
      ...(deps.fetcher === undefined ? {} : { fetcher: deps.fetcher }),
    });
    console.log(`cron: dispatched ${workflow}`);
    return 'dispatched';
  } catch (error) {
    console.error(`cron: dispatch failed: ${error instanceof Error ? error.message : 'unknown'}`);
    return 'failed';
  }
}

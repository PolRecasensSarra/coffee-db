/**
 * Environments (plan: "Entornos"). Only `local` skips App Check and Access,
 * and only when the value is exactly `local`: a missing or misspelled ENV is
 * treated as a deployed environment and everything is checked.
 */
export type RuntimeEnv = 'local' | 'dev' | 'prod';

export function isLocal(env: string | undefined): boolean {
  return env === 'local';
}

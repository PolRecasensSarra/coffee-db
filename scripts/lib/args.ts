/** Command-line values of the workflow scripts, checked before anything runs. */
export function need(value: string | undefined, name: string): string {
  if (value === undefined || value === '') throw new Error(`Missing ${name}`);
  return value;
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], name: string): T {
  if (!allowed.includes(value as T)) throw new Error(`${name} must be one of: ${allowed.join(', ')}`);
  return value as T;
}

export const environment = (value: string | undefined) => oneOf(value, ['dev', 'prod'] as const, '--env');
export const mode = (value: string | undefined) => oneOf(value || 'publish', ['publish', 'rebuild'] as const, '--mode');
export const job = (value: string | undefined) => oneOf(value, ['publish', 'rebuild', 'daily'] as const, '--job');

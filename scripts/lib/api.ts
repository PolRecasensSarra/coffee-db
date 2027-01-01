/**
 * The client of `/v1/internal/*` for the workflows. It signs in with the
 * job's GitHub OIDC token (audience `coffee-db-api-<env>`). Logs are public:
 * only paths, counts and HTTP codes are ever printed, never an answer.
 */

export interface Cursor {
  coffees: string;
  roasters: string;
}

export interface ApiState {
  catalogVersion: number;
  publishCursor: Cursor;
  lastChangeAt: number | null;
  lastPublishAt: number | null;
  /** Deleted for good, with all their coffees, since `lastPublishAt`. */
  deletedRoasters: string[];
  /** Deleted forever, one by one, since then. */
  deletedCoffees: string[];
  /** Tags of the backups the last daily run left stored. */
  backups: string[];
  schemaVersion: number | null;
}

export interface Page {
  items: Array<Record<string, unknown>>;
  cursor: string;
  more: boolean;
}

export interface PendingPhoto {
  id: string;
  side: 'front' | 'back';
  /** Base64. */
  webp: string;
}

export interface Api {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
}

export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';
  readonly status: number;

  constructor(path: string, status: number) {
    super(`${path.split('?')[0]} answered ${status === 0 ? 'nothing (network)' : `HTTP ${status}`}`);
    this.status = status;
  }
}

export interface ApiOptions {
  baseUrl: string;
  env: 'dev' | 'prod';
  /** `ACTIONS_ID_TOKEN_REQUEST_URL` and `…_TOKEN`, given by `id-token: write`. */
  tokenUrl: string;
  tokenSecret: string;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

/** A token lives a few minutes: a new one well before it runs out. */
const TOKEN_AGE = 4 * 60_000;

export function createApi(options: ApiOptions): Api {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? console.log;
  let token: { value: string; at: number } | undefined;

  async function oidcToken(): Promise<string> {
    if (token !== undefined && now() - token.at < TOKEN_AGE) return token.value;
    const response = await fetcher(`${options.tokenUrl}&audience=coffee-db-api-${options.env}`, {
      headers: { Authorization: `Bearer ${options.tokenSecret}` },
    });
    if (!response.ok) throw new ApiRequestError('The OIDC token request', response.status);
    const { value } = (await response.json()) as { value: string };
    // Never in a log, even by accident.
    log(`::add-mask::${value}`);
    token = { value, at: now() };
    return value;
  }

  async function once(method: string, path: string, body: unknown): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await oidcToken()}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await fetcher(`${options.baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch {
      return new Response(null, { status: 599 });
    }
  }

  /** One more try after a pause on a network or server failure; never on 4xx. Every route is repeatable. */
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response = await once(method, path, body);
    if (response.status >= 500) {
      await sleep(5000);
      response = await once(method, path, body);
    }
    if (!response.ok) throw new ApiRequestError(path, response.status === 599 ? 0 : response.status);
    return (await response.json()) as T;
  }

  return {
    get: <T>(path: string) => call<T>('GET', path),
    post: <T>(path: string, body: unknown) => call<T>('POST', path, body),
  };
}

/** The API of the environment, from the variables of the job. */
export function apiFromEnv(env: 'dev' | 'prod', variables: NodeJS.ProcessEnv = process.env): Api {
  const need = (name: string) => {
    const value = variables[name];
    if (value === undefined || value === '') throw new Error(`Missing ${name}`);
    return value;
  };
  return createApi({
    baseUrl: need('API_URL').replace(/\/$/, ''),
    env,
    tokenUrl: need('ACTIONS_ID_TOKEN_REQUEST_URL'),
    tokenSecret: need('ACTIONS_ID_TOKEN_REQUEST_TOKEN'),
  });
}

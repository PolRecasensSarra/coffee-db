/**
 * One typed function per admin route. One request per call (Principle 1):
 * no polling and no retries, except once with a fresh token when the API
 * says the token is no longer valid (nothing happened in that case).
 */
import type { RejectReason, CoffeeSubmissionInput } from '@coffee-db/core-ts';
import { AdminApiError } from './errors.ts';
import type {
  AuditRow,
  Changed,
  CoffeeDetail,
  CoffeePair,
  CoffeeFilters,
  CoffeeListItem,
  Health,
  ImportCheck,
  ImportItem,
  Imported,
  Merged,
  NotDuplicates,
  Page,
  PhotoSide,
  QueuePage,
  Report,
  PhotoPermission,
  RoasterDetail,
  RoasterListItem,
  Saved,
  Sent,
  AddedPerWeek,
  Stats,
  SuggestionDetail,
  User,
  UserListItem,
  Whoami,
} from './types.ts';

export interface AdminClientOptions {
  /** The current ID token; `force` asks Firebase for a new one. */
  getToken(force?: boolean): Promise<string>;
  fetch?: typeof fetch;
}

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  photo?: Blob;
  /** The version the panel read, sent as If-Match. */
  updatedAt?: number;
}

export interface PageQuery {
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface AuditFilter {
  coffee?: string | undefined;
  roaster?: string | undefined;
  admin?: string | undefined;
  action?: string | undefined;
  /** Created at or after, and before, in ms. */
  from?: number | undefined;
  to?: number | undefined;
}

export interface RoasterFields {
  name: string;
  countryCode?: string | null;
  website?: string | null;
  photoPermission?: PhotoPermission | null;
  photoPermissionAt?: number | null;
}

export interface MergeRequest {
  into: string;
  intoUpdatedAt: number;
  /** The coffee that stays, field by field; without it, it stays as it is. */
  coffee?: CoffeeSubmissionInput;
  /** Whose front photo stays when both have one: the one that stays (`into`, by default) or the one that goes. */
  frontPhoto?: 'into' | 'from';
}

const seg = encodeURIComponent;

export function createAdminClient(options: AdminClientOptions) {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function send(method: string, path: string, request: RequestOptions, token: string): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let body: Blob | string | undefined;
    if (request.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(request.json);
    } else if (request.photo !== undefined) {
      headers['Content-Type'] = 'image/webp';
      body = request.photo;
    }
    if (request.updatedAt !== undefined) headers['If-Match'] = String(request.updatedAt);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined && value !== '') query.set(key, String(value));
    }
    const search = query.size === 0 ? '' : `?${query.toString()}`;
    try {
      return await doFetch(`${path}${search}`, {
        method,
        headers,
        credentials: 'same-origin',
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      throw new AdminApiError(0, 'network');
    }
  }

  async function raw(method: string, path: string, request: RequestOptions = {}): Promise<Response> {
    let response = await send(method, path, request, await options.getToken());
    if (response.ok) return response;
    let error = await AdminApiError.from(response);
    if (error.status === 401 && error.code === 'unauthorized') {
      response = await send(method, path, request, await options.getToken(true));
      if (response.ok) return response;
      error = await AdminApiError.from(response);
    }
    throw error;
  }

  async function call<T>(method: string, path: string, request?: RequestOptions): Promise<T> {
    return (await (await raw(method, path, request)).json()) as T;
  }

  const coffee = (id: string) => `/v1/admin/coffees/${seg(id)}`;
  const change = (id: string, what: 'approve' | 'reject' | 'delete' | 'restore', updatedAt: number, json?: unknown) =>
    call<Changed>('POST', `${coffee(id)}/${what}`, { updatedAt, json });
  const page = (query: PageQuery) => ({ cursor: query.cursor, limit: query.limit });

  return {
    // Session
    whoami: () => call<Whoami>('GET', '/v1/admin/whoami'),
    startSession: (code: string) => call<{ ok: true }>('POST', '/v1/admin/session', { json: { code } }),
    endSession: () => call<{ ok: true }>('DELETE', '/v1/admin/session'),
    // Coffees
    queue: (query: PageQuery = {}) => call<QueuePage>('GET', '/v1/admin/queue', { query: page(query) }),
    searchCoffees: (query: PageQuery & CoffeeFilters) => {
      const { status, q, roaster, country, process, roast, author } = query;
      const flag = (value: boolean | undefined) => (value === undefined ? undefined : value ? '1' : '0');
      // One roaster's coffees (its page) stay A to Z.
      const sort = query.sort ?? (roaster === undefined ? undefined : 'az');
      return call<Page<CoffeeListItem>>('GET', '/v1/admin/coffees', {
        query: { status, q, roaster, sort, country, process, roast, photo: flag(query.photo), discontinued: flag(query.discontinued), decaf: flag(query.decaf), author, ...page(query) },
      });
    },
    getCoffee: (id: string) => call<CoffeeDetail>('GET', coffee(id)),
    createCoffee: (body: CoffeeSubmissionInput) => call<Saved>('POST', '/v1/admin/coffees', { json: body }),
    updateCoffee: (id: string, body: CoffeeSubmissionInput, updatedAt: number) =>
      call<Saved>('PUT', coffee(id), { json: body, updatedAt }),
    approve: (id: string, updatedAt: number) => change(id, 'approve', updatedAt),
    reject: (id: string, updatedAt: number, why?: { reason: RejectReason; note?: string }) => change(id, 'reject', updatedAt, why),
    remove: (id: string, updatedAt: number) => change(id, 'delete', updatedAt),
    restore: (id: string, updatedAt: number) => change(id, 'restore', updatedAt),
    approveBatch: (ids: string[]) => call<Changed>('POST', '/v1/admin/coffees/approve-batch', { json: { ids } }),
    batchEditCoffees: (ids: string[], change: { discontinued: boolean } | { roaster: string }) =>
      call<{ ids: string[]; updatedAt: number }>('POST', '/v1/admin/coffees/batch-edit', { json: { ids, ...change } }),
    deleteCoffees: (ids: string[]) => call<Changed>('POST', '/v1/admin/coffees/delete-batch', { json: { ids } }),
    restoreCoffees: (ids: string[]) => call<Changed>('POST', '/v1/admin/coffees/restore-batch', { json: { ids } }),
    /** A deleted one, for good. */
    eraseCoffee: (id: string, updatedAt: number) => call<{ id: string; erased: true }>('POST', `${coffee(id)}/erase`, { updatedAt }),
    mergeCoffee: (id: string, updatedAt: number, merge: MergeRequest) =>
      call<Merged>('POST', `${coffee(id)}/merge`, { json: merge, updatedAt }),
    getPhoto: async (id: string, side: PhotoSide) => (await raw('GET', `${coffee(id)}/photos/${side}`)).blob(),
    putPhoto: (id: string, side: PhotoSide, photo: Blob, updatedAt: number) =>
      call<{ id: string; side: PhotoSide; updatedAt: number }>('PUT', `${coffee(id)}/photos/${side}`, { photo, updatedAt }),
    deletePhoto: (id: string, side: PhotoSide, updatedAt: number) =>
      call<{ id: string; side: PhotoSide; updatedAt: number }>('DELETE', `${coffee(id)}/photos/${side}`, { updatedAt }),
    // Proposed changes
    getSuggestion: (id: string) => call<SuggestionDetail>('GET', `/v1/admin/suggestions/${seg(id)}`),
    /** `updatedAt` is the coffee's. */
    applySuggestion: (id: string, fields: string[], updatedAt: number) =>
      call<{ id: string; coffeeId: string; updatedAt: number }>('POST', `/v1/admin/suggestions/${seg(id)}/apply`, { json: { fields }, updatedAt }),
    rejectSuggestion: (id: string) => call<{ id: string; status: 'rejected' }>('POST', `/v1/admin/suggestions/${seg(id)}/reject`),
    // Import of a backup file
    checkImport: (items: ImportItem[]) => call<{ items: ImportCheck[] }>('POST', '/v1/admin/import/check', { json: { items } }),
    importCoffee: (body: CoffeeSubmissionInput) => call<Imported>('POST', '/v1/admin/import', { json: body }),
    /** A published file, e.g. `data/version.json` or a photo. */
    publishedFile: async (path: string) => (await raw('GET', `/v1/admin/export/file?path=${seg(path)}`)).blob(),
    // Duplicates: pairs that are not the same coffee
    notDuplicates: () => call<NotDuplicates>('GET', '/v1/admin/not-duplicates'),
    addNotDuplicate: (first: string, second: string) => call<CoffeePair>('POST', '/v1/admin/not-duplicates', { json: { first, second } }),
    /** Takes that back. */
    removeNotDuplicate: (first: string, second: string) => call<CoffeePair>('DELETE', '/v1/admin/not-duplicates', { json: { first, second } }),
    // Roasters
    searchRoasters: (q: string) => call<{ items: RoasterListItem[] }>('GET', '/v1/admin/roasters', { query: { q } }),
    /** Which coffee holds a barcode (block 22). */
    coffeeByBarcode: (code: string) => call<{ barcode: string; coffeeId: string }>('GET', `/v1/admin/barcodes/${encodeURIComponent(code)}`),
    /** Every roaster A to Z, or only the new ones, 20 at a time (block 22). */
    listRoasters: ({ isNew, ...query }: PageQuery & { isNew?: boolean } = {}) =>
      call<Page<RoasterListItem>>('GET', '/v1/admin/roasters', { query: { new: isNew === true ? '1' : undefined, ...page(query) } }),
    getRoaster: (id: string) => call<RoasterDetail>('GET', `/v1/admin/roasters/${seg(id)}`),
    updateRoaster: (id: string, fields: RoasterFields, updatedAt: number) =>
      call<{ id: string; updatedAt: number }>('PUT', `/v1/admin/roasters/${seg(id)}`, { json: fields, updatedAt }),
    /** With all its coffees, for good. */
    deleteRoaster: (id: string, updatedAt: number) =>
      call<{ id: string; deleted: true }>('POST', `/v1/admin/roasters/${seg(id)}/delete`, { updatedAt }),
    mergeRoaster: (id: string, into: string, updatedAt: number) =>
      call<Merged>('POST', `/v1/admin/roasters/${seg(id)}/merge`, { json: { into }, updatedAt }),
    // Users and reports
    /** Those who sent a coffee or a proposed change, most recent first, 50 at a time. */
    listUsers: (query: PageQuery = {}) => call<Page<UserListItem>>('GET', '/v1/admin/users', { query: page(query) }),
    getUser: (uid: string) => call<User>('GET', `/v1/admin/users/${seg(uid)}`),
    /** The last 10 things they sent. */
    sentBy: (uid: string) => call<Sent>('GET', `/v1/admin/users/${seg(uid)}/sent`),
    banUser: (uid: string) => call<{ uid: string; banned: boolean }>('POST', `/v1/admin/users/${seg(uid)}/ban`),
    unbanUser: (uid: string) => call<{ uid: string; banned: boolean }>('POST', `/v1/admin/users/${seg(uid)}/unban`),
    reports: (query: PageQuery & { status?: Report['status'] } = {}) =>
      call<Page<Report>>('GET', '/v1/admin/reports', { query: { status: query.status, ...page(query) } }),
    resolveReport: (id: string) => call<{ id: string; status: 'resolved' }>('POST', `/v1/admin/reports/${seg(id)}/resolve`),
    // System
    stats: () => call<Stats>('GET', '/v1/admin/stats'),
    addedPerWeek: () => call<AddedPerWeek>('GET', '/v1/admin/stats/added'),
    health: () => call<Health>('GET', '/v1/admin/health'),
    setLockdown: (enabled: boolean) => call<{ lockdown: boolean }>('POST', '/v1/admin/lockdown', { json: { enabled } }),
    publish: () => call<{ requestedAt: number }>('POST', '/v1/admin/publish'),
    /** Optionally of one coffee, roaster, admin or kind of action, and between dates. */
    audit: (query: PageQuery & AuditFilter = {}) =>
      call<Page<AuditRow>>('GET', '/v1/admin/audit', { query: { ...page(query), coffee: query.coffee, roaster: query.roaster, admin: query.admin, action: query.action, from: query.from, to: query.to } }),
  };
}

export type AdminClient = ReturnType<typeof createAdminClient>;

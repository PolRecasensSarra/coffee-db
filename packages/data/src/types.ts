/** Answers of `/v1/admin/*`, as `view()` returns the rows: camelCase, real booleans and lists. */
import type { RejectReason } from '@coffee-db/core-ts';
import type { CoffeeStatus, EnumValue, PhotoSide, ReportReason, RoasterStatus } from '@coffee-db/core-ts';

export type { CoffeeStatus, PhotoSide, ReportReason, RoasterStatus };

export interface Whoami {
  uid: string;
  admin: boolean;
  recentLogin: boolean;
}

export interface Page<T> {
  items: T[];
  cursor: string | null;
  more: boolean;
  /** Only some lists (the coffee search) say how many there are in all, on their first page. */
  total?: number;
}

/** Two coffees the admin said are different; `first` is the lower id. */
/** What the Duplicates screen leaves out of the published catalog. */
export interface NotDuplicates {
  /** Pairs marked as different coffees. */
  pairs: CoffeePair[];
  /** Coffees merged or deleted (also forever) since the last publication. */
  gone: string[];
  /** Roasters deleted since then, with all their coffees. */
  goneRoasters: string[];
}

export interface CoffeePair {
  first: string;
  second: string;
}

export interface PossibleDuplicate {
  id: string;
  dismissed?: boolean;
}

export interface QueueCoffee {
  kind: 'coffee';
  id: string;
  name: string;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  possibleDuplicates: PossibleDuplicate[];
  /** What the automatic filter found, as typed; null when nothing. */
  offensiveWords: string[] | null;
  roasterName: string;
  roasterStatus: RoasterStatus;
}

/** A change a user proposes to a coffee, waiting in the queue. */
export interface QueueSuggestion {
  kind: 'suggestion';
  id: string;
  coffeeId: string;
  name: string;
  createdBy: string | null;
  createdAt: number;
  /** The coffee's: what applying sends as If-Match. */
  updatedAt: number;
  roasterName: string;
  roasterStatus: RoasterStatus;
  /** How many fields it changes. */
  fields: number;
  /** What the automatic filter found in the change; null when nothing. */
  offensiveWords: string[] | null;
}

export type QueueItem = QueueCoffee | QueueSuggestion;

export type CoffeeCounts = Partial<Record<CoffeeStatus, number>>;

export interface QueuePage extends Page<QueueItem> {
  counts: CoffeeCounts & { roastersPending: number; reportsOpen: number; suggestionsOpen: number };
  now: number;
}

export type CoffeeSort = 'added_new' | 'added_old' | 'az' | 'za';

/** What the Catalog list can be narrowed and ordered by, all at once. */
export interface CoffeeFilters {
  status: CoffeeStatus;
  q?: string;
  roaster?: string;
  /** Newest added first if absent (A to Z for one roaster's coffees). */
  sort?: CoffeeSort;
  /** Two upper-case letters. */
  country?: string;
  process?: EnumValue<'process'>;
  roast?: EnumValue<'roastLevel'>;
  photo?: boolean;
  discontinued?: boolean;
  decaf?: boolean;
  /** Only what this user sent. */
  author?: string;
}

export interface CoffeeListItem {
  id: string;
  name: string;
  status: CoffeeStatus;
  updatedAt: number;
  /** When it was added. */
  createdAt: number;
  /** Null only if the roaster row is gone. */
  roasterName: string | null;
  hasFrontPhoto: boolean;
  /** The roaster no longer sells it; lists show a grey "Discontinued" badge. */
  discontinued: boolean;
}

export interface Coffee {
  id: string;
  name: string;
  roasterId: string;
  description: string | null;
  productUrl: string | null;
  hasFrontPhoto: boolean;
  hasBackPhoto: boolean;
  /** After a merge, the coffee whose published front photo this one took; null = its own. */
  frontPhotoOf: string | null;
  edition: string | null;
  limitedEdition: boolean;
  discontinued: boolean;
  composition: string;
  importer: string | null;
  roastLevel: string | null;
  bestFor: string[];
  species: string | null;
  arabicaPercent: number | null;
  isDecaf: boolean;
  decafMethod: string | null;
  isSpecialty: boolean;
  scaScore: number | null;
  roasterNotes: string[];
  certifications: string[];
  status: CoffeeStatus;
  createdBy: string | null;
  createdVia: string;
  createdAt: number;
  updatedAt: number;
  reviewedBy: string | null;
  reviewedAt: number | null;
  mergedInto: string | null;
  /** Why it was rejected, and the admin's note to its author. Never published. */
  rejectReason: RejectReason | null;
  /** What the automatic filter found when the user sent or changed it; null when nothing. */
  offensiveWords: string[] | null;
  rejectNote: string | null;
}

export interface Origin {
  position: number;
  countryCode: string;
  region: string | null;
  producer: string | null;
  washingStation: string | null;
  altitudeMin: number | null;
  altitudeMax: number | null;
  varieties: string[];
  harvest: string | null;
  process: string | null;
  processDetail: string | null;
  percent: number | null;
}

export interface Package {
  position: number;
  weightG: number | null;
  form: string;
  barcode: string | null;
}

export interface Roaster {
  id: string;
  name: string;
  countryCode: string | null;
  website: string | null;
  status: RoasterStatus;
  mergedInto: string | null;
  coffeeCount: number;
  createdAt: number;
  updatedAt: number;
  /** Whether the roaster lets us use their photos; null = not asked. Never published. */
  photoPermission: PhotoPermission | null;
  /** When that last changed. */
  photoPermissionAt: number | null;
}

export type PhotoPermission = 'yes' | 'no' | 'pending';

/** A roaster as its own page reads it. */
export interface RoasterDetail extends Roaster {
  /** Pending, with a coffee in the queue. */
  isNew: boolean;
  /** The states it has coffees in. */
  coffeeStates: CoffeeStatus[];
  /** The approved coffees, and how many of them have a front photo and an SCA score. */
  stats: { approved: number; withPhoto: number; withSca: number };
}

export type RoasterListItem = Pick<Roaster, 'id' | 'name' | 'status' | 'countryCode' | 'website' | 'coffeeCount' | 'photoPermission'> & { isNew: boolean };

export interface SimilarCoffee {
  id: string;
  reason: 'name' | 'components';
  dismissed: boolean;
  name: string;
  status: CoffeeStatus;
}

export interface CoffeeDetail {
  coffee: Coffee;
  origins: Origin[];
  packages: Package[];
  barcodes: string[];
  roaster: Roaster | null;
  similar: SimilarCoffee[];
  /** The open ones, oldest first. */
  reports: CoffeeReport[];
}

export interface SuggestionDetail {
  suggestion: {
    id: string;
    coffeeId: string;
    createdBy: string | null;
    /** The changed fields only, as a submission has them. */
    changes: Record<string, unknown>;
    status: 'open' | 'applied' | 'rejected';
    createdAt: number;
    /** What the automatic filter found in the change; null when nothing. */
    offensiveWords: string[] | null;
  };
  coffee: Coffee;
  origins: Origin[];
  packages: Package[];
  roaster: Roaster | null;
}

export interface Saved {
  id: string;
  status: CoffeeStatus;
  updatedAt: number;
}

export interface Changed {
  ids: string[];
  status: CoffeeStatus;
  updatedAt: number;
  /** Only on restore: codes another coffee took meanwhile. */
  barcodesTaken?: string[];
}

export interface Merged {
  id: string;
  status: 'merged';
  mergedInto: string;
  updatedAt: number;
}

export interface User {
  uid: string;
  createdAt: number;
  pendingCount: number;
  approvedCount: number;
  dayCount: number;
  lastSubmitAt: number | null;
  /** The last coffee or proposed change; null = nothing yet. */
  lastSentAt: number | null;
  banned: boolean;
}

/** One of the last things a user sent. */
export type SentItem =
  | { kind: 'coffee'; id: string; name: string; roasterName: string; status: CoffeeStatus }
  /** `name`: the coffee's. */
  | { kind: 'suggestion'; id: string; name: string; status: 'open' | 'applied' | 'rejected' };

export interface Sent {
  items: SentItem[];
  /** The states they have coffees in. */
  states: CoffeeStatus[];
}

/** A row of the Users list: someone who sent a coffee or a proposed change. */
export interface UserListItem {
  uid: string;
  createdAt: number;
  lastSentAt: number;
  approvedCount: number;
  pendingCount: number;
  banned: boolean;
}

export interface Report {
  id: string;
  coffeeId: string;
  reason: ReportReason;
  text: string | null;
  createdAt: number;
  /** Null when the account was deleted. */
  createdBy: string | null;
  status: 'open' | 'resolved';
  /** Null when the coffee no longer exists. */
  coffeeName: string | null;
  coffeeStatus: CoffeeStatus | null;
  roasterName: string | null;
}

/** A report on the coffee's own page. */
export type CoffeeReport = Pick<Report, 'id' | 'reason' | 'text' | 'createdAt' | 'createdBy'>;

export interface Stats {
  coffees: CoffeeCounts;
  roastersPending: number;
  reportsOpen: number;
  submissionsToday: number;
  suggestionsOpen: number;
}

/** Approved coffees added in each of the last 12 weeks, oldest first. */
export interface AddedPerWeek {
  /** `start`: Monday 00:00 UTC. */
  weeks: { start: number; count: number }[];
}

export interface Health {
  env: string;
  /** The deployed program version (tag or commit); null when unknown. */
  version?: string | null;
  now: number;
  /** Whatever the database has: show unknown keys, "—" for missing ones. */
  meta: Record<string, { value: string; updatedAt: number }>;
  settings: Record<string, { value: unknown; updatedAt: number }>;
}

export interface AuditRow {
  id: string;
  adminUid: string;
  action: string;
  coffeeId: string | null;
  roasterId: string | null;
  /** Null when there is none, or it no longer exists. */
  coffeeName: string | null;
  roasterName: string | null;
  before: unknown;
  after: unknown;
  createdAt: number;
}

/** One row of a backup file, as the import check asks about it (block 13). */
export interface ImportItem {
  key: string;
  id: string;
  name: string;
  roaster: string;
  barcodes: string[];
}

export interface ImportCoffee {
  id: string;
  name: string;
  status: CoffeeStatus;
}

export interface ImportCheck {
  key: string;
  state: 'new' | 'similar' | 'exists' | 'imported';
  /** With `exists` and `imported`. */
  coffee?: ImportCoffee;
  /** With `similar`. */
  similar?: ImportCoffee[];
}

export interface Imported extends Saved {
  /** That id had already been imported: nothing was written. */
  already?: boolean;
}

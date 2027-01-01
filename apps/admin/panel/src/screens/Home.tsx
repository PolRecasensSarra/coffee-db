/** Where the panel opens: what waits, what changed last and how the catalog is made up (block A14). */
import type { AddedPerWeek, AdminClient, AuditRow, Stats } from '@coffee-db/data';
import { countryName, Notice, PageHeader, Section } from '@coffee-db/ui';
import { describeAudit } from '../audit-text.ts';
import { readPublished } from '../duplicates.ts';
import { ago, date } from '../format.ts';
import { Icon, type IconName } from '../icons.tsx';
import { useLoad, usePanel } from '../panel.ts';
import { href } from '../router.ts';
import { Loading } from '../ui.tsx';

const CHANGES = 10;
const TOP = 5;

interface Bar {
  label: string;
  count: number;
}

/** The biggest first; equal ones A to Z. */
function top(counts: Map<string, number>): Bar[] {
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en'))
    .slice(0, TOP);
}

/** A coffee counts once for each country among its origins. */
export async function catalogCharts(client: AdminClient): Promise<{ countries: Bar[]; roasters: Bar[]; roasterCount: number }> {
  const { coffees, roasters } = await readPublished(client);
  const names = new Map(roasters.map((roaster) => [roaster.id, roaster.name]));
  const byCountry = new Map<string, number>();
  const byRoaster = new Map<string, number>();
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const coffee of coffees) {
    for (const code of new Set(coffee.origins.map((origin) => origin.countryCode))) {
      if (code !== undefined && code !== null) add(byCountry, countryName.get(code) ?? code);
    }
    const roaster = names.get(coffee.roasterId);
    if (roaster !== undefined) add(byRoaster, roaster);
  }
  return { countries: top(byCountry), roasters: top(byRoaster), roasterCount: roasters.length };
}

type Charts = Awaited<ReturnType<typeof catalogCharts>>;

interface Part<T> {
  data: T | undefined;
  error: string | undefined;
}

const BOX = 'rounded-xl border border-stone-200 bg-white shadow-xs';

const WAITING: { label: string; icon: IconName; page: string; query?: string; value: (stats: Stats) => number }[] = [
  { label: 'Pending coffees', icon: 'inbox', page: 'queue', value: (s) => s.coffees.pending ?? 0 },
  { label: 'Proposed changes', icon: 'diff', page: 'queue', value: (s) => s.suggestionsOpen },
  { label: 'Open reports', icon: 'flag', page: 'reports', value: (s) => s.reportsOpen },
  { label: 'New roasters', icon: 'store', page: 'roasters', query: '?show=new', value: (s) => s.roastersPending },
];

function Waiting({ stats }: { stats: Part<Stats> }) {
  if (stats.error !== undefined) return <Notice kind="error">{stats.error}</Notice>;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {WAITING.map(({ label, icon, page, query = '', value }) => {
        const n = stats.data === undefined ? undefined : value(stats.data);
        const some = n !== undefined && n > 0;
        return (
          <a key={label} href={`${href(page)}${query}`} className={`${BOX} group flex flex-col gap-3 p-4 no-underline transition-colors hover:border-stone-300`}>
            <span className="flex items-center gap-2 text-sm font-medium text-stone-600">
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${some ? 'bg-brand-50 text-brand-700 dark:bg-brand-100 dark:text-brand-400' : 'bg-stone-100 text-stone-400'}`}>
                <Icon name={icon} />
              </span>
              {label}
              <span className="ml-auto text-stone-300 group-hover:text-stone-500">
                <Icon name="right" />
              </span>
            </span>
            <span className={`text-3xl font-semibold tracking-tight tabular-nums ${some ? 'text-stone-900' : 'text-stone-300'}`}>{n === undefined ? '—' : n.toLocaleString('en')}</span>
          </a>
        );
      })}
    </div>
  );
}

const weekLabel = (ms: number) => new Date(ms).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One bar per week, the current one darker. */
function Weeks({ weeks }: { weeks: AddedPerWeek['weeks'] }) {
  const max = Math.max(1, ...weeks.map((week) => week.count));
  const first = weeks[0];
  const middle = weeks[5];
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div role="group" aria-label="Coffees added per week" className="flex h-28 items-end gap-1.5">
        {weeks.map((week, n) => (
          <div key={week.start} className="flex h-full flex-1 items-end" title={`${weekLabel(week.start)}: ${week.count}`}>
            <div
              className={`w-full rounded-[3px] ${n === weeks.length - 1 ? 'bg-brand-600 dark:bg-brand-500' : 'bg-brand-200'}`}
              style={{ height: `${Math.max((week.count / max) * 100, 2)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-stone-500 tabular-nums">
        <span>{first === undefined ? null : weekLabel(first.start)}</span>
        <span>{middle === undefined ? null : weekLabel(middle.start)}</span>
        <span>This week</span>
      </div>
    </div>
  );
}

function Small({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-stone-500">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value === undefined ? '—' : value.toLocaleString('en')}</span>
    </div>
  );
}

function CatalogCard({ stats, charts, added }: { stats: Part<Stats>; charts: Part<Charts>; added: Part<AddedPerWeek> }) {
  const approved = stats.data === undefined ? undefined : (stats.data.coffees.approved ?? 0);
  const thisWeek = added.data?.weeks.at(-1)?.count ?? 0;
  return (
    <section className={`${BOX} flex min-w-0 flex-col gap-6 p-5 md:flex-row md:items-end md:gap-10`}>
      <div className="flex shrink-0 flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-stone-600">Approved coffees</span>
          <div className="flex items-baseline gap-2.5">
            <span className="text-4xl font-semibold tracking-tight text-stone-900 tabular-nums">{approved === undefined ? '—' : approved.toLocaleString('en')}</span>
            {thisWeek > 0 ? (
              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">+{thisWeek} this week</span>
            ) : null}
          </div>
        </div>
        <div className="flex gap-8 border-t border-stone-100 pt-3">
          <Small label="Roasters" value={charts.data?.roasterCount} />
          <Small label="Submissions today" value={stats.data?.submissionsToday} />
        </div>
      </div>
      {added.data !== undefined ? (
        <Weeks weeks={added.data.weeks} />
      ) : (
        <div className="min-w-0 flex-1">{added.error === undefined ? <Loading /> : <Notice kind="error">{added.error}</Notice>}</div>
      )}
    </section>
  );
}

const GREEN = 'bg-emerald-50 text-emerald-700 dark:text-emerald-400';
const RED = 'bg-red-50 text-red-700 dark:text-red-400';
const AMBER = 'bg-amber-50 text-amber-700 dark:text-amber-400';
const GREY = 'bg-stone-100 text-stone-600';

const ACTION_ICONS: Record<string, [IconName, string]> = {
  coffee_approve: ['check', GREEN],
  coffee_restore: ['check', GREEN],
  suggestion_apply: ['check', GREEN],
  report_resolve: ['check', GREEN],
  coffee_reject: ['ban', RED],
  coffee_delete: ['ban', RED],
  user_ban: ['ban', RED],
  coffee_erase: ['ban', RED],
  roaster_delete: ['ban', RED],
  suggestion_reject: ['ban', RED],
  lockdown_on: ['warning', AMBER],
  lockdown_off: ['warning', AMBER],
  coffee_photo: ['image', GREY],
  coffee_photo_delete: ['image', GREY],
  coffee_import: ['upload', GREY],
  coffee_merge: ['merge', GREY],
  roaster_merge: ['merge', GREY],
  roaster_edit: ['store', GREY],
  publish_request: ['reload', GREY],
  user_unban: ['user', GREY],
};

/** The icon and colour of an audit row; edits and anything else get the pencil. */
export const actionIcon = (action: string): [IconName, string] => ACTION_ICONS[action] ?? ['edit', GREY];

function Change({ row, me, now }: { row: AuditRow; me: string; now: number }) {
  const [icon, tint] = actionIcon(row.action);
  return (
    <li className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-stone-50">
      <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${tint}`}>
        <Icon name={icon} className="size-3.5" />
      </span>
      <p className="line-clamp-2 min-w-0 flex-1 text-sm text-stone-600 sm:line-clamp-1">
        {describeAudit(row, me).parts.map((part, i) =>
          typeof part === 'string' ? (
            part
          ) : (
            <a key={i} className="font-medium text-stone-900 no-underline hover:underline" href={part.href}>
              {part.text}
            </a>
          ),
        )}
      </p>
      <span className="shrink-0 text-xs text-stone-500 tabular-nums" title={date(row.createdAt)}>
        {ago(row.createdAt, now)}
      </span>
    </li>
  );
}

function LatestChanges() {
  const { client, uid } = usePanel();
  const audit = useLoad(() => client.audit({ limit: CHANGES }));
  const now = Date.now();
  return (
    <section className={`${BOX} flex min-w-0 flex-col`}>
      <div className="flex items-center gap-2 px-5 pt-4 pb-2">
        <h3 className="text-base font-semibold text-stone-900">Latest changes</h3>
        <a className="ml-auto flex items-center gap-1 text-sm font-medium text-stone-500 no-underline hover:text-stone-900" href={href('audit')}>
          View all
          <Icon name="arrow" className="size-3.5" />
        </a>
      </div>
      {audit.data === undefined ? (
        <div className="px-5 pb-4">{audit.error === undefined ? <Loading /> : <Notice kind="error">{audit.error}</Notice>}</div>
      ) : audit.data.items.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-stone-500">No changes yet.</p>
      ) : (
        <ul className="flex flex-col px-2 pb-2">
          {audit.data.items.map((row) => (
            <Change key={row.id} row={row} me={uid} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A ranking: each row's background is as long as its share of the biggest. */
function Ranked({ title, bars, error }: { title: string; bars: Bar[] | undefined; error: string | undefined }) {
  const max = Math.max(1, ...(bars ?? []).map((bar) => bar.count));
  return (
    <Section title={title} actions={<span className="text-xs text-stone-500">Coffees</span>}>
      {error !== undefined ? (
        <Notice kind="error">{error}</Notice>
      ) : bars === undefined ? (
        <Loading />
      ) : bars.length === 0 ? (
        <p className="text-sm text-stone-500">No coffees yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {bars.map((bar) => (
            <li key={bar.label} className="relative flex items-center rounded-md px-2.5 py-1.5 text-sm">
              <span aria-hidden="true" className="absolute inset-y-0 left-0 rounded-md bg-brand-100/70 dark:bg-brand-100" style={{ width: `${(bar.count / max) * 100}%` }} />
              <span className="relative truncate text-stone-800" title={bar.label}>
                {bar.label}
              </span>
              <span className="relative ml-auto pl-3 font-medium text-stone-900 tabular-nums">{bar.count}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function Home() {
  const { client } = usePanel();
  const stats = useLoad(() => client.stats());
  const charts = useLoad(() => catalogCharts(client));
  const added = useLoad(() => client.addedPerWeek());
  return (
    <>
      <PageHeader title="Home" />
      <Waiting stats={stats} />
      <CatalogCard stats={stats} charts={charts} added={added} />
      <div className="grid items-start gap-5 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-3">
          <LatestChanges />
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
          <Ranked title="Top origins" bars={charts.data?.countries} error={charts.error} />
          <Ranked title="Top roasters" bars={charts.data?.roasters} error={charts.error} />
        </div>
      </div>
    </>
  );
}

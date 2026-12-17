/** Where the panel opens: what waits, what changed last and how the catalog is made up (block A14). */
import type { AdminClient, AuditRow, Stats } from '@coffee-db/data';
import { countryName, Notice, PageHeader, Section } from '@coffee-db/ui';
import { describeAudit } from '../audit-text.ts';
import { readPublished } from '../duplicates.ts';
import { date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';
import { href } from '../router.ts';
import { Loading, ROW_LINK } from '../ui.tsx';

const TOP = 10;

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
export async function catalogCharts(client: AdminClient): Promise<{ countries: Bar[]; roasters: Bar[] }> {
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
  return { countries: top(byCountry), roasters: top(byRoaster) };
}

const COUNTERS: { label: string; page?: string; value: (stats: Stats) => number }[] = [
  { label: 'Pending coffees', page: 'queue', value: (s) => s.coffees.pending ?? 0 },
  { label: 'Open reports', page: 'reports', value: (s) => s.reportsOpen },
  { label: 'New roasters', page: 'roasters', value: (s) => s.roastersPending },
  { label: 'Approved coffees', page: 'catalog', value: (s) => s.coffees.approved ?? 0 },
  { label: 'Submissions today', value: (s) => s.submissionsToday },
];

function Counters() {
  const { client } = usePanel();
  const stats = useLoad(() => client.stats());
  if (stats.error !== undefined) return <Notice kind="error">{stats.error}</Notice>;
  const box = 'flex flex-col gap-1 rounded-xl border border-stone-200 bg-white px-5 py-4 shadow-xs';
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {COUNTERS.map(({ label, page, value }) => {
        const inside = (
          <>
            <span className="text-xs text-stone-500">{label}</span>
            <span className="text-2xl font-semibold tracking-tight text-stone-900 tabular-nums">
              {stats.data === undefined ? '—' : value(stats.data).toLocaleString('en')}
            </span>
          </>
        );
        return page === undefined ? (
          <div key={label} className={box}>
            {inside}
          </div>
        ) : (
          <a key={label} href={href(page)} className={`${box} no-underline transition-colors hover:border-stone-300 hover:bg-stone-50`}>
            {inside}
          </a>
        );
      })}
    </div>
  );
}

function Change({ row, me }: { row: AuditRow; me: string }) {
  return (
    <li className="flex flex-col gap-0.5 py-2.5 first:pt-0">
      <span className="text-xs text-stone-500 tabular-nums">{date(row.createdAt)}</span>
      <p className="text-sm break-words text-stone-800">
        {describeAudit(row, me).parts.map((part, i) =>
          typeof part === 'string' ? (
            part
          ) : (
            <a key={i} className={ROW_LINK} href={part.href}>
              {part.text}
            </a>
          ),
        )}
      </p>
    </li>
  );
}

function LatestChanges() {
  const { client, uid } = usePanel();
  const audit = useLoad(() => client.audit({ limit: TOP }));
  return (
    <Section title="Latest changes">
      {audit.error !== undefined ? (
        <Notice kind="error">{audit.error}</Notice>
      ) : audit.data === undefined ? (
        <Loading />
      ) : audit.data.items.length === 0 ? (
        <p className="text-sm text-stone-500">No changes yet.</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {audit.data.items.map((row) => (
            <Change key={row.id} row={row} me={uid} />
          ))}
        </ul>
      )}
      <a className="self-start text-sm font-medium text-brand-700 no-underline hover:underline dark:text-brand-400" href={href('audit')}>
        See all
      </a>
    </Section>
  );
}

const BAR = 'bg-brand-600 dark:bg-brand-500';

/** One bar per line, its number at the end; the longest fills the row. */
function Bars({ bars }: { bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((bar) => bar.count));
  if (bars.length === 0) return <p className="text-sm text-stone-500">No coffees yet.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {bars.map((bar) => (
        <li key={bar.label} className="flex items-center gap-3">
          <span className="w-32 shrink-0 truncate text-sm text-stone-700" title={bar.label}>
            {bar.label}
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span aria-hidden="true" className={`h-2.5 rounded-sm ${BAR}`} style={{ width: `calc((100% - 3rem) * ${bar.count / max})` }} />
            <span className="text-xs text-stone-600 tabular-nums">{bar.count}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function CatalogCharts() {
  const { client } = usePanel();
  const charts = useLoad(() => catalogCharts(client));
  return (
    <>
      {(
        [
          ['Coffees by origin country', charts.data?.countries],
          ['Coffees by roaster', charts.data?.roasters],
        ] as const
      ).map(([title, bars]) => (
        <Section key={title} title={title}>
          {charts.error !== undefined ? <Notice kind="error">{charts.error}</Notice> : bars === undefined ? <Loading /> : <Bars bars={bars} />}
        </Section>
      ))}
    </>
  );
}

const weekLabel = (ms: number) => new Date(ms).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function PerWeek() {
  const { client } = usePanel();
  const added = useLoad(() => client.addedPerWeek());
  const weeks = added.data?.weeks;
  const max = Math.max(1, ...(weeks ?? []).map((week) => week.count));
  return (
    <Section title="Coffees added per week">
      {added.error !== undefined ? (
        <Notice kind="error">{added.error}</Notice>
      ) : weeks === undefined ? (
        <Loading />
      ) : (
        <ul className="grid grid-cols-12 gap-1.5">
          {weeks.map((week) => (
            <li key={week.start} className="flex min-w-0 flex-col items-center gap-1.5">
              <span className="flex h-36 w-full flex-col items-center justify-end gap-1">
                <span className="text-xs text-stone-600 tabular-nums">{week.count}</span>
                <span aria-hidden="true" className={`w-full max-w-8 rounded-t-sm ${BAR}`} style={{ height: `calc((100% - 1.25rem) * ${week.count / max})` }} />
              </span>
              <span className="text-[10px] whitespace-nowrap text-stone-500">{weekLabel(week.start)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function Home() {
  return (
    <>
      <PageHeader title="Home" />
      <Counters />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <LatestChanges />
        <div className="flex min-w-0 flex-col gap-5">
          <CatalogCharts />
          <PerWeek />
        </div>
      </div>
    </>
  );
}

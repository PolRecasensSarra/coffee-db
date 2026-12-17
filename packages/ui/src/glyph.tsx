/** The few line icons the shared controls need, drawn inline (nothing from a CDN). Always decorative. */
const PATHS = {
  check: ['M20 6 9 17l-5-5'],
  plus: ['M12 5v14M5 12h14'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'],
  store: ['M3 21h18', 'M5 21V8l7-5 7 5v13', 'M9 21v-6h6v6'],
} as const;

export function Glyph({ name, className = 'size-4 shrink-0' }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

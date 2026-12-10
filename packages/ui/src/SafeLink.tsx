/**
 * A URL typed by a user (Principle 3.1): a link only when it is `https://`.
 * Anything else (`javascript:`, `data:`, `http:`…) stays plain text.
 */
export function safeUrl(text: string): string | null {
  if (!text.startsWith('https://')) return null;
  try {
    return new URL(text).href;
  } catch {
    return null;
  }
}

export function SafeLink({ url }: { url: string }) {
  const href = safeUrl(url);
  if (href === null) return <span className="break-all">{url}</span>;
  return (
    <a className="break-all underline" href={href} rel="nofollow noopener noreferrer ugc" target="_blank">
      {url}
    </a>
  );
}

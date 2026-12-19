/**
 * The automatic filter (card 5gjteBLj): finds offensive words in the free
 * texts of a coffee. It never rejects anything, it only says what it found so
 * the admin looks at it. Same results as the reference in the guide.
 */
import type { CoffeeSubmission } from './coffee.ts';
import { OFFENSIVE_INSIDE, OFFENSIVE_PREFIX, OFFENSIVE_WHOLE } from './offensive-words.ts';

const MAX_FOUND = 5;
const LEET: Readonly<Record<string, string>> = { '4': 'a', '@': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', '5': 's', $: 's', '7': 't' };

/** Lower case, no accents (the ñ stays), ß as ss. */
function norm(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ñ/g, '\0')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\0/g, 'ñ');
}

/** The words of a text, with leet-speak undone and single letters ("p u t a") joined. */
function tokens(text: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  for (const raw of norm(text).match(/[a-z0-9ñ@$!]+/g) ?? []) {
    const t = raw.replace(/!+$/, '');
    if (!/[a-zñ]/.test(t)) continue;
    const word = [...t].map((c) => LEET[c] ?? c).join('').replace(/[^a-zñ]/g, '');
    if (word.length === 1) {
      run.push(word);
      continue;
    }
    if (run.length >= 3) out.push(run.join(''));
    run = [];
    out.push(word);
  }
  if (run.length >= 3) out.push(run.join(''));
  return out.filter((t) => t.length > 0);
}

/** The word itself and, when a letter repeats 3+ times, the shortened versions ("fuuuuck" → "fuck"). */
function variants(word: string): Set<string> {
  const all = new Set([word]);
  if (/(.)\1\1/u.test(word)) {
    all.add(word.replace(/(.)\1+/gu, '$1'));
    all.add(word.replace(/(.)\1{2,}/gu, '$1$1'));
  }
  return all;
}

const WHOLE = OFFENSIVE_WHOLE.map((entry) => ({ entry, words: entry.split(' ') }));

const squeezed = (text: string) => text.replace(/ /g, '');

/** What the automatic filter finds in these texts: list entries, sorted, at most 5; [] when nothing. */
export function findOffensive(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    const words = tokens(text).map(variants);
    for (const { entry, words: phrase } of WHOLE) {
      for (let i = 0; i + phrase.length <= words.length; i++) {
        if (phrase.every((word, j) => words[i + j]?.has(word))) {
          found.add(entry);
          break;
        }
      }
    }
    for (const prefix of OFFENSIVE_PREFIX) {
      if (words.some((set) => [...set].some((word) => word.startsWith(prefix)))) found.add(prefix);
    }
    for (const inside of OFFENSIVE_INSIDE) {
      if (words.some((set) => [...set].some((word) => word.includes(inside)))) found.add(inside);
    }
  }
  const list = [...found];
  return list
    .filter(
      (x) =>
        !list.some(
          (y) => y !== x && squeezed(y).includes(squeezed(x)) && (squeezed(x) !== squeezed(y) || (y.includes(' ') && !x.includes(' '))),
        ),
    )
    .sort()
    .slice(0, MAX_FOUND);
}

/** Every free text of a coffee or of a change (only the keys present). */
export function offensiveTextsOf(coffee: Partial<CoffeeSubmission> & { roaster?: CoffeeSubmission['roaster'] }): string[] {
  const texts: (string | undefined)[] = [
    coffee.name,
    coffee.roaster !== undefined && 'name' in coffee.roaster ? coffee.roaster.name : undefined,
    coffee.description,
    coffee.productUrl,
    coffee.edition,
    coffee.importer,
    ...(coffee.roasterNotes ?? []),
  ];
  for (const origin of coffee.origins ?? []) {
    texts.push(origin.region, origin.producer, origin.washingStation, origin.harvest, origin.processDetail, ...(origin.varieties ?? []));
  }
  return texts.filter((t): t is string => t !== undefined);
}

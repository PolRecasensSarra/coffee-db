/** The columns of a coffee, for every statement that writes one whole. */
import type { CoffeeSubmission } from './coffee.ts';
import { dedupeKey } from './normalize.ts';

const bit = (value: boolean) => (value ? 1 : 0);

/** name … dedupe_key, in the order of insertApprovedCoffee and updateCoffee. */
export function coffeeColumns(coffee: CoffeeSubmission, roasterId: string, nameKey: string) {
  return [
    coffee.name,
    roasterId,
    coffee.description ?? null,
    coffee.productUrl ?? null,
    coffee.edition ?? null,
    bit(coffee.limitedEdition),
    bit(coffee.discontinued),
    coffee.composition,
    coffee.importer ?? null,
    coffee.roastLevel ?? null,
    JSON.stringify(coffee.bestFor),
    coffee.species ?? null,
    coffee.arabicaPercent ?? null,
    bit(coffee.isDecaf),
    coffee.decafMethod ?? null,
    bit(coffee.isSpecialty),
    coffee.scaScore ?? null,
    JSON.stringify(coffee.roasterNotes),
    JSON.stringify(coffee.certifications),
    nameKey,
    dedupeKey(roasterId, nameKey),
  ];
}

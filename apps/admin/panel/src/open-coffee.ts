/** Straight to a coffee from its id (as in a report or the audit) or the code on its bag (block 22). */
import { AdminApiError, type AdminClient } from '@coffee-db/data';
import { go } from './router.ts';

const COFFEE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const barcodeOf = (typed: string) => {
  const digits = typed.replace(/[\s-]/g, '');
  return /^\d{8,14}$/.test(digits) ? digits : undefined;
};

export const isCoffeeId = (typed: string) => COFFEE_ID.test(typed);

export const isCoffeeRef = (typed: string) => isCoffeeId(typed) || barcodeOf(typed) !== undefined;

/** Opens it, or says why not. */
export async function openCoffee(client: AdminClient, typed: string): Promise<string | undefined> {
  if (isCoffeeId(typed)) {
    go('coffee', typed.toLowerCase());
    return undefined;
  }
  const digits = barcodeOf(typed);
  if (digits === undefined) return 'Paste a coffee id, or the 8 to 14 digits of a barcode.';
  try {
    go('coffee', (await client.coffeeByBarcode(digits)).coffeeId);
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) return 'No coffee has this barcode.';
    throw error;
  }
  return undefined;
}

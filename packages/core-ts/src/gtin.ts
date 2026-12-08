/**
 * Barcodes (plan 4.5): only valid GTINs (EAN-8, UPC-A, EAN-13 with a correct
 * check digit) identify a coffee. Codes starting with 2 are shop and
 * variable-weight codes that repeat between shops: they stay on the package
 * but never go into `barcodes`.
 */
export function isValidGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  const digits = Array.from(code, Number);
  const check = digits.pop()!;
  // From the right, the digits next to the check digit weigh 3, then 1, 3…
  const sum = digits.reverse().reduce((total, digit, i) => total + digit * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** A code that may go into `barcodes` and answer "this coffee exists". */
export function isCatalogBarcode(code: string): boolean {
  return isValidGtin(code) && !code.startsWith('2');
}

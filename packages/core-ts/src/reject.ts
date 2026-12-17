/**
 * Why the admin rejects a coffee: the button in the panel and the sentence the
 * author reads in the email. "Other" has no sentence: the note says it all.
 */
export const REJECT_REASONS = [
  { code: 'not_coffee', label: 'Not a coffee', sentence: "It isn't a bag of coffee." },
  { code: 'duplicate', label: 'Duplicate', sentence: 'This coffee is already in the catalog.' },
  { code: 'wrong_data', label: 'Wrong or missing data', sentence: 'Some of its data is wrong or missing.' },
  { code: 'bad_photo', label: 'Photo not of the bag', sentence: "The photo doesn't show the coffee bag." },
  { code: 'spam', label: 'Spam or offensive', sentence: 'It looks like spam or it is offensive.' },
  { code: 'other', label: 'Other', sentence: null },
] as const;

export type RejectReason = (typeof REJECT_REASONS)[number]['code'];
export const REJECT_CODES = REJECT_REASONS.map((reason) => reason.code) as [RejectReason, ...RejectReason[]];
export const REJECT_NOTE_MAX = 200;

/** The reason with this code; undefined for none or one this version does not know. */
export const rejectReason = (code: unknown) => REJECT_REASONS.find((reason) => reason.code === code);

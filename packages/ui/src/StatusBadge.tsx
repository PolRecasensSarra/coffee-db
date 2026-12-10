import type { CoffeeStatus } from '@coffee-db/core-ts';
import { Badge, type Tone } from './basics.tsx';

const STATUS: Record<CoffeeStatus, { text: string; tone: Tone }> = {
  approved: { text: '✔️ Verified', tone: 'green' },
  pending: { text: '⏳ Unverified', tone: 'amber' },
  rejected: { text: 'Rejected', tone: 'red' },
  deleted: { text: 'Deleted', tone: 'red' },
  merged: { text: 'Merged', tone: 'neutral' },
};

export function StatusBadge({ status }: { status: CoffeeStatus }) {
  const { text, tone } = STATUS[status];
  return <Badge tone={tone}>{text}</Badge>;
}

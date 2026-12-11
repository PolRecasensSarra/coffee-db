/**
 * The accounts file really imports. Needs the Auth emulator, so it only runs
 * when started under it (docs/RUNBOOK.md); CI skips it.
 */
import { describe, expect, it } from 'vitest';
import { forImport } from '../lib/restore.ts';

const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;

describe.runIf(host !== undefined)('restore into the Auth emulator', () => {
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/projects/demo-remembrew/accounts:${path}`, {
      ...init,
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { users?: Array<{ localId: string; email: string }>; error?: unknown[] };
  };

  it('imports every account', async () => {
    const { users } = forImport(
      [1, 2, 3].map((n) => ({
        localId: `restored-${n}`,
        email: `restored-${n}@example.invalid`,
        emailVerified: true,
        createdAt: '1700000000000',
        lastLoginAt: '1700000000000',
        providerUserInfo: [{ providerId: 'google.com', rawId: `g-${n}`, federatedId: `g-${n}` }],
      })),
    );
    expect((await call('batchCreate', { method: 'POST', body: JSON.stringify({ users }) })).error ?? []).toEqual([]);
    const stored = (await call('batchGet?maxResults=1000')).users ?? [];
    expect(stored.map((u) => u.localId).filter((id) => id.startsWith('restored-'))).toHaveLength(3);
  });
});

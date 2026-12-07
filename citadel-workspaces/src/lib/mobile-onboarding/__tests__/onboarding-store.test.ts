import { describe, it, expect } from 'vitest';
import { loadOnboardingRecord, saveOnboardingRecord, ONBOARDING_RECORD_KEY, type OnboardingStoreIO } from '../onboarding-store';
import { FRESH_RECORD, type OnboardingRecord } from '../onboarding-machine';

/** A Map is a key-value store; the production one is IndexedDB's keyValue store. */
function mapStore(initial?: unknown): OnboardingStoreIO & { map: Map<string, unknown> } {
  const map: Map<string, unknown> = new Map();
  if (initial !== undefined) map.set(ONBOARDING_RECORD_KEY, initial);
  return { map, get: async (k: string): Promise<unknown> => map.get(k), put: async (k: string, v: unknown): Promise<void> => { map.set(k, v); } };
}

const record: OnboardingRecord = { installDeferred: true, invite: { server: 'acme.example.test' }, handoff: 'done', persistence: 'skipped', notifications: 'subscribed' };

describe('the onboarding record', () => {
  it('round-trips', async () => {
    const io: OnboardingStoreIO & { map: Map<string, unknown>; } = mapStore();
    await saveOnboardingRecord(io, record);
    expect(await loadOnboardingRecord(io, () => { throw new Error('no problem expected'); })).toEqual(record);
  });

  it('reads nothing stored as never onboarded, silently', async () => {
    expect(await loadOnboardingRecord(mapStore(), () => { throw new Error('nothing to report'); })).toEqual(FRESH_RECORD);
  });

  it('reports a damaged or foreign record and starts afresh', async () => {
    for (const bad of [null, 'x', { ...record, handoff: 'maybe' }, { ...record, invite: { server: 3 } }, { ...record, persistence: 'unavailable' }]) {
      const problems: string[] = [];
      expect(await loadOnboardingRecord(mapStore(bad), (p) => problems.push(p))).toEqual(FRESH_RECORD);
      expect(problems).toHaveLength(1);
    }
  });
});

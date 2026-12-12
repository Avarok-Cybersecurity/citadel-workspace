/**
 * Where an event was made, said in words in its details ("Scheduled in Pacific time"), and only
 * where it reads differently from the zone the member reads in; never as an abbreviation on its row.
 */
import { describe, expect, it } from 'vitest';
import { chipWords, type ChipWords } from '../chip-label';
import type { Chip } from '../placement';

const START: bigint = BigInt(Date.UTC(2026, 11, 3, 16, 0));
const chip = (zone: string): Chip => ({
  id: 'e', entryKey: 'e', title: 'West coast sync', zone, origin: 'own', fromNode: null, linked: false, cancelled: false,
  span: { kind: 'timed', startMs: START, endMs: START + 1_800_000n, fromMinute: 660, toMinute: 690, beganEarlier: false, endsLater: false },
});
const words = (zone: string, display: string): ChipWords => chipWords(chip(zone), display, (id: string): string => id);

describe('the zone an event was made in', () => {
  it('is said in plain words when it differs from the reader\'s', () => {
    expect(words('America/Los_Angeles', 'America/New_York').scheduledIn).toBe('Scheduled in Pacific time');
  });

  it('is not said when it is the reader\'s zone', () => {
    expect(words('America/New_York', 'America/New_York').scheduledIn).toBeNull();
  });

  it('is not said when another zone reads the same (Detroit keeps Eastern time)', () => {
    expect(words('America/Detroit', 'America/New_York').scheduledIn).toBeNull();
  });

  it('leaves the row with the reader\'s own time and zone', () => {
    const w: ChipWords = words('America/Los_Angeles', 'America/New_York');
    expect(w.clock).toBe('EST');
    expect(w.time).toMatch(/^11:00\s?AM$/);
  });
});

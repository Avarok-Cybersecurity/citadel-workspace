/**
 * The workspace server shows each account the announcement set once per NEW_FEATURES_VERSION
 * (citadel-workspace-types/src/new_features.rs, read here from the crate). A feature added to the
 * registry without that version moving would never be shown to anyone who saw the last set, so
 * the registry's newest `introducedIn` must be the crate's version.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeatureAnnouncement } from '../feature';
import { announcementsBuilt } from '../registry';

function crateVersion(): number {
  const rust: string = readFileSync(join(process.cwd(), '..', 'citadel-workspace-types', 'src', 'new_features.rs'), 'utf8');
  const version: RegExpMatchArray | null = rust.match(/pub const NEW_FEATURES_VERSION: u32 = (\d+);/);
  expect(version).not.toBeNull();
  return Number(version?.[1]);
}

// The fullest build: one with the VPN flag on holds every announcement.
const FEATURE_ANNOUNCEMENTS: readonly FeatureAnnouncement[] = announcementsBuilt(true);
const introduced: number[] = FEATURE_ANNOUNCEMENTS.map((f: FeatureAnnouncement): number => f.introducedIn);

describe('the announcement registry', () => {
  it("names the crate's NEW_FEATURES_VERSION as its newest feature's", () => {
    expect(Math.max(...introduced)).toBe(crateVersion());
  });

  it('introduces each feature at a version from 1 to the current one', () => {
    const current: number = crateVersion();
    for (const version of introduced) expect(Number.isInteger(version) && version >= 1 && version <= current).toBe(true);
  });

  it('never reuses an id', () => {
    const ids: string[] = FEATURE_ANNOUNCEMENTS.map((f: FeatureAnnouncement): string => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

/**
 * precache-manifest.json (src/build/precache-manifest.ts) gives the worker's progress script every
 * precache entry with its size, so the Download total it sums is real; an entry without one stops
 * the build rather than shrink the total in silence.
 */
import { describe, expect, it } from 'vitest';
import { precacheManifest } from '../precache-manifest';

describe('precache-manifest.json', () => {
  it('lists each entry’s URL, revision and size', () => {
    expect(JSON.parse(precacheManifest([{ url: '/', revision: 'abc', size: 1200 }, { url: 'assets/app-1f2e.js', revision: null, size: 99 }, { url: 'sw-icon.png', size: 5 }])))
      .toEqual([{ url: '/', revision: 'abc', size: 1200 }, { url: 'assets/app-1f2e.js', revision: null, size: 99 }, { url: 'sw-icon.png', revision: null, size: 5 }]);
  });

  it('stops the build for an entry with no size', () => {
    expect(() => precacheManifest([{ url: '/', revision: 'abc' }])).toThrow(/has no size/);
    expect(() => precacheManifest([{ url: '/', revision: 'abc', size: -1 }])).toThrow(/has no size/);
  });
});

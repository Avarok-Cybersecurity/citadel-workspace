/**
 * What an earlier version kept for the Calendar beside every page is deleted, and nothing else is.
 * That the page does so in the browser's own database is noPageHasARightHandColumn (check:ui-sweep).
 */
import { describe, expect, it } from 'vitest';
import { GUIDE_MINIMISED_KEY } from '../guide/guide-prefs';
import { forgetRetiredPrefs } from '../retired-prefs';

describe('a setting the Calendar no longer has', () => {
  it('is deleted from the device, and a setting it still has is kept', async () => {
    const device: Map<string, unknown> = new Map<string, unknown>([['calendar.side.putAway', false], [GUIDE_MINIMISED_KEY, true]]);
    await forgetRetiredPrefs(async (key: string): Promise<void> => { device.delete(key); });
    expect([...device]).toEqual([[GUIDE_MINIMISED_KEY, true]]);
  });

  it('says so when the device refuses', async () => {
    await expect(forgetRetiredPrefs((): Promise<void> => Promise.reject(new Error('blocked')))).rejects.toThrow('blocked');
  });
});

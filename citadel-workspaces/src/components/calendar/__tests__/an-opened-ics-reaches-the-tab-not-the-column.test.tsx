/**
 * A file opened in the Calendar reaches its tab, never the Calendar beside the page. The member
 * opens an .ics from the file browser while the column shows the Calendar; the page opens the
 * Calendar's tab, and the column steps aside (unmounts) for it. The column used to take the file,
 * being the last to register with the page's inbox, and took the review away with it when it
 * stepped aside: the tab never showed it.
 *
 * The real core, ports, gate, committed manifest and inbox; the core's loader is replaced, as in
 * an-opened-ics-is-reviewed-then-imported.test.tsx (jsdom cannot fetch its binary).
 */
import { act, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import { readManifestBytes, type ManifestReading } from '@/lib/citadel-apps/manifest/manifest-rules';
import { pageOpenedFiles } from '@/lib/citadel-apps/runtime/page-opened-files';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { encodeSettings, SETTINGS_KEY } from '@/lib/calendar/zones';
import { mountCalendarAs, mountColumnAs, mountRig, type MountRig } from './mount-rig';
import type * as CalendarGlue from '../../../../vendor/calendar/calendar_glue.js';

vi.mock('@/lib/calendar/engine/load-calendar-wasm', async () => {
  const { readFileSync: read } = await import('node:fs');
  const { join: joined } = await import('node:path');
  const glue: typeof CalendarGlue = await import('../../../../vendor/calendar/calendar_glue.js');
  return {
    loadCalendarWasm: async (): Promise<typeof CalendarGlue> => {
      glue.initSync({ module: read(joined(process.cwd(), 'public/calendar/calendar_glue_bg.wasm')) });
      return glue;
    },
  };
});

const reading: ManifestReading = readManifestBytes(readFileSync(join(process.cwd(), '..', 'apps/first-party/calendar/manifest.json')));
if (!reading.ok) throw new Error(`the committed Calendar manifest does not read: ${reading.why}`);
const MANIFEST: AppManifest = reading.manifest;
const INSTALL: AppInstall = { app_id: CALENDAR_APP_ID } as AppInstall;
const ICS: string = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
  'BEGIN:VEVENT', 'UID:a@x', 'DTSTART:20240718T140000Z', 'DTEND:20240718T150000Z', 'SUMMARY:Standup', 'END:VEVENT',
  'END:VCALENDAR', '',
].join('\r\n');
const FILE: { name: string; mime: string; bytes: Uint8Array } = { name: 'standup.ics', mime: 'text/calendar', bytes: new TextEncoder().encode(ICS) };

beforeEach((): void => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2024-07-16T15:00:00Z')); });
afterEach((): void => {
  vi.useRealTimers();
  pageOpenedFiles.take(CALENDAR_APP_ID, (): void => undefined)();
});

describe('a file opened in the Calendar', () => {
  it('reaches the tab that opens for it, though the column showed the Calendar when it was opened', async () => {
    const rig: MountRig = mountRig('amy');
    rig.store.put('user', SETTINGS_KEY, encodeSettings({ displayZone: { kind: 'fixed', zone: 'America/New_York' } }));
    render(<Toaster />);
    const unmountColumn: () => void = mountColumnAs(rig.glue, 'amy', INSTALL, MANIFEST);
    await screen.findByTestId('calendar-tab');
    act(() => pageOpenedFiles.offer(CALENDAR_APP_ID, FILE));
    // The page opens the tab; the column steps aside for it.
    unmountColumn();
    mountCalendarAs(rig.glue, 'amy', false, INSTALL, MANIFEST);
    expect(await screen.findByRole('heading', { name: 'Import standup.ics' })).toBeTruthy();
    expect(screen.getAllByTestId('ics-import-review')).toHaveLength(1);
  });
});

/**
 * "Reload app" after the Calendar's core panicked recovers it: a trapped instance is poisoned, so
 * the remount's load (load-calendar-wasm.ts) swaps in a fresh instance of the same module, with
 * no page reload; the glue keeps nothing of the old one, and an engine made over it is refused.
 *
 * Real: the vendored glue over its committed binary (engine-rig.ts initialises it, so the loader's
 * init is the glue's own no-op and nothing is fetched), CalendarEngine, the call edge, the loader,
 * AppBoundary and its screen. The trap is a real one: the core's stack pointer pushed out of its
 * memory, which leaves the instance failing every call afterwards, as a panic's abandoned frame
 * leaves it untrustworthy.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { AppBoundary } from '@/components/office/app-zone/boundary/AppBoundary';
import { installOf } from '@/test/app-manifests';
import * as glue from '../../../../vendor/calendar/calendar_glue.js';
import { CALENDAR_APP_ID } from '../app-id';
import { CalendarEngine } from '../engine/calendar-engine';
import { CalendarPanic } from '../engine/call';
import { intlOffsetAt } from '../engine/intl-offsets';
import { loadCalendarWasm } from '../engine/load-calendar-wasm';
import type { CivilDateTime } from '../generated/CivilDateTime';
import { realEngine } from './engine-rig';

const ENV: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'> = { me: 'alice', managesApps: 'no', data: {} as AppZoneEnvironment['data'] };
const BINARY: Buffer = readFileSync(join(process.cwd(), 'public/calendar/calendar_glue_bg.wasm'));
/** The glue's exports for the instance it holds now (initSync answers with them once initialised). */
const current = (): glue.InitOutput => glue.initSync({ module: BINARY });
const made: CalendarEngine[] = [];

/** What the Calendar does on mount (CalendarMount.tsx): load the core, make an engine, ask it. */
function Probe(): JSX.Element {
  const [engine, setEngine] = useState<CalendarEngine | null>(null);
  const [asks, setAsks] = useState<number>(0);
  useEffect(() => {
    let live: boolean = true;
    loadCalendarWasm().then((g) => {
      const fresh: CalendarEngine = new CalendarEngine(g, intlOffsetAt());
      made.push(fresh);
      if (live) setEngine(fresh);
    }, (error: unknown): void => { throw error; });
    return (): void => { live = false; };
  }, []);
  if (engine === null) return <p>loading</p>;
  const noon: CivilDateTime = engine.civilOf('UTC', 43_200_000n + BigInt(asks));
  return <button type="button" onClick={(): void => setAsks(asks + 1)}>{`minute ${noon.minute}`}</button>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  made.length = 0;
});

describe('Reload app after the Calendar core panicked', () => {
  it('gives working engine calls on a fresh instance, and the old one is let go', async () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    realEngine();
    render(<AppBoundary env={ENV} install={installOf(CALENDAR_APP_ID, 'Workspace')} name="Calendar" surface="visible"><Probe /></AppBoundary>);
    fireEvent.click(await screen.findByText('minute 720'));

    const poisoned: glue.InitOutput = current();
    poisoned.__wbindgen_add_to_stack_pointer(-(2 ** 30));
    fireEvent.click(screen.getByText('minute 720'));
    expect(screen.getByTestId('app-error-screen').textContent).toContain('Calendar stopped');
    expect(() => made[0].civilOf('UTC', 0n)).toThrow(CalendarPanic);

    fireEvent.click(screen.getByTestId('app-error-reload'));
    const after: HTMLElement = await screen.findByText('minute 720');
    fireEvent.click(after);
    await waitFor((): void => { expect(screen.getByText('minute 720')).toBeTruthy(); });
    expect(screen.queryByTestId('app-error-screen')).toBeNull();

    expect(made).toHaveLength(2);
    expect(made[1].civilOf('UTC', 0n).minute).toBe(0);
    expect(current()).not.toBe(poisoned);
    expect(current().memory).not.toBe(poisoned.memory);
    expect(() => made[0].civilOf('UTC', 0n)).toThrow(CalendarPanic);
  });

  it('control: a load with nothing trapped keeps the instance it has', async () => {
    realEngine();
    const before: glue.InitOutput = current();
    await loadCalendarWasm();
    expect(current()).toBe(before);
  });
});

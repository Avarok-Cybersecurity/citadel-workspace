/**
 * The Calendar's core trapping (a Rust panic in its wasm) is the Calendar's own fault: the engine's
 * call edge (engine/call.ts) names it a `CalendarPanic`, so one that nothing caught reaches the
 * Calendar's error screen through its boundary, and no other app's. A refusal and any other error
 * are unchanged.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { AppBoundary } from '@/components/office/app-zone/boundary/AppBoundary';
import { AppFault } from '@/lib/citadel-apps/app-fault';
import { installOf } from '@/test/app-manifests';
import { CALENDAR_APP_ID } from '../app-id';
import { call, CalendarPanic, CalendarRefusal } from '../engine/call';

const trapped = (): unknown => {
  try {
    return call((): unknown => { throw new WebAssembly.RuntimeError('unreachable'); });
  } catch (e: unknown) {
    return e;
  }
};
const ENV: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'> = { me: 'alice', managesApps: 'no', data: {} as AppZoneEnvironment['data'] };
const rejected = (reason: unknown): Event => Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the Calendar core trapping', () => {
  it('is a CalendarPanic, the Calendar\'s own fault; control: a refusal and a plain error are not', () => {
    const panic: unknown = trapped();
    expect(panic).toBeInstanceOf(CalendarPanic);
    expect((panic as AppFault).appId).toBe(CALENDAR_APP_ID);
    expect(() => call((): unknown => { throw { code: 'invalid', detail: null }; })).toThrow(CalendarRefusal);
    expect(() => call((): unknown => { throw new TypeError('x'); })).toThrow(TypeError);
  });

  it('left unhandled, lands on the Calendar\'s error screen; control: not on another app\'s', () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    render(
      <>
        <AppBoundary env={ENV} install={installOf('com.acme.kanban', 'Workspace')} name="Kanban" surface="visible"><p>kanban</p></AppBoundary>
        <AppBoundary env={ENV} install={installOf(CALENDAR_APP_ID, 'Workspace')} name="Calendar" surface="visible"><p>calendar</p></AppBoundary>
      </>,
    );
    act((): void => { window.dispatchEvent(rejected(trapped())); });
    expect(screen.getAllByTestId('app-error-screen')).toHaveLength(1);
    expect(screen.getByTestId('app-error-screen').textContent).toContain('Calendar stopped');
    expect(screen.getByText('kanban')).toBeTruthy();
  });
});

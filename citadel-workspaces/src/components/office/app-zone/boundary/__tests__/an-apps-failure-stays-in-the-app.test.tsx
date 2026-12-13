/**
 * A Citadel App's failure stays inside that app: a render error, its host stopping it, or an
 * unhandled rejection of its own shows the app's error screen in its place while what is beside it
 * stays mounted; "Reload app" mounts it again from nothing; "Uninstall" is offered only to a member
 * who may uninstall the install, and goes through the zone's own Uninstall request.
 *
 * Real: AppBoundary and its screen, AppZone with its hooks (use-placed-app.ts), the zone state, the
 * marketplace's UninstallConfirm. Doubles: the runtime (the seam; it marks its host stopped as the
 * real surface does, zone-surface.ts) and the zone's data port (its answers are the inputs here).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppFault } from '@/lib/citadel-apps/app-fault';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import { installOf, listingOf } from '@/test/app-manifests';
import { AppZone } from '../../AppZone';
import { AppZoneContext, zoneClaims, type AppZoneEnvironment, type AppZoneHandle, type AppZoneRuntime, type ZoneDataPort, type ZoneHost } from '../../app-zone-environment';
import { ANSWER_TAKEN, NO_GLUE, NO_INSTALL, NO_PAGES, NO_TABS } from '../../__tests__/doubles/no-tabs';
import { AppBoundary } from '../AppBoundary';
import { uninstallChoice } from '../uninstall-choice';

const APP: string = 'com.acme.kanban';
const KANBAN: ListedApp = listedApps([listingOf({ id: APP, name: 'Kanban', version: '1.4.0' })])[0];
// Installed by bob: alice may uninstall it only if she manages the workspace's apps.
const INSTALL: AppInstall = installOf(APP, { SelfOnly: 'alice' }, { id: 'i-1', installed_by: 'bob' });

type Uninstalled = { id: string; purge: boolean }[];

function env(managesApps: AppZoneEnvironment['managesApps'], runtime: AppZoneRuntime | null, removed: Uninstalled = []): AppZoneEnvironment {
  const data: ZoneDataPort = {
    listing: async () => ({ ok: true, value: KANBAN }),
    installs: async () => ({ ok: true, value: [INSTALL] }),
    setDisabledForMe: async (_i: string, d: boolean) => ({ ok: true, value: d }),
    surfaceChoices: async () => ({ ok: true, value: new Map() }), setPeerConsentForMe: ANSWER_TAKEN, install: NO_INSTALL,
    uninstall: async (id: string, purge: boolean) => { removed.push({ id, purge }); return { ok: true, value: id }; },
  };
  return {
    nodeId: 'n-1', me: 'alice', ancestors: [], mayInstall: 'no', managesApps, data, runtime, reload: (): void => undefined,
    openLink: (): void => undefined, linkUrl: (): string => '', copyText: async (): Promise<void> => undefined, ...zoneClaims(),
  };
}

/** A runtime whose app the host stops once mounted, with the host's words, as zone-surface.ts marks it. */
function stoppingRuntime(why: string): AppZoneRuntime {
  const mount = (host: ZoneHost): AppZoneHandle => {
    queueMicrotask((): void => {
      host.canvas.textContent = why;
      host.canvas.dataset.appState = 'stopped';
    });
    return { close: async (): Promise<void> => undefined };
  };
  return { mount, mountPane: NO_TABS, mountPage: NO_PAGES, bindGlue: NO_GLUE };
}

let mounts: number = 0;
function Faulty({ throws }: { throws: () => boolean }): JSX.Element {
  mounts += 1;
  if (throws()) throw new Error('render went wrong');
  return <p data-testid="app-body">running</p>;
}

function Page({ children }: { children: JSX.Element }): JSX.Element {
  const [clicks, setClicks] = useState<number>(0);
  return (
    <div>
      <button type="button" data-testid="beside" onClick={(): void => setClicks((n: number) => n + 1)}>beside {clicks}</button>
      {children}
    </div>
  );
}

afterEach(() => {
  cleanup();
  mounts = 0;
  vi.restoreAllMocks();
});

describe('an app that fails', () => {
  it('throwing in render shows its error screen, and what is beside it stays mounted and usable', () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    render(<Page><AppBoundary env={env('no', null)} install={INSTALL} name="Kanban" surface="visible"><Faulty throws={(): boolean => true} /></AppBoundary></Page>);
    expect(screen.getByTestId('app-error-screen').textContent).toContain('Kanban stopped');
    expect(screen.getByTestId('app-error-details').textContent).toContain('render went wrong');
    fireEvent.click(screen.getByTestId('beside'));
    expect(screen.getByTestId('beside').textContent).toBe('beside 1');
  });

  it('Reload app mounts it again from nothing', () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    let failing: boolean = true;
    render(<AppBoundary env={env('no', null)} install={INSTALL} name="Kanban" surface="visible"><Faulty throws={(): boolean => failing} /></AppBoundary>);
    expect(screen.queryByTestId('app-body')).toBeNull();
    const before: number = mounts;
    failing = false;
    fireEvent.click(screen.getByTestId('app-error-reload'));
    expect(screen.getByTestId('app-body').textContent).toBe('running');
    expect(mounts).toBeGreaterThan(before);
  });

  it('its host stopping it (a worker crash, a trap, a refused release) lands on the same screen, with the host\'s words', async () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    const why: string = 'Kanban stopped responding, so it was closed.';
    render(<Page><AppZoneContext.Provider value={env('no', stoppingRuntime(why))}><AppZone app={APP} zone="board" height={300} /></AppZoneContext.Provider></Page>);
    const shown: HTMLElement = await screen.findByTestId('app-error-screen');
    expect(shown.textContent).toContain(why);
    expect(screen.getByTestId('beside')).toBeTruthy();
  });

  it('an unhandled rejection of its own lands on the screen; control: another app\'s is left alone', async () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    render(<AppBoundary env={env('no', null)} install={INSTALL} name="Kanban" surface="visible"><Faulty throws={(): boolean => false} /></AppBoundary>);
    const rejected = (reason: unknown): Event => Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason });
    act((): void => { window.dispatchEvent(rejected(new AppFault('com.other.app', 'KvGet was refused'))); });
    expect(screen.queryByTestId('app-error-screen')).toBeNull();
    act((): void => { window.dispatchEvent(rejected(new AppFault(APP, 'KvGet was refused: {"unavailable":"closed"}'))); });
    expect((await screen.findByTestId('app-error-details')).textContent).toContain('KvGet was refused');
  });
});

describe('reloading a worker app', () => {
  it('starts the new instance only once the one the screen replaced has closed', async () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    let closeOld: () => void = (): void => undefined;
    const mounts: ZoneHost[] = [];
    const mount = (host: ZoneHost): AppZoneHandle => {
      mounts.push(host);
      if (mounts.length === 1) queueMicrotask((): void => { host.canvas.textContent = 'Kanban stopped.'; host.canvas.dataset.appState = 'stopped'; });
      return { close: (): Promise<void> => new Promise<void>((done: () => void): void => { closeOld = done; }) };
    };
    render(<AppZoneContext.Provider value={env('no', { mount, mountPane: NO_TABS, mountPage: NO_PAGES, bindGlue: NO_GLUE })}><AppZone app={APP} zone="board" height={300} /></AppZoneContext.Provider>);
    fireEvent.click(await screen.findByTestId('app-error-reload'));
    await act(async (): Promise<void> => { await Promise.resolve(); });
    expect(mounts).toHaveLength(1);
    await act(async (): Promise<void> => { closeOld(); await Promise.resolve(); });
    await waitFor(() => expect(mounts).toHaveLength(2));
  });
});

describe('uninstalling a failed app', () => {
  it('is not offered to a member who neither installed it nor manages apps', () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    expect(uninstallChoice(env('no', null), INSTALL)).toBeNull();
    expect(uninstallChoice(env('unknown', null), INSTALL)).toBeNull();
    render(<AppBoundary env={env('no', null)} install={INSTALL} name="Kanban" surface="visible"><Faulty throws={(): boolean => true} /></AppBoundary>);
    expect(screen.getByTestId('app-error-reload')).toBeTruthy();
    expect(screen.queryByTestId('app-error-uninstall')).toBeNull();
  });

  it('is offered to the member who installed it', () => {
    expect(uninstallChoice(env('no', null), { ...INSTALL, installed_by: 'alice' })).not.toBeNull();
  });

  it('is offered to a manager, and removes the install through the zone\'s Uninstall with the data choice they made', async () => {
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    const removed: Uninstalled = [];
    render(<AppBoundary env={env('yes', null, removed)} install={INSTALL} name="Kanban" surface="visible"><Faulty throws={(): boolean => true} /></AppBoundary>);
    fireEvent.click(screen.getByTestId('app-error-uninstall'));
    fireEvent.click(screen.getByTestId('apps-uninstall-keep'));
    fireEvent.click(screen.getByTestId('apps-uninstall-go'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Kanban was uninstalled.'));
    expect(removed).toEqual([{ id: 'i-1', purge: false }]);
  });
});

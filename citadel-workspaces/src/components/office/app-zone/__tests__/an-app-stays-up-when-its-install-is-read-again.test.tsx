/**
 * Every apps notice makes the page read its installs again, and each read hands back the same
 * install as a new object. A glue app must stay bound through that: rebinding tore the whole app
 * down and up, so the Calendar showed nothing (its events gone) for a moment and then came back,
 * as the owner saw. The Calendar draws its events only while bound, so a render that reads
 * `binding` after the first bind is a render with zero events on screen; those are counted.
 *
 * The runtime is a recording double, as in a-glue-binding-follows-its-tab.test.tsx.
 */
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import type { GlueInstance } from '@/lib/citadel-apps/host/glue-instance';
import { installOf } from '@/test/app-install-fixture';
import type { AppTabMount, AppZoneRuntime, GlueBound, GlueHandle, GlueTabMount } from '../app-zone-environment';
import { useGlueBinding, type GlueBinding } from '../use-glue-binding';

function recordingRuntime(): { runtime: AppZoneRuntime; binds: GlueTabMount[] } {
  const binds: GlueTabMount[] = [];
  const unused = (): never => { throw new Error('a glue tab draws nothing'); };
  const instance: GlueInstance = { held: new Set() } as unknown as GlueInstance;
  return {
    binds,
    runtime: {
      mount: unused, mountPane: unused, mountPage: unused,
      bindGlue: (tab: GlueTabMount): GlueHandle => {
        binds.push(tab);
        return { ready: Promise.resolve<GlueBound>({ kind: 'bound', instance }), close: async (): Promise<void> => undefined };
      },
    },
  };
}

const STATE: WorkspaceState = { nodes: {}, members: {} } as unknown as WorkspaceState;
function wrapper({ children }: { children: ReactNode }): JSX.Element {
  return <WorkspaceProvider state={STATE}>{children}</WorkspaceProvider>;
}
const MANIFEST: AppManifest = { name: 'Calendar' } as AppManifest;
/** The install as a fresh read returns it: equal in every field, a new object each time. */
const read = (extra: Partial<AppInstall> = {}): AppInstall => installOf('net.avarok.calendar', 'Workspace', { granted: ['storage.node', 'group.topic.subscribe'], ...extra });
const tab = (install: AppInstall): AppTabMount => ({ install, manifest: { ...MANIFEST }, tabId: 'calendar', placed: 'tab', nodeId: 'n1', me: 'amy' });

describe('a glue app whose install is read again', () => {
  it('stays bound through re-reads of the same install: no render with its events gone', async () => {
    const { runtime, binds }: { runtime: AppZoneRuntime; binds: GlueTabMount[] } = recordingRuntime();
    const seen: GlueBinding['kind'][] = [];
    const { rerender }: { rerender: (props: { t: AppTabMount }) => void } = renderHook(({ t }: { t: AppTabMount }): GlueBinding => { const b: GlueBinding = useGlueBinding(runtime, t); seen.push(b.kind); return b; }, { wrapper, initialProps: { t: tab(read()) } });
    await act(async () => { await Promise.resolve(); });
    const firstBound: number = seen.indexOf('bound');
    expect(firstBound).toBeGreaterThan(-1);
    for (let i: number = 0; i < 5; i += 1) {
      rerender({ t: tab(read()) });
      await act(async () => { await Promise.resolve(); });
    }
    expect(seen.slice(firstBound).filter((k) => k === 'binding')).toHaveLength(0);
    expect(binds).toHaveLength(1);
  });

  it('binds again when what was installed changes', async () => {
    const { runtime, binds }: { runtime: AppZoneRuntime; binds: GlueTabMount[] } = recordingRuntime();
    const { rerender }: { rerender: (props: { t: AppTabMount }) => void } = renderHook(({ t }: { t: AppTabMount }): GlueBinding => useGlueBinding(runtime, t), { wrapper, initialProps: { t: tab(read()) } });
    await act(async () => { await Promise.resolve(); });
    rerender({ t: tab(read({ granted: ['storage.node'] })) });
    await act(async () => { await Promise.resolve(); });
    rerender({ t: tab(read({ version: '1.5.0', manifest_sha256: '2'.repeat(64) })) });
    await act(async () => { await Promise.resolve(); });
    expect(binds.map((b) => [b.install.version, b.install.granted.length])).toEqual([['1.4.0', 2], ['1.4.0', 1], ['1.5.0', 2]]);
  });
});

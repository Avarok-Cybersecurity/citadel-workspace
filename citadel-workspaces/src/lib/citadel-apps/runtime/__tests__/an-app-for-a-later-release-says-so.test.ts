/** An installed app whose release asks for a capability this page does not have: said plainly, and never started. */
import { afterEach, describe, expect, it } from 'vitest';
import type { CapabilityRequest } from 'citadel-workspace-client-ts';
import { cap } from '@/test/app-manifests';
import { until } from '../../host/__tests__/in-process';
import { FakeRuntimeKernel, hostOf, kvAtInit, release, rig, slotsOf, zoneOf, type Rig } from './runtime-rig';

let rigs: Rig[] = [];
afterEach(() => {
  rigs.forEach((r: Rig) => r.close());
  rigs = [];
  document.body.innerHTML = '';
});

describe('an app for a later release of the page', () => {
  it('says what helps, instead of calling its manifest broken', async () => {
    const later: CapabilityRequest = { ...cap('canvas'), cap: 'ui.later' as CapabilityRequest['cap'] };
    const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(kvAtInit(), [], { capabilities: [cap('canvas'), later] }));
    const r: Rig = rig(kernel);
    rigs.push(r);
    const host: HTMLDivElement = hostOf(320);
    // The page was listed the release before it, which it reads; the server's current one is the later.
    r.runtime.mount(slotsOf(host), zoneOf(release(kvAtInit(), [])));
    await until(() => host.dataset.appState === 'stopped', 4000);
    expect(host.textContent).toBe('Kanban needs a newer version of Citadel Workspace, so it was not started. Ask a workspace admin to update.');
    expect(r.sent).toEqual([]);
  });
});

/**
 * The App Store under test: the real store view (AppStore.tsx) over the contract fake of the kernel, a static
 * catalogue served from a string, a clock that moves only when the test moves it, and a viewer
 * whose permissions the test names.
 */
import { fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import type { AppListing } from 'citadel-workspace-client-ts';
import { AppStore } from '../../store/AppStore';
import type { MarketplaceDeps, MarketplaceViewer } from '../marketplace-types';
import type { AppStoreRequest } from '@/lib/citadel-apps/app-store-request';
import type { Tri } from '@/lib/citadel-apps/scope-options';
import { FakeAppsKernel, type FakeKernelWorld } from '@/test/apps-kernel-fake';
import { ManualClock } from '@/lib/cdoc/collab/__tests__/doubles/manual-clock';

export const ROOT: string = 'workspace-root';

export interface Harness {
  kernel: FakeAppsKernel;
  deps: MarketplaceDeps;
  clock: ManualClock;
}

export function catalogueText(listings: readonly AppListing[]): string {
  return JSON.stringify({
    format: 1, catalogue_version: 1,
    entries: listings.map((l: AppListing) => {
      const bytes: Uint8Array = Uint8Array.from(l.manifest_bytes);
      const m: { id: string; version: string } = JSON.parse(new TextDecoder().decode(bytes)) as { id: string; version: string };
      return { id: m.id, version: m.version, manifest_url: 'https://acme.example/m.json', manifest_base64: btoa(String.fromCharCode(...bytes)), signature: l.signature };
    }),
  });
}

export function harness(world: Partial<FakeKernelWorld>, globalCatalogue: string | Error): Harness {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'alice', visible: [], hidden: [], installs: [], permissions: new Set(['AppInstall']), disabled: new Set(), ...world });
  const clock: ManualClock = new ManualClock();
  const deps: MarketplaceDeps = {
    transport: kernel,
    fetchText: async (): Promise<string> => { if (globalCatalogue instanceof Error) throw globalCatalogue; return globalCatalogue; },
    clock,
  };
  return { kernel, deps, clock };
}

export function viewerHolding(held: ReadonlySet<string>, over: Partial<MarketplaceViewer> = {}): MarketplaceViewer {
  return {
    // Not opened from a chat: a test that is passes `chat` in `over`.
    me: 'alice', rootId: ROOT, nodeId: 'n-1', chat: null, nodeName: (id: string): string | null => (id === 'n-1' ? 'Engineering' : null),
    // n-1 sits directly under the workspace root.
    ancestors: (id: string): readonly string[] => (id === 'n-1' ? [ROOT] : []),
    authority: { holds: (p: string): Tri => (held.has(p) ? 'yes' : 'no') },
    reach: () => ({ people: 7, pagesBelow: 3 }), members: ['alice', 'bob', 'carol'], serverAddress: null, origin: 'https://work.example',
    ...over,
  };
}

export function openStore(h: Harness, viewer: MarketplaceViewer, request: AppStoreRequest = { kind: 'browse' }, onLeave: () => void = (): void => undefined): RenderResult {
  return render(<AppStore request={request} deps={h.deps} viewer={viewer} onLeave={onLeave} />);
}

/** The store's Browse view, where every listing is (it opens on Featured). */
export function toBrowse(): void {
  fireEvent.mouseDown(screen.getByTestId('apps-tab-browse'));
}

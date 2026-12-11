/**
 * In the everything view, a change on another page re-reads that page. Its events stay on screen
 * until the new set arrives: marked loading in between, they left the screen (listed-reads.ts shows
 * only ready loads) and came back, a flicker on every change. Over the real ports, gate and core
 * (tree-rig.ts); the kernel's StorageChanged is sent by the test.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StorageChange } from '@/lib/citadel-apps/host/glue-instance';
import { installOf } from '@/test/app-install-fixture';
import type { PageNode } from '@/lib/citadel-apps/runtime/nodes-port';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { CALENDAR_APP_ID } from '../app-id';
import type { CalendarEngine } from '../engine/calendar-engine';
import type { CalendarPorts } from '../ports';
import { accessibleSources, type CalendarSource } from '../sources/calendar-sources';
import { useEverything, type SourceLoad } from '../sources/use-everything';
import { event, realEngine } from './engine-rig';
import { member, TopicGroup, treeOf, type Member } from './tree-rig';

const engine: CalendarEngine = realEngine();
const tree: Record<string, PageNode> = treeOf({ [WORKSPACE_ROOT_ID]: null, n1: WORKSPACE_ROOT_ID, n2: WORKSPACE_ROOT_ID });
const sources: CalendarSource[] = accessibleSources({
  installs: [installOf(CALENDAR_APP_ID, 'Workspace', { id: 'ws' })], me: 'amy',
  pages: [{ id: 'n1', name: 'Planning', parentId: null }, { id: 'n2', name: 'Design', parentId: null }], chatLabel: (c) => c.kind,
});

describe("a page's re-read in the everything view", () => {
  it('never shows that page with zero events while the new set is read', async () => {
    const amy: Member = member('amy', new Map(), tree, new TopicGroup());
    amy.store.put({ node: { node_id: 'n2' } }, 'cal/event/crit', engine.encodeEvent(event({ id: 'crit', origin_node: 'n2', title: 'Design crit' })));
    let announce: (change: StorageChange) => void = () => {};
    const ports: CalendarPorts = { ...amy.ports, onStorageChanged: (l: (change: StorageChange) => void) => { announce = l; return (): void => {}; } };
    const seen: SourceLoad['kind'][] = [];
    const { result } = renderHook(() => {
      const loads: ReadonlyMap<string, SourceLoad> = useEverything(ports, engine, sources, 'page:n1', true, null);
      const design: SourceLoad | undefined = loads.get('page:n2');
      if (design !== undefined) seen.push(design.kind);
      return loads;
    });
    await waitFor(() => expect(result.current.get('page:n2')?.kind).toBe('ready'));
    const firstReady: number = seen.indexOf('ready');
    amy.store.put({ node: { node_id: 'n2' } }, 'cal/event/sync', engine.encodeEvent(event({ id: 'sync', origin_node: 'n2', title: 'Design sync' })));
    act(() => announce({ backend: { node: { node_id: 'n2' } }, key: 'cal/event/sync' }));
    await waitFor(() => {
      const load: SourceLoad | undefined = result.current.get('page:n2');
      expect(load?.kind === 'ready' ? load.entries.length : 0).toBe(2);
    });
    expect(seen.slice(firstReady).filter((k) => k !== 'ready')).toEqual([]);
  });
});

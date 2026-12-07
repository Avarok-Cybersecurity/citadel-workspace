/**
 * A Calendar opened on the workspace's own page lists that page as one of its calendars, named
 * after the workspace, before its installs are known and after, whatever scope reaches it. The
 * sidebar never holds the workspace's page as a node (it is a sentinel on the server), which made
 * the Calendar's own place missing from its list and crashed the whole workspace on load.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { contextSource, MINE_ID, type CalendarContext, type CalendarSource } from '@/lib/calendar/sources/calendar-sources';
import { useCalendarPlaces, type CalendarPlaces, type PlaceNode } from '../use-calendar-places';

const node = (id: string, parent_id: string | null, children: string[]): PlaceNode => ({ id, name: id.toUpperCase(), parent_id, children });
// As the sidebar holds them: no workspace node; one top-level space says no parent, the other the sentinel.
const NODES: Record<string, PlaceNode> = { eng: node('eng', null, ['eng-1']), 'eng-1': node('eng-1', 'eng', []), ops: node('ops', WORKSPACE_ROOT_ID, []) };
const ROOT: CalendarContext = { kind: 'page', nodeId: WORKSPACE_ROOT_ID };
const ROOT_SOURCE: string = `page:${WORKSPACE_ROOT_ID}`;

const places = (installs: readonly { scope: InstallScope }[] | null, context: CalendarContext = ROOT): CalendarPlaces =>
  renderHook(() => useCalendarPlaces(installs, 'alice', context, NODES, 'Acme')).result.current;
const ids = (p: CalendarPlaces): string[] => p.sources.map((s: CalendarSource) => s.id);

afterEach(() => vi.restoreAllMocks());

describe('the Calendar opened on the workspace\'s own page', () => {
  it('before its installs are known, lists that page, named after the workspace, as its context', () => {
    const p: CalendarPlaces = places(null);
    expect(p.context).toMatchObject({ id: ROOT_SOURCE, kind: 'page', label: 'Acme', nodeId: WORKSPACE_ROOT_ID });
    expect(ids(p)).toEqual([MINE_ID, ROOT_SOURCE]);
  });

  it('installed for the whole workspace: the workspace\'s page first, then every space below it', () => {
    const p: CalendarPlaces = places([{ scope: 'Workspace' }]);
    expect(p.context.id).toBe(ROOT_SOURCE);
    expect(ids(p)).toEqual([MINE_ID, ROOT_SOURCE, 'page:eng', 'page:eng-1', 'page:ops']);
  });

  it('installed on the workspace\'s page and below: reaches it and every space, whichever parent a space names', () => {
    const p: CalendarPlaces = places([{ scope: { NodeTree: WORKSPACE_ROOT_ID } }]);
    expect(p.context.id).toBe(ROOT_SOURCE);
    expect(ids(p)).toEqual([MINE_ID, ROOT_SOURCE, 'page:eng', 'page:eng-1', 'page:ops']);
  });

  it('installed on the workspace\'s page alone: that page, and no space below it', () => {
    const p: CalendarPlaces = places([{ scope: { Node: WORKSPACE_ROOT_ID } }]);
    expect(p.context.label).toBe('Acme');
    expect(ids(p)).toEqual([MINE_ID, ROOT_SOURCE]);
  });

  it('keeps the place it opened on once installs are known, even if none of them names it', () => {
    const p: CalendarPlaces = places([{ scope: { SelfOnly: 'alice' } }], { kind: 'page', nodeId: 'eng' });
    expect(p.context.id).toBe('page:eng');
  });

  it('names the workspace\'s page in the tree the panes name events by', () => {
    expect(places(null).tree[WORKSPACE_ROOT_ID]?.name).toBe('Acme');
  });
});

describe('a context missing from the sources', () => {
  it('degrades to the member\'s own calendar and says which id, rather than failing the render', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    const mine: CalendarSource = { id: MINE_ID, kind: 'mine', label: 'My own events', tint: 'violet', nodeId: null };
    expect(contextSource({ kind: 'page', nodeId: 'gone' }, [mine])).toBe(mine);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('page:gone'));
  });
});

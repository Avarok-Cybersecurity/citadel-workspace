/**
 * The store's lists: one entry per app (a workspace listing standing in for the global one),
 * a category and a search narrowing it, "from this workspace" as a filter, the apps installed
 * most here first, and a Citadel app featured, one not yet installed before one that is.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { listedApps, type ListedApp } from '../../listing-model';
import { listingOf, installOf, OTHER_KEY, PUBLISHER_KEY } from '@/test/app-manifests';
import { distinctApps, featuredApp, filterApps, mostInstalledFirst, STORE_CATEGORIES, type StoreFilter } from '../catalogue-view';

const ALL: StoreFilter = { query: '', category: null, workspaceOnly: false };
const apps: ListedApp[] = listedApps([
  listingOf({ id: 'dev.poll', name: 'Quick Poll', summary: 'Vote in a chat', categories: ['communication'] }),
  listingOf({ id: 'dev.lanes', name: 'Lanes', summary: 'Cards in lanes', categories: ['planning'] }),
  listingOf({ id: 'dev.lanes', name: 'Lanes (ours)', summary: 'Cards in lanes', categories: ['planning'] }, 'workspace'),
  listingOf({ id: 'dev.agenda', name: 'Agenda', summary: 'Meeting notes', categories: ['communication'], key: OTHER_KEY }),
]);
const ids = (list: readonly ListedApp[]): string[] => list.map((a: ListedApp) => `${a.origin}:${a.manifest.id}`);

describe('the store lists', () => {
  it('has the registry’s ten categories', () => {
    expect(STORE_CATEGORIES).toHaveLength(10);
  });

  it('lists each app once, the workspace’s listing before the global one', () => {
    expect(ids(distinctApps(apps)).sort()).toEqual(['global:dev.agenda', 'global:dev.poll', 'workspace:dev.lanes']);
  });

  it('narrows by category, by search, and to this workspace', () => {
    expect(ids(filterApps(apps, { ...ALL, category: 'communication' }, []))).toEqual(['global:dev.agenda', 'global:dev.poll']);
    expect(ids(filterApps(apps, { ...ALL, query: 'vote' }, []))).toEqual(['global:dev.poll']);
    expect(ids(filterApps(apps, { ...ALL, query: 'communication' }, []))).toEqual(['global:dev.agenda', 'global:dev.poll']);
    expect(ids(filterApps(apps, { ...ALL, workspaceOnly: true }, []))).toEqual(['workspace:dev.lanes']);
    expect(filterApps(apps, { ...ALL, query: 'nothing like it' }, [])).toEqual([]);
  });

  it('puts what this workspace installs most first, then by name', () => {
    const installs: AppInstall[] = [installOf('dev.poll', 'Workspace'), installOf('dev.poll', { SelfOnly: 'bob' }), installOf('dev.agenda', 'Workspace')];
    expect(ids(mostInstalledFirst(distinctApps(apps), installs))).toEqual(['global:dev.poll', 'global:dev.agenda', 'workspace:dev.lanes']);
    expect(ids(mostInstalledFirst(distinctApps(apps), []))).toEqual(['global:dev.agenda', 'workspace:dev.lanes', 'global:dev.poll']);
  });

  it('features a first-party app, one not yet installed first, and none when there is none', () => {
    const ours = (key: string): boolean => key === PUBLISHER_KEY;
    expect(featuredApp(apps, [], ours)?.manifest.id).toBe('dev.lanes');
    expect(featuredApp(apps, [installOf('dev.lanes', 'Workspace')], ours)?.manifest.id).toBe('dev.poll');
    expect(featuredApp(apps, [], () => false)).toBeNull();
  });
});

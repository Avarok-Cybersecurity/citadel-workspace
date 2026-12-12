/**
 * The store's listings under its filter (a search, a category, "from this workspace"), and the
 * states around them: loading, nothing listed, nothing found, and a source that could not be read.
 * Opened from a space's "+", it lists only the apps that can be a tab there, most likely first
 * (listing-for-tab.ts), each with its way to become one.
 */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { filterApps, type StoreFilter } from '@/lib/citadel-apps/store/catalogue-view';
import { appsForTab, tabStanding, type TabReach } from '@/lib/citadel-apps/listing-for-tab';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { ListingCard, type TabAction } from './ListingCard';
import type { MarketplaceData } from './use-marketplace-data';

/** The tab view: where the tab goes, and what its two actions do. */
export interface TabBrowse {
  reach: TabReach;
  nodeName: string | null;
  /** An app is being added; its card's action waits. */
  adding: string | null;
  add: (app: ListedApp) => void;
  installAndAdd: (app: ListedApp) => void;
}

interface AppsBrowseProps {
  data: MarketplaceData;
  filter: StoreFilter;
  onOpen: (app: ListedApp) => void;
  tab: TabBrowse | null;
}

function actionFor(app: ListedApp, tab: TabBrowse): TabAction {
  const covering: boolean = tabStanding(app.manifest.id, tab.reach) === 'covering';
  return {
    label: covering ? 'Add as a tab' : 'Install and add',
    run: (): void => (covering ? tab.add(app) : tab.installAndAdd(app)),
    busy: tab.adding !== null,
  };
}

function emptyCopy(filter: StoreFilter, tab: TabBrowse | null): string {
  if (tab !== null) return filter.workspaceOnly ? 'Nothing published to this workspace can be a tab here yet.' : 'No app can be a tab here yet.';
  return filter.workspaceOnly ? 'No apps have been published to this workspace yet.' : 'No apps are listed yet.';
}

/** Why the listings may be incomplete: either source that could not be read. */
function problemOf(data: MarketplaceData): string | null {
  if (data.serverProblem !== null) return refusalCopy(data.serverProblem);
  return data.globalProblem === null ? null : 'The global catalogue could not be loaded.';
}

export function AppsBrowse({ data, filter, onOpen, tab }: AppsBrowseProps): JSX.Element {
  const unfiltered: StoreFilter = { query: '', category: null, workspaceOnly: filter.workspaceOnly };
  const base: ListedApp[] = filterApps(data.apps, unfiltered, data.installs);
  const listed: ListedApp[] = tab === null ? base : appsForTab(base, tab.reach);
  const shown: Set<string> = new Set(filterApps(data.apps, filter, data.installs).map((a: ListedApp) => a.manifest.id));
  const found: ListedApp[] = listed.filter((a: ListedApp) => shown.has(a.manifest.id));
  const problem: string | null = problemOf(data);
  const installedOf = (id: string): AppInstall | null => data.installs.find((i: AppInstall) => i.app_id === id) ?? null;

  return (
    <div className="flex flex-col gap-[12px]" data-testid="apps-browse">
      {tab !== null && (
        <h3 className="break-words text-sm font-medium text-foreground" data-testid="apps-browse-for-tab">
          Apps that can be a tab in {tab.nodeName === null ? 'this space' : `“${tab.nodeName}”`}
        </h3>
      )}
      {problem !== null && <p role="alert" className="text-sm text-destructive-emphasis" data-testid="apps-browse-problem">{problem}</p>}
      {data.loading ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="apps-browse-loading">Loading apps…</p>
      ) : listed.length === 0 ? (
        <p className="py-[12px] text-sm text-muted-foreground" data-testid="apps-browse-empty">{emptyCopy(filter, tab)}</p>
      ) : found.length === 0 ? (
        <p className="py-[12px] text-sm text-muted-foreground" data-testid="apps-browse-none-found">{filter.query === '' ? 'No apps in this category yet.' : `No apps match “${filter.query}”.`}</p>
      ) : (
        <ul className="flex flex-col gap-[8px]">
          {found.map((app: ListedApp) => (
            <ListingCard key={`${app.origin}:${app.manifest.id}`} app={app} installed={installedOf(app.manifest.id)} rating={data.ratings.get(app.manifest.id) ?? null} onOpen={onOpen} tab={tab === null ? null : actionFor(app, tab)} />
          ))}
        </ul>
      )}
    </div>
  );
}

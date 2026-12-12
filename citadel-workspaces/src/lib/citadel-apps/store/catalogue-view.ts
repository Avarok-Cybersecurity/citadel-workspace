/**
 * What the store lists, and in which order: the registry's ten categories, a search over name,
 * summary and categories (listing-model.ts), "from this workspace" as a filter, the apps this
 * workspace installs most first, and one Citadel app to feature. Pure.
 */
import type { AppCategory, AppInstall } from 'citadel-workspace-client-ts';
import { searchApps, type ListedApp } from '../listing-model';
import { isFirstPartyKey } from '../first-party/publisher-keys';

export const STORE_CATEGORIES: readonly AppCategory[] = [
  'planning', 'productivity', 'communication', 'documents', 'files', 'developer', 'design', 'data', 'integrations', 'utilities',
];

export const CATEGORY_LABEL: { readonly [K in AppCategory]: string } = {
  planning: 'Planning', productivity: 'Productivity', communication: 'Communication', documents: 'Documents', files: 'Files',
  developer: 'Developer', design: 'Design', data: 'Data', integrations: 'Integrations', utilities: 'Utilities',
};

export interface StoreFilter {
  readonly query: string;
  readonly category: AppCategory | null;
  /** Only apps published to this workspace's own registry. */
  readonly workspaceOnly: boolean;
}

/** One entry per app id: a workspace listing stands in for the global one of the same app. */
export function distinctApps(apps: readonly ListedApp[]): ListedApp[] {
  const byId: Map<string, ListedApp> = new Map();
  for (const app of apps) {
    const held: ListedApp | undefined = byId.get(app.manifest.id);
    if (held === undefined || (held.origin === 'global' && app.origin === 'workspace')) byId.set(app.manifest.id, app);
  }
  return [...byId.values()];
}

/** How many installs of each app reach this person: the store's "most installed here". */
function installCounts(installs: readonly AppInstall[]): Map<string, number> {
  const counts: Map<string, number> = new Map();
  for (const i of installs) counts.set(i.app_id, (counts.get(i.app_id) ?? 0) + 1);
  return counts;
}

/** `apps` with the most installed here first, then by name; a stable, total order. */
export function mostInstalledFirst(apps: readonly ListedApp[], installs: readonly AppInstall[]): ListedApp[] {
  const counts: Map<string, number> = installCounts(installs);
  return [...apps].sort((a: ListedApp, b: ListedApp) =>
    (counts.get(b.manifest.id) ?? 0) - (counts.get(a.manifest.id) ?? 0)
    || a.manifest.name.localeCompare(b.manifest.name)
    || a.manifest.id.localeCompare(b.manifest.id));
}

export function filterApps(apps: readonly ListedApp[], filter: StoreFilter, installs: readonly AppInstall[]): ListedApp[] {
  const inOrigin: ListedApp[] = filter.workspaceOnly ? apps.filter((a: ListedApp) => a.origin === 'workspace') : distinctApps(apps);
  const inCategory: ListedApp[] = filter.category === null ? inOrigin : inOrigin.filter((a: ListedApp) => a.manifest.categories.includes(filter.category as AppCategory));
  return mostInstalledFirst(searchApps(inCategory, filter.query), installs);
}

/** The Citadel app to feature: a first-party one, one not yet installed here before one that is. */
export function featuredApp(apps: readonly ListedApp[], installs: readonly AppInstall[], firstParty: (key: string) => boolean = isFirstPartyKey): ListedApp | null {
  const ours: ListedApp[] = distinctApps(apps).filter((a: ListedApp) => firstParty(a.manifest.publisher.mldsa65_public_key));
  const had: Set<string> = new Set(installs.map((i: AppInstall) => i.app_id));
  const sorted: ListedApp[] = [...ours].sort((a: ListedApp, b: ListedApp) => Number(had.has(a.manifest.id)) - Number(had.has(b.manifest.id)) || a.manifest.name.localeCompare(b.manifest.name));
  return sorted[0] ?? null;
}

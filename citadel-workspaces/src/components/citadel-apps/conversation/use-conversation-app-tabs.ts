/**
 * A conversation's app tabs: one per app installed into it (placement.ts), named by its listing,
 * read through the zone environment the conversation provides (ConversationApps.tsx) and read again
 * whenever an install changes. Unknown or unreadable installs give no app tabs: the conversation
 * itself never waits on its apps.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import type { ChatTab } from '@/components/p2p/ChatTabBar';
import { conversationAppIds, type ConversationPlace } from '@/lib/citadel-apps/placement';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { useInstallsHere } from '@/components/office/tabs/use-installs-here';
import { withTabs, type InstallsHere } from '@/lib/node-tabs/installed-tabs';

/** The tab id of an app's tab in a conversation; never a document's (`doc-…`) nor Messages. */
export const appTabId = (appId: string): string => `app:${appId}`;

export function appOfTab(tabId: string): string | null {
  return tabId.startsWith('app:') ? tabId.slice(4) : null;
}

export function useConversationAppTabs(place: ConversationPlace | null): readonly ChatTab[] {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const here: InstallsHere = useInstallsHere(place === null ? null : env);
  const ids: string[] = useMemo((): string[] => (place === null || here.kind === 'unknown' ? [] : conversationAppIds(withTabs(here.installs, here.tabless), place, here.me)), [place, here]);
  const key: string = ids.join('\n');
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (env === null || key === '') return undefined;
    let live: boolean = true;
    void Promise.all(key.split('\n').map(async (appId: string): Promise<[string, string]> => {
      const r: AppsResult<ListedApp> = await env.data.listing(appId);
      return [appId, r.ok ? r.value.manifest.name : appId];
    })).then((named: [string, string][]): void => { if (live) setNames(new Map(named)); });
    return (): void => { live = false; };
  }, [env, key]);
  return useMemo((): ChatTab[] => ids.map((appId: string): ChatTab => ({ id: appTabId(appId), type: 'app', title: names.get(appId) ?? 'App' })), [ids, names]);
}

/**
 * The everything view's reader of the chats the member is in (chat-reads.ts), over the page's
 * runtime: each read binds that chat's Calendar install for as long as the read takes. Null while
 * the page cannot bind (no runtime yet), the installs are unknown or the core is not loaded.
 */
import { useMemo } from 'react';
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import type { AppZoneEnvironment, AppZoneRuntime, FirstPartyWorld, GlueHandle } from '@/components/office/app-zone/app-zone-environment';
import { useFirstPartyWorld } from '@/components/office/app-zone/use-glue-binding';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { chatOfScope, sourceIdOf } from '@/lib/calendar/sources/calendar-sources';
import { chatReader, type ChatReader } from '@/lib/calendar/sources/chat-reads';
import { pageAppsPushes } from '@/lib/citadel-apps/runtime/page-pushes';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

/** What the read's binding is named, as a tab's id names what it binds. */
const READ_TAB: string = 'everything';

export function useChatReader(env: AppZoneEnvironment | null, installs: readonly AppInstall[] | null, manifest: AppManifest, me: string, engine: CalendarEngine | null): ChatReader | null {
  const firstParty: FirstPartyWorld = useFirstPartyWorld();
  const runtime: AppZoneRuntime | null = env?.runtime ?? null;
  return useMemo((): ChatReader | null => {
    if (runtime === null || installs === null || engine === null) return null;
    const chats: Map<string, AppInstall> = new Map();
    for (const install of installs) {
      const chat: ChatPlace | null = chatOfScope(install.scope, me);
      if (chat !== null) chats.set(sourceIdOf({ kind: 'chat', chat }), install);
    }
    const bind = (install: AppInstall): GlueHandle => runtime.bindGlue({ install, manifest, tabId: READ_TAB, placed: 'tab', nodeId: WORKSPACE_ROOT_ID, me, firstParty });
    return chatReader(chats, bind, engine, pageAppsPushes);
  }, [runtime, installs, manifest, me, engine, firstParty]);
}

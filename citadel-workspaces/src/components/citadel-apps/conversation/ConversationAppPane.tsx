/**
 * An app tab's panel in a conversation (a chat, or the member's Scratchpad): the install made into
 * this conversation (conversation-app-view.ts), run as a space's app tab runs (app-tab-hosts.tsx),
 * inside the zone environment the conversation provides (ConversationApps.tsx). A chat's Calendar
 * is its own panel (ChatCalendarHere), which knows the chat it shows. Removing a tab is uninstalling
 * the app from the conversation, in the store's Installed list.
 */
import { lazy, Suspense, useCallback, useContext, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import { glueTab, mountFor, type GlueTabLoader } from '@/lib/citadel-apps/first-party/registry';
import { conversationAppView, conversationCloseReason, type ConversationAppView } from '@/lib/citadel-apps/conversation-app-view';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { recordDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { useZoneFacts } from '@/components/office/app-zone/use-zone-facts';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import { GlueTab, RuntimeTab } from '@/components/office/app-zone/app-tab-hosts';

const ChatCalendarHere: React.LazyExoticComponent<(props: { chat: ChatPlace; me: string }) => JSX.Element> = lazy(() =>
  import('@/components/calendar/chat/chat-calendar-here').then((m) => ({ default: m.ChatCalendarHere })));

/** What a conversation's binding is named, as a space's tab id names what it binds. */
/** The tab id of an app shown as the conversation's tab; its side panel uses its own. */
export const CONVERSATION_TAB: string = 'chat';

function Say({ children, alert = false }: { children: React.ReactNode; alert?: boolean }): JSX.Element {
  return <p role={alert ? 'alert' : 'status'} className={`m-[16px] text-sm ${alert ? 'text-destructive-emphasis' : 'text-muted-foreground'}`}>{children}</p>;
}

function TurnedOff({ env, install }: { env: AppZoneEnvironment; install: AppInstall }): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);
  const turnOn = async (): Promise<void> => {
    setFailed(false);
    const r: Awaited<ReturnType<AppZoneEnvironment['data']['setDisabledForMe']>> = await env.data.setDisabledForMe(install.id, false);
    if (r.ok) recordDisabledForMe(install.id, false); else setFailed(true);
  };
  return (
    <div className="m-[16px] flex flex-col items-start gap-3">
      <p className="text-sm text-foreground">You turned this app off here.</p>
      <Button variant="outline" className="min-h-[44px] rounded-xl" onClick={(): void => { void turnOn(); }} data-testid="conversation-app-turn-on">Turn it back on</Button>
      {failed && <Say alert>It could not be turned back on. Try again in a moment.</Say>}
    </div>
  );
}

function Running({ env, view, reasonFor, tabId }: { env: AppZoneEnvironment; view: Extract<ConversationAppView, { kind: 'ready' }>; reasonFor: (running: AppInstall) => CloseReason; tabId: string }): JSX.Element {
  const { install, manifest } = view;
  const me: string = env.me ?? '';
  const mounts: ReturnType<typeof mountFor> = mountFor(manifest.sdk.abi);
  const load: GlueTabLoader | null = mounts === 'glue' ? glueTab(manifest.id) : null;
  if (env.runtime === null || (mounts !== 'worker' && load === null)) return <Say alert>{manifest.name} cannot run in this browser.</Say>;
  return mounts === 'worker' || load === null
    ? <RuntimeTab env={env} runtime={env.runtime} install={install} manifest={manifest} reasonFor={reasonFor} tabId={tabId} placed="tab" nodeId={env.nodeId} me={me} file={null} card={false} />
    : <GlueTab env={env} runtime={env.runtime} load={load} tab={{ install, manifest, nodeId: env.nodeId, me, tabId, placed: 'tab' }} />;
}

function ConversationApp({ env, appId, place, tabId }: { env: AppZoneEnvironment; appId: string; place: ConversationPlace; tabId: string }): JSX.Element {
  const facts: ZoneFacts = useZoneFacts(env, appId);
  const view: ConversationAppView = conversationAppView(facts, place, appId);
  // What this commit shows, recorded before the passive cleanup that closes the app (zone-close-reason.ts).
  const next: MutableRefObject<{ facts: ZoneFacts; view: ConversationAppView }> = useRef({ facts, view });
  useLayoutEffect((): void => { next.current = { facts, view }; });
  const reasonFor: (running: AppInstall) => CloseReason = useCallback((running: AppInstall): CloseReason => conversationCloseReason(running, next.current.facts, next.current.view), []);
  switch (view.kind) {
    case 'loading': return <Say>Opening the app…</Say>;
    case 'failed': return <div className="m-[16px] flex flex-col items-start gap-2"><Say alert>The app could not be read.</Say><Button variant="outline" className="min-h-[44px]" onClick={env.reload}>Try again</Button></div>;
    case 'unavailable': return <Say>This workspace does not offer this app.</Say>;
    case 'absent': return <Say>{view.app.manifest.name} is no longer added here.</Say>;
    case 'disabled': return <TurnedOff env={env} install={view.install} />;
    case 'waiting': return <Say>This app is waiting for an admin.</Say>;
    case 'ready': return <Running env={env} view={view} reasonFor={reasonFor} tabId={tabId} />;
  }
}

export function ConversationAppPane({ appId, place, tabId }: { appId: string; place: ConversationPlace; tabId: string }): JSX.Element {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  if (env === null) return <Say alert>This app can only be shown in a conversation.</Say>;
  if (env.me === null) return <Say>Opening the app…</Say>;
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto" data-testid="conversation-app-pane" data-app-id={appId}>
      {appId === CALENDAR_APP_ID && place.kind === 'chat'
        ? <Suspense fallback={<Say>Opening this chat’s Calendar…</Say>}><ChatCalendarHere chat={place.chat} me={env.me} /></Suspense>
        : <ConversationApp env={env} appId={appId} place={place} tabId={tabId} />}
    </div>
  );
}

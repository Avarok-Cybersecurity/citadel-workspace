/**
 * A chat's Calendar, as its header opens it (ChatCalendarButton.tsx): the chat's own install of the
 * Calendar, found by the chat it names (chat-calendar-view.ts), bound through the page's runtime as
 * an app tab is (use-glue-binding.ts) and shown on the chat (CalendarCore). A chat without one says
 * so and offers to add it there, through the marketplace opened on this chat. Loaded only when
 * opened, so a chat that never opens its Calendar costs no Calendar code. Any member of the
 * chat adds it from here themselves (chat-install.ts); the marketplace stays the way to choose
 * otherwise.
 */
import { useContext, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppZonePage } from '@/components/office/app-zone/AppZonePage';
import { AppZoneContext, type AppZoneEnvironment, type AppZoneRuntime } from '@/components/office/app-zone/app-zone-environment';
import { pageZoneRuntime } from '@/components/office/app-zone/lazy-runtime';
import { useGlueBinding, type GlueBinding } from '@/components/office/app-zone/use-glue-binding';
import { useZoneFacts } from '@/components/office/app-zone/use-zone-facts';
import { openAppsModal } from '@/lib/citadel-apps/apps-modal-store';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { chatCalendarChoice } from '@/lib/calendar/chat-install';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { recordDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { chatCalendarView, type ChatCalendarView } from '@/lib/calendar/chat-calendar-view';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { CalendarCore } from '../CalendarMount';
import { ChatCalendarRemove } from './ChatCalendarRemove';
import { UnreadablePanel } from '../UnreadablePanel';
import { AppBoundary } from '@/components/office/app-zone/boundary/AppBoundary';

/** What the chat's binding is named, as a tab's id names what it binds. */
const CHAT_TAB: string = 'chat';

interface ChatCalendarProps {
  readonly chat: ChatPlace;
  readonly me: string;
  /** Drawn in a narrow column (the Calendar beside the page): it opens on Agenda whatever the window's width. */
  readonly narrow: boolean;
}

/** Where focus goes once the Calendar the member just added opens, so a keyboard user is not dropped to the page. */
const focusOnMount = (el: HTMLDivElement | null): void => { el?.focus(); };

function Say({ children }: { children: React.ReactNode }): JSX.Element {
  return <p role="status" className="m-[16px] text-sm text-muted-foreground">{children}</p>;
}

function Running({ runtime, view, chat, me, narrow }: { runtime: AppZoneRuntime; view: Extract<ChatCalendarView, { kind: 'ready' }>; chat: ChatPlace; me: string; narrow: boolean }): JSX.Element {
  const { install, manifest } = view;
  const binding: GlueBinding = useGlueBinding(runtime, { install, manifest, tabId: CHAT_TAB, nodeId: WORKSPACE_ROOT_ID, me });
  if (binding.kind === 'stopped') return <Say>{binding.why}</Say>;
  if (binding.kind === 'binding') return <Say>Opening this chat’s Calendar…</Say>;
  return <CalendarCore glue={binding.instance} install={install} manifest={manifest} nodeId={WORKSPACE_ROOT_ID} me={me} tabId={CHAT_TAB} mayEditNode={false} chat={chat} narrow={narrow} opened={null} />;
}

function NotAdded({ chat, app, me, install, onAdded }: { chat: ChatPlace; app: ListedApp; me: string; install: AppZoneEnvironment['data']['install']; onAdded: () => void }): JSX.Element {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'adding' } | { kind: 'refused'; why: string }>({ kind: 'idle' });
  const add = (): void => {
    setState({ kind: 'adding' });
    install(chatCalendarChoice(app, chat, me)).then((r: AppsResult<AppInstall>): void => {
      // Added: it stays "Adding" until the page has read its installs again (AppZonePage) and this
      // chat's Calendar replaces it, so a second press cannot send a second install.
      if (r.ok) onAdded(); else setState({ kind: 'refused', why: refusalCopy(r.refusal) });
    }, (e: unknown): void => {
      console.error('[calendar] adding the Calendar to a chat failed', e);
      setState({ kind: 'refused', why: 'It could not be added. Try again in a moment.' });
    });
  };
  return (
    <div className="m-[16px] flex flex-col items-start gap-3 rounded-xl border border-control-border bg-surface p-[16px]" data-testid="chat-calendar-absent">
      <CalendarDays className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <p className="text-base font-medium text-foreground">This chat does not have a Calendar yet.</p>
      <p className="text-sm text-muted-foreground">Once it is added, everyone in the chat sees the events anyone puts in it.</p>
      <Button className="h-[44px] rounded-xl" disabled={state.kind === 'adding'} onClick={add} data-testid="chat-calendar-add">
        {state.kind === 'adding' ? 'Adding the Calendar…' : 'Add the Calendar to this chat'}
      </Button>
      {state.kind === 'refused' && (
        <div className="flex flex-col items-start gap-2">
          <RecoveryNotice recovery={recovery('calendar.chat-not-added', { retry: async (): Promise<void> => add() })} message={state.why} />
          <Button variant="outline" className="h-[44px] rounded-xl" onClick={(): void => openAppsModal({ kind: 'chat', chat })}>Open Apps</Button>
        </div>
      )}
    </div>
  );
}

function TurnedOff({ turnOn }: { turnOn: () => Promise<void> }): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);
  return (
    <div className="m-[16px] flex flex-col items-start gap-3">
      <p className="text-sm text-foreground">You turned this chat’s Calendar off.</p>
      <Button variant="outline" className="h-[44px] rounded-xl" onClick={(): void => { setFailed(false); turnOn().catch((e: unknown): void => { console.error('[calendar] turning the chat calendar on failed', e); setFailed(true); }); }}>Turn it back on</Button>
      {failed && <p className="text-sm text-destructive-emphasis">It could not be turned back on. Try again in a moment.</p>}
    </div>
  );
}

/** The chat's Calendar inside a zone environment the caller provides; `ChatCalendar` provides the page's. */
export function ChatCalendarHere({ chat, me, narrow }: ChatCalendarProps): JSX.Element {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const [added, setAdded] = useState<boolean>(false);
  // Removed from here: the offer to add it again takes focus, as the Calendar does once added.
  const [removed, setRemoved] = useState<boolean>(false);
  if (env === null) throw new Error('ChatCalendarHere is shown inside a zone environment (ChatCalendar provides one)');
  const view: ChatCalendarView = chatCalendarView(useZoneFacts(env, CALENDAR_APP_ID), chat);
  switch (view.kind) {
    case 'loading': return <Say>Looking for this chat’s Calendar…</Say>;
    case 'failed': return <div className="m-[16px]"><UnreadablePanel what="This chat’s Calendar" reason="the server did not answer" retry={async (): Promise<void> => env.reload()} /></div>;
    case 'unavailable': return <Say>The Calendar is not available in this workspace.</Say>;
    case 'absent': {
      const offer: JSX.Element = <NotAdded chat={chat} app={view.app} me={me} install={env.data.install} onAdded={(): void => { setRemoved(false); setAdded(true); }} />;
      return removed ? <div ref={focusOnMount} tabIndex={-1} aria-label="The Calendar was removed from this chat" className="outline-none" data-testid="chat-calendar-removed">{offer}</div> : offer;
    }
    case 'waiting': return <Say>This chat’s Calendar is waiting for a workspace admin to approve its new version.</Say>;
    case 'disabled':
      return <TurnedOff turnOn={async (): Promise<void> => {
        const r: AppsResult<boolean> = await env.data.setDisabledForMe(view.install.id, false);
        if (!r.ok) throw new Error(refusalCopy(r.refusal));
        recordDisabledForMe(view.install.id, r.value);
      }} />;
    case 'ready': {
      if (env.runtime === null) return <Say>Apps cannot run on this page.</Say>;
      const running: JSX.Element = (
        <>
          <ChatCalendarRemove env={env} install={view.install} onRemoved={(): void => { setAdded(false); setRemoved(true); }} />
          <AppBoundary env={env} install={view.install} name={view.manifest.name} surface="visible"><Running runtime={env.runtime} view={view} chat={chat} me={me} narrow={narrow} /></AppBoundary>
        </>
      );
      return added ? <div ref={focusOnMount} tabIndex={-1} aria-label="This chat’s Calendar" className="outline-none" data-testid="chat-calendar-added">{running}</div> : running;
    }
  }
}

export default function ChatCalendar(props: ChatCalendarProps): JSX.Element {
  return (
    <AppZonePage nodeId={WORKSPACE_ROOT_ID} runtime={pageZoneRuntime}>
      <ChatCalendarHere {...props} />
    </AppZonePage>
  );
}

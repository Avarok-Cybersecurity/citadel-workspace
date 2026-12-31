/**
 * What a placed app (a zone in a page, or an app tab) shows and how its running app is closed,
 * shared by AppZone.tsx, AppTabPane.tsx and AppPagePane.tsx so they cannot drift: the view decided from the
 * facts (zone-state.ts), the close reason read in the commit that removed or replaced it
 * (zone-close-reason.ts), the wait for open P2P or topic answers, and the placeholder's actions.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppInstall, PeerConsent } from 'citadel-workspace-client-ts';
import { answerOpen } from '@/lib/citadel-apps/consent-model';
import { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { pageTextStore } from '@/lib/citadel-apps/text/page-text-store';
import type { TextStore } from '@/lib/citadel-apps/text/text-store';
import { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { recordPeerConsent } from '@/lib/citadel-apps/peer-for-me';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import type { AppLink } from '@/lib/citadel-apps/app-link';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import { recordDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { usePeerAnswering } from '@/lib/citadel-apps/peer-answering';
import type { Placement } from '@/lib/citadel-apps/runtime/placement';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { useHostShows, type HostShows } from './app-loading';
import type { AppZoneEnvironment, AppZoneHandle, ZoneHost } from './app-zone-environment';
import { closeReasonFor, type ZoneNext } from './zone-close-reason';
import { boundTo, zoneView, type ZoneFacts, type ZoneProps, type ZoneView } from './zone-state';
import { useZoneFacts } from './use-zone-facts';
import { AppStopped, useAppRun, type AppRun } from './boundary/app-failure';

export interface PlaceholderActions {
  onInstall: () => void;
  onEnable: () => void;
  onCopyLink: () => Promise<void>;
  onOpenApps: () => void;
  onRetry: () => void;
  /** Answer every open question of a `needs-answer` view; rejects with the refusal's words. */
  onAnswer: (allowed: boolean) => Promise<void>;
}

export interface PlacedApp {
  facts: ZoneFacts;
  view: ZoneView;
  /** A ready app still waiting for this person's answers: it starts once the panel closes. */
  waiting: boolean;
  /** Why the app that ran `running` closes, as of the commit that removed or replaced it. */
  reasonFor: (running: AppInstall) => CloseReason;
  actions: PlaceholderActions;
}

/** `bound`: the one install this placement runs (a node's page), or null for any that covers this person here. */
export function usePlacedApp(props: ZoneProps, env: AppZoneEnvironment, kind: Placement['kind'], bound: string | null): PlacedApp {
  const facts: ZoneFacts = boundTo(useZoneFacts(env, props.app), bound);
  const view: ZoneView = zoneView(props, facts, kind);
  // The view this commit shows and its facts, recorded in the layout phase: before any passive cleanup of the commit.
  const next: React.MutableRefObject<ZoneNext> = useRef<ZoneNext>({ view, facts });
  useLayoutEffect(() => {
    next.current = { view, facts };
  });
  const reasonFor: (running: AppInstall) => CloseReason = useCallback((running: AppInstall): CloseReason => closeReasonFor(running, next.current), []);
  // An app holds the answers it started with (runtime/peer-ports.ts), and each plane is its own
  // write: one started while its member still has the answers open would hold only the first. So
  // it waits for the panel to close -- but only to start: a running app is never stopped for it.
  // Restarting one would leave and rejoin its topics, and the SDK keeps a left group's state, so the
  // rejoin never reopens the channel and every publish after it is refused.
  const answering: ReadonlySet<string> = usePeerAnswering();
  const started: React.MutableRefObject<string | null> = useRef<string | null>(null);
  const waiting: boolean = view.kind === 'ready' && answering.has(view.install.id) && started.current !== view.install.id;
  useLayoutEffect(() => {
    if (view.kind !== 'ready') started.current = null;
    else if (!waiting) started.current = view.install.id;
  });
  const link: AppLink = { appId: props.app, nodeId: env.nodeId, version: null, server: null };
  const enable = async (): Promise<void> => {
    if (view.kind !== 'disabled') return;
    const r: AppsResult<boolean> = await env.data.setDisabledForMe(view.install.id, false);
    if (r.ok) recordDisabledForMe(view.install.id, r.value);
  };
  const answer = async (allowed: boolean): Promise<void> => {
    if (view.kind !== 'needs-answer') return;
    const id: string = view.install.id;
    const r: AppsResult<PeerConsent> = await env.data.setPeerConsentForMe(id, answerOpen(facts.peerForMe.get(id)?.consent ?? null, view.asks, allowed));
    if (!r.ok) throw new Error(refusalCopy(r.refusal));
    recordPeerConsent(id, r.value);
  };
  const actions: PlaceholderActions = {
    onInstall: (): void => env.openLink(link),
    onEnable: (): void => { void enable(); },
    onCopyLink: (): Promise<void> => env.copyText(env.linkUrl(link)),
    onOpenApps: (): void => env.openLink(link),
    onRetry: (): void => env.reload(),
    onAnswer: answer,
  };
  return { facts, view, waiting, reasonFor, actions };
}

/**
 * Mounts the running app into the host's slots and closes it with `reasonFor` when it goes.
 * The previous instance's close is settled first (zone-close.ts): the next one (another release)
 * starts only after it, so it never joins a topic the last one is still leaving. The wait is the
 * boundary's (boundary/app-failure.ts), so it holds across "Reload app" too. Once the host says
 * the app stopped (zone-surface.ts `data-app-state`), its words go to the app's boundary.
 */
export function useRuntimeMount(
  running: AppInstall,
  mount: (slots: ZoneHost) => AppZoneHandle,
  reasonFor: (running: AppInstall) => CloseReason,
): { host: React.RefObject<HTMLDivElement>; toolbar: React.RefObject<HTMLDivElement>; conversation: ConversationStore; text: TextStore; identity: IdentityGate; shows: HostShows } {
  const host: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const toolbar: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [conversation] = useState<ConversationStore>(() => new ConversationStore());
  const [text] = useState<TextStore>(pageTextStore);
  const [identity] = useState<IdentityGate>(() => new IdentityGate());
  const { report, closed }: AppRun = useAppRun();
  useEffect(() => {
    const canvas: HTMLDivElement | null = host.current;
    const bar: HTMLDivElement | null = toolbar.current;
    if (canvas === null || bar === null) return undefined;
    let live: boolean = true;
    let handle: AppZoneHandle | null = null;
    let ran: boolean = false;
    const watch: MutationObserver = new MutationObserver((): void => {
      if (canvas.dataset.appState === 'running') ran = true;
      if (canvas.dataset.appState === 'stopped') report(new AppStopped(canvas.textContent ?? '', ran));
    });
    watch.observe(canvas, { attributes: true, attributeFilter: ['data-app-state'] });
    void closed.current.then((): void => {
      if (live) handle = mount({ canvas, toolbar: bar, conversation, text, identity });
    });
    // A passive cleanup: it runs after the commit's layout effects, so the reason is this commit's.
    // close() never rejects (mount-steps.ts reports a failure on a live page). One never mounted
    // (still waiting on the last close) has nothing to close, and the last close is still the wait.
    return (): void => {
      live = false;
      watch.disconnect();
      if (handle !== null) closed.current = handle.close(reasonFor(running));
    };
  }, [running, mount, reasonFor, report, closed, conversation, text, identity]);
  return { host, toolbar, conversation, text, identity, shows: useHostShows(host) };
}

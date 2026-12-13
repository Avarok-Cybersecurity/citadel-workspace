/**
 * The App Store page (`/workspace?section=apps`): the store over the session's apps transport, the
 * catalogue served with the UI and the browser's clock, for the person signed in, with the
 * permission answers its probes gather for the workspace, the space it was opened from and the
 * space a request names. Reached without a request (the sidebar, a bookmark) it browses.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Permission } from '@/lib/permissions-service/types';
import type { Authority, Tri } from '@/lib/citadel-apps/scope-options';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { closeAppStore, useStoreVisit, type AppStoreRequest, type StoreVisit } from '@/lib/citadel-apps/app-store-request';
import { sessionAppsTransport } from '@/lib/citadel-apps/apps-api';
import { thisTabsServer } from '@/lib/share/resolve-here';
import { browserClock } from '@/lib/browser-clock';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { useMarketplaceViewer } from '../marketplace/use-marketplace-viewer';
import { authorityFrom, PermissionProbes, probeKey, type OnProbeAnswer, type ProbeAnswers } from '../marketplace/PermissionProbes';
import type { MarketplaceDeps, MarketplaceViewer } from '../marketplace/marketplace-types';
import { AppStore } from './AppStore';

async function fetchSameOrigin(url: string): Promise<string> {
  const response: Response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

const DEPS: MarketplaceDeps = { transport: sessionAppsTransport, fetchText: fetchSameOrigin, clock: browserClock };
const BROWSE: AppStoreRequest = { kind: 'browse' };

export default function AppStorePage(): JSX.Element | null {
  const visit: StoreVisit | null = useStoreVisit();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const [server, setServer] = useState<string | null>(null);
  useEffect(() => { void thisTabsServer().then(setServer); }, []);

  const [answers, setAnswers] = useState<ProbeAnswers>(new Map());
  const onAnswer: OnProbeAnswer = useCallback((permission: Permission, domain: string, answer: Tri): void => {
    setAnswers((held: ProbeAnswers) => (held.get(probeKey(permission, domain)) === answer ? held : new Map(held).set(probeKey(permission, domain), answer)));
  }, []);
  const authority: Authority = useMemo((): Authority => authorityFrom(answers), [answers]);

  const request: AppStoreRequest = visit?.request ?? BROWSE;
  const fromNodeId: string | null = visit?.fromNodeId ?? null;
  const chat: ChatPlace | null = request.kind === 'chat' ? request.chat : null;
  const viewer: MarketplaceViewer | null = useMarketplaceViewer(fromNodeId, chat, server, authority);
  const leave: () => void = useCallback((): void => {
    const back: string = visit?.returnTo ?? '/workspace';
    closeAppStore();
    void navigate(back);
  }, [visit, navigate]);
  if (viewer === null) return null;
  const requestNodeId: string | null = request.kind === 'link' ? request.link.nodeId : request.kind === 'tab' ? request.target.nodeId : null;
  const domains: string[] = [WORKSPACE_ROOT_ID, fromNodeId, requestNodeId].filter((d: string | null): d is string => d !== null);
  return (
    <div className="h-full overflow-y-auto" data-testid="app-store-page">
      <PermissionProbes domains={domains} onAnswer={onAnswer} />
      <AppStore request={request} deps={DEPS} viewer={viewer} onLeave={leave} />
    </div>
  );
}

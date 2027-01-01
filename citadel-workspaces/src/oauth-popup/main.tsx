/**
 * The pq-oauth consent pop-up (oauth-consent.html), served on the workspace's own host for
 * `/.citadel/authorize?…` (deploy/tenant-worker/control/tenant-oauth.mjs). A page of its own: it
 * starts none of the app's session machinery, keeps no account (consent-agent.ts runs its agent in
 * memory) and asks for credentials every time.
 */
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import '@/styles/loading.css';
import { lookFontsDecided } from '@/lib/theme/material/boot-device-look';
import { attemptEndpoint } from './attempt-endpoint';
import { browserOpener } from './browser-opener';
import { consentAgentSession, type ConsentAgentSession } from './consent-agent';
import type { ConsentSession } from './consent-backend';
import { consentPairing } from './consent-pairing';
import { readPairingOrigin } from '@/lib/device-pairing/pairing-origin';
import { consentServerAddress } from './consent-agent-wire';
import { ConsentFlow, LOCAL_REASONS } from './consent-flow';
import { ConsentApp } from './ConsentApp';
import { ConsentPage } from './ConsentPage';
import { RefusedStep } from './OutcomeSteps';
import { PopupChannel } from './popup-channel';
import { PopupLinkError, readPopupLink, type PopupLink } from './popup-link';

/** How long the done screen shows before the window closes itself (web_message). */
const CLOSE_AFTER_MS: number = 1_500;

const closeWindow = (): void => window.close();

function flowFor(link: PopupLink, session: ConsentSession): ConsentFlow {
  const channel: PopupChannel | null = link.target.mode === 'web_message' ? new PopupChannel(browserOpener(window), link.target.origin, link.state) : null;
  return new ConsentFlow(link, {
    backend: { attempts: attemptEndpoint(window.fetch.bind(window), window.location.origin), session },
    channel,
    navigate: (url: string): void => window.location.assign(url),
    finished: (): void => { window.setTimeout(closeWindow, CLOSE_AFTER_MS); },
  });
}

async function boot(): Promise<void> {
  await lookFontsDecided;
  const root: HTMLElement | null = document.getElementById('root');
  if (root === null) throw new Error('oauth-consent.html has no #root');
  const host: string = window.location.host;
  // Clickjacking: a consent shown inside another page could be dressed up as anything.
  if (window.top !== window.self) {
    createRoot(root).render(<ConsentPage host={host}><RefusedStep reason={LOCAL_REASONS.framed} close={closeWindow} /></ConsentPage>);
    return;
  }
  let link: PopupLink;
  try {
    link = readPopupLink(window.location.search);
  } catch (error: unknown) {
    if (!(error instanceof PopupLinkError)) throw error;
    createRoot(root).render(<ConsentPage host={host}><RefusedStep reason={LOCAL_REASONS.link} close={closeWindow} /></ConsentPage>);
    return;
  }
  const serverAddress: string = consentServerAddress(window.location);
  const session: ConsentAgentSession = consentAgentSession(serverAddress, (message: string): void => console.warn(message));
  // Closing the window ends its session too, withdrawing a paired device: best effort, as a page
  // being unloaded may not finish the round trip.
  window.addEventListener('pagehide', (): void => { void session.end(); });
  createRoot(root).render(
    <ConsentApp flow={flowFor(link, session)} host={host} serverAddress={serverAddress} pairing={consentPairing(session.pairingPort, readPairingOrigin(document), link, (cid: bigint): void => session.paired(cid))} close={closeWindow} />,
  );
}

void boot();

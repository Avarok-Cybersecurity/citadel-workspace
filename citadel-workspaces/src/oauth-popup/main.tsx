/**
 * The pq-oauth consent pop-up (oauth-consent.html), served on the workspace's own host for
 * `/.citadel/authorize?…` (deploy/tenant-worker/control/tenant-oauth.mjs). A page of its own: it
 * starts none of the app's session machinery, keeps no account (consent-agent.ts runs its agent in
 * memory) and asks for credentials every time.
 */
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { lookFontsDecided } from '@/lib/theme/material/boot-device-look';
import { attemptEndpoint } from './attempt-endpoint';
import { browserOpener } from './browser-opener';
import { consentAgentSession } from './consent-agent';
import { consentServerAddress } from './consent-agent-wire';
import { ConsentFlow, LOCAL_REASONS } from './consent-flow';
import { ConsentApp } from './ConsentApp';
import { ConsentFrame } from './ConsentFrame';
import { RefusedStep } from './OutcomeSteps';
import { PopupChannel } from './popup-channel';
import { PopupLinkError, readPopupLink, type PopupLink } from './popup-link';

/** How long the done screen shows before the window closes itself (web_message). */
const CLOSE_AFTER_MS: number = 1_500;

const closeWindow = (): void => window.close();

function flowFor(link: PopupLink): ConsentFlow {
  const channel: PopupChannel | null = link.target.mode === 'web_message' ? new PopupChannel(browserOpener(window), link.target.origin, link.state) : null;
  return new ConsentFlow(link, {
    backend: { attempts: attemptEndpoint(window.fetch.bind(window), window.location.origin), session: consentAgentSession(consentServerAddress(window.location)) },
    channel,
    navigate: (url: string): void => window.location.assign(url),
    finished: (): void => { window.setTimeout(closeWindow, CLOSE_AFTER_MS); },
  });
}

async function boot(): Promise<void> {
  await lookFontsDecided;
  const root = document.getElementById('root');
  if (root === null) throw new Error('oauth-consent.html has no #root');
  const host: string = window.location.host;
  // Clickjacking: a consent shown inside another page could be dressed up as anything.
  if (window.top !== window.self) {
    createRoot(root).render(<ConsentFrame host={host}><RefusedStep reason={LOCAL_REASONS.framed} close={closeWindow} /></ConsentFrame>);
    return;
  }
  let link: PopupLink;
  try {
    link = readPopupLink(window.location.search);
  } catch (error: unknown) {
    if (!(error instanceof PopupLinkError)) throw error;
    createRoot(root).render(<ConsentFrame host={host}><RefusedStep reason={LOCAL_REASONS.link} close={closeWindow} /></ConsentFrame>);
    return;
  }
  createRoot(root).render(<ConsentApp flow={flowFor(link)} host={host} close={closeWindow} />);
}

void boot();

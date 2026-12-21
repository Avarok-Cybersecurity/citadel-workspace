/**
 * The one update row (src/components/update) on a bare page, each state chosen by `?state=` and
 * the mode by `?mode=`, over the shipped stores and the shipped surface: no agent, no service
 * worker, no backend. check-update-banner.mjs drives it for the one-row rule, overflow, tap
 * targets and screenshots. Not part of the app: serve.mjs builds it on its own.
 */
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { paintHarnessLook } from '../harness-look';
import { UpdateSurfaceRow } from '@/components/update/UpdateSurfaceRow';
import { useUpdateSurface } from '@/components/update/use-update-surface';
import { offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { agentSide } from '@/lib/update/agent-side';
import { NO_AGENT_SIDE, type AgentOffer, type AgentSide } from '@/lib/update/update-surface';

const NEW: string = '0.15.33';
const OLD: string = '0.15.32';
const DMG: string = `https://github.com/Avarok-Cybersecurity/citadel-workspace/releases/download/agent-v${NEW}/Citadel-Agent.dmg`;
const SELF: AgentOffer = { version: NEW, from: OLD, install: 'self', downloadUrl: DMG };
const LONG_AGO: number = 0;

const side = (over: Partial<AgentSide>): void => agentSide.set({ ...NO_AGENT_SIDE, version: OLD, released: NEW, ...over });
const newerPage = (): void => offerDeployNotice({ reason: 'stale', accept: (): void => undefined });
const pressed = (): void => tellUpdateProgress({ kind: 'pressed' });

/** Every state the row has. A state not listed here is refused, so a typo cannot pass as "nothing shown". */
const STATES: Readonly<Record<string, () => void>> = {
  none: (): void => undefined,
  'page-offer': newerPage,
  'both-offer': (): void => { newerPage(); side({ offer: SELF }); },
  'agent-offer': (): void => side({ offer: SELF }),
  'agent-download': (): void => side({ offer: { ...SELF, install: 'download' } }),
  'running-page': (): void => { newerPage(); pressed(); tellUpdateProgress({ kind: 'bytes', received: 4_404_019, total: 10_276_044 }); },
  'running-agent': (): void => { newerPage(); pressed(); tellUpdateProgress({ kind: 'agent', version: NEW, pageToo: true }); },
  'running-agent-only': (): void => { pressed(); tellUpdateProgress({ kind: 'agent', version: NEW, pageToo: false }); },
  'failed-page': (): void => { newerPage(); pressed(); tellUpdateProgress({ kind: 'failed' }); },
  'failed-agent': (): void => {
    newerPage(); pressed(); tellUpdateProgress({ kind: 'agent', version: NEW, pageToo: true });
    tellUpdateProgress({ kind: 'failed', why: `The agent did not come back as ${NEW} within 2 minutes, so it is still ${OLD}. Download ${NEW} and open it to install it.` });
  },
  done: (): void => { pressed(); tellUpdateProgress({ kind: 'agent', version: NEW, pageToo: false }); tellUpdateProgress({ kind: 'agent-installed' }); },
  'incompatible-reload': (): void => side({ released: OLD, compat: 'out-of-step', mismatchSince: LONG_AGO }),
  'incompatible-wait': (): void => side({ version: NEW, released: OLD, compat: 'out-of-step', mismatchSince: LONG_AGO }),
  'incompatible-download': (): void => side({ version: '0.15.20', compat: 'out-of-step', mismatchSince: LONG_AGO, offer: { ...SELF, from: '0.15.20', install: 'download' } }),
};

function Stack(): JSX.Element {
  return (
    <>
      {/* As the app's banner stack is placed (components/pwa/OfflineBanner.tsx). */}
      <div className="fixed inset-x-0 top-0 z-banner flex flex-col" data-testid="banner-stack">
        <UpdateSurfaceRow surface={useUpdateSurface()} />
      </div>
      <main className="px-6 pt-48 text-sm text-muted-foreground">The page under the banner.</main>
    </>
  );
}

const params: URLSearchParams = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('mode') !== 'light');
paintHarnessLook(params);
const state: string = params.get('state') ?? '';
const arrange: (() => void) | undefined = STATES[state];
if (arrange === undefined) throw new Error(`no such state: "${state}"; one of ${Object.keys(STATES).join(', ')}`);
arrange();
const root: HTMLElement | null = document.getElementById('root');
if (root === null) throw new Error('the harness page has no #root');
createRoot(root).render(<Stack />);
document.documentElement.dataset.harnessState = state;

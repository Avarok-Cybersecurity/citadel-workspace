/**
 * The agent download suggestion, beside the connection indicator, while this tab runs the agent itself
 * (agent-mode.ts says 'worker'). Hidden on the installed agent, and once dismissed on this
 * device, and where an agent runs here that turned this page away: the dismissal is kept in the browser's store, so a reload does not bring it back.
 * The explanation is a popover from its own button; the link goes to the agent download page.
 * The link is a HotButton: green until first hovered or focused, then settled. Settled and
 * dismissed are separate states, each kept on this device.
 *
 * Two audiences: `this-device`, a computer, downloads the agent here; `a-computer`, a phone, where
 * no agent runs, is offered the desktop app for later on a computer. Two layouts: `icon` for the
 * top bar, and `row` for the phone's navigation drawer, which has the room to say it in words.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Info, X } from 'lucide-react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentRefusesThisPage } from '@/lib/mobile-onboarding/agent-refusal';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { HOT_ATTENTION, HotButton } from '@/components/ui/hot-button';
import routePaths from '@/app-route-paths.json';
import { AgentDownloadIcon } from './AgentDownloadIcon';

export const DOWNLOAD_CHIP_DISMISSED_KEY: string = 'agent-download-chip:dismissed';
export const DOWNLOAD_CHIP_LINK_ID: string = 'agent-download-chip-link';
type ChipCopy = { readonly label: string; readonly whyLabel: string; readonly why: string; readonly dismissLabel: string };
export type ChipAudience = 'this-device' | 'a-computer';
export type ChipLayout = 'icon' | 'row';
const COPY: { readonly [K in ChipAudience]: ChipCopy } = { 'this-device': AGENT_SETUP_COPY.inPageChip, 'a-computer': AGENT_SETUP_COPY.phoneChip };
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** 'unknown' until the store has answered, so a dismissed chip never flashes in. */
type Dismissal = 'unknown' | 'shown' | 'dismissed';

export function AgentDownloadChip({ store, audience, layout }: { store: OnboardingStoreIO; audience: ChipAudience; layout: ChipLayout }): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const refused: boolean = useSyncExternalStore(agentRefusesThisPage.subscribe, agentRefusesThisPage.get);
  const [dismissal, setDismissal] = useState<Dismissal>('unknown');
  useEffect(() => {
    let live: boolean = true;
    store.get(DOWNLOAD_CHIP_DISMISSED_KEY).then(
      (v: unknown): void => { if (live) setDismissal(v === true ? 'dismissed' : 'shown'); },
      (e: unknown): void => { console.error('Could not read whether the agent download chip was dismissed', e); if (live) setDismissal('shown'); },
    );
    return (): void => { live = false; };
  }, [store]);
  if (mode !== 'worker' || (refused && audience === 'this-device') || dismissal !== 'shown') return null;
  const dismiss = (): void => {
    setDismissal('dismissed');
    store.put(DOWNLOAD_CHIP_DISMISSED_KEY, true).catch((e: unknown): void => console.error('Could not remember dismissing the agent download chip', e));
  };
  const copy: ChipCopy = COPY[audience];
  const inWords: boolean = layout === 'row';
  return (
    <div data-testid="agent-download-chip" data-audience={audience} className={`flex items-center rounded-md border border-border text-xs ${inWords ? 'w-full' : ''}`}>
      <HotButton id={DOWNLOAD_CHIP_LINK_ID} store={store} detectionEvent="hover" asChild={true} defaultState="text-foreground" mutatedState={HOT_ATTENTION} className={`${TARGET} hover:bg-primary-accent/15 ${inWords ? 'min-w-0 flex-1 justify-start gap-2 px-2' : ''}`}>
        <Link to={routePaths.agent} data-testid="agent-download-chip-link" aria-label={copy.label}>
          <AgentDownloadIcon />
          {inWords && <span className="truncate text-sm" aria-hidden="true">{copy.label}</span>}
        </Link>
      </HotButton>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" aria-label={copy.whyLabel} className={`${TARGET} text-muted-foreground hover:bg-primary-accent/15`}>
            <Info className="h-4 w-4" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent data-testid="agent-download-chip-why" className="max-w-xs text-sm">{copy.why}</PopoverContent>
      </Popover>
      <button type="button" aria-label={copy.dismissLabel} onClick={dismiss} className={`${TARGET} text-muted-foreground hover:bg-primary-accent/15`}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

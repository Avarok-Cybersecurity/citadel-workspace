/**
 * Whether the VPN's slide is due: when this build has VPN and the agent's greeting says it can run
 * it on a computer (lib/new-features/vpn-announce.ts). Decided once, at the agent's answer. An agent
 * that cannot be asked is not told about: no slide, said in the console.
 */
import { useEffect, useState } from 'react';
import { Globe, Lock, Shield } from 'lucide-react';
import type { Slide } from '@/components/slideshow/slide';
import { agentCapabilities, type AgentOffers } from '@/lib/agent-conversations/capabilities';
import type { FeatureDue } from '@/lib/new-features/announce';
import { VPN_ANNOUNCE_COPY, VPN_FEATURE_ID, vpnAnnounceDue } from '@/lib/new-features/vpn-announce';
import type { FeatureSourceProps } from '../feature';

const ICON: string = 'mt-[3px] h-[16px] w-[16px] shrink-0 text-muted-foreground';

export const VPN_SLIDE: Slide = {
  id: VPN_FEATURE_ID,
  name: VPN_ANNOUNCE_COPY.slideName,
  image: null,
  body: (
    <>
      <p className="flex gap-[10px]"><Globe className={ICON} aria-hidden="true" /><span>{VPN_ANNOUNCE_COPY.lead}</span></p>
      <p className="flex gap-[10px]"><Lock className={ICON} aria-hidden="true" /><span>{VPN_ANNOUNCE_COPY.sees}</span></p>
      <p className="flex gap-[10px]"><Shield className={ICON} aria-hidden="true" /><span>{VPN_ANNOUNCE_COPY.where}</span></p>
    </>
  ),
  settings: null,
};

export function VpnAnnounceSource({ children }: FeatureSourceProps): JSX.Element {
  const [due, setDue] = useState<FeatureDue>('checking');
  useEffect((): (() => void) => {
    let live: boolean = true;
    agentCapabilities().then(
      (offers: AgentOffers): void => { if (live) setDue(vpnAnnounceDue(offers.vpn) ? 'due' : 'not-due'); },
      (error: unknown): void => { console.warn('[new-features] the agent could not be asked about VPN, so it is not announced now:', error); if (live) setDue('not-due'); },
    );
    return (): void => { live = false; };
  }, []);
  return due === 'due' ? children({ due: 'due', slide: VPN_SLIDE }) : children({ due });
}

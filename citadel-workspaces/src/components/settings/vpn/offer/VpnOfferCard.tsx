/**
 * "Share this computer's connection" (10 §10.12): off by default; who may use it, how much of it,
 * who does right now, and whether records of it are kept. Letting anybody new in is asked about first (lib/vpn/offer.ts). Where this
 * computer cannot, the reason stands in place of the choices.
 */
import { useCallback, useState } from 'react';
import type { VpnOffer, VpnOfferView } from 'citadel-internal-service-wasm-client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import { namesSomebody, newlyLetIn, personNamed, type NewlyLetIn, type OfferChoices } from '@/lib/vpn/offer';
import type { SessionNetwork } from '@/lib/network-path/store';
import { reachedBy } from '@/lib/vpn/offer-reach';
import { cannotLendSentence, OFFER_COPY, offerRefusalSentence, offerSentence, type OfferUser } from '@/lib/vpn/offer-copy';
import { SETTING_BLOCK } from '../../setting-row';
import { useVpnOffer, type OfferHeld } from './use-vpn-offer';
import { VpnOfferConsent } from './VpnOfferConsent';
import { VpnOfferLimitsForm } from './VpnOfferLimitsForm';
import { VpnOfferRecords } from './VpnOfferRecords';
import { VpnOfferWho } from './VpnOfferWho';

interface Props {
  cid: bigint;
  workspace: string;
  /** Whom and which spaces the account can choose from. */
  known: OfferChoices;
  /** The session's network, as the agent last said. */
  network: SessionNetwork;
  /** What the workspace calls its spaces. */
  spacesLabel: string;
  /** Asks the system for the permission VPN support needs; told whether it was given. */
  onAllow: (settled: (ok: boolean) => void) => void;
}

const WHAT: string = 'vpn-offer-what';
const STANDS: string = 'vpn-offer-stands';

export function VpnOfferCard({ cid, workspace, known, network, spacesLabel, onAllow }: Props): JSX.Element | null {
  const onLost: (message: string, retry: () => void) => void = useCallback((message: string, retry: () => void): void => {
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { retry(); } }), { title: OFFER_COPY.notSaved, description: message });
  }, []);
  const held: OfferHeld = useVpnOffer(cid, onLost);
  const [asking, setAsking] = useState<{ whom: NewlyLetIn; next: VpnOffer } | null>(null);

  if (held.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { held.reread(); } })} message={held.error} />;
  }
  if (held.view === null) return null;
  const { offer, cannot_lend: cannot, state, used_by }: VpnOfferView = held.view;
  const ended: boolean = typeof state === 'object';
  const usedBy: OfferUser[] = used_by.map((user: bigint): OfferUser => ({ ...personNamed(user, known.people), reach: reachedBy(network, user) }));
  const change = (next: VpnOffer): void => {
    const whom: NewlyLetIn | null = newlyLetIn(offer, next, known);
    if (whom === null) held.save(next);
    else setAsking({ whom, next });
  };
  // Turned on, it can always be turned off.
  const locked: boolean = held.saving || (!offer.enabled && (cannot !== null || !namesSomebody(offer)));
  return (
    <section className={SETTING_BLOCK} aria-labelledby="vpn-offer-title" data-testid="vpn-offer">
      <div className="flex items-start justify-between gap-[16px]">
        <div className="min-w-0 space-y-[4px]">
          <Label id="vpn-offer-title" htmlFor="vpn-offer-switch" className="cursor-pointer font-medium text-foreground">{OFFER_COPY.title}</Label>
          <p id={WHAT} className="text-xs text-muted-foreground">{OFFER_COPY.what(workspace)}</p>
        </div>
        <Switch id="vpn-offer-switch" checked={offer.enabled} disabled={locked} aria-describedby={`${STANDS} ${WHAT}`}
          onCheckedChange={(enabled: boolean): void => change({ ...offer, enabled })} />
      </div>
      <div id={STANDS} role="status" className="space-y-[2px] break-words text-sm text-foreground" data-testid="vpn-offer-stands">
        {(cannot === null || offer.enabled) && <p>{offerSentence(state, usedBy)}</p>}
        {cannot !== null && !ended && <p>{cannotLendSentence(cannot)}</p>}
        {cannot === null && !namesSomebody(offer) && <p className="text-muted-foreground">{OFFER_COPY.chooseFirst}</p>}
        {held.refusal !== null && <p>{offerRefusalSentence(held.refusal)}</p>}
      </div>
      {(cannot === 'NotAllowed' || ended) && (
        <div className="flex flex-wrap gap-[8px]">
          {cannot === 'NotAllowed' && (
            <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={held.saving}
              onClick={(): void => onAllow((ok: boolean): void => { if (ok) held.reread(); })}>{OFFER_COPY.allow}</Button>
          )}
          {ended && cannot !== 'NotAllowed' && (
            <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={held.saving} onClick={(): void => held.save(offer)}>{OFFER_COPY.tryAgain}</Button>
          )}
        </div>
      )}
      {(cannot === null || offer.enabled) && (
        <>
          <VpnOfferWho offer={offer} known={known} spacesLabel={spacesLabel} workspace={workspace} saving={held.saving} onChange={change} />
          <VpnOfferLimitsForm key={`${offer.limits.total_kbps}/${offer.limits.per_person_kbps}`} limits={offer.limits} saving={held.saving}
            onChange={(limits): void => held.save({ ...offer, limits })} />
          <p className="text-xs text-muted-foreground">{OFFER_COPY.protected}</p>
          <p className="text-xs text-muted-foreground">{OFFER_COPY.reach}</p>
          <VpnOfferRecords records={offer.records} saving={held.saving} onChange={(records): void => held.save({ ...offer, records })} />
        </>
      )}
      <VpnOfferConsent whom={asking?.whom ?? null} workspace={workspace} onCancel={(): void => setAsking(null)}
        onAgree={(): void => { if (asking !== null) held.save(asking.next); setAsking(null); }} />
    </section>
  );
}

/** The I/O half of the offer: whom this account is connected with, and the system's permission. */
import { useMemo } from 'react';
import { useRegisteredPeers, type RegisteredPeer } from '@/hooks/use-registered-peers';
import type { OfferPerson } from '@/lib/vpn/offer';
import { actVpn, type VpnAnswer } from '@/lib/vpn/requests';
import { VpnOfferCard } from './VpnOfferCard';

function allow(cid: bigint, settled: (ok: boolean) => void): void {
  actVpn(cid, 'PrepareHelper').then(
    (answer: VpnAnswer): void => settled(answer.ok),
    (e: unknown): void => { console.error('[settings] VPN support could not be asked for', e); settled(false); },
  );
}

export function VpnOfferSection({ cid, workspace }: { cid: bigint; workspace: string }): JSX.Element {
  const { registeredPeers } = useRegisteredPeers();
  const known: readonly OfferPerson[] = useMemo((): readonly OfferPerson[] => registeredPeers
    .map((p: RegisteredPeer): OfferPerson => ({ cid: BigInt(p.cid), name: p.displayName, username: p.username })), [registeredPeers]);
  return <VpnOfferCard cid={cid} workspace={workspace} known={known} onAllow={(settled: (ok: boolean) => void): void => allow(cid, settled)} />;
}

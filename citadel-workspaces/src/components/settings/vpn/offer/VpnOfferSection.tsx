/**
 * The I/O half of the offer: whom this account is connected with, the spaces it sees, and the
 * system's permission.
 */
import { useMemo } from 'react';
import { useRegisteredPeers, type RegisteredPeer } from '@/hooks/use-registered-peers';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { levelLabel, pluralLevelLabel } from '@/components/layout/sidebar/FocusedTree/level-labels';
import { trustNodeOptions } from '@/lib/messaging-trust/trust-choice';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { useSessionNetwork } from '@/lib/network-path/session-network';
import type { OfferChoices, OfferPerson } from '@/lib/vpn/offer';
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
  const { state } = useWorkspace();
  const people: readonly OfferPerson[] = useMemo((): readonly OfferPerson[] => registeredPeers
    .map((p: RegisteredPeer): OfferPerson => ({ cid: BigInt(p.cid), name: p.displayName, username: p.username })), [registeredPeers]);
  const inside = (id: string): boolean => id !== WORKSPACE_ROOT_ID;
  const known: OfferChoices = useMemo((): OfferChoices => ({ people, spaces: trustNodeOptions(state.nodes, inside, levelLabel) }), [people, state.nodes]);
  const spacesLabel: string = pluralLevelLabel(Object.values(state.nodes).filter((n): boolean => inside(n.id)).map((n) => n.entity_type));
  return <VpnOfferCard cid={cid} workspace={workspace} known={known} network={useSessionNetwork(cid)} spacesLabel={spacesLabel} onAllow={(settled: (ok: boolean) => void): void => allow(cid, settled)} />;
}

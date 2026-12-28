/**
 * Settings → Network, for administrators: this device's connections as a live map, the relays
 * Citadel provides, read-only, and the workspace's own TURN servers. Relays forward ciphertext; neither list can read what it carries.
 *
 * Takes its sources as props so a test or the polish harness can hand it a port; NetworkSection
 * gives it the session's.
 */
import { useState } from 'react';
import { Lock } from 'lucide-react';
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import type { GraphNode } from '@/lib/network-path/model';
import { useSessionNetwork } from '@/lib/network-path/session-network';
import { nodeOfProvidedRelay, nodeOfTurnServer } from '@/lib/turn-servers/graph-node';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import type { TurnServersApi } from '@/lib/turn-servers/types';
import { CitadelRelaysCard } from './CitadelRelaysCard';
import { TurnServersCard, TurnServersHead } from './TurnServersCard';
import { NetworkMapCard, type NetworkMapSource } from './map/NetworkMapCard';
import { useTurnRows, type TurnRows } from './use-turn-rows';
import { CARD, MUTED, PILL_ACCENT } from './network-styles';

export interface NetworkSettingsProps {
  relays: readonly CitadelRelayView[] | undefined;
  rtts: ReadonlyMap<string, number>;
  /** Why the session's last relay lookup gave none, or null when none is recorded. */
  whyNone: string | null;
  /** null until this tab's session is known: there is no one to ask yet. */
  api: TurnServersApi | null;
  /** Where the map comes from; null with `api`. */
  map: NetworkMapSource | null;
}

function WaitingForSession(): JSX.Element {
  return (
    <section className={CARD} aria-labelledby="network-turn-servers" data-testid="network-turn-waiting">
      <TurnServersHead action={null} />
      <p role="status" className={`m-0 px-[16px] py-[14px] ${MUTED}`}>Reading this tab's session…</p>
    </section>
  );
}

type CardsProps = Omit<NetworkSettingsProps, 'api'> & { turn: TurnRows | null };

function Cards({ relays, rtts, whyNone, map, turn }: CardsProps): JSX.Element {
  // Held here, not by the map: a relay's row in its own card opens the same details.
  const [openId, setOpenId] = useState<string | null>(null);
  const { graph } = useSessionNetwork(map?.cid ?? null);
  const opener = (node: GraphNode | null): (() => void) | null => (node === null ? null : (): void => setOpenId(node.id));
  return (
    <div className="grid gap-[16px]" data-testid="network-settings">
      {/* The section's own sentence (section-panels.tsx) says what relays are; this says who sees this. */}
      <span className={`${PILL_ACCENT} justify-self-start`} data-testid="network-admins-only"><Lock className="h-[12px] w-[12px]" aria-hidden="true" />Admins only</span>
      <NetworkMapCard source={map} turn={turn} openId={openId} onOpen={setOpenId} />
      <CitadelRelaysCard relays={relays} rtts={rtts} whyNone={whyNone} openerOf={(label: string): (() => void) | null => opener(graph === null ? null : nodeOfProvidedRelay(graph, label))} />
      {turn === null ? <WaitingForSession /> : <TurnServersCard rows={turn} provided={relays ?? []} openerOf={(server: WorkspaceTurnServer): (() => void) | null => opener(graph === null ? null : nodeOfTurnServer(graph, server, turn.state.answer?.servers ?? []))} />}
    </div>
  );
}

/** The TURN servers' one state, for their card and for the map's details of one. */
function CardsWithTurnServers({ api, ...cards }: Omit<NetworkSettingsProps, 'api'> & { api: TurnServersApi }): JSX.Element {
  return <Cards {...cards} turn={useTurnRows(api)} />;
}

export function NetworkSettings({ api, ...cards }: NetworkSettingsProps): JSX.Element {
  return api === null ? <Cards {...cards} turn={null} /> : <CardsWithTurnServers {...cards} api={api} />;
}

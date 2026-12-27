/** What the Settings → Network component tests share: Citadel's relays and the section rendered over a port. */
import { render } from '@testing-library/react';
import { NetworkSettings } from '../NetworkSettings';
import { TurnServersCard } from '../TurnServersCard';
import { useTurnRows } from '../use-turn-rows';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import type { FakeTurnServers } from '@/test/turn-servers-fake';

export const RELAYS: CitadelRelayView[] = [
  { label: 'Avarok relay 1', region: 'EU-West', operator: 'citadel', priority: 0 },
  { label: 'Cloudflare TURN', region: null, operator: 'third_party', priority: 10 },
];

/** The section with Avarok relay 1 measured at 31.4 ms; a null port is a tab whose session is not known yet. */
export function showNetwork(api: FakeTurnServers | null): void {
  render(<NetworkSettings relays={RELAYS} rtts={new Map([['Avarok relay 1', 31.4]])} whyNone={null} api={api} map={null} />);
}

/** The TURN servers' card by itself, over its own state as the section gives it. */
export function TurnServersAlone({ api }: { api: FakeTurnServers }): JSX.Element {
  return <TurnServersCard rows={useTurnRows(api)} provided={[]} openerOf={(): null => null} />;
}

/**
 * Settings → Network, for administrators: the relays Citadel provides, read-only, and the
 * workspace's own TURN servers. Relays forward ciphertext; neither list can read what it carries.
 *
 * Takes its sources as props so a test or the polish harness can hand it a port; NetworkSection
 * gives it the session's.
 */
import { Lock } from 'lucide-react';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import type { TurnServersApi } from '@/lib/turn-servers/types';
import { CitadelRelaysCard } from './CitadelRelaysCard';
import { TurnServersCard, TurnServersHead } from './TurnServersCard';
import { CARD, MUTED, PILL_ACCENT } from './network-styles';

export interface NetworkSettingsProps {
  relays: readonly CitadelRelayView[] | undefined;
  rtts: ReadonlyMap<string, number>;
  /** Why the session's last relay lookup gave none, or null when none is recorded. */
  whyNone: string | null;
  /** null until this tab's session is known: there is no one to ask yet. */
  api: TurnServersApi | null;
}

function WaitingForSession(): JSX.Element {
  return (
    <section className={CARD} aria-labelledby="network-turn-servers" data-testid="network-turn-waiting">
      <TurnServersHead action={null} />
      <p role="status" className={`m-0 px-[16px] py-[14px] ${MUTED}`}>Reading this tab's session…</p>
    </section>
  );
}

export function NetworkSettings({ relays, rtts, whyNone, api }: NetworkSettingsProps): JSX.Element {
  return (
    <div className="grid gap-[16px]" data-testid="network-settings">
      {/* The section's own sentence (section-panels.tsx) says what relays are; this says who sees this. */}
      <span className={`${PILL_ACCENT} justify-self-start`} data-testid="network-admins-only"><Lock className="h-[12px] w-[12px]" aria-hidden="true" />Admins only</span>
      <CitadelRelaysCard relays={relays} rtts={rtts} whyNone={whyNone} />
      {api === null ? <WaitingForSession /> : <TurnServersCard api={api} provided={relays ?? []} />}
    </div>
  );
}

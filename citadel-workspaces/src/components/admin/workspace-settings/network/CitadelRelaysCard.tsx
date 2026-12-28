/**
 * The relays Citadel provides: named, with the round trip this device measured to each, and never
 * editable here. Only a relay's name and region reach this card (lib/turn-servers/citadel-relays.ts).
 */
import { Cloud, Waypoints } from '@/components/network-path/network-path-icons';
import { cn } from '@/lib/utils';
import { relaySubtitle, type CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import { RowName } from './RowName';
import { CARD, CARD_HEAD, ICON_TILE, ICON_TILE_OURS, MUTED, ROW } from './network-styles';

interface CitadelRelaysCardProps {
  /** undefined while the session's grant is read; [] when it carries none. */
  relays: readonly CitadelRelayView[] | undefined;
  /** Round trip from this device by relay label; the agent measures a relay once a connection uses it. */
  rtts: ReadonlyMap<string, number>;
  /** Why the session's last relay lookup gave none (lib/network-path/relay-availability.ts), or null when none is recorded. */
  whyNone: string | null;
  /** What opens a relay's details, by its label; null for one that is not on the map. */
  openerOf: (label: string) => (() => void) | null;
}

function Health({ label, rtt }: { label: string; rtt: number | undefined }): JSX.Element {
  const ms: number | null = rtt === undefined ? null : Math.round(rtt);
  return (
    <span className="inline-flex shrink-0 items-center gap-[6px] text-[12px] tabular-nums text-foreground" data-testid="network-relay-health" title={ms !== null ? `${label}: ${ms} milliseconds from this device` : undefined}>
      <span className={cn('h-[7px] w-[7px] rounded-full', ms !== null ? 'bg-success' : 'bg-muted-foreground')} aria-hidden="true" />
      <span>{ms !== null ? `Healthy · ${ms} ms` : 'Measured once in use'}</span>
    </span>
  );
}

export function CitadelRelaysCard({ relays, rtts, whyNone, openerOf }: CitadelRelaysCardProps): JSX.Element {
  return (
    <section className={CARD} aria-labelledby="network-citadel-relays" data-testid="network-citadel-relays">
      <div className={CARD_HEAD}>
        <h3 id="network-citadel-relays" className="text-[14px] font-semibold text-foreground">Citadel relays</h3>
        <span className="text-[13px] text-muted-foreground">TURN servers provided by Citadel · read-only</span>
      </div>
      {relays === undefined && <p className={cn(ROW, MUTED)} role="status">Reading this workspace's relays…</p>}
      {relays !== undefined && relays.length === 0 && (
        <p className={cn(ROW, MUTED)}>
          This workspace's server offers no relays right now. Members connect directly or through the workspace server.
          {whyNone !== null && <span className="block" data-testid="network-citadel-relays-why">Why: {whyNone}.</span>}
        </p>
      )}
      {relays?.map((relay: CitadelRelayView, i: number): JSX.Element => (
        <div key={`${relay.label}-${i}`} className={ROW} data-testid="network-citadel-relay">
          <span className={relay.operator === 'citadel' ? ICON_TILE_OURS : ICON_TILE} aria-hidden="true">
            {relay.operator === 'citadel' ? <Waypoints className="h-[18px] w-[18px]" /> : <Cloud className="h-[18px] w-[18px]" />}
          </span>
          <div className="min-w-[180px] flex-1">
            <RowName name={relay.label} onOpen={openerOf(relay.label)} />
            <span className={MUTED}>{relaySubtitle(relay)}</span>
          </div>
          <Health label={relay.label} rtt={rtts.get(relay.label)} />
        </div>
      ))}
    </section>
  );
}

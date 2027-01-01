/**
 * "Your workspace added a VPN server" (10 §10.7; 11, threat 3): each server added after this
 * account agreed, with what it records, announced once before it can ever be picked. Allowing it
 * is the agent's `AcknowledgeNewServer`; until then its option in "Handled by" is disabled.
 */
import type { VpnOfferedServer, VpnRecordsChoice } from 'citadel-internal-service-wasm-client';
import { Button } from '@/components/ui/button';
import { NEW_SERVER_COPY } from '@/lib/vpn/copy';
import { SETTING_BLOCK } from '../setting-row';
import { recordsLine } from '@/lib/vpn/records';

interface Props {
  servers: readonly VpnOfferedServer[];
  /** The account's own choice of records, which decides what each would keep of it. */
  choice: VpnRecordsChoice;
  busy: boolean;
  onAllow: (cid: bigint) => void;
}

export function VpnNewServerNotice({ servers, choice, busy, onAllow }: Props): JSX.Element | null {
  if (servers.length === 0) return null;
  return (
    <section className={SETTING_BLOCK} aria-labelledby="vpn-new-server-title" data-testid="vpn-new-server">
      <h3 id="vpn-new-server-title" className="text-sm font-medium text-foreground">{NEW_SERVER_COPY.title}</h3>
      {servers.map((s: VpnOfferedServer): JSX.Element => (
        <div key={s.cid.toString()} className="flex flex-wrap items-center justify-between gap-[8px]">
          <p className="min-w-0 text-sm text-muted-foreground">{[s.label, s.region, recordsLine(s, choice)].filter((p: string | null): p is string => p !== null).join(' · ')}</p>
          <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={busy} onClick={(): void => onAllow(s.cid)}>
            {NEW_SERVER_COPY.allow(s.label)}
          </Button>
        </div>
      ))}
    </section>
  );
}

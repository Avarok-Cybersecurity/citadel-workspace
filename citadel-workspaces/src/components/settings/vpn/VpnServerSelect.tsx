/**
 * "Handled by" (10 §10.2): Automatic, then "Servers from {workspace}", then "People who share their
 * connection with you", each with its label, its region if stated, and what it records. Only the
 * advertised list is offered; a person is never picked automatically, and a server the workspace
 * added after this account agreed cannot be picked until it is allowed (VpnNewServerNotice). 240px on the right of a
 * wide screen; full width under its label on a phone.
 */
import { forwardRef } from 'react';
import type { VpnOfferedServer, VpnRecords, VpnServerChoice, VpnServerSource, VpnView } from 'citadel-internal-service-wasm-client';
import { NEW_SERVER_COPY, RECORDS_COPY, VPN_COPY } from '@/lib/vpn/copy';
import { serversToAnnounce } from '@/lib/vpn/consent';
import { SETTING_BLOCK } from '../setting-row';

interface Props {
  view: VpnView;
  workspace: string;
  disabled: boolean;
  onChoose: (server: VpnServerChoice) => void;
}

const AUTO: string = 'auto';
const PREFIX: Readonly<Record<VpnServerSource, string>> = { Workspace: 'w', Person: 'p' };

export function choiceValue(choice: VpnServerChoice): string {
  if (choice === 'Automatic') return AUTO;
  return 'WorkspaceServer' in choice ? `w:${choice.WorkspaceServer.cid}` : `p:${choice.Person.cid}`;
}

export function choiceOf(value: string): VpnServerChoice {
  if (value === AUTO) return 'Automatic';
  const [kind, cid]: string[] = value.split(':');
  return kind === 'w' ? { WorkspaceServer: { cid: BigInt(cid) } } : { Person: { cid: BigInt(cid) } };
}

export function recordsLine(records: VpnRecords): string {
  return records === 'Counts' ? RECORDS_COPY.counts : RECORDS_COPY.connections(records.Connections.days);
}

function optionText(s: VpnOfferedServer, held: boolean): string {
  return [s.label, s.region, recordsLine(s.records), s.online ? null : VPN_COPY.offline, held ? NEW_SERVER_COPY.notYet : null].filter((p: string | null): p is string => p !== null).join(' · ');
}

function Group({ label, servers, held }: { label: string; servers: readonly VpnOfferedServer[]; held: readonly VpnOfferedServer[] }): JSX.Element | null {
  if (servers.length === 0) return null;
  return (
    <optgroup label={label}>
      {servers.map((s: VpnOfferedServer): JSX.Element => {
        const waiting: boolean = held.includes(s);
        return <option key={s.cid.toString()} value={`${PREFIX[s.source]}:${s.cid}`} disabled={waiting}>{optionText(s, waiting)}</option>;
      })}
    </optgroup>
  );
}

export const VpnServerSelect: React.ForwardRefExoticComponent<Props & React.RefAttributes<HTMLSelectElement>> = forwardRef<HTMLSelectElement, Props>(function VpnServerSelect({ view, workspace, disabled, onChoose }: Props, ref: React.ForwardedRef<HTMLSelectElement>): JSX.Element {
  const of: (source: VpnServerSource) => VpnOfferedServer[] = (source: VpnServerSource): VpnOfferedServer[] => view.offered.filter((s: VpnOfferedServer): boolean => s.source === source);
  const held: readonly VpnOfferedServer[] = serversToAnnounce(view);
  return (
    <div className={SETTING_BLOCK + ' md:flex md:items-center md:justify-between md:gap-[16px] md:space-y-0'} data-testid="vpn-server-row">
      <label htmlFor="vpn-server" className="block text-sm font-medium text-foreground">{VPN_COPY.handledBy}</label>
      <select id="vpn-server" ref={ref} value={choiceValue(view.settings.server)} disabled={disabled || view.offered.length === 0}
        onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => onChoose(choiceOf(e.target.value))}
        className="h-[44px] w-full rounded-md border border-control-border bg-surface px-[10px] text-sm md:h-[32px] md:w-[240px]">
        <option value={AUTO}>{VPN_COPY.automatic}</option>
        <Group label={VPN_COPY.fromWorkspace(workspace)} servers={of('Workspace')} held={held} />
        <Group label={VPN_COPY.fromPeople} servers={of('Person')} held={held} />
      </select>
    </div>
  );
});

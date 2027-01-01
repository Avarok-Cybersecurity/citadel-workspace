/**
 * What a server keeps of this account, in words, and what the account must agree to before its own
 * choice of connection records is changed (docs/plans/vpn/20 §20.1). The agent decides and records;
 * the page reads its rows. Pure.
 */
import type { VpnOfferedServer, VpnRecords, VpnRecordsAgreed, VpnRecordsChoice, VpnView } from 'citadel-internal-service-wasm-client';
import type { VpnServerRecords } from 'citadel-workspace-client-ts';
import { KEEPS_COPY, RECORDS_COPY } from './records-copy';

/** What `server` would keep of this account, and that its own choice decides that where it does. */
export function recordsLine(server: VpnOfferedServer, choice: VpnRecordsChoice): string {
  const keeps: string = server.records === 'Counts' ? RECORDS_COPY.counts : RECORDS_COPY.connections(server.records.Connections.days);
  if (choice === 'Off' && server.states.on) return `${keeps}. ${RECORDS_COPY.offForYou}`;
  return choice === 'On' && !server.states.on ? `${keeps}. ${RECORDS_COPY.onForYou}` : keeps;
}

/** What a server keeps of a member who made no choice, as its admin reads it. */
export const keptByDefault = (records: VpnServerRecords): string => (records === 'Counts' ? KEEPS_COPY.counts : KEEPS_COPY.connections(records.Connections.days));

/** The days `records` are kept; null where nobody's connections are. */
export const daysOf = (records: VpnRecords | null): number | null => (records === null || records === 'Counts' ? null : records.Connections.days);

/** A server and the days of records to agree to for it. */
export interface RecordsDue { server: VpnOfferedServer; days: number }

/** What the server in use would keep of this account after `choice`, where that was not agreed to. */
export function dueAfter(view: VpnView, choice: VpnRecordsChoice): RecordsDue | null {
  const server: VpnOfferedServer | undefined = view.offered.find((s: VpnOfferedServer): boolean => s.cid === view.status.server);
  if (server === undefined || choice === 'Off' || (choice === 'ServerSetting' && !server.states.on)) return null;
  // Records it keeps already with nothing due were agreed to.
  return server.records !== 'Counts' && server.records_due === null ? null : { server, days: server.states.days };
}

export const agreedTo = ({ server, days }: RecordsDue): VpnRecordsAgreed => ({ cid: server.cid, days });

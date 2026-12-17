/** What Settings → Network calls each TURN server choice, and how a row's state reads. Pure. */
import type { WorkspaceTurnCredentialKind, WorkspaceTurnPriority, WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import type { TurnTestResponse, TurnTestTransport } from 'citadel-internal-service-wasm-client';

export const PRIORITY_COPY: { readonly [K in WorkspaceTurnPriority]: { name: string; hint: string } } = {
  // Raced alongside Citadel's own relays, ahead of the third-party fallback: not strictly first.
  BeforeCitadel: { name: 'Before Citadel relays', hint: 'Tried together with Citadel relays' },
  AfterCitadel: { name: 'After Citadel relays', hint: 'Yours as extra fallback.' },
  OnlyOurs: { name: 'Only use ours', hint: 'Never use Citadel relays.' },
};

export const CREDENTIAL_COPY: { readonly [K in WorkspaceTurnCredentialKind]: { name: string; hint: string; row: string; secretWord: string } } = {
  Static: { name: 'Username + password', hint: 'Static. Sent to members over the encrypted channel.', row: 'Username + password', secretWord: 'password' },
  SharedSecret: { name: 'Shared secret (TURN REST API)', hint: 'Members get short-lived derived credentials.', row: 'Shared secret (REST)', secretWord: 'shared secret' },
};

export const ONLY_OURS_WARNING: string = "If your servers are down, members behind strict NATs can't call or message each other until they're back.";

export const ROTATE_ADVICE: string = 'A member with these credentials was removed — rotate the password';

export const CREDENTIALS_STORED: string = 'Credentials stored';

export const NO_CREDENTIALS: string = "This server's credentials could not be kept. Members can't use it until you enter them again.";

export const SAVE_AND_TEST_HINT: string = 'Saves it disabled, then tests';

export const TRANSPORT_COPY: { readonly [K in TurnTestTransport]: string } = { Udp: 'UDP', Tcp: 'TCP', Tls: 'TLS' };

/** "Allocated in 38 ms · reachable over UDP and TLS", or that no URL allocated. */
export function testSummary(report: TurnTestResponse): string {
  if (report.allocation_ms === null) return 'No URL allocated: members could not relay through this server from here.';
  const over: string = report.reachable.map((t: TurnTestTransport): string => TRANSPORT_COPY[t]).join(' and ');
  return `Allocated in ${report.allocation_ms} ms · reachable over ${over}`;
}

/** Shown instead of Add once the list holds the served `max_servers`. */
export function atTheLimit(maxServers: number): string {
  return `A workspace can have at most ${maxServers} TURN servers. Delete one to add another.`;
}

/** "1 h", "90 s", "15 min": a shared secret's credential lifetime. */
export function lifetimeText(secs: number): string {
  if (secs % 3600 === 0) return `${secs / 3600} h`;
  if (secs % 60 === 0) return `${secs / 60} min`;
  return `${secs} s`;
}

/** The credentials part of a row's description. */
export function credentialText(s: WorkspaceTurnServer): string {
  const life: string = s.credential_lifetime_secs === null ? '' : ` · ${lifetimeText(s.credential_lifetime_secs)} credentials`;
  return `${CREDENTIAL_COPY[s.credential_kind].row}${life}`;
}

export interface RowStatus {
  text: string;
  tone: 'ok' | 'off' | 'warn' | 'bad';
}

export function rowStatus(s: WorkspaceTurnServer): RowStatus {
  if (!s.enabled) return { text: 'Disabled', tone: 'off' };
  if (!s.has_credentials) return { text: 'Needs credentials', tone: 'bad' };
  if (s.rotate_advised) return { text: 'Rotate credentials', tone: 'warn' };
  return { text: 'Enabled', tone: 'ok' };
}

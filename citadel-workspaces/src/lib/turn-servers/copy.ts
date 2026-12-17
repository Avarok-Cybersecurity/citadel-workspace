/** What Settings → Network calls each TURN server choice, and how a row's state reads. Pure. */
import type { WorkspaceTurnCredentialKind, WorkspaceTurnPriority, WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import { MAX_WORKSPACE_TURN_SERVERS } from './draft';

export const PRIORITY_COPY: { readonly [K in WorkspaceTurnPriority]: { name: string; hint: string } } = {
  BeforeCitadel: { name: 'Before Citadel relays', hint: 'Try yours first.' },
  AfterCitadel: { name: 'After Citadel relays', hint: 'Yours as extra fallback.' },
  OnlyOurs: { name: 'Only use ours', hint: 'Never use Citadel relays.' },
};

export const CREDENTIAL_COPY: { readonly [K in WorkspaceTurnCredentialKind]: { name: string; hint: string; row: string; secretWord: string } } = {
  Static: { name: 'Username + password', hint: 'Static. Sent to members over the encrypted channel.', row: 'Username + password', secretWord: 'password' },
  SharedSecret: { name: 'Shared secret (TURN REST API)', hint: 'Members get short-lived derived credentials.', row: 'Shared secret (REST)', secretWord: 'shared secret' },
};

export const ONLY_OURS_WARNING: string = "If your servers are down, members behind strict NATs can't call or message each other until they're back.";

export const ROTATE_ADVICE: string =
  'A member who was removed may still hold this username and password. Rotate the pair on the TURN server, then enter the new one here.';

export const NO_CREDENTIALS: string = "This server's credentials could not be kept. Members can't use it until you enter them again.";

export const TEST_COMING_SOON: string = 'Test connection is coming soon: it needs a Citadel agent that can test TURN servers.';

export const AT_THE_LIMIT: string = `A workspace can have at most ${MAX_WORKSPACE_TURN_SERVERS} TURN servers. Delete one to add another.`;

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

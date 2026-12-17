/** What Settings → Network calls each TURN server choice, and how a row's status reads. Pure. */
import type { CredentialKind, TurnLastTest, TurnPriority, TurnServerView, TurnTestResult } from './types';

export const PRIORITY_COPY: Readonly<Record<TurnPriority, { name: string; hint: string }>> = {
  before: { name: 'Before Citadel relays', hint: 'Try yours first.' },
  after: { name: 'After Citadel relays', hint: 'Yours as extra fallback.' },
  only: { name: 'Only use ours', hint: 'Never use Citadel relays.' },
};

export const CREDENTIAL_COPY: Readonly<Record<CredentialKind, { name: string; hint: string; row: string }>> = {
  static: { name: 'Username + password', hint: 'Static. Sent to members over the encrypted channel.', row: 'Username + password' },
  secret: { name: 'Shared secret (TURN REST API)', hint: 'Members get short-lived derived credentials.', row: 'Shared secret (REST)' },
};

export const ONLY_OURS_WARNING: string = "If your servers are down, members behind strict NATs can't call or message each other until they're back.";

/** "2 min ago" for a past moment; "just now" under a minute. */
export function agoText(thenMs: number, nowMs: number): string {
  const minutes: number = Math.floor(Math.max(0, nowMs - thenMs) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours: number = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function testResultText(result: TurnTestResult): string {
  if (!result.ok) return `Could not allocate: ${result.reason}`;
  const over: string = result.transports.length > 0 ? ` · reachable from this device over ${result.transports.join(' and ')}` : '';
  return `Allocated in ${result.allocateMs} ms${over}`;
}

export interface RowStatus {
  text: string;
  tone: 'ok' | 'off' | 'bad';
}

export function rowStatus(server: TurnServerView, nowMs: number): RowStatus {
  if (!server.enabled) return { text: 'Disabled', tone: 'off' };
  const last: TurnLastTest | null = server.lastTest;
  if (last === null) return { text: 'Not tested yet', tone: 'off' };
  const when: string = agoText(last.testedAtMs, nowMs);
  return last.result.ok
    ? { text: `Allocated in ${last.result.allocateMs} ms · ${when}`, tone: 'ok' }
    : { text: `Test failed · ${when}`, tone: 'bad' };
}

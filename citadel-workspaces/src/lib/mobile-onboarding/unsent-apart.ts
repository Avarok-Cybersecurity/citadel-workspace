/**
 * Messages that go out only from this browser: the Citadel Agent has another account of that name,
 * so neither takes the other's (docs/AGENT-HANDOVER.md). Said until they are sent or deleted, by
 * components/agent-setup/UnsentApartNotice.tsx.
 */
import type { UnsentApart } from 'citadel-internal-service-wasm-client';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface UnsentHere {
  readonly cid: bigint;
  /** The account's user name; null where this browser's list has none. */
  readonly account: string | null;
  readonly workspace: string;
}

export function unsentApartText({ account, workspace }: UnsentHere): string {
  const from: string = account ?? 'an account';
  const to: string = account ?? 'it';
  return `This browser has messages from ${from} at ${workspace} that weren’t sent. To send them, quit Citadel Agent and sign in to ${to} in this browser. Your contacts may then see that your key changed.`;
}

export function unsentHere(told: readonly UnsentApart[], nameOf: (cid: bigint) => string | null): readonly UnsentHere[] {
  return told.map(({ cid, server }: UnsentApart): UnsentHere => ({ cid, account: nameOf(cid), workspace: server }));
}

/** What the last copy said; empty while none is made. */
export const unsentApart: ValueStore<readonly UnsentHere[]> = createValueStore<readonly UnsentHere[]>('unsent-apart', []);

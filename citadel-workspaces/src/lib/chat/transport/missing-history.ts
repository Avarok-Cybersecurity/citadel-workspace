/**
 * What an open chat says when part of it is not with the agent that answers.
 *
 * A computer's two agents, the installed one and the one inside the page, each keep what was said
 * while they ran the account. When both are up the installed agent has it all; until then the
 * chat says where the rest is, instead of passing for one that began today.
 */
import type { EarlierMessages } from 'citadel-internal-service-wasm-client';
import { keptHere, type KeptHistory } from '@/lib/agent-conversations/kept-history';

export type MissingHistory = 'with-agent' | 'maybe-with-agent' | 'here-until-updated' | 'here-until-retried';

export const MISSING_HISTORY_TEXT: Readonly<Record<MissingHistory, string>> = {
  'with-agent': 'Earlier messages in this chat are kept by the Citadel Agent on this computer. They come back when it is running.',
  'maybe-with-agent': 'The Citadel Agent on this computer may keep earlier messages in this chat. They come back when it is running.',
  'here-until-updated': 'Some messages in this chat are kept in this browser. They join the others when the Citadel Agent is updated.',
  'here-until-retried': 'Some messages in this chat are still in this browser. They join the others when the Citadel Agent can take them.',
};

/** `earlier` as the agent answered it, and what this browser still keeps of the same chat. */
export function missingHistory(earlier: EarlierMessages, kept: KeptHistory, cid: bigint | null, peerCid: bigint): MissingHistory | null {
  if (earlier === 'WithInstalledAgent') return 'with-agent';
  if (earlier === 'MaybeWithInstalledAgent') return 'maybe-with-agent';
  const until: KeptHistory['until'] | null = cid === null ? null : keptHere(kept, cid, peerCid);
  if (until === null) return null;
  return until === 'agent-updated' ? 'here-until-updated' : 'here-until-retried';
}

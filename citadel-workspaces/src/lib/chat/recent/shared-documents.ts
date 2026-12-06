/**
 * The live documents shared in a direct chat, for the file manager's view of what two peers have
 * in common. Both peers' transcripts hold the message that shared each one (the sender's own copy
 * and the receiver's), so both list it; a device's kept copies (the chat document index) would
 * list it only where it was opened. Which messages name a document is named-items.ts's rule.
 * Pure (SBIO): the transcript is read through the port.
 */
import { namedInTranscript, type NamingMessage } from './named-items';
import type { NamedItem } from './recent-items';

export interface ChatTranscripts {
  /** Every stored message of the direct chat with `peerCid`, in any order; empty when there is none. */
  readonly all: (peerCid: bigint) => Promise<readonly NamingMessage[]>;
}

/** Each document once, under the name its latest sharing message gave it, the latest first. */
export function sharedDocuments(messages: readonly NamingMessage[]): NamedItem[] {
  const seen: Set<string> = new Set<string>();
  return namedInTranscript(messages)
    .filter((n: NamedItem): boolean => n.kind === 'document')
    .sort((a: NamedItem, b: NamedItem): number => b.namedAt - a.namedAt)
    .filter((n: NamedItem): boolean => (seen.has(n.id) ? false : (seen.add(n.id), true)));
}

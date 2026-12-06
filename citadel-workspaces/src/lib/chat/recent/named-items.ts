/**
 * The documents and files a chat's loaded messages name: a live document's message by its
 * document id, a file's by its transfer id. The transcript is what a chat holds; this reads it.
 * A document made in the earlier chat editor is left out: this version does not open it, so a
 * Recent row for it would lead only to a notice saying so.
 */
import { chatDocumentFormat } from '@/lib/p2p/chat-document-id';
import type { NamedItem } from './recent-items';

/** The fields of a message this reads (a subset of the pane's ChatMessage). */
export interface NamingMessage {
  readonly timestamp: number;
  readonly message_type: string;
  readonly document_id?: string;
  readonly document_title?: string;
  readonly transfer_id?: string;
  readonly file_name?: string;
}

export const UNTITLED_DOCUMENT: string = 'Untitled Document';

/** Whether a document can be opened from Recent: only a Citadel Docs one opens in this version. */
export const reopenable = (documentId: string): boolean => chatDocumentFormat(documentId) === 'cdoc';

export function namedInTranscript(messages: readonly NamingMessage[]): NamedItem[] {
  const named: NamedItem[] = [];
  for (const m of messages) {
    if (m.message_type === 'live_document' && m.document_id) {
      if (!reopenable(m.document_id)) continue;
      named.push({ kind: 'document', id: m.document_id, title: m.document_title || UNTITLED_DOCUMENT, namedAt: m.timestamp });
    } else if (m.transfer_id && m.file_name) {
      named.push({ kind: 'file', id: m.transfer_id, title: m.file_name, namedAt: m.timestamp });
    }
  }
  return named;
}

/** The name a message gave a file, for recording it as opened. */
export function fileNameIn(messages: readonly NamingMessage[], transferId: string): string | null {
  return messages.find((m: NamingMessage): boolean => m.transfer_id === transferId)?.file_name ?? null;
}

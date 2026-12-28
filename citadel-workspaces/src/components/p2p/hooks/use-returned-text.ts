import { useEffect } from 'react';
import { loadDraft, scopedDraftKey, textReturned } from '@/lib/chat/draft-store';
import { editIn, type UnfinishedEdit } from '@/lib/chat/unfinished-edits';

/**
 * Text kept from before the browser closed is read after a chat may be on screen already: it goes into
 * the box if nothing was typed there since.
 */
export function useReturnedText(conversationKey: string, isEmpty: () => boolean, put: (text: string, edit: UnfinishedEdit | null) => void): void {
  useEffect((): (() => void) => textReturned.subscribe((): void => {
    if (!isEmpty()) return;
    const edit: UnfinishedEdit | null = editIn(scopedDraftKey(conversationKey));
    const text: string = edit?.text ?? loadDraft(conversationKey);
    if (text !== '') put(text, edit);
  }));
}

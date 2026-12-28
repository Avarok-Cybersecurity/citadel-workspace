import { createValueStore, type ValueStore } from '@/lib/value-store';

/**
 * What the update banner says instead of "unsent messages are kept"; null while there is nothing unsent.
 * The banner is on the landing page and the chats are not, so their code puts it here (UnsentNote.tsx).
 */
export const updateNote: ValueStore<JSX.Element | null> = createValueStore<JSX.Element | null>('update-note', null);

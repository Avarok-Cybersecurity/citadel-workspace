import { createValueStore, type ValueStore } from '@/lib/value-store';

/** The address of a chat something outside the router asks to be shown; null once it is. */
export const chatToOpen: ValueStore<string | null> = createValueStore<string | null>('chat-to-open', null);

import { useState, useSyncExternalStore } from 'react';
import { browserSessionStorage, storageTakes } from '@/lib/chat/draft-handoff';
import { updateNote } from './update-note';

export function useUpdateNote(): JSX.Element | null {
  return useSyncExternalStore(updateNote.subscribe, updateNote.get);
}

/** What the update does to what is unsent: the chats' note while a message waits, else `kept`, said only where this tab can keep it. */
export function KeptNote({ kept }: { kept: JSX.Element }): JSX.Element {
  const note: JSX.Element | null = useUpdateNote();
  const [keeps] = useState<boolean>(() => storageTakes(browserSessionStorage()));
  return note ?? <>You stay signed in{keeps && kept}.</>;
}

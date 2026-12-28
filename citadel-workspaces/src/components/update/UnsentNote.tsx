import { useEffect, useState, useSyncExternalStore } from 'react';
import { chatToOpen } from '@/lib/chat/open-chat-at';
import { allTextKept } from '@/lib/chat/text-kept';
import { ONE_UNSENT, ONE_UNSENT_KEPT, SEVERAL_UNSENT, SEVERAL_UNSENT_KEPT } from '@/lib/chat/unsent-copy';
import { unsentToTell, type UnsentMessage, type UnsentPlace } from '@/lib/chat/unsent-messages';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { updateNote } from './update-note';

/** Named at once; the rest are named as these are dealt with. */
const CHATS_NAMED: number = 3;

/** The chats with an unsent message, each once, that the account in this tab may see. */
function chatsOf(messages: readonly UnsentMessage[], account: bigint | null): readonly UnsentPlace[] {
  const chats: Map<string, UnsentPlace> = new Map<string, UnsentPlace>();
  for (const { place } of messages) if (place !== null && place.cid === account) chats.set(place.conversationKey, place);
  return [...chats.values()].slice(0, CHATS_NAMED);
}

/** That a message waits, with the chat it is in, which a press opens. */
export function UnsentNote(): JSX.Element {
  const unsent: readonly UnsentMessage[] = useSyncExternalStore(unsentToTell.subscribe, unsentToTell.get);
  const kept: boolean = useSyncExternalStore(allTextKept.subscribe, allTextKept.get);
  const [one, several]: readonly [string, string] = kept ? [ONE_UNSENT_KEPT, SEVERAL_UNSENT_KEPT] : [ONE_UNSENT, SEVERAL_UNSENT];
  const [account, setAccount] = useState<bigint | null>(() => instanceManager.cid);
  useEffect((): (() => void) => eventEmitter.on('instance:cid-changed', (): void => setAccount(instanceManager.cid)), []);
  return (
    <span data-testid="update-unsent">
      {unsent.length === 1 ? one : several}
      {chatsOf(unsent, account).map((chat: UnsentPlace): JSX.Element => (
        <button key={chat.conversationKey} type="button" data-testid="update-unsent-chat" title={chat.chatName}
          className="ml-[8px] inline-block max-w-[200px] truncate rounded align-middle font-semibold underline underline-offset-2 max-sm:min-h-[44px] max-sm:min-w-[44px]"
          onClick={(): void => chatToOpen.set(chat.path)}>
          {chat.chatName}
        </button>
      ))}
    </span>
  );
}

const show = (): void => updateNote.set(unsentToTell.get().length === 0 ? null : <UnsentNote />);
show();
unsentToTell.subscribe(show);

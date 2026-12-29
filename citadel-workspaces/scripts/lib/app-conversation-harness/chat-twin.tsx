/** The workspace chat's own list and composer, saying what the scripted app says (states.ts). */
import { MessageList } from '@/components/chat/pane/MessageList';
import { MessageInput } from '@/components/chat/pane/MessageInput';
import { authored } from '@/lib/chat/transport/peer-history';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import { ROWS } from './states';

const nothing = (): void => undefined;
const later = async (): Promise<void> => undefined;

const MESSAGES: ChatMessage[] = ROWS.map((r: ConversationRow, i: number): ChatMessage => authored(
  { id: r.id, index: i, message_type: 'text', content: r.text, timestamp: Number(r.at_ms), status: 'delivered', sender_cid: r.own ? 1n : 2n, recipient_cid: r.own ? 2n : 1n },
  { cid: 1n, username: 'me', displayName: 'me' }, { cid: 2n, name: r.sender, username: 'machine' },
));

export function ChatTwin(): JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <MessageList
          messages={MESSAGES} greeting="" emptyHeading={null} namesSenders deliveryTicks={false} selfCid={1n} reactorName={(): string => 'You'}
          isLoadingMore={false} isLoadingHistory={false} hasMorePages={false} missing={null} onLoadOlder={nothing} olderPagesError={null} onScroll={nothing}
          onRetryMessage={nothing} onOpenDocument={nothing} onAcceptTransfer={later} onDeclineTransfer={later} onCancelTransfer={later} onOpenFile={nothing}
          onEditMessage={null} onDeleteMessage={null} onReplyMessage={nothing} focusComposer={nothing} onReactMessage={null} frequentReactions={[]} onReactionAdded={nothing}
          awaitingAcceptFrom={null} unreadFromId={null} typing={null}
        />
      </div>
      <MessageInput
        testId="chat-input" features={{ markdown: false, documents: false, files: false }} recipient="Every machine" inputMessage="" messageType="text" showMarkdownPreview={false}
        paused={false} isSending={false} awaitingAcceptFrom={null} onInputChange={nothing} onInputFocus={nothing} onInputBlur={nothing} onSubmit={nothing} onFileClick={nothing}
        stagedFiles={[]} onUnstageFile={nothing} linkCard={null} onRemoveLinkCard={nothing} fileDestination={null} destinationEndToEnd={false} onFormat={nothing} onTogglePreview={nothing}
        onMessageTypeChange={nothing} recent={null}
      />
    </div>
  );
}

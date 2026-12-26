/**
 * Messages whose text is formatted: the owner's reported message (headings and three lines, one a
 * bare address), plain text with addresses, an address longer than a phone, and every block a
 * markdown message can hold, each from the peer and from the reader. And the composer previewing one.
 * Inside a router, as in the app: a link to a page of this app goes through it.
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MessageList } from '@/components/chat/pane/MessageList';
import { MessageInput } from '@/components/chat/pane/MessageInput';
import { authored } from '@/lib/chat/transport/peer-history';
import { DEFAULT_FREQUENT } from '@/lib/reactions/emoji-usage';

const ME = 1n;
const PEER = 2n;
const NOON = new Date().setHours(12, 0, 0, 0);
const nothing = () => {};

const REPORTED = '# Heading\n\n## Details\n**url**=https://example.com/\n**user**=abc\n**password**=xyz';
const LONG = `https://example.com/${'a-very-long-path-'.repeat(12)}?token=${'0123456789abcdef'.repeat(6)}`;
const BLOCKS = [
  'Before the list:', '', '- one', '- two', '  still two', '  - nested', '', '1. first', '2. second', '', '- [x] shipped', '- [ ] next', '',
  '> quoted line', '> second line', '', 'Run `npm ci`, then:', '', '```', 'npm run build -- --a-long-flag=with-a-long-value-that-wraps', 'npm test', '```', '',
  '### Table', '| Name of the service | Address | Who looks after it |', '|---|---|---|', '| Billing | https://example.com/billing | Ada Lovelace |', '',
  '---', '', 'A [refused link](javascript:alert(1)) and **bold _both_** and ~~gone~~.',
].join('\n');

/** @type {[string, import('@/types/message-protocol').MessageType, string][]} */
const TEXTS = [['reported', 'markdown', REPORTED], ['plain', 'text', 'Two lines, and\nhttps://example.com/a-page. Or ada@example.com'], ['long', 'text', LONG], ['longmd', 'markdown', `See ${LONG} today`], ['blocks', 'markdown', BLOCKS]];

/** Each entry once from the peer and once from the reader. */
export const bothWays = (entries) => entries.flatMap(([name, message_type, content, link_preview], i) => [PEER, ME].map((from, j) => ({ ...authored({
  id: `${name}-${from === ME ? 'own' : 'peer'}`, content, sender_cid: from, recipient_cid: from === ME ? PEER : ME,
  timestamp: NOON + (i * 2 + j) * 60_000, index: i * 2 + j, status: 'read', message_type, reply_to: name === 'plain' ? 'reported-peer' : undefined,
}, { cid: ME, username: 'me', displayName: 'Me' }, { cid: PEER, name: 'Ada', username: 'ada' }), link_preview })));

const MESSAGES = bothWays(TEXTS);

export function Conversation({ messages = MESSAGES }) {
  return (
    <MemoryRouter><TooltipProvider>
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }} className="bg-background" data-testid="links-pane">
        <MessageList
          messages={messages} greeting="" emptyHeading={null} namesSenders={false} deliveryTicks selfCid={ME} reactorName={() => 'Ada'}
          isLoadingMore={false} isLoadingHistory={false} hasMorePages={false} missing={null} onLoadOlder={nothing} olderPagesError={null}
          onScroll={nothing} onRetryMessage={nothing} onOpenDocument={nothing} onAcceptTransfer={async () => {}} onDeclineTransfer={async () => {}}
          onCancelTransfer={async () => {}} onOpenFile={nothing} onEditMessage={nothing} onDeleteMessage={nothing} onReplyMessage={nothing}
          focusComposer={nothing} onReactMessage={nothing} frequentReactions={DEFAULT_FREQUENT} onReactionAdded={nothing} awaitingAcceptFrom={null} unreadFromId={null} typing={[]}
        />
      </div>
    </TooltipProvider></MemoryRouter>
  );
}

function Preview() {
  return (
    <MemoryRouter><TooltipProvider>
      <MessageInput
        features={{ markdown: true, documents: true, files: true }} testId="composer" inputMessage={REPORTED} messageType="markdown" recent={null} recipient="Ada"
        showMarkdownPreview paused={false} isSending={false} awaitingAcceptFrom={null} stagedFiles={[]} fileDestination={null} destinationEndToEnd
        onInputChange={nothing} onInputFocus={nothing} onInputBlur={nothing} onSubmit={nothing} onFileClick={nothing} onUnstageFile={nothing} linkCard={null} onRemoveLinkCard={nothing}
        onFormat={nothing} onTogglePreview={nothing} onMessageTypeChange={nothing}
      />
    </TooltipProvider></MemoryRouter>
  );
}

export const CHAT_LINK_SCENARIOS = { 'chat-links': Conversation, 'chat-links-preview': Preview };

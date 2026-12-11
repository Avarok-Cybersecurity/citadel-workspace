/**
 * Messages with a link card, each from the peer and from the reader: a wide picture, a square one,
 * none, and a domain and title longer than a phone. And the box a message is written in, with a
 * card that can be taken off. The pictures are drawn here, as JPEGs of the sizes the agent makes.
 */
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MessageInput } from '@/components/chat/pane/MessageInput';
import { readLinkCard } from '@/lib/chat/link-card/link-card';
import { bothWays, Conversation } from './scenarios-chat-links.jsx';

const nothing = () => {};

function jpeg(width, height) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const c = canvas.getContext('2d');
  if (c === null) throw new Error('the harness page has no 2d canvas to draw a card picture on');
  const sky = c.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, '#f2a65a'); sky.addColorStop(1, '#3d5a80');
  c.fillStyle = sky; c.fillRect(0, 0, width, height);
  c.fillStyle = '#293241'; c.beginPath(); c.arc(width / 2, height, height / 2, 0, 7); c.fill();
  return { jpeg_base64: canvas.toDataURL('image/jpeg', 0.6).split(',')[1], width, height };
}

const LONG_HOST = `${'a-label-as-long-as-they-come-'.repeat(2)}x.${'another-long-label-'.repeat(3)}y.example.com`;
const card = (url, title, site_name, image) => ({ url, title, site_name, image });
const WIDE = card('https://example.com/field-notes', 'Field notes: what a week of slow mornings does to a team that ships every day of the week', 'Example Journal', jpeg(560, 293));
/** @type {[string, import('@/types/message-protocol').MessageType, string, unknown][]} */
const CARDS = [
  ['wide', 'markdown', `Worth a read: ${WIDE.url}`, WIDE],
  ['square', 'text', 'https://example.com/square', card('https://example.com/square', 'A square picture', null, jpeg(400, 400))],
  ['bare', 'text', 'https://example.com/bare', card('https://example.com/bare', 'A page with no picture', null, null)],
  ['tall', 'text', 'https://example.com/tall', card('https://example.com/tall', null, null, jpeg(300, 560))],
  ['long', 'text', `https://${LONG_HOST}/`, card(`https://${LONG_HOST}/`, 'W'.repeat(200), 'S'.repeat(80), jpeg(560, 100))],
];

function Composer() {
  const [offered, setOffered] = useState(true);
  return (
    <MemoryRouter><TooltipProvider>
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }} className="bg-background">
        <MessageInput
          features={{ markdown: true, documents: true, files: true }} testId="composer" inputMessage={CARDS[0][2]} messageType="markdown" recent={null} recipient="Ada"
          showMarkdownPreview={false} paused={false} isSending={false} awaitingAcceptFrom={null} stagedFiles={[]} fileDestination={null} destinationEndToEnd
          onInputChange={nothing} onInputFocus={nothing} onInputBlur={nothing} onSubmit={nothing} onFileClick={nothing} onUnstageFile={nothing}
          linkCard={offered ? readLinkCard(WIDE) : null} onRemoveLinkCard={() => setOffered(false)}
          onFormat={nothing} onTogglePreview={nothing} onMessageTypeChange={nothing}
        />
      </div>
    </TooltipProvider></MemoryRouter>
  );
}

const MESSAGES = bothWays(CARDS);
export const LINK_CARD_SCENARIOS = { 'link-cards': () => <Conversation messages={MESSAGES} />, 'link-card-composer': Composer };

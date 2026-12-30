/**
 * A conversation an app shows, as the page draws it (office/app-zone/app-conversation), over the
 * shipped store; the app is scripted (states.ts) and answers each send as synchronized.work does.
 * `?as=chat` draws the same words with the workspace chat's own list and composer, which is what
 * check-app-conversation.mjs compares it with, pixel by pixel. `?theme=dark`, `?state=<states.ts>`.
 */
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import { paintHarnessLook } from '../harness-look';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppConversation } from '@/components/office/app-zone/app-conversation/AppConversation';
import { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { ConversationEvent } from '@/lib/citadel-apps/sdk/generated/ConversationEvent';
import { ChatTwin } from './chat-twin';
import { LOOK_STATES } from './look-states';
import { STATES } from './states';

const params: URLSearchParams = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');
paintHarnessLook();

declare global {
  interface Window { __conversation?: { heard: ConversationEvent[]; refuseNext: (why: string) => void } }
}

function scripted(state: string): ConversationStore {
  const store: ConversationStore = new ConversationStore();
  const { face, look, rows, draft } = STATES[state] ?? LOOK_STATES[state];
  const heard: ConversationEvent[] = [];
  let refusal: string | null = null;
  let sent: number = 0;
  store.connect((event: ConversationEvent): void => {
    heard.push(event);
    if (!('send' in event)) return;
    const { send, to, text } = event.send;
    void store.port.ConversationAnswer({ send, refused: refusal });
    if (refusal === null) void store.port.ConversationRows({ gone: [], put: [{ id: `sent-${++sent}`, from: 'me', sender: 'You', own: true, to, to_label: to.join(', '), at_ms: BigInt(Date.now()), text, waiting: `Waiting for ${to.join(', ')}`, acks: [] }] });
    refusal = null;
  });
  void store.port.ConversationShow(look === undefined ? { face } : { face, look });
  void store.port.ConversationRows({ put: rows, gone: [] });
  store.setDraft(draft);
  window.__conversation = { heard, refuseNext: (why: string): void => { refusal = why; } };
  return store;
}

const root: HTMLElement = document.getElementById('root') as HTMLElement;
createRoot(root).render(
  <MemoryRouter>
    <ConfirmDialogProvider>
      <div className="relative w-full overflow-hidden bg-background" style={{ height: '100dvh' }}>
        {params.get('as') === 'chat' ? <ChatTwin /> : <AppConversation store={scripted(params.get('state') ?? 'talk')} appName="synchronized.work" />}
      </div>
    </ConfirmDialogProvider>
  </MemoryRouter>,
);

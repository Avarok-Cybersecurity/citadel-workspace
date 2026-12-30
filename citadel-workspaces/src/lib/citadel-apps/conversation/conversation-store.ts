/**
 * What an app shows as a conversation, between the app's port (`ConversationPort`) and the page's
 * component: the face, the rows, and the text the person is writing. A text sent stays in the box
 * until the app answers for it; only then does it go, and only if nothing was typed since.
 */
import { LIMIT_CONVERSATION } from '../sdk/generated/AbiConstants';
import type { ConversationEvent } from '../sdk/generated/ConversationEvent';
import type { ConversationFace } from '../sdk/generated/ConversationFace';
import type { ConversationLook } from '../sdk/generated/ConversationLook';
import type { ConversationRow } from '../sdk/generated/ConversationRow';
import type { ConversationPort, PortAnswer } from '../host/ports';
import { lookFits } from './conversation-look-rules';
import { faceFits, rowsAfter } from './conversation-rules';

export interface ConversationShown {
  readonly face: ConversationFace | null;
  /** How the face is dressed; null is plain, which is all an app before ABI minor 3 can ask for. */
  readonly look: ConversationLook | null;
  readonly rows: readonly ConversationRow[];
  readonly draft: string;
  /** The send the app has not answered for yet. */
  readonly sending: number | null;
  /** Why the app did not take the last one, in its words. */
  readonly refused: string | null;
}

const NOTHING: ConversationShown = { face: null, look: null, rows: [], draft: '', sending: null, refused: null };
const DONE: PortAnswer<null> = { ok: null };
const REFUSED: PortAnswer<never> = { refused: { limit: LIMIT_CONVERSATION } };

export class ConversationStore {
  private shown: ConversationShown = NOTHING;
  private lastSend: number = 0;
  private sentText: string = '';
  private readonly listeners: Set<() => void> = new Set();
  private post: ((event: ConversationEvent) => void) | null = null;

  readonly port: ConversationPort = {
    ConversationShow: ({ face, look }) => {
      if (!faceFits(face) || (look != null && !lookFits(look))) return REFUSED;
      this.change({ face, look: look ?? null });
      return DONE;
    },
    ConversationRows: (args) => {
      const rows: readonly ConversationRow[] | null = rowsAfter(this.shown.rows, args);
      if (rows === null) return REFUSED;
      this.change({ rows });
      return DONE;
    },
    ConversationAnswer: ({ send, refused }) => {
      if (send !== this.shown.sending) return DONE;
      const taken: boolean = refused === null && this.shown.draft === this.sentText;
      this.change({ sending: null, refused, ...(taken ? { draft: '' } : {}) });
      return DONE;
    },
    ConversationHide: () => {
      this.forget();
      return DONE;
    },
  };

  readonly snapshot = (): ConversationShown => this.shown;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  };

  /** Where the person's sends and actions go, from when the app runs until `end`. */
  connect(post: (event: ConversationEvent) => void): void {
    this.post = post;
  }

  /** The app closed or stopped: nothing of it stays on the page. */
  end(): void {
    this.post = null;
    this.forget();
  }

  setDraft(draft: string): void {
    this.change({ draft, refused: null });
  }

  /** Sends the draft to `to`; nothing while the app still has the last one. */
  send(to: readonly string[]): void {
    if (this.post === null || this.shown.sending !== null) return;
    const send: number = ++this.lastSend;
    this.sentText = this.shown.draft;
    this.change({ sending: send, refused: null });
    this.post({ send: { send, to: [...to], text: this.sentText } });
  }

  act(id: string, text: string | null): void {
    this.post?.({ action: { id, text } });
  }

  private forget(): void {
    if (this.shown !== NOTHING) this.change(NOTHING);
  }

  private change(part: Partial<ConversationShown>): void {
    this.shown = part === NOTHING ? NOTHING : { ...this.shown, ...part };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * A field of plain text an app shows (`ui.text`), between the app's port (`TextPort`) and the page's
 * component. The text itself lives in the component's field, which tells the store of every change;
 * the store says to the app when it is time to save, keeps what is not saved yet (text-drafts.ts),
 * and works out what the person is told: saved is said only of the text that is there now.
 */
import { LIMIT_TEXT, REFUSED_TYPED_SINCE, TEXT_MAX_ACTIONS, TEXT_MAX_BYTES, TEXT_MAX_LINE_CHARS, TEXT_SETTLES_MS, TEXT_SETTLES_WITHIN_MS } from '../sdk/generated/AbiConstants';
import type { MenuRole } from '../sdk/generated/MenuRole';
import type { DialogAction } from '../sdk/generated/DialogAction';
import type { TextDraft } from '../sdk/generated/TextDraft';
import type { TextEvent } from '../sdk/generated/TextEvent';
import type { TextKeep } from '../sdk/generated/TextKeep';
import type { TextShow } from '../sdk/generated/TextShow';
import type { TextState } from '../sdk/generated/TextState';
import type { TextShown } from '../sdk/generated/TextShown';
import type { PortAnswer, TextPort } from '../host/ports';
import type { TextDrafts } from './text-drafts';

type Unsaved = Extract<TextState, { unsaved: unknown }>['unsaved'];
/** What the person is told: the app's own state, less what only the two of them need (which text, over which version). */
export type TextSaved =
  | { readonly kind: Exclude<TextState, object> | 'saved' }
  | ({ readonly kind: 'unsaved' } & Readonly<Unsaved>)
  /** It is in no file yet; the app's own line says so. */
  | { readonly kind: 'new'; readonly said: string };

/** What a menu does in the field itself, and whether its long lines wrap. */
export interface TextHands { readonly run: (role: Exclude<MenuRole, 'new' | 'close'>) => void; readonly wraps: boolean }

/** The field an app shows. `load` goes up each time the app puts another `text` in it. */
export interface TextField extends Pick<TextShow, 'label' | 'placeholder' | 'text'> {
  readonly readOnly: string | null;
  readonly load: number;
  /** The same text as before, changed: the caret stays where it was. */
  readonly same: boolean;
}

export interface TextOnPage { readonly field: TextField | null; readonly saved: TextSaved; readonly hands: TextHands | null }

export interface TextTimers {
  readonly now: () => number;
  /** Runs `run` once, `ms` from now; returns the cancel. */
  readonly after: (ms: number, run: () => void) => () => void;
}

/** How soon after it was typed a text is kept on this device. */
const KEPT_WITHIN_MS: number = 250;
const SAVED: TextSaved = { kind: 'saved' };
const SAVING: TextSaved = { kind: 'saving' };
const NOTHING: TextOnPage = { field: null, saved: SAVED, hands: null };
const DONE: PortAnswer<null> = { ok: null };
const REFUSED: PortAnswer<never> = { refused: { limit: LIMIT_TEXT } };

const UTF8: TextEncoder = new TextEncoder();
/** Whether `text` is over `most` bytes, and by how many. A short one is not measured. */
const bytesOver = (text: string, most: number): number => (text.length * 3 <= most ? 0 : Math.max(0, UTF8.encode(text).byteLength - most));
const line = (text: string | null): boolean => text === null || text.length <= TEXT_MAX_LINE_CHARS;
const size = (bytes: number): string => (bytes < 1024 ? `${bytes} byte${bytes === 1 ? '' : 's'}` : bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${Number((bytes / 1024 / 1024).toFixed(1))} MB`);
const tooLong = (over: number, most: number): TextSaved => ({ kind: 'unsaved', why: `This text is ${size(over)} over the ${size(most)} that can be saved. Make it shorter and it is saved.`, actions: [] });

export class TextStore {
  private page: TextOnPage = NOTHING;
  private text: string = '';
  private revision: number = 0;
  private loads: number = 0;
  private most: number = 0;
  private keep: TextKeep | null = null;
  /** What the app last said of the text, under what the page says itself of one that is too long. */
  private said: TextSaved = SAVED;
  private over: number = 0;
  private unsettledSince: number | null = null;
  private stopSettling: (() => void) | null = null;
  private stopKeeping: (() => void) | null = null;
  private drafts: TextDrafts | null = null;
  private post: ((event: TextEvent) => void) | null = null;
  private readonly listeners: Set<() => void> = new Set();

  constructor(private readonly by: string, private readonly timers: TextTimers, private readonly report: (what: string, detail: unknown) => void) {}

  readonly port: TextPort = {
    TextShow: async (show: TextShow): Promise<PortAnswer<TextShown>> => {
      const lines: readonly (string | null)[] = [show.label, show.placeholder, show.read_only, show.keep?.name ?? null, show.keep?.base ?? null];
      if (!lines.every(line) || show.max_bytes > TEXT_MAX_BYTES || bytesOver(show.text, show.max_bytes) > 0) return REFUSED;
      const since = (): boolean => show.only_at !== null && show.only_at !== this.revision;
      if (since()) return { refused: { policy: REFUSED_TYPED_SINCE } };
      const same: boolean = this.keep !== null && this.keep.name === show.keep?.name;
      // The draft is read first, so nothing can be typed into a text it is about to replace.
      const draft: TextDraft | null = same || show.keep === null ? null : await this.kept(show.keep.name);
      if (since()) return { refused: { policy: REFUSED_TYPED_SINCE } };
      this.shows(show, same);
      return { ok: { revision: this.revision, draft } };
    },
    TextRead: () => (this.page.field === null || this.isTooLong() ? REFUSED : { ok: { revision: this.revision, text: this.text } }),
    TextMark: ({ state }) => {
      if (state === 'saving') this.says(SAVING);
      else if ('new' in state) {
        if (!line(state.new.said)) return REFUSED;
        this.says({ kind: 'new', said: state.new.said });
      } else if ('saved' in state) this.wasSaved(state.saved.revision, state.saved.base);
      else {
        const { why, actions } = state.unsaved;
        if (actions.length > TEXT_MAX_ACTIONS || !line(why) || !actions.every((a: DialogAction): boolean => line(a.id) && line(a.label))) return REFUSED;
        this.says({ kind: 'unsaved', why, actions });
      }
      return DONE;
    },
    TextHide: () => {
      this.forget();
      return DONE;
    },
  };

  readonly snapshot = (): TextOnPage => this.page;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  };

  /** Where the person's changes go, and where they are kept, from when the app runs until `end`. */
  connect(post: (event: TextEvent) => void, drafts: TextDrafts | null): void {
    this.post = post;
    this.drafts = drafts;
  }

  /** The app closed or stopped: nothing of it stays on the page. What was not saved stays kept. */
  end(): void {
    this.keepNow();
    this.post = null;
    this.forget();
  }

  /** The person changed the text to this. */
  typed(text: string): void {
    this.text = text;
    this.revision += 1;
    if (this.said.kind === 'saved') this.said = SAVING;
    if (this.page.saved.kind === 'saved') this.tell({ saved: this.said });
    this.stopKeeping ??= this.timers.after(KEPT_WITHIN_MS, (): void => this.keepNow());
    this.unsettledSince ??= this.timers.now();
    this.stopSettling?.();
    const left: number = this.unsettledSince + TEXT_SETTLES_WITHIN_MS - this.timers.now();
    this.stopSettling = this.timers.after(Math.max(0, Math.min(TEXT_SETTLES_MS, left)), (): void => this.settled());
  }

  /** The field drawn now, for the menus over it; null when it goes. */
  hold(hands: TextHands | null): void { this.tell({ hands }); }

  /** The app is about to be asked what it holds: it is told of the last change at once. */
  flush(): void {
    this.keepNow();
    if (this.stopSettling === null) return;
    this.stopSettling();
    this.settled();
  }

  act(id: string): void {
    this.post?.({ action: { id } });
  }

  /** The page may be going: what waits to be kept is kept now. */
  keepNow(): void {
    if (this.stopKeeping === null) return;
    this.stopKeeping();
    this.stopKeeping = null;
    if (this.keep === null || this.drafts === null) return;
    this.drafts.keep(this.keep.name, { base: this.keep.base, text: this.text, by: this.by }).catch((error: unknown): void => this.report('[apps] what is typed could not be kept on this device', error));
  }

  private settled(): void {
    this.stopSettling = null;
    this.unsettledSince = null;
    if (!this.isTooLong()) this.post?.({ changed: { revision: this.revision } });
  }

  private isTooLong(): boolean {
    this.over = bytesOver(this.text, this.most);
    this.tell({ saved: this.over > 0 ? tooLong(this.over, this.most) : this.said });
    return this.over > 0;
  }

  private async kept(name: string): Promise<TextDraft | null> {
    try {
      const draft: TextDraft | null = await this.drafts?.read(name) ?? null;
      // It is this field's from now on: the page that typed it has ended.
      if (draft !== null) await this.drafts?.keep(name, { ...draft, by: this.by });
      return draft;
    } catch (error) {
      this.report('[apps] what was typed and not saved could not be read', error);
      return null;
    }
  }

  private shows(show: TextShow, same: boolean): void {
    this.stopTimers();
    this.text = show.text;
    this.revision += 1;
    this.loads += 1;
    this.most = show.max_bytes;
    this.keep = show.keep;
    this.over = 0;
    this.said = SAVED;
    this.tell({ saved: SAVED, field: { label: show.label, placeholder: show.placeholder, text: show.text, readOnly: show.read_only, load: this.loads, same } });
  }

  private says(said: TextSaved): void {
    this.said = said;
    if (this.over === 0) this.tell({ saved: said });
  }

  private wasSaved(revision: number, base: string): void {
    if (this.keep !== null) this.keep = { ...this.keep, base };
    if (revision !== this.revision) { this.says(SAVING); return; }
    this.stopKeeping?.();
    this.stopKeeping = null;
    if (this.keep !== null) this.drafts?.forget(this.keep.name, this.by).catch((error: unknown): void => this.report('[apps] a saved text is still kept on this device', error));
    this.says(SAVED);
  }

  private stopTimers(): void {
    this.stopSettling?.();
    this.stopKeeping?.();
    this.stopSettling = null;
    this.stopKeeping = null;
    this.unsettledSince = null;
  }

  private forget(): void {
    this.stopTimers();
    this.keep = null;
    this.text = '';
    if (this.page.field !== null) this.tell({ field: null, saved: SAVED });
  }

  private tell(part: Partial<TextOnPage>): void {
    if (part.field === undefined && part.hands === undefined && part.saved === this.page.saved) return;
    this.page = { ...this.page, ...part };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * The message box of the "landscape" skin: whom the note goes to, the note, Send. The text stays
 * in the box until the app answers for it (conversation-store.ts), and what the app says when it
 * takes none is shown as it is.
 */
import { useId, type FormEvent, type KeyboardEvent } from 'react';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';
import { isEnterCommit } from '@/lib/keyboard-commit';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import { recipientsLabel, recipientsOf, type Chosen } from '../recipients';
import { LookIcon } from './LookArt';

interface LookComposerProps { view: ConversationView; shown: ConversationShown; store: ConversationStore; chosen: Chosen; onChoose: (chosen: Chosen) => void }

const EVERYONE: string = '';
const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength;

function offBecause({ view, shown, chosen }: LookComposerProps): string | null {
  const { composer } = view;
  if (typeof composer === 'string') return null;
  if ('off' in composer) return visibleLine(composer.off.why);
  if (recipientsOf(chosen, view.parties).length === 0) return 'Choose who to write to.';
  const over: number = bytesOf(shown.draft) - composer.on.max_bytes;
  return over > 0 ? `Too long to send. Take out about ${over.toLocaleString()} characters.` : null;
}

export function LookComposer(props: LookComposerProps): JSX.Element | null {
  const { view, shown, store, chosen, onChoose } = props;
  const id: string = useId();
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  if (view.composer === 'absent') return null;
  const off: string | null = offBecause(props);
  const refused: string | null = shown.refused === null ? null : visibleLine(shown.refused);
  const writable: readonly ConversationParty[] = view.parties.filter((p: ConversationParty): boolean => p.writable);
  const one: string = chosen === 'everyone' ? EVERYONE : [...chosen][0] ?? EVERYONE;
  const label: string = recipientsLabel(chosen, view.parties, view.everyone);
  const idle: boolean = shown.draft.trim() === '' || shown.sending !== null;
  const send = (): void => { if (off === null && !idle) store.send(recipientsOf(chosen, view.parties).map((p: ConversationParty): string => p.id)); };
  const submit = (e: FormEvent): void => { e.preventDefault(); send(); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isEnterCommit(e) && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); }
  };
  return (
    <form className="al-composer al-glass al-strong al-blur" onSubmit={submit} aria-label="Write a note" data-testid="app-look-composer">
      <div className="al-row">
        <label htmlFor={`${id}-to`} className="al-sub">To</label>
        <select id={`${id}-to`} className="al-field" value={one} data-testid="app-conversation-to" onChange={(e): void => onChoose(e.target.value === EVERYONE ? 'everyone' : new Set([e.target.value]))}>
          <option value={EVERYONE}>{visibleLine(view.everyone)}</option>
          {writable.map((p: ConversationParty): JSX.Element => <option key={p.id} value={p.id}>{visibleLine(p.name)}</option>)}
        </select>
      </div>
      <div className="line">
        <label className="al-sr" htmlFor={`${id}-note`}>Your note</label>
        <textarea id={`${id}-note`} rows={1} value={shown.draft} placeholder={`Write a note to ${label}`} aria-describedby={`${id}-why`} data-testid="app-conversation-input" {...optOut} onChange={(e): void => store.setDraft(e.target.value)} onKeyDown={key} />
        <button type="submit" className="al-btn al-primary" disabled={off !== null || shown.sending !== null} aria-label="Send" data-testid="app-look-send"><LookIcon name="send" /><span>Send</span></button>
      </div>
      <p id={`${id}-why`} role="status" className={off === null ? 'why' : 'al-sub'} data-testid="app-conversation-why">{off ?? refused}</p>
    </form>
  );
}

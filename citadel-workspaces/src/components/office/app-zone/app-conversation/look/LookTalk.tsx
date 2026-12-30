/**
 * A view's notes in the "landscape" skin: whose notes, the notes, the message box, and the app's
 * lists beside them. Under 640 px of place the lists are a second pane, and what is half written
 * stays while the other is shown.
 */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import type { Chosen } from '../recipients';
import { saidLine } from '../said-line';
import { LookIcon } from './LookArt';
import { LookAsides } from './LookAsides';
import { LookComposer } from './LookComposer';
import { LookNotes } from './LookNotes';
import { LookParties } from './LookParties';

interface LookTalkProps { view: ConversationView; shown: ConversationShown; store: ConversationStore; add: DialogAction | null; appName: string }
type Pane = 'talk' | 'work';
/** A person this close to the end is reading the newest notes; further up, they are reading back and are left there. */
const NEAR_END_PX: number = 320;

/** A note is one machine's when it wrote it or it was written to it; one for all is everyone's. */
const concerns = (id: string) => (row: ConversationRow): boolean => row.from === id || row.to.length === 0 || row.to.includes(id);

export function LookTalk({ view, shown, store, add, appName }: LookTalkProps): JSX.Element {
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen>('everyone');
  const [pane, setPane] = useState<Pane>('talk');
  const party: string | null = view.parties.some((p) => p.id === picked) ? picked : null;
  const rows: readonly ConversationRow[] = useMemo(() => (party === null ? shown.rows : shown.rows.filter(concerns(party))), [shown.rows, party]);
  // Looking at one machine's notes, a person writes to that machine until they choose otherwise.
  const show = (id: string | null): void => {
    setPicked(id);
    setChosen(id !== null && view.parties.some((p) => p.id === id && p.writable) ? new Set([id]) : 'everyone');
  };
  const act = (id: string): void => store.act(id, null);
  const headings: readonly string[] = view.asides.map((a) => visibleLine(a.heading));
  const lists: string = headings.length > 1 ? `${headings[0]} and more` : headings[0] ?? '';
  // The newest note is what a person came for: shown on opening, and kept in view while they are at the end.
  const end: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const last: string | undefined = rows[rows.length - 1]?.id;
  const seen: RefObject<{ last: string | undefined }> = useRef({ last: undefined });
  useLayoutEffect(() => {
    // With three columns the notes scroll in their own card; narrower, the page does.
    const card: HTMLElement | null | undefined = end.current?.parentElement;
    const scroller: Element | null | undefined = card != null && getComputedStyle(card).overflowY === 'auto' ? card : end.current?.closest('.al-scroll');
    if (scroller == null || seen.current === null || seen.current.last === last) return;
    const first: boolean = seen.current.last === undefined;
    seen.current.last = last;
    if (first || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_END_PX) scroller.scrollTop = scroller.scrollHeight;
  }, [last]);
  return (
    <div data-pane={pane} data-testid="app-conversation">
      {view.asides.length > 0 && (
        <div className="al-tabs al-glass" role="group" aria-label="Show">
          <button type="button" aria-pressed={pane === 'talk'} onClick={(): void => setPane('talk')}>Conversation</button>
          <button type="button" aria-pressed={pane === 'work'} onClick={(): void => setPane('work')}>{lists}</button>
        </div>
      )}
      <div className={`al-cols${view.asides.length === 0 ? ' al-noaside' : ''}`}>
        <LookParties parties={view.parties} everyone={view.everyone} shown={party} onShow={show} add={add} act={act} />
        <section className="al-pane-talk" aria-label="Notes" style={{ minWidth: 0 }}>
          {/* Always mounted, so a notice that arrives is read out. */}
          <p role="status" className="al-notice" data-testid="app-conversation-notice">{view.notice !== null && <><LookIcon name="off" />{saidLine(view.notice)}</>}</p>
          <div className="al-glass al-pad" tabIndex={0} role="region" aria-label="Notes, newest last">
            {rows.length === 0 && (
              <div className="al-empty" data-testid="app-conversation-empty">
                <p>{saidLine(view.empty)}</p>
                {add !== null && view.parties.length === 0 && <button type="button" className="al-btn al-primary" data-testid="app-look-add-first" onClick={(): void => act(add.id)}><LookIcon name="setup" />{visibleLine(add.label)}</button>}
              </div>
            )}
            <LookNotes rows={rows} appName={appName} />
            <div ref={end} />
          </div>
          {view.parties.length > 0 && <LookComposer view={view} shown={shown} store={store} chosen={chosen} onChoose={setChosen} />}
        </section>
        {view.asides.length > 0 && <LookAsides asides={view.asides} />}
      </div>
    </div>
  );
}

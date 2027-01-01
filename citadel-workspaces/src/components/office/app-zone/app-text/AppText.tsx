/**
 * A field of plain text an app shows, drawn by the page in the app's own place (`ui.text`). The
 * text is the browser's own field and lives in it, so typing, undo, the caret and what a screen
 * reader says are its own; the store (text-store.ts) is told of each change and says what is saved.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { Search } from 'lucide-react';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import type { TextField, TextOnPage, TextSaved, TextStore } from '@/lib/citadel-apps/text/text-store';
import { countSaid, countText } from '@/lib/citadel-apps/text/text-search';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import { useAppWindow, useWindowFace } from '@/components/desktop/app-window-context';
import { FindBar } from './FindBar';
import { inField } from './text-hands';
import './app-text.css';

export interface AppTextProps {
  store: TextStore;
  within: 'place' | 'alone' | 'card';
}

/** Counting waits for a pause: it reads the whole text. */
const COUNT_AFTER_MS: number = 300;
const SAID: Readonly<Record<Exclude<TextSaved['kind'], 'new'>, string>> = { saved: 'Saved', saving: 'Saving…', unsaved: 'Not saved' };
/** `folder`: where the file this window made is. */
const says = (saved: TextSaved, folder: string | null): string => (saved.kind === 'new' ? visibleLine(saved.said) : saved.kind === 'saved' && folder !== null ? `Saved in ${folder}` : SAID[saved.kind]);

function useKeptOnLeaving(store: TextStore): void {
  useEffect((): (() => void) => {
    const leaving = (): void => { if (document.visibilityState === 'hidden') store.keepNow(); };
    const gone = (): void => store.keepNow();
    document.addEventListener('visibilitychange', leaving);
    window.addEventListener('pagehide', gone);
    return (): void => { document.removeEventListener('visibilitychange', leaving); window.removeEventListener('pagehide', gone); };
  }, [store]);
}

function Shown({ store, within, field, saved }: AppTextProps & { field: TextField; saved: TextSaved }): JSX.Element {
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const area: RefObject<HTMLTextAreaElement> = useRef<HTMLTextAreaElement>(null);
  const behind: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [wraps, setWraps] = useState<boolean>(within === 'card');
  const [finding, setFinding] = useState<boolean>(false);
  const [count, setCount] = useState<string>('');
  const counting: MutableRefObject<ReturnType<typeof setTimeout> | null> = useRef<ReturnType<typeof setTimeout> | null>(null);
  const card: boolean = within === 'card';
  useKeptOnLeaving(store);
  const made: string | undefined = useWindowFace(useAppWindow())?.made?.path();
  const folder: string | null = made === undefined ? null : made.slice(0, made.lastIndexOf('/') + 1);
  // The menus over the window do in the field what its own keys do.
  useEffect((): (() => void) => {
    store.hold({ wraps, run: (role): void => {
      const at: HTMLTextAreaElement | null = area.current;
      if (at === null) return;
      if (role === 'find') setFinding(true);
      else if (role === 'wrap') setWraps((on: boolean): boolean => !on);
      else inField(at, role, (error: unknown): void => console.warn('[apps] the clipboard was not read', error));
    } });
    return (): void => store.hold(null);
  }, [store, wraps]);
  // A window that has the keyboard gives it to its text as that appears.
  useEffect((): void => {
    const frame: HTMLElement | null = area.current?.closest<HTMLElement>('.desk-window[data-active="true"], .desk-full:not([hidden])') ?? null;
    if (!card && frame !== null && (document.activeElement === frame || document.activeElement === document.body)) area.current?.focus({ preventScroll: true });
  }, [card]);

  // Another text is put in the field; what the person types never goes round through React.
  useLayoutEffect((): void => {
    const at: HTMLTextAreaElement | null = area.current;
    if (at === null) return;
    const [start, end, top]: readonly number[] = field.same ? [at.selectionStart, at.selectionEnd, at.scrollTop] : [0, 0, 0];
    at.value = field.text;
    at.setSelectionRange(start, end);
    at.scrollTop = top;
    setCount(countSaid(countText(field.text)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` is what says the app put a text in; the rest are of that one
  }, [field.load]);
  useEffect((): (() => void) => (): void => { if (counting.current !== null) clearTimeout(counting.current); }, []);

  const typed = (text: string): void => {
    store.typed(text);
    if (card) return;
    if (counting.current !== null) clearTimeout(counting.current);
    counting.current = setTimeout((): void => setCount(countSaid(countText(area.current?.value ?? ''))), COUNT_AFTER_MS);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key.toLowerCase() === 'f' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) { event.preventDefault(); setFinding(true); }
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the find shortcut, wherever in it the keyboard is
    <div className="app-text" data-within={within} data-testid="app-text" onKeyDown={onKey}>
      {finding && <FindBar field={area} behind={behind} wraps={wraps} onClose={(): void => { setFinding(false); area.current?.focus(); }} />}
      <div className="app-text-body">
        <div ref={behind} className="app-text-behind" aria-hidden="true" />
        <textarea {...optOut} ref={area} aria-label={visibleLine(field.label)} placeholder={visibleLine(field.placeholder)} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap={wraps ? 'soft' : 'off'}
          readOnly={field.readOnly !== null} data-testid="app-text-field" onInput={(event): void => typed(event.currentTarget.value)} />
        {card && <span className="app-text-busy" aria-hidden="true" data-saved={saved.kind}><span className="app-text-dot" /></span>}
      </div>
      {/* Always there, so what comes into it is read out. "Saving…" and "Saved" go by with every pause, and are not. */}
      <div role="status" className="app-text-says" data-testid="app-text-says">
        {saved.kind === 'unsaved' && <p><strong>Not saved.</strong> {visibleLine(saved.why)}</p>}
        {saved.kind !== 'unsaved' && field.readOnly !== null && <p>{visibleLine(field.readOnly)}</p>}
        {saved.kind === 'unsaved' && saved.actions.map((a: DialogAction): JSX.Element => <button key={a.id} type="button" className="app-text-act" onClick={(): void => store.act(a.id)}>{visibleLine(a.label)}</button>)}
      </div>
      {!card && (
        <div className="app-text-foot">
          {field.readOnly === null && <span className="app-text-state" data-saved={saved.kind} data-testid="app-text-state"><span className="app-text-dot" aria-hidden="true" /><span className="min-w-0 truncate">{says(saved, folder)}</span></span>}
          <span className="app-text-count" data-testid="app-text-count">{count}</span>
          {within === 'alone' && <span>Only you</span>}
          <span className="app-text-tools">
            <button type="button" className="app-text-tool" aria-label="Find" aria-expanded={finding} title="Find" onClick={(): void => { if (finding) area.current?.focus(); setFinding(!finding); }}><Search aria-hidden="true" /></button>
            <button type="button" className="app-text-tool" aria-label="Wrap long lines" aria-pressed={wraps} title="Wrap long lines" onClick={(): void => setWraps(!wraps)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M3 12h15a3 3 0 1 1 0 6h-4M16 16l-2 2 2 2M3 18h7" /></svg></button>
          </span>
        </div>
      )}
    </div>
  );
}

export default function AppText({ store, within }: AppTextProps): JSX.Element | null {
  const { field, saved }: TextOnPage = useSyncExternalStore(store.subscribe, store.snapshot);
  return field === null ? null : <Shown store={store} within={within} field={field} saved={saved} />;
}

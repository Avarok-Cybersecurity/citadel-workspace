/**
 * The path, typed: a field that completes folder names as they are typed, and says in one line
 * when what was typed leads nowhere. A storage that has not been read is read when the path leads
 * into it.
 */
import { CornerDownLeft } from '@/components/desktop/desktop-icons';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import type { ExplorerPlace, OpenStorage } from '@/lib/explorer/place';
import type { PlaceSources } from '@/lib/explorer/place-tree';
import { completionsOf, resolveTyped, unreadBehind, type Completion, type TypedPlace } from '@/lib/explorer/typed-path';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

export interface PathFieldProps {
  /** The path of the place that is open, as the field writes it. */
  path: string;
  place: ExplorerPlace;
  sources: PlaceSources;
  read: (storage: OpenStorage) => Promise<void>;
  onGo: (place: ExplorerPlace) => void;
  /** Puts the path back; `keep` puts the keyboard back with it. */
  onClose: (keep: boolean) => void;
}

export function PathField({ path, place, sources, read, onGo, onClose }: PathFieldProps): JSX.Element {
  const [text, setText] = useState<string>(path);
  const [picked, setPicked] = useState<number>(0);
  const [asked, setAsked] = useState<boolean>(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field: MutableRefObject<HTMLInputElement | null> = useRef<HTMLInputElement | null>(null);
  const ids: string = useId();
  useEffect((): void => { field.current?.focus(); field.current?.select(); }, []);

  // Untouched, the field shows where the window is: nothing to complete, nothing to refuse.
  const offered: readonly Completion[] = text === path ? [] : completionsOf(text, place, sources).filter((c: Completion): boolean => c.path !== text);
  const pick: Completion | null = offered[Math.min(picked, offered.length - 1)] ?? null;
  const meant: TypedPlace | null = asked ? resolveTyped(text, place, sources) : null;
  const wanted: OpenStorage | null = meant?.kind === 'unread' ? meant.storage : unreadBehind(text, place, sources);
  const wantedKey: string | null = wanted === null ? null : wanted.kind === 'server' ? 'server' : wanted.cid.toString();
  useEffect((): (() => void) | undefined => {
    if (wanted === null) return undefined;
    let live: boolean = true;
    read(wanted).catch((e: unknown): void => { if (live) setFailed(`Those files could not be read: ${e instanceof Error ? e.message : String(e)}`); });
    return (): void => { live = false; };
    // Keyed on whose files, not on the object naming them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey, read]);
  // Enter pressed before the files were read goes as soon as they are.
  useEffect((): void => { if (meant?.kind === 'place') { onGo(meant.place); onClose(true); } });

  const write = (to: string): void => { setText(to); setPicked(0); setAsked(false); setFailed(null); };
  const take = (c: Completion): void => { write(c.path); field.current?.focus(); };
  // Untouched, it already names the place that is open.
  const ask = (): void => { if (text === path) onClose(true); else setAsked(true); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (e.key === 'Tab' && !e.shiftKey && pick !== null) { e.preventDefault(); take(pick); }
    // The list opens upwards with the best nearest the field, so Up goes further from it.
    else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && offered.length > 0) { e.preventDefault(); setPicked((n: number): number => Math.max(0, Math.min(offered.length - 1, n + (e.key === 'ArrowUp' ? 1 : -1)))); }
    else if (isEnterCommit(e)) { e.preventDefault(); ask(); }
  };
  const why: string | null = meant?.kind === 'refused' ? meant.why : failed;
  return (
    <div className="fx-type" data-testid="files-path-field" onBlur={(e): void => { if (!e.currentTarget.contains(e.relatedTarget)) onClose(false); }}>
      {offered.length > 0 && (
        <ul className="fx-offers" role="listbox" id={`${ids}-offers`} aria-label="Folders">
          {offered.map((c: Completion, i: number): JSX.Element => (
            <li key={c.path} role="option" id={`${ids}-${i}`} aria-selected={c === pick} onPointerDown={(e): void => { e.preventDefault(); take(c); }}>
              <span><b>{c.name.slice(0, c.typed)}</b>{c.name.slice(c.typed)}</span>{c === pick && <kbd aria-hidden="true">Tab</kbd>}
            </li>
          )).reverse()}
        </ul>
      )}
      <label className="fx-field" data-bad={why !== null || undefined}>
        <input
          {...WRITING_ASSISTANT_OPT_OUT} ref={field} type="text" value={text} aria-label="Path" role="combobox" aria-expanded={offered.length > 0} aria-controls={offered.length > 0 ? `${ids}-offers` : undefined} aria-autocomplete="list"
          aria-activedescendant={pick === null ? undefined : `${ids}-${offered.indexOf(pick)}`} aria-invalid={why !== null || undefined} aria-describedby={`${ids}-say`}
          autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e): void => write(e.target.value)} onKeyDown={onKeyDown}
        />
      </label>
      <button type="button" className="fx-tool fx-go" aria-label="Go" title="Go" onPointerDown={(e): void => e.preventDefault()} onClick={ask}><CornerDownLeft aria-hidden="true" /></button>
      <span className="fx-say" id={`${ids}-say`} role="status" data-bad={why !== null || undefined}>{why ?? (meant?.kind === 'unread' ? 'Reading those files…' : 'Enter to go · Esc to close')}</span>
    </div>
  );
}

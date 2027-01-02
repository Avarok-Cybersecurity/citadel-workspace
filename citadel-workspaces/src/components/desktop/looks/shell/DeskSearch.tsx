/**
 * The desktop's search: type part of an app's name, and open it. It finds what can be opened in
 * this space (the shell's entries) and nothing else: files and people have their own searches,
 * and this field does not pretend to be them. Enter opens the first found; each one found is a
 * button, so Tab and a pointer reach them alike; Escape or leaving the field puts it away.
 */
import { Search } from 'lucide-react';
import { useMemo, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { foundByName } from '@/lib/desktop/app-search';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import type { DeskEntry } from '../../desk-entries';
import { entryKey } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';

interface DeskSearchProps {
  entries: readonly DeskEntry[];
  onOpen: (entry: DeskEntry) => void;
  /** Which way what is found opens: up from a bar at the foot, down from one at the head. */
  side: 'top' | 'bottom';
}

export function DeskSearch({ entries, onOpen, side }: DeskSearchProps): JSX.Element {
  const [typed, setTyped] = useState<string>('');
  const apps: DeskEntry[] = useMemo((): DeskEntry[] => entries.filter((e: DeskEntry): boolean => e.app.kind !== 'launcher'), [entries]);
  const found: DeskEntry[] = useMemo((): DeskEntry[] => foundByName(apps, typed), [apps, typed]);
  const open = (entry: DeskEntry): void => { onOpen(entry); setTyped(''); };
  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (isEnterCommit(event) && found.length > 0) { event.preventDefault(); open(found[0]); }
    if (event.key === 'Escape' && typed !== '') { event.preventDefault(); event.stopPropagation(); setTyped(''); }
  };
  const onLeave = (event: FocusEvent<HTMLDivElement>): void => { if (!event.currentTarget.contains(event.relatedTarget)) setTyped(''); };
  return (
    <div className="desk-search" data-side={side} onBlur={onLeave} data-testid="desk-search">
      <label className="desk-search-box"><Search aria-hidden="true" size={18} className="shrink-0" />
      <input {...WRITING_ASSISTANT_OPT_OUT} type="search" className="desk-search-field" value={typed} onChange={(event): void => setTyped(event.target.value)} onKeyDown={onKey} placeholder="Find an app" aria-label="Find an app in this space" autoComplete="off" spellCheck={false} data-testid="desk-search-field" /></label>
      {typed.trim() !== '' && (
        <div className="desk-search-found" role="group" aria-label="Apps found" data-testid="desk-search-found">
          {found.length === 0
            ? <p role="status" className="desk-search-none">No app in this space is called that.</p>
            : found.map((entry: DeskEntry, i: number): JSX.Element => (
              <button key={entryKey(entry)} type="button" className="desk-search-item" data-first={i === 0 ? 'true' : undefined} onClick={(): void => open(entry)} data-testid="desk-search-item">
                <DeskGlyph entry={entry} size={26} /><span className="min-w-0 truncate">{entry.name}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

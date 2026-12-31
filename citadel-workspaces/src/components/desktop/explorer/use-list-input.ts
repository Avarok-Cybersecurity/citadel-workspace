/**
 * Everything done to the list, by mouse, finger and keys, heard once on the list itself. A row is
 * known by its index, so a list of thousands has no more handlers than an empty one.
 *
 * A mouse selects with one click and opens with two; a finger opens with one tap; Enter opens.
 */
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { answerVFSKey, type VFSKeyDeps } from '@/components/file-manager/vfs-key-actions';
import { isEnterCommit } from '@/lib/keyboard-commit';
import type { ExplorerEntry } from '@/lib/explorer/entries';
import { indexAfter, scrollToShow, type RowsLayout } from '@/lib/explorer/rows-layout';
import { selectAt, type SelectHow, type Selecting } from '@/lib/explorer/selection';

/** Holding a finger this long is asking for the menu, not opening. */
const HELD_MS: number = 500;
/** Letters typed closer together than this are one word to look for. */
const WORD_MS: number = 700;

export interface ListInputDeps {
  readonly scroller: RefObject<HTMLElement>;
  readonly entries: readonly ExplorerEntry[];
  readonly layout: RowsLayout;
  readonly room: () => number;
  readonly selected: ReadonlySet<string>;
  readonly onSelected: (keys: string[]) => void;
  /** Opens it; false where nothing can open it, and it is selected instead. */
  readonly open: (entry: ExplorerEntry) => boolean;
  /** The file manager's keys, in a storage's folder. */
  readonly keys: Omit<VFSKeyDeps, 'selected' | 'onSelectAll' | 'onClearSelection'> | null;
}

export interface ListInput {
  /** The entry the keys act from; -1 for none. */
  readonly cursor: number;
  /** The entry selected from outside the list, by a link; -1 for none. */
  readonly pointed: number;
  readonly entryAt: (target: EventTarget) => ExplorerEntry | null;
  readonly select: (entry: ExplorerEntry, how: SelectHow) => void;
  readonly on: {
    readonly onPointerDown: (e: PointerEvent) => void;
    readonly onClick: (e: MouseEvent) => void;
    readonly onDoubleClick: (e: MouseEvent) => void;
    readonly onKeyDown: (e: KeyboardEvent) => void;
  };
}

const ONE: SelectHow = { toggle: false, reach: false };
const howOf = (e: MouseEvent | KeyboardEvent): SelectHow => ({ toggle: e.ctrlKey || e.metaKey, reach: e.shiftKey });
const inField = (target: EventTarget): boolean => (target as HTMLElement).closest('input, button') !== null;

export function useListInput({ scroller, entries, layout, room, selected, onSelected, open, keys }: ListInputDeps): ListInput {
  const [at, setAt] = useState<Pick<Selecting, 'anchor' | 'cursor'>>({ anchor: null, cursor: null });
  const press: MutableRefObject<{ touch: boolean; at: number }> = useRef({ touch: false, at: 0 });
  const word: MutableRefObject<{ text: string; at: number }> = useRef({ text: '', at: 0 });
  const order: readonly string[] = useMemo((): string[] => entries.map((e: ExplorerEntry): string => e.key), [entries]);
  // What was selected from outside (a link's item, or a file under its new name) is where the keys start.
  const held: string | null = at.cursor !== null && order.includes(at.cursor) ? at.cursor : null;
  const from: string | null = held ?? (selected.size === 1 ? [...selected][0] : null);
  const cursor: number = from === null ? -1 : order.indexOf(from);

  const entryAt: ListInput['entryAt'] = useCallback((target: EventTarget): ExplorerEntry | null => {
    const index: string | null | undefined = (target as HTMLElement).closest('[data-index]')?.getAttribute('data-index');
    return index === null || index === undefined ? null : entries[Number(index)] ?? null;
  }, [entries]);
  const select: ListInput['select'] = useCallback((entry: ExplorerEntry, how: SelectHow): void => {
    const next: Selecting = selectAt({ selected, anchor: at.anchor ?? from, cursor: from }, entry.key, how, order);
    setAt({ anchor: next.anchor, cursor: next.cursor });
    onSelected([...next.selected]);
  }, [selected, at.anchor, from, order, onSelected]);
  const clear: () => void = useCallback((): void => { setAt({ anchor: null, cursor: null }); onSelected([]); }, [onSelected]);

  const openOr = (entry: ExplorerEntry): void => { if (!open(entry)) select(entry, ONE); };

  const step = (to: number, how: SelectHow): void => {
    select(entries[to], how);
    const el: HTMLElement | null = scroller.current;
    if (el !== null) el.scrollTop = scrollToShow(layout, to, el.scrollTop, room());
  };
  /** Letters lead to the next name that starts with them. */
  const lookFor = (letter: string, when: number): void => {
    const text: string = when - word.current.at < WORD_MS ? word.current.text + letter : letter;
    word.current = { text, at: when };
    const start: number = text.length === 1 ? cursor + 1 : Math.max(0, cursor);
    const hit: number = [...order.keys()].map((i: number): number => (start + i) % order.length).find((i: number): boolean => entries[i].name.toLowerCase().startsWith(text.toLowerCase())) ?? -1;
    if (hit >= 0) step(hit, ONE);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.target !== e.currentTarget || e.defaultPrevented) return;
    const mod: boolean = e.ctrlKey || e.metaKey;
    if (isEnterCommit(e)) {
      if (cursor >= 0) { e.preventDefault(); openOr(entries[cursor]); }
      return;
    }
    const line: number = layout.lines.find((l): boolean => l.heading === null)?.height ?? 1;
    const to: number | null = mod || e.altKey ? null : indexAfter(layout, cursor, e.key, Math.max(1, Math.floor(room() / line) - 1));
    if (to !== null) { e.preventDefault(); step(to, { toggle: false, reach: e.shiftKey }); return; }
    if (e.key === ' ' && cursor >= 0) {
      e.preventDefault();
      const entry: ExplorerEntry = entries[cursor];
      if (mod || entry.node === null || keys === null) select(entry, howOf(e)); else keys.actions.inspect(entry.node);
      return;
    }
    if (e.key === 'Escape' && selected.size > 0) { e.preventDefault(); clear(); return; }
    if (mod && e.key === 'a') { e.preventDefault(); onSelected([...order]); return; }
    if (keys !== null) answerVFSKey(e.nativeEvent, { ...keys, selected: entries.flatMap((x: ExplorerEntry) => (x.node !== null && selected.has(x.key) ? [x.node] : [])), onSelectAll: (): void => onSelected([...order]), onClearSelection: clear });
    if (!e.defaultPrevented && !mod && !e.altKey && e.key.length === 1 && e.key !== '/') lookFor(e.key, e.timeStamp);
  };

  const on: ListInput['on'] = {
    onPointerDown: (e: PointerEvent): void => { press.current = { touch: e.pointerType === 'touch', at: e.timeStamp }; },
    onClick: (e: MouseEvent): void => {
      if (inField(e.target)) return;
      const entry: ExplorerEntry | null = entryAt(e.target);
      if (entry === null) { if (selected.size > 0) clear(); return; }
      if (press.current.touch) {
        if (e.timeStamp - press.current.at < HELD_MS) openOr(entry);
        return;
      }
      select(entry, howOf(e));
    },
    onDoubleClick: (e: MouseEvent): void => {
      const entry: ExplorerEntry | null = inField(e.target) || press.current.touch ? null : entryAt(e.target);
      if (entry !== null) openOr(entry);
    },
    onKeyDown,
  };
  return { cursor, pointed: held === null ? cursor : -1, entryAt, select, on };
}

/**
 * The ground of one desktop, live: its icons (what can be opened here, and the files of its folder)
 * laid on the grid, what is chosen, and everything that can be done with them carried out. The rules
 * are lib/desktop's (icon-grid.ts, icon-choice.ts, desk-actions.ts); files are changed through the
 * folder it is handed, and a change that fails is said and leaves everything as it was.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { entryNameError } from '@/components/file-manager/vfs-content-helpers';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import type { CreatableFile } from '@/lib/desktop/create-file';
import { groundRows, iconRows, type DeskPlace, type GroundDo, type MenuRow } from '@/lib/desktop/desk-actions';
import { fileKey, freeName, type FolderItem } from '@/lib/desktop/desk-files';
import { livingOf, NONE_CHOSEN, type Chosen } from '@/lib/desktop/icon-choice';
import { gridFor, inOrder, laidOut, pinned, sortedPlaces, tidiedPlaces, type Grid, type Layout } from '@/lib/desktop/icon-grid';
import type { Area, Cell, DeskAction, DeskState, DeskWindow, IconPlace } from '@/lib/desktop/window-types';
import { entryKey, type DeskEntry } from './desk-entries';
import type { DeskFolder } from './desk-ports';
import type { GroundItem, GroundModel } from './ground-model';

interface GroundAsk {
  readonly desk: DeskState;
  readonly area: Area | null;
  readonly phone: boolean;
  readonly dispatch: (action: DeskAction) => void;
  readonly entries: readonly DeskEntry[];
  readonly folder: DeskFolder;
  readonly creatable: readonly CreatableFile[];
  readonly picture: string | null;
  readonly onOpen: (entry: DeskEntry) => void;
  /** Opens a file or folder of the desktop: in the app named, or in whichever opens it. */
  readonly onFile: (item: FolderItem, appId: string | null) => void;
  readonly onPlace: (place: DeskPlace) => void;
  /** Makes an app a tab for everyone; null for a person who may not, or an app that is one. */
  readonly tabFor: (entry: DeskEntry) => (() => void) | null;
}

const NO_AREA: Area = { w: 0, h: 0 };
const NO_ROWS: readonly MenuRow<GroundDo>[] = [];
const NEW_FOLDER: string = 'New folder';
const byName = (a: GroundItem, b: GroundItem): number => a.name.localeCompare(b.name, undefined, { numeric: true });
/** A file just made: it opens in its app once its name is settled. */
interface Made { readonly key: string; readonly appId: string | null }

export function useDeskGround(ask: GroundAsk): GroundModel {
  const { desk, area, phone, dispatch, entries, folder, creatable, picture, onPlace } = ask;
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const [chosenNow, choose] = useState<Chosen>(NONE_CHOSEN);
  const [naming, setNaming] = useState<string | null>(null);
  const made: MutableRefObject<Made | null> = useRef<Made | null>(null);

  const items: readonly GroundItem[] = useMemo((): GroundItem[] => [
    ...entries.map((entry: DeskEntry): GroundItem => ({ key: entryKey(entry), kind: 'entry', name: entry.name, entry, file: null })),
    ...folder.items.map((file: FolderItem): GroundItem => ({ key: fileKey(file.name), kind: file.kind, name: file.name, entry: null, file })).sort((a: GroundItem, b: GroundItem): number => (a.kind === b.kind ? byName(a, b) : a.kind === 'folder' ? -1 : 1)),
  ], [entries, folder.items]);
  const keys: readonly string[] = useMemo((): string[] => items.map((i: GroundItem): string => i.key), [items]);
  const grid: Grid = useMemo((): Grid => gridFor(area ?? NO_AREA, phone, keys.length), [area, phone, keys.length]);
  const layout: Layout = useMemo((): Layout => laidOut(desk.icons, keys, grid), [desk.icons, keys, grid]);
  const chosen: Chosen = useMemo((): Chosen => livingOf(chosenNow, keys), [chosenNow, keys]);
  const picked: readonly GroundItem[] = useMemo((): GroundItem[] => items.filter((i: GroundItem): boolean => chosen.keys.includes(i.key)), [items, chosen]);

  const { storage } = folder;
  const { tabFor } = ask;
  const forIcons: readonly MenuRow<GroundDo>[] = useMemo((): readonly MenuRow<GroundDo>[] => {
    if (picked.length === 0) return NO_ROWS;
    const only: DeskEntry | null = picked.length === 1 ? picked[0].entry : null;
    return iconRows({ things: picked, storage, tab: only !== null && only.app.kind === 'app' && tabFor(only) !== null ? only.app.appId : null });
  }, [picked, storage, tabFor]);
  const windows: number = desk.windows.filter((w: DeskWindow): boolean => !w.minimised).length;
  const forGround: readonly MenuRow<GroundDo>[] = useMemo((): readonly MenuRow<GroundDo>[] => groundRows({ creatable, storage, windows }), [creatable, storage, windows]);

  const place: (moved: readonly IconPlace[]) => void = useCallback((moved: readonly IconPlace[]): void => dispatch({ kind: 'place-icons', places: pinned(desk.icons, layout, moved) }), [dispatch, desk.icons, layout]);
  const failed = (what: string, again: () => void) => (error: unknown): void => recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { again(); } }), { title: what, description: error instanceof Error ? error.message : String(error) });
  const changed = (change: () => Promise<void>, notDone: string): void => { change().catch(failed(notDone, (): void => changed(change, notDone))); };
  const fileOf = (key: string): FolderItem[] => { const file: FolderItem | null | undefined = items.find((i: GroundItem): boolean => i.key === key)?.file; return file === null || file === undefined ? [] : [file]; };

  const make = (kind: 'file' | 'folder', wanted: string, appId: string | null, at: Cell | null): void => {
    const name: string = freeName(wanted, new Set(folder.items.map((f: FolderItem): string => f.name)));
    const key: string = fileKey(name);
    folder.make({ kind, name }).then((): void => {
      if (at !== null) place([{ key, cell: at }]);
      choose({ keys: [key], at: key });
      made.current = { key, appId };
      setNaming(key);
    }).catch(failed(`“${name}” was not made`, (): void => make(kind, wanted, appId, at)));
  };

  const run = (what: GroundDo, at: Cell | null): void => {
    switch (what.kind) {
      case 'desk': dispatch(what.action); return;
      case 'place': onPlace(what.place); return;
      case 'open':
        for (const item of items.filter((i: GroundItem): boolean => what.keys.includes(i.key))) {
          if (item.entry !== null) ask.onOpen(item.entry);
          else if (item.file !== null) ask.onFile(item.file, null);
        }
        return;
      case 'rename': made.current = null; setNaming(what.key); return;
      case 'tab': items.filter((i: GroundItem): boolean => i.entry?.app.kind === 'app' && i.entry.app.appId === what.appId).forEach((i: GroundItem): void => { if (i.entry !== null) tabFor(i.entry)?.(); }); return;
      case 'duplicate': what.keys.flatMap(fileOf).forEach((file: FolderItem): void => changed((): Promise<void> => folder.duplicate(file), `“${file.name}” was not duplicated`)); return;
      case 'delete': {
        const files: FolderItem[] = what.keys.flatMap(fileOf);
        const title: string = files.length === 1 ? `Delete “${files[0].name}”?` : `Delete ${files.length} items?`;
        void confirm({ title, description: 'It is deleted from your files, and cannot be brought back.', confirmLabel: 'Delete' }).then((yes: boolean): void => {
          if (yes) files.forEach((file: FolderItem): void => changed((): Promise<void> => folder.remove(file), `“${file.name}” was not deleted`));
        });
        return;
      }
      case 'create': make('file', what.file.fileName, what.file.appId, at); return;
      case 'new-folder': make('folder', NEW_FOLDER, null, at); return;
      case 'tidy-icons': dispatch({ kind: 'place-icons', places: tidiedPlaces(layout, grid) }); return;
      case 'sort-icons': dispatch({ kind: 'place-icons', places: sortedPlaces([...items].sort(byName).map((i: GroundItem): string => i.key), grid) }); return;
      case 'select-all': choose({ keys: inOrder(layout, grid), at: chosen.at ?? keys[0] ?? null }); return;
    }
  };

  const named = (to: string | null): void => {
    const [file]: FolderItem[] = naming === null ? [] : fileOf(naming);
    const waiting: Made | null = made.current;
    made.current = null;
    setNaming(null);
    if (naming === null || file === undefined) return;
    const open = (now: FolderItem): void => { if (waiting?.key === naming && waiting.appId !== null) ask.onFile(now, waiting.appId); };
    const name: string = to?.trim() ?? file.name;
    if (name === file.name) { open(file); return; }
    const refused = (error: unknown): void => { failed(`“${file.name}” keeps its name`, (): void => setNaming(naming))(error); open(file); };
    const wrong: string | null = entryNameError(name) ?? (folder.items.some((f: FolderItem): boolean => f.name === name) ? `There is already a “${name}” here.` : null);
    if (wrong !== null) { refused(new Error(wrong)); return; }
    // Its place goes with the name before the folder says so, or the icon would jump to another and back.
    const key: string = fileKey(name);
    dispatch({ kind: 'rename-icon', from: naming, to: key });
    folder.rename(file, name).then((): void => { choose({ keys: [key], at: key }); open({ ...file, name, path: `${file.path.slice(0, file.path.lastIndexOf('/'))}/${name}` }); })
      .catch((error: unknown): void => { dispatch({ kind: 'rename-icon', from: key, to: naming }); refused(error); });
  };

  // An icon that went while its name was being written takes the field with it.
  useEffect((): void => { if (naming !== null && made.current === null && !keys.includes(naming)) setNaming(null); }, [naming, keys]);

  return { items, grid, layout, place, chosen, choose, iconRows: forIcons, groundRows: forGround, run, naming, named, background: desk.background, picture };
}

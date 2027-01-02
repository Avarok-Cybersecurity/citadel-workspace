/**
 * A new file asks for its name: a sheet out of its window's title bar, and from the foot of the
 * screen on a phone. It says where the file goes and who can open it before anything is written;
 * nothing that is there is written over.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Folder, Lock } from 'lucide-react';
import type { AppWindow, NewFile, WindowFace } from '@/lib/desktop/app-window/app-window';
import { documentsOf, fileNameOf, nameProblem, suggestedName } from '@/lib/desktop/app-window/new-file';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import { useDeskPorts, type NewFilesPort } from '../../desk-ports';
import { lookRoot, useLook } from '../look-context';
import './save-sheet.css';

/** Whose files they go to, and the desktop's own folder there; null while that is not known. */
export interface SaveHome { readonly account: bigint; readonly home: string }
interface FormProps { own: AppWindow; file: NewFile; at: SaveHome | null }

const TITLE: string = 'Save to your files';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function SaveForm({ own, file, at }: FormProps): JSX.Element {
  const files: NewFilesPort = useDeskPorts().newFiles;
  const field: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string>((): string => suggestedName(file.name, file.extension, new Set()));
  /** What was written there for the person, which stands selected. */
  const [offered, setOffered] = useState<string>(name);
  const [why, setWhy] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const typed: RefObject<boolean> & { current: boolean } = useRef<boolean>(false);
  const id: string = useId();
  const folder: string | null = at === null ? null : documentsOf(at.home);
  const account: bigint | null = at?.account ?? null;
  useEffect((): void => field.current?.select(), [offered]);
  useEffect((): (() => void) | undefined => {
    if (account === null || folder === null) return undefined;
    let live: boolean = true;
    // The name is free as it is, or the next one is suggested; what the person wrote meanwhile stays.
    files.names(account, folder).then((taken: ReadonlySet<string>): void => {
      if (!live || typed.current) return;
      const free: string = suggestedName(file.name, file.extension, taken);
      setName(free);
      setOffered(free);
    }, (error: unknown): void => { if (live) setWhy(words(error)); });
    return (): void => { live = false; };
  }, [files, account, folder, file]);
  const save = (event: FormEvent): void => {
    event.preventDefault();
    const problem: string | null = nameProblem(name);
    if (saving || account === null || folder === null || problem !== null) { setWhy(problem ?? (saving ? null : 'Your files are not ready yet. Try again in a moment.')); field.current?.focus(); return; }
    setSaving(true);
    setWhy(null);
    files.make(account, folder, fileNameOf(name.trim(), file.extension), file.bytes).then((made): void => own.saved(made), (error: unknown): void => { setSaving(false); setWhy(words(error)); field.current?.focus(); });
  };
  return (
    <form className="desk-save" onSubmit={save} noValidate data-testid="desk-save">
      <label htmlFor={id}>Name</label>
      <input {...WRITING_ASSISTANT_OPT_OUT} ref={field} id={id} type="text" value={name} autoComplete="off" spellCheck={false} aria-invalid={why !== null} aria-describedby={`${id}-why`} onChange={(e): void => { typed.current = true; setName(e.target.value); setWhy(null); }} data-testid="desk-save-name" />
      <div className="desk-save-path" title={folder === null ? undefined : `${folder}/`}>
        <Folder aria-hidden className="h-[15px] w-[15px] flex-none" />
        {folder === null || at === null ? 'Your files are on their way…' : <><span className="min-w-0 truncate">{at.home}</span><span className="flex-none">{folder.slice(at.home.length)}/</span></>}
      </div>
      <p className="desk-save-who"><Lock aria-hidden className="h-[14px] w-[14px] flex-none" />Only you can open it</p>
      {/* The field it is about has the keyboard, and Save is the way on. */}
      <p id={`${id}-why`} aria-live="assertive" className="desk-save-why">{why}</p>
      <div className="desk-save-acts">
        <button type="button" className="desk-do" onClick={(): void => own.saved(null)}>Cancel</button>
        <button type="submit" className="desk-do" data-kind="main" disabled={saving} data-testid="desk-save-do">{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

/** Drawn in the window it belongs to; the keyboard goes back to what had it. */
function InWindow(props: FormProps): JSX.Element {
  const was: RefObject<Element> & { current: Element | null } = useRef<Element | null>(document.activeElement);
  useEffect((): (() => void) => (): void => { if (was.current instanceof HTMLElement) was.current.focus({ preventScroll: true }); }, []);
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape from any of the controls in it
    <div role="dialog" aria-label={TITLE} className="desk-save-sheet" onKeyDown={(e): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); props.own.saved(null); } }}>
      <SaveForm {...props} />
    </div>
  );
}

export function SaveSheet({ own, at, phone }: { own: AppWindow; at: SaveHome | null; phone: boolean }): JSX.Element | null {
  const look: ReturnType<typeof useLook> = useLook();
  const { asking }: WindowFace = useSyncExternalStore(own.subscribe, own.snapshot);
  if (asking === null) return null;
  if (!phone) return <InWindow own={own} file={asking} at={at} />;
  return (
    <DialogPrimitive.Root open onOpenChange={(): void => own.saved(null)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-overlay bg-black/50" />
        <DialogPrimitive.Content {...lookRoot(look)} className="desk desk-sheet" aria-describedby={undefined} data-testid="desk-save-phone">
          <span aria-hidden="true" className="desk-sheet-grab" />
          <div className="desk-sheet-head"><DialogPrimitive.Title>{TITLE}</DialogPrimitive.Title></div>
          <SaveForm own={own} file={asking} at={at} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

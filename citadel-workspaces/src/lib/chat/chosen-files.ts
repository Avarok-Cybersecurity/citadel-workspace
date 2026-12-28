/**
 * The chats with a file chosen and not sent, per account like drafts. Only this page has the bytes and no
 * reload can carry them, so a reload nobody needs waits; one that has to happen says in that chat
 * afterwards that the file has to be chosen again (chat-carry.ts).
 */
import { holdReload } from '@/lib/pwa/reload-safety';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export const CHOOSE_AGAIN: string = 'Choose your file again.';

const chosen: Map<symbol, string> = new Map<symbol, string>();
/** Chats (scopedDraftKey) whose chosen file a reload dropped. */
export const chooseAgainIn: ValueStore<ReadonlySet<string>> = createValueStore<ReadonlySet<string>>('choose-file-again', new Set<string>());

export function chooseAgainAnswered(key: string): void {
  if (chooseAgainIn.get().has(key)) chooseAgainIn.set(new Set<string>([...chooseAgainIn.get()].filter((k: string): boolean => k !== key)));
}

/** A file is chosen in the chat `key` until the returned function is called. */
export function fileChosenIn(key: string): () => void {
  const mark: symbol = Symbol(key);
  chosen.set(mark, key);
  chooseAgainAnswered(key);
  const release: () => void = holdReload('chosen file');
  return (): void => { chosen.delete(mark); release(); };
}

/** Null when no file is chosen, nor waiting to be chosen again. */
export function chosenToText(): string | null {
  const keys: ReadonlySet<string> = new Set<string>([...chosen.values(), ...chooseAgainIn.get()]);
  return keys.size === 0 ? null : JSON.stringify([...keys]);
}

export function chosenFromText(raw: string): void {
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) chooseAgainIn.set(new Set<string>([...chooseAgainIn.get(), ...parsed.filter((k: unknown): k is string => typeof k === 'string')]));
}

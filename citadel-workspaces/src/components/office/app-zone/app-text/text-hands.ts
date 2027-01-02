/** What a menu does in a field of text: what the browser's own keys do there, so undo stays the field's. */
import type { MenuRole } from '@/lib/citadel-apps/sdk/generated/MenuRole';

type FieldRole = Exclude<MenuRole, 'new' | 'close' | 'find' | 'wrap'>;
const COMMANDS: Readonly<Record<Exclude<FieldRole, 'paste'>, string>> = { undo: 'undo', redo: 'redo', cut: 'cut', copy: 'copy', select_all: 'selectAll' };

/** Pasting asks the browser, which may ask the person; refused, nothing is pasted. */
async function paste(field: HTMLTextAreaElement): Promise<void> {
  const text: string = await navigator.clipboard.readText();
  field.focus({ preventScroll: true });
  document.execCommand('insertText', false, text);
}

/** The menu that was pressed had the keyboard, and gives it back as it closes: the field takes it after that. */
export function inField(field: HTMLTextAreaElement, role: FieldRole, refused: (error: unknown) => void): void {
  field.focus({ preventScroll: true });
  if (role === 'paste') paste(field).catch(refused);
  else document.execCommand(COMMANDS[role]);
}

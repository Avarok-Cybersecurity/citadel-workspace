/**
 * What the chats hold in memory alone, handed to the app's reload (draft-handoff.ts) when their code
 * loads, which is before any of it can exist: unsent messages, unfinished edits, and that a file was chosen.
 */
import { askBeforeLeavingUnsent } from './ask-before-leaving';
import { chosenFromText, chosenToText } from './chosen-files';
import { carryAcrossReload } from './draft-handoff';
import { editsFromText, editsToText } from './unfinished-edits';
import { unsentFromText, unsentToText } from './unsent-handoff';
import { restoreUnsent, unsentMessages, type UnsentMessage } from './unsent-messages';

export const UNSENT_HANDOFF_KEY: string = 'citadel:unsent-handoff';
export const EDIT_HANDOFF_KEY: string = 'citadel:edit-handoff';
export const FILE_HANDOFF_KEY: string = 'citadel:file-handoff';

const always = (): boolean => true;

carryAcrossReload({
  key: UNSENT_HANDOFF_KEY,
  text: (): string | null => (unsentMessages.get().length === 0 ? null : unsentToText(unsentMessages.get())),
  losesText: (): boolean => unsentMessages.get().length > 0,
  whole: (): boolean => unsentMessages.get().every((m: UnsentMessage): boolean => m.place !== null),
  restore: (raw: string): void => restoreUnsent(unsentFromText(raw)),
});
carryAcrossReload({ key: EDIT_HANDOFF_KEY, text: editsToText, losesText: (): boolean => editsToText() !== null, whole: always, restore: editsFromText });
carryAcrossReload({ key: FILE_HANDOFF_KEY, text: chosenToText, losesText: (): boolean => false, whole: always, restore: chosenFromText });
askBeforeLeavingUnsent(window);

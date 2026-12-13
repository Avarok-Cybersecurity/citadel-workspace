/**
 * What a press on the agent pill asks of the page, held for this page load only (a reload starts
 * both afresh, as the coordinator decided 2026-12-13): the dialog's permission-denied state asked
 * for from the "blocked" pill, and the working prompt and blocked pills each put away with its ×.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** Set by the "blocked" pill; WorkspaceApp opens the permission-denied dialog and clears it on close. */
export const permissionDialogRequested: ValueStore<boolean> = createValueStore<boolean>('permission-dialog-requested', false);

/** Set by the working prompt pill's ×; never cleared on this page. */
export const promptPillDismissed: ValueStore<boolean> = createValueStore<boolean>('prompt-pill-dismissed', false);

/** Set by the blocked pill's ×; never cleared on this page. */
export const blockedPillDismissed: ValueStore<boolean> = createValueStore<boolean>('blocked-pill-dismissed', false);

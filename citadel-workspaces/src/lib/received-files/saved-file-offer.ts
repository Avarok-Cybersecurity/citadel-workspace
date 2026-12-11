/**
 * What the dialog for a file the agent saved offers. A Citadel App that opens the file's type
 * keeps that path (the dialog is unchanged: the app opens it from the chat). Otherwise Open: the
 * installed agent opens it with the computer's own app (or, for a program or script, shows it
 * in its folder instead); where the agent is in the page, the browser is handed the file to
 * share or download. Pure: what apps open it and where files are kept are handed in.
 */
import type { AgentFileKey } from './agent-file-action';
import type { FileAccess } from './file-access';

export type SavedFileOffer =
  | { readonly kind: 'app' }
  | { readonly kind: 'agent'; readonly key: AgentFileKey }
  | { readonly kind: 'browser'; readonly key: AgentFileKey }
  | { readonly kind: 'none' };

export interface SavedFileFacts {
  readonly key: AgentFileKey | null;
  /** How many Citadel Apps here open the file's type (openers.ts `openersFor`). */
  readonly appsOpening: number;
  readonly access: FileAccess;
}

export function savedFileOffer({ key, appsOpening, access }: SavedFileFacts): SavedFileOffer {
  if (appsOpening > 0) return { kind: 'app' };
  if (key === null) return { kind: 'none' };
  return access === 'computer' ? { kind: 'agent', key } : { kind: 'browser', key };
}

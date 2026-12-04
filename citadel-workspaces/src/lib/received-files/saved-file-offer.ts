/**
 * What the dialog for a file the agent saved offers. A Citadel App that opens the file's type
 * keeps that path (the dialog is unchanged: the app opens it from the chat). Otherwise Open: on a
 * computer, the agent opens it with the computer's own app (or, for a program or script, shows it
 * in its folder instead); on a phone, where no agent runs, the browser is handed the file to
 * share or download. Pure: what apps open it and whether an agent runs here are handed in.
 */
import type { AgentFileKey } from './agent-file-action';

export type SavedFileOffer =
  | { readonly kind: 'app' }
  | { readonly kind: 'agent'; readonly key: AgentFileKey }
  | { readonly kind: 'browser'; readonly key: AgentFileKey }
  | { readonly kind: 'none' };

export interface SavedFileFacts {
  readonly key: AgentFileKey | null;
  /** How many Citadel Apps here open the file's type (openers.ts `openersFor`). */
  readonly appsOpening: number;
  /** Whether this device runs the agent (a computer), as opposed to a phone or tablet. */
  readonly agentHere: boolean;
}

export function savedFileOffer({ key, appsOpening, agentHere }: SavedFileFacts): SavedFileOffer {
  if (appsOpening > 0) return { kind: 'app' };
  if (key === null) return { kind: 'none' };
  return agentHere ? { kind: 'agent', key } : { kind: 'browser', key };
}

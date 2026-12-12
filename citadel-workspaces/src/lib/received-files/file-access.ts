/**
 * Where this device keeps its accounts' files, and so what the page offers for one: the only
 * place that asks which agent runs. The installed agent keeps them in a folder, so it can open
 * one with the computer's own app or show it there. The agent inside the page keeps them in this
 * browser's storage; a browser shows that to no one and starts no programs, so the page offers a
 * copy instead. Everything else about files is the same with either.
 */
import { useSyncExternalStore } from 'react';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';

export type FileAccess = 'computer' | 'browser';

export function fileAccess(mode: AgentMode): FileAccess {
  return mode === 'worker' ? 'browser' : 'computer';
}

/** Said where a path would be, as there is none to show. */
export const KEPT_IN_BROWSER: string =
  'Kept in this browser. Open gives you a copy to use in other apps; a browser cannot open one there by itself.';

/** Said of a file received in this browser while the installed agent runs: its path here is not one on the computer. */
export const RECEIVED_IN_BROWSER: string = 'Received in this browser. Once it is moved, the Citadel Agent on this computer keeps it.';

/** What is said of where a file is, for the path it was received at; null where that path is one on the computer. */
export function keptWhere(path: string, access: FileAccess): string | null {
  const onComputer: boolean = /^(?:[/\\]|[A-Za-z]:)/.test(path);
  if (onComputer) return null;
  if (access === 'browser') return KEPT_IN_BROWSER;
  return path === '' ? null : RECEIVED_IN_BROWSER;
}

/** The access now: it changes when the installed agent takes over, or goes away. */
export function useFileAccess(): FileAccess {
  return fileAccess(useSyncExternalStore(agentMode.subscribe, agentMode.get));
}

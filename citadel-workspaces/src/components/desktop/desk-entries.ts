/**
 * What the desktop can open, as it is shown: a name and an icon for each window app. The file
 * browser and the launcher are the desktop's own; every other entry is an app that reaches the
 * space (launcher-entries.ts decides which).
 */
import type { AppIcon } from 'citadel-workspace-client-ts';
import type { WindowApp } from '@/lib/desktop/window-types';

export interface DeskEntry {
  readonly app: WindowApp;
  readonly name: string;
  /** An app's own icon; null draws the desktop's glyph for it. */
  readonly icon: AppIcon | null;
}

/** One row of "Recent": an app opened in this space, or a file or document opened in the workspace. */
export interface RecentTile {
  readonly key: string;
  readonly name: string;
  /** Whose it is or where, for the title and the accessible name ("your files"); null for an app. */
  readonly about: string | null;
  readonly icon: { readonly kind: 'entry'; readonly entry: DeskEntry } | { readonly kind: 'file'; readonly fileName: string };
  readonly open: () => void;
}

export const entryKey = (entry: DeskEntry): string => (entry.app.kind === 'app' ? `app:${entry.app.appId}` : entry.app.kind);

export const FILES_ENTRY: DeskEntry = { app: { kind: 'files' }, name: 'Files', icon: null };
export const LAUNCHER_ENTRY: DeskEntry = { app: { kind: 'launcher' }, name: 'Apps', icon: null };
export const ABOUT_ENTRY: DeskEntry = { app: { kind: 'about' }, name: 'About', icon: null };
export const TASK_MANAGER_ENTRY: DeskEntry = { app: { kind: 'task-manager' }, name: 'Task Manager', icon: null };

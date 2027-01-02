/**
 * What an account keeps of its desktops on this device: for each space, the windows left open
 * and where, what was opened there lately, the folder the file browser was last in and the
 * one the desktop's own files are in. The rules, with no I/O; desk-store.ts keeps what they return.
 *
 * A space's desktop is its own: nothing here is read from, or falls back to, another space's.
 * It never leaves the device, and is no source of truth: a window whose app has gone simply says
 * so when it is drawn.
 */
import { withoutFile } from './desk-cards';
import type { ThemePackage } from './looks/theme-format';
import { EMPTY_STRIP, slotOf, type Strip } from './strip';
import { appKey, type DeskState, type WindowApp } from './window-types';

/** Where the file browser was: the person's own storage, or the one shared with a member. */
export type KeptStorage = { readonly kind: 'server' } | { readonly kind: 'peer'; readonly cid: bigint };
export interface KeptFolder { readonly storage: KeptStorage; readonly path: string }

/** An app opened here, and when (wall-clock ms), so it can stand in one list with recent files. */
export interface RecentApp { readonly app: WindowApp; readonly at: number }

export interface DeskMemory {
  readonly desk: DeskState;
  /** Where the files on this desktop are, in the person's own storage; null until there has been one. */
  readonly home: string | null;
  /** Newest first, each app once. */
  readonly recents: readonly RecentApp[];
  readonly folder: KeptFolder | null;
}

export interface DeskEntryKept {
  readonly node: string;
  readonly memory: DeskMemory;
  /** Wall-clock ms of the last change: the space left longest goes first once there are too many. */
  readonly at: number;
}

/** The style this account chose for its desktops: a look or an installed theme by id, and whether see-through is off. */
export interface KeptStyle { readonly id: string; readonly plain: boolean }

export interface DeskRecord {
  readonly nodes: readonly DeskEntryKept[];
  /** null until the person chooses: the desktop then draws the first look. */
  readonly style: KeptStyle | null;
  /** The themes this account installed for itself (looks/kept-looks.ts). */
  readonly themes: readonly ThemePackage[];
  /** Which desktops there are side by side (strip.ts). */
  readonly strip: Strip;
}

export const MAX_RECENTS: number = 8;
/** Windows kept per space: more than a person arranges, and a bound on the record. */
export const MAX_WINDOWS: number = 24;
/** Spaces whose desktop is kept per account. */
export const MAX_DESKS: number = 60;
export const EMPTY_RECORD: DeskRecord = { nodes: [], style: null, themes: [], strip: EMPTY_STRIP };

/** `recents` with `app` now first. The launcher is how apps are opened, and About and the Task Manager are no apps: none is ever one of them. */
export function withOpened(recents: readonly RecentApp[], app: WindowApp, now: number): readonly RecentApp[] {
  if (app.kind === 'launcher' || app.kind === 'about' || app.kind === 'task-manager') return recents;
  const opened: WindowApp = withoutFile(app);
  return [{ app: opened, at: now }, ...recents.filter((r: RecentApp): boolean => appKey(r.app) !== appKey(opened))].slice(0, MAX_RECENTS);
}

/** What is kept for `node`; null when this account has never had its desktop open there. */
export function memoryOf(record: DeskRecord, node: string): DeskMemory | null {
  return record.nodes.find((n: DeskEntryKept): boolean => n.node === node)?.memory ?? null;
}

/** The record with `node`'s desktop replaced, that space first, the one left longest dropped past the cap; one in the strip never is. */
export function withMemory(record: DeskRecord, node: string, memory: DeskMemory, now: number): DeskRecord {
  const bounded: DeskMemory = { ...memory, desk: { ...memory.desk, windows: memory.desk.windows.slice(-MAX_WINDOWS) }, recents: memory.recents.slice(0, MAX_RECENTS) };
  const others: DeskEntryKept[] = record.nodes.filter((n: DeskEntryKept): boolean => n.node !== node);
  return { ...record, nodes: [{ node, memory: bounded, at: now }, ...others].sort((a: DeskEntryKept, b: DeskEntryKept): number => Number(slotOf(record.strip, b.node) >= 0) - Number(slotOf(record.strip, a.node) >= 0) || b.at - a.at).slice(0, MAX_DESKS) };
}

export function withoutNodes(record: DeskRecord, gone: ReadonlySet<string>): DeskRecord {
  const desks: Strip['desks'] = record.strip.desks.filter((d: Strip['desks'][number]): boolean => !gone.has(d.id));
  const current: string | null = desks.some((d: Strip['desks'][number]): boolean => d.id === record.strip.current) ? record.strip.current : desks[0]?.id ?? null;
  return { ...record, strip: { ...record.strip, desks, current }, nodes: record.nodes.filter((n: DeskEntryKept): boolean => !gone.has(n.node)) };
}

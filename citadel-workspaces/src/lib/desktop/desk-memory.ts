/**
 * What an account keeps of its desktops on this device: for each space, the windows left open
 * and where, what was opened there lately, and the folder the file browser was last in. The
 * rules, with no I/O; desk-store.ts keeps what they return.
 *
 * A space's desktop is its own: nothing here is read from, or falls back to, another space's.
 * It never leaves the device, and is no source of truth: a window whose app has gone simply says
 * so when it is drawn.
 */
import { appKey, type DeskState, type WindowApp } from './window-types';

/** Where the file browser was: the person's own storage, or the one shared with a member. */
export type KeptStorage = { readonly kind: 'server' } | { readonly kind: 'peer'; readonly cid: bigint };
export interface KeptFolder { readonly storage: KeptStorage; readonly path: string }

/** An app opened here, and when (wall-clock ms), so it can stand in one list with recent files. */
export interface RecentApp { readonly app: WindowApp; readonly at: number }

export interface DeskMemory {
  readonly desk: DeskState;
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

export interface DeskRecord { readonly nodes: readonly DeskEntryKept[] }

export const MAX_RECENTS: number = 8;
/** Windows kept per space: more than a person arranges, and a bound on the record. */
export const MAX_WINDOWS: number = 24;
/** Spaces whose desktop is kept per account. */
export const MAX_DESKS: number = 60;
export const EMPTY_RECORD: DeskRecord = { nodes: [] };

/** `recents` with `app` now first. The launcher is how apps are opened, so it is never one of them. */
export function withOpened(recents: readonly RecentApp[], app: WindowApp, now: number): readonly RecentApp[] {
  if (app.kind === 'launcher') return recents;
  return [{ app, at: now }, ...recents.filter((r: RecentApp): boolean => appKey(r.app) !== appKey(app))].slice(0, MAX_RECENTS);
}

/** What is kept for `node`; null when this account has never had its desktop open there. */
export function memoryOf(record: DeskRecord, node: string): DeskMemory | null {
  return record.nodes.find((n: DeskEntryKept): boolean => n.node === node)?.memory ?? null;
}

/** The record with `node`'s desktop replaced, that space first, the one left longest dropped past the cap. */
export function withMemory(record: DeskRecord, node: string, memory: DeskMemory, now: number): DeskRecord {
  const bounded: DeskMemory = { ...memory, desk: { ...memory.desk, windows: memory.desk.windows.slice(-MAX_WINDOWS) }, recents: memory.recents.slice(0, MAX_RECENTS) };
  const others: DeskEntryKept[] = record.nodes.filter((n: DeskEntryKept): boolean => n.node !== node);
  return { nodes: [{ node, memory: bounded, at: now }, ...others].sort((a: DeskEntryKept, b: DeskEntryKept): number => b.at - a.at).slice(0, MAX_DESKS) };
}

export function withoutNodes(record: DeskRecord, gone: ReadonlySet<string>): DeskRecord {
  return { nodes: record.nodes.filter((n: DeskEntryKept): boolean => !gone.has(n.node)) };
}

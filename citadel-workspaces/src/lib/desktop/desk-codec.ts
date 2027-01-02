/**
 * The desktops as they are kept: a plain object IndexedDB stores by structured clone (so a CID
 * stays a bigint, with no JSON in the way), versioned so another layout is refused, not misread.
 * Everything read back is checked: a record is a convenience, and one that cannot be read is
 * started again by the store.
 */
import { EMPTY_RECORD } from './desk-memory';
import { readCards } from './desk-cards';
import { readBackground, readPlaces } from './icon-places';
import { MAX_THEMES } from './looks/kept-looks';
import { readTheme, type ThemePackage, type ThemeRead } from './looks/theme-format';
import { readStrip } from './strip-codec';
import type { DeskEntryKept, DeskMemory, DeskRecord, KeptFolder, KeptStorage, KeptStyle, RecentApp } from './desk-memory';
import type { DeskState, DeskTask, DeskWindow, Rect, WindowApp, WindowMode } from './window-types';

export const DESK_RECORD_VERSION: number = 1;
const SHAPE: string = 'the desktops kept on this device are not in the shape this client writes';
const MODES: readonly WindowMode[] = ['normal', 'maximised', 'left', 'right'];

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(SHAPE);
  return value as Fields;
};
const num = (value: unknown): number => { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(SHAPE); return value; };
const list = (value: unknown): unknown[] => { if (!Array.isArray(value)) throw new Error(SHAPE); return value; };

function readApp(raw: unknown): WindowApp {
  const a: Fields = fields(raw);
  if (a.kind === 'launcher' || a.kind === 'files' || a.kind === 'about' || a.kind === 'task-manager') return { kind: a.kind };
  if (a.kind === 'app' && typeof a.appId === 'string' && a.appId !== '') return typeof a.file === 'string' && a.file.startsWith('/') ? { kind: 'app', appId: a.appId, file: a.file } : { kind: 'app', appId: a.appId };
  throw new Error(SHAPE);
}

function readWindow(raw: unknown): DeskWindow {
  const w: Fields = fields(raw);
  const r: Fields = fields(w.rect);
  const rect: Rect = { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) };
  if (!MODES.includes(w.mode as WindowMode) || typeof w.minimised !== 'boolean') throw new Error(SHAPE);
  const win: DeskWindow = { id: num(w.id), app: readApp(w.app), rect, mode: w.mode as WindowMode, minimised: w.minimised };
  return w.task === undefined ? win : { ...win, task: num(w.task) };
}

function readDesk(raw: unknown): DeskState {
  const d: Fields = fields(raw);
  const windows: DeskWindow[] = list(d.windows).map(readWindow);
  const ids: Set<number> = new Set(windows.map((w: DeskWindow): number => w.id));
  const nextId: number = num(d.nextId);
  if (ids.size !== windows.length || windows.some((w: DeskWindow): boolean => w.id >= nextId)) throw new Error(SHAPE);
  if (!(d.focused === null || (typeof d.focused === 'number' && ids.has(d.focused)))) throw new Error(SHAPE);
  // A desktop kept before tasks has none.
  const tasks: DeskTask[] = d.tasks === undefined ? [] : list(d.tasks).map((raw: unknown): DeskTask => { const t: Fields = fields(raw); if (typeof t.name !== 'string' || t.name === '') throw new Error(SHAPE); return { id: num(t.id), name: t.name }; });
  const known: Set<number> = new Set(tasks.map((t: DeskTask): number => t.id));
  if (known.size !== tasks.length || windows.some((w: DeskWindow): boolean => w.task !== undefined && !known.has(w.task))) throw new Error(SHAPE);
  const desk: DeskState = { windows, nextId, focused: d.focused, tasks, icons: readPlaces(d.icons), background: readBackground(d.background) };
  const cards: DeskState['cards'] = readCards(d.cards, nextId);
  return cards === undefined ? desk : { ...desk, cards };
}

function readStorage(raw: unknown): KeptStorage {
  const s: Fields = fields(raw);
  if (s.kind === 'server') return { kind: 'server' };
  if (s.kind === 'peer' && typeof s.cid === 'bigint' && s.cid > 0n) return { kind: 'peer', cid: s.cid };
  throw new Error(SHAPE);
}

function readFolder(raw: unknown): KeptFolder | null {
  if (raw === null) return null;
  const f: Fields = fields(raw);
  if (typeof f.path !== 'string' || !f.path.startsWith('/')) throw new Error(SHAPE);
  return { storage: readStorage(f.storage), path: f.path };
}

/** A desktop kept before it had files of its own has no folder. */
function readHome(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !raw.startsWith('/')) throw new Error(SHAPE);
  return raw;
}

function readRecent(raw: unknown): RecentApp {
  const r: Fields = fields(raw);
  return { app: readApp(r.app), at: num(r.at) };
}

function readEntry(raw: unknown): DeskEntryKept {
  const e: Fields = fields(raw);
  if (typeof e.node !== 'string' || e.node === '') throw new Error(SHAPE);
  const memory: DeskMemory = { desk: readDesk(e.desk), recents: list(e.recents).map(readRecent), folder: readFolder(e.folder), home: readHome(e.home) };
  return { node: e.node, memory, at: num(e.at) };
}

/** A record kept before styles could be chosen has none. */
function readStyle(raw: unknown): KeptStyle | null {
  if (raw === undefined || raw === null) return null;
  const s: Fields = fields(raw);
  if (typeof s.id !== 'string' || s.id === '' || s.id.length > 80 || typeof s.plain !== 'boolean') throw new Error(SHAPE);
  return { id: s.id, plain: s.plain };
}

/**
 * The themes kept, each checked again as it is read: one this client no longer takes (its format,
 * or a workspace colour it would now be unreadable in) is left out, and a desktop that used it
 * draws the first look (kept-looks.ts). A record from before themes has none.
 */
function readThemes(raw: unknown): ThemePackage[] {
  if (raw === undefined) return [];
  return list(raw).flatMap((one: unknown): ThemePackage[] => { const read: ThemeRead = readTheme(one); return read.ok ? [read.theme] : []; }).slice(0, MAX_THEMES);
}

/** Nothing kept reads as no desktops; anything else must be this layout, or it is an error. */
export function readDeskRecord(value: unknown): DeskRecord {
  if (value === undefined || value === null) return EMPTY_RECORD;
  const v: Fields = fields(value);
  if (v.store_version !== DESK_RECORD_VERSION) {
    throw new Error(`the desktops kept on this device were written in another layout (store version ${String(v.store_version)}; this client reads ${DESK_RECORD_VERSION})`);
  }
  return { nodes: list(v.nodes).map(readEntry), style: readStyle(v.style), themes: readThemes(v.themes), strip: readStrip(v.strip) };
}

const keptDesk = ({ windows, nextId, focused, tasks, icons, background, cards }: DeskState): DeskState => ({ windows, nextId, focused, tasks, icons, background, ...(cards === undefined ? {} : { cards }) });

export function keptDeskRecord(record: DeskRecord): unknown {
  return {
    store_version: DESK_RECORD_VERSION,
    style: record.style,
    themes: record.themes,
    strip: record.strip,
    nodes: record.nodes.map((n: DeskEntryKept): unknown => ({
      node: n.node, at: n.at, folder: n.memory.folder, home: n.memory.home, recents: n.memory.recents, desk: keptDesk(n.memory.desk),
    })),
  };
}

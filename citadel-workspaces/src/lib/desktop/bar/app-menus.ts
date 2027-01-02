/**
 * An app's menus as the bar takes them: what the app handed over, checked whole. A list over a
 * limit, with an id twice, a name that is the desktop's or a key that is the browser's is refused,
 * and the one before stays. Labels are text and nothing else. Pure.
 */
import {
  LIMIT_MENUS, MENUS_MAX, MENUS_MAX_BYTES, MENUS_MAX_ID_CHARS, MENUS_MAX_INNER_ROWS, MENUS_MAX_LABEL_CHARS, MENUS_MAX_NOTE_CHARS, MENUS_MAX_ROWS, MENUS_MAX_TITLE_CHARS, MENUS_RESERVED,
} from '@/lib/citadel-apps/sdk/generated/AbiConstants';
import type { Menu } from '@/lib/citadel-apps/sdk/generated/Menu';
import type { MenuInner } from '@/lib/citadel-apps/sdk/generated/MenuInner';
import type { MenuItemRow } from '@/lib/citadel-apps/sdk/generated/MenuItemRow';
import type { MenuRow } from '@/lib/citadel-apps/sdk/generated/MenuRow';
import type { Refused } from '@/lib/citadel-apps/sdk/generated/Refused';
import type { SetMenus } from '@/lib/citadel-apps/sdk/generated/SetMenus';
import { plainText } from '@/lib/citadel-apps/manifest/manifest-rules-parts';
import type { BarItem, BarMenu, BarRow } from './bar-menus';

export interface AppMenus { readonly title: string | null; readonly menus: readonly BarMenu[] }
export type MenusRead = { readonly ok: true; readonly is: AppMenus } | { readonly ok: false; readonly refused: Refused };

const ID: RegExp = /^[a-z0-9.-]+$/;
/** Draws nothing, or turns the direction of what is written after it. */
const UNSEEN: RegExp = /[\p{Cc}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Cs}]/u;
/** Up to three of them and one key; a letter or a digit only with Mod or Alt, so typing is never taken. */
const HELD: readonly string[] = ['Mod', 'Alt', 'Shift'];
const KEY: RegExp = /^(?:[A-Z0-9]|F(?:[1-9]|12)|[,./;'[\]\\=-]|Enter|Delete|Up|Down|Left|Right)$/;
/** What the browser and the desktop keep. */
const KEPT_KEYS: ReadonlySet<string> = new Set(['Mod+N', 'Mod+T', 'Mod+W', 'Mod+Q', 'Mod+Shift+N', 'Mod+Shift+T', 'Mod+Shift+W', 'Mod+R', 'Mod+L', 'Alt+M', 'Alt+Up', 'Alt+Left', 'Alt+Right', 'F5', 'F6', 'F12']);

const no = (why: string): MenusRead => ({ ok: false, refused: { policy: why } });
const over: MenusRead = { ok: false, refused: { limit: LIMIT_MENUS } };
const line = (text: string, max: number): boolean => plainText(text, max, false) && !UNSEEN.test(text);

/** The keys as caps, or null for some the page does not take. */
export function keysOf(keys: string): readonly string[] | null {
  const parts: readonly string[] = keys.split('+');
  const held: readonly string[] = parts.slice(0, -1);
  const key: string = parts[parts.length - 1];
  if (!KEY.test(key) || !held.every((k: string): boolean => HELD.includes(k)) || new Set(held).size !== held.length) return null;
  const inOrder: string = [...HELD.filter((k: string): boolean => held.includes(k)), key].join('+');
  if (KEPT_KEYS.has(inOrder)) return null;
  return /^F\d+$/.test(key) || held.includes('Mod') || held.includes('Alt') ? inOrder.split('+') : null;
}

const rowsIn = (row: MenuItemRow): readonly MenuInner[] => (typeof row === 'object' && 'more' in row ? row.more.rows : [row as MenuInner]);
const onlyRows = (rows: readonly MenuInner[]): readonly MenuRow[] => rows.flatMap((r: MenuInner): readonly MenuRow[] => (r === 'line' ? [] : [r.row]));

/** Why `menu` is refused; null when it is not. */
function problem(menu: Menu, appName: string): MenusRead | null {
  const names: readonly string[] = [...MENUS_RESERVED, appName].map((n: string): string => n.toLowerCase());
  if (!line(menu.label, MENUS_MAX_LABEL_CHARS)) return no('menus_label');
  if (names.includes(menu.label.toLowerCase())) return no('menus_reserved_name');
  if (menu.rows.length > MENUS_MAX_ROWS) return over;
  if (menu.rows.length === 0) return no('menus_empty');
  const insides: readonly Extract<MenuItemRow, { more: unknown }>['more'][] = menu.rows.flatMap((r: MenuItemRow) => (typeof r === 'object' && 'more' in r ? [r.more] : []));
  if (insides.some((m): boolean => m.rows.length > MENUS_MAX_INNER_ROWS)) return over;
  const rows: readonly MenuRow[] = onlyRows(menu.rows.flatMap(rowsIn));
  const ids: readonly string[] = [...insides.map((m): string => m.id), ...rows.map((r: MenuRow): string => r.id)];
  if (![menu.id, ...ids].every((id: string): boolean => id.length <= MENUS_MAX_ID_CHARS && ID.test(id)) || new Set(ids).size !== ids.length) return no('menus_id');
  if (![...insides, ...rows].every((r): boolean => line(r.label, MENUS_MAX_LABEL_CHARS))) return no('menus_label');
  if (!rows.every((r: MenuRow): boolean => r.note === null || line(r.note, MENUS_MAX_NOTE_CHARS))) return no('menus_note');
  return rows.every((r: MenuRow): boolean => r.keys === null || keysOf(r.keys) !== null) ? null : no('menus_keys');
}

const item = (menu: string, r: MenuRow): BarItem => ({
  kind: 'item', id: `app-${menu}-${r.id}`, label: r.label, keys: r.keys === null ? [] : keysOf(r.keys) ?? [], mark: r.mark, note: r.note, off: r.enabled ? null : r.note ?? '',
  do: { kind: 'app', menu, row: r.id, role: r.role },
});
const inner = (menu: string, rows: readonly MenuInner[]): readonly BarRow[] => rows.map((r: MenuInner): BarRow => (r === 'line' ? { kind: 'line' } : item(menu, r.row)));
const drawn = (menu: Menu): BarMenu => ({
  id: `app-${menu.id}`, label: menu.label,
  rows: menu.rows.map((r: MenuItemRow): BarRow => (typeof r === 'object' && 'more' in r ? { kind: 'more', id: `app-${menu.id}-${r.more.id}`, label: r.more.label, rows: inner(menu.id, r.more.rows) } : inner(menu.id, [r])[0])),
});

/** What `asked` is for the app called `appName`. */
export function readMenus(asked: SetMenus, appName: string): MenusRead {
  if (asked.menus.length > MENUS_MAX || new TextEncoder().encode(JSON.stringify(asked)).byteLength > MENUS_MAX_BYTES) return over;
  if (asked.title !== null && !line(asked.title, MENUS_MAX_TITLE_CHARS)) return no('menus_title');
  if (new Set(asked.menus.map((m: Menu): string => m.id)).size !== asked.menus.length) return no('menus_id');
  const why: MenusRead | undefined = asked.menus.map((m: Menu): MenusRead | null => problem(m, appName)).find((p: MenusRead | null): p is MenusRead => p !== null);
  return why ?? { ok: true, is: { title: asked.title, menus: asked.menus.map(drawn) } };
}

export interface KeyPressed { readonly key: string; readonly code: string; readonly mod: boolean; readonly alt: boolean; readonly shift: boolean; /** The other of Ctrl and Command. */ readonly other: boolean }
const ARROWS: Readonly<Record<string, string>> = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
/** With Alt or Shift held a key writes another character: the key itself is its code. */
const named = (p: KeyPressed): string => ARROWS[p.key] ?? (/^(?:Key|Digit)(.)$/.exec(p.code)?.[1] ?? (p.key.length === 1 ? p.key.toUpperCase() : p.key));

/** The row whose keys were pressed; one that cannot be done now is found too, and does nothing. */
export function rowPressed(menus: readonly BarMenu[], pressed: KeyPressed): BarItem | null {
  if (pressed.other) return null;
  const keys: string = [...(pressed.mod ? ['Mod'] : []), ...(pressed.alt ? ['Alt'] : []), ...(pressed.shift ? ['Shift'] : []), named(pressed)].join('+');
  const items = (rows: readonly BarRow[]): readonly BarItem[] => rows.flatMap((r: BarRow): readonly BarItem[] => (r.kind === 'item' ? [r] : r.kind === 'more' ? items(r.rows) : []));
  return menus.flatMap((m: BarMenu): readonly BarItem[] => items(m.rows)).find((r: BarItem): boolean => r.keys.length > 0 && r.keys.join('+') === keys) ?? null;
}

/** The argument schemas of an app's menus and of what it keeps, for op-args.ts. */
import type { OpArgs } from '../sdk/generated/AbiConstants';
import type { Kept } from '../sdk/generated/Kept';
import type { Menu } from '../sdk/generated/Menu';
import type { MenuInner } from '../sdk/generated/MenuInner';
import type { MenuItemRow } from '../sdk/generated/MenuItemRow';
import type { MenuRow } from '../sdk/generated/MenuRow';
import type { StopAnswer } from '../sdk/generated/StopAnswer';
import { array, bool, bytes, literal, nullable, str, struct, tagged, u32, type Schema } from './schema';

const row: Schema<MenuRow> = struct<MenuRow>({
  id: str, label: str, keys: nullable(str), mark: literal('none', 'tick', 'radio'), enabled: bool, note: nullable(str),
  role: nullable(literal('new', 'undo', 'redo', 'cut', 'copy', 'paste', 'select_all', 'find', 'wrap', 'close')),
});
const inner: Schema<MenuInner> = tagged<MenuInner>(['line'], { row });
const item: Schema<MenuItemRow> = tagged<MenuItemRow>(['line'], { row, more: struct({ id: str, label: str, rows: array(inner) }) });
const menu: Schema<Menu> = struct<Menu>({ id: str, label: str, rows: array(item) });
export const kept: Schema<Kept> = struct<Kept>({ version: u32, bytes });

export const setMenus: Schema<OpArgs['SetMenus']> = struct<OpArgs['SetMenus']>({ title: nullable(str), menus: array(menu) });
/** What `app_stop` answered. */
export const stopAnswer: Schema<StopAnswer> = struct<StopAnswer>({ clean: bool, failed: nullable(str), tooltip: str, kept: nullable(kept) });

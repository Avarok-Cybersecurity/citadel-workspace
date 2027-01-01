/** The keys of the menus of the window in front. What a text field does by itself under the same keys (undo, copy) is left to it. */
import type { MenuRole } from '@/lib/citadel-apps/sdk/generated/MenuRole';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import { rowPressed } from '@/lib/desktop/bar/app-menus';
import type { BarItem } from '@/lib/desktop/bar/bar-menus';
import { APPLE } from '@/lib/apple-keys';

const FIELDS_OWN: ReadonlySet<MenuRole> = new Set<MenuRole>(['undo', 'redo', 'cut', 'copy', 'paste', 'select_all']);
interface Pressed { readonly key: string; readonly code: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean; readonly shiftKey: boolean }

/** Does what the keys say; false when they are nobody's here. */
export function pressedIn(own: AppWindow, { key, code, ctrlKey, metaKey, altKey, shiftKey }: Pressed): boolean {
  const row: BarItem | null = rowPressed(own.menus, { key, code, mod: APPLE ? metaKey : ctrlKey, other: APPLE ? ctrlKey : metaKey, alt: altKey, shift: shiftKey });
  if (row === null || row.do.kind !== 'app' || (row.do.role !== null && FIELDS_OWN.has(row.do.role))) return false;
  if (row.off === null) own.choose(row.do);
  return true;
}

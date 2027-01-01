/** A menu row's glyph: the look's own where its set has one, and one plain set, the same in every look, for the rest. */
import { AppWindow, Copy, FolderPlus, Image, Info, PanelTop, Pencil, Trash2, Users, type LucideIcon } from 'lucide-react';
import { ArrowDownAZ, BoxSelect, FilePlus2, StickyNote } from '@/components/desktop/desktop-icons';
import type { MenuGlyphName } from '@/lib/desktop/desk-actions';
import { GLYPH_NAMES, type GlyphName } from '@/lib/desktop/looks/look-spec';
import { LookGlyph } from '../look-context';

type Plain = Exclude<MenuGlyphName, GlyphName>;
const PLAIN: Readonly<Record<Plain, LucideIcon>> = {
  open: AppWindow, rename: Pencil, duplicate: Copy, delete: Trash2, create: FilePlus2, folder: FolderPlus, sort: ArrowDownAZ, select: BoxSelect, background: Image, tab: PanelTop, about: Info, widget: StickyNote, people: Users,
};
const isLooks = (name: MenuGlyphName): name is GlyphName => (GLYPH_NAMES as readonly string[]).includes(name);

export function MenuGlyph({ name }: { name: MenuGlyphName }): JSX.Element {
  if (isLooks(name)) return <LookGlyph name={name} size={20} />;
  const Glyph: LucideIcon = PLAIN[name];
  return <Glyph aria-hidden className="h-[20px] w-[20px] flex-none" />;
}

/**
 * The ground's own menu, on a right click or a long press of the ground itself (never of a
 * window): the desktop's style, Tidy and the way to every app. Everything in it is also in the
 * look's menu, which is how the keyboard reaches it.
 */
import type { ReactNode } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import type { DeskAction } from '@/lib/desktop/window-types';
import type { DeskPlace } from '../desk-look';
import { LookGlyph, lookRoot, useLook } from '../look-context';

const ROW: string = 'desk-menu-item';

export function GroundMenu({ onPlace, dispatch, children }: { onPlace: (place: DeskPlace) => void; dispatch: (action: DeskAction) => void; children: ReactNode }): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent {...lookRoot(look)} className="desk desk-menu desk-ground-menu" data-testid="desk-ground-menu">
        <ContextMenuItem className={ROW} onSelect={(): void => onPlace('style')} data-testid="desk-ground-style"><LookGlyph name="style" size={20} />Desktop style…</ContextMenuItem>
        <ContextMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'tidy' })} data-testid="desk-ground-tidy"><LookGlyph name="tidy" size={20} />Tidy the windows</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem className={ROW} onSelect={(): void => onPlace('all-apps')}><LookGlyph name="apps" size={20} />All apps</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * The desktop's menu, behind whatever button a look gives it ("Start" in the classic one): two
 * columns under the person's name. On the left what they opened last (apps here, files and
 * documents) and the way to every app; on the right the places (files, the network, the App
 * Store) and the desktop's style. Its foot closes the desktop. A menu in the full sense: arrow
 * keys walk it, typing a letter jumps, Escape closes it and gives the focus back to its button.
 */
import type { ReactElement } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { GlyphName } from '@/lib/desktop/looks/look-spec';
import type { RecentTile } from '../../desk-entries';
import { RecentGlyph } from '../../DeskGlyph';
import type { DeskPlace } from '../desk-look';
import { LookGlyph, lookRoot, useLook } from '../look-context';

interface DeskMenuProps {
  /** The button that opens it: the look's own. */
  trigger: ReactElement;
  /** Where it opens from its button. */
  side: 'top' | 'bottom';
  align: 'start' | 'center';
  personName: string;
  /** What this person opened last, newest first. */
  recents: readonly RecentTile[];
  onPlace: (place: DeskPlace) => void;
}

const initials = (name: string): string => name.split(/\s+/).filter((part: string): boolean => part !== '').slice(0, 2).map((part: string): string => part[0].toUpperCase()).join('');

function Place({ glyph, label, hint, onSelect, testId }: { glyph: GlyphName; label: string; hint: string | null; onSelect: () => void; testId: string }): JSX.Element {
  return (
    <DropdownMenuItem className="desk-menu-item" onSelect={onSelect} data-testid={testId}>
      <LookGlyph name={glyph} size={20} />
      <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{label}</span>{hint !== null && <span className="truncate text-[11.5px] opacity-80">{hint}</span>}</span>
    </DropdownMenuItem>
  );
}

export function DeskMenu({ trigger, side, align, personName, recents, onPlace }: DeskMenuProps): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent {...lookRoot(look)} align={align} side={side} sideOffset={side === 'top' ? 0 : 6} className="desk desk-menu desk-main-menu" data-testid="desk-menu">
        <DropdownMenuLabel className="desk-menu-head flex items-center gap-[10px] px-[12px] py-[10px]">
          <span aria-hidden="true" className="desk-menu-face flex h-[36px] w-[36px] items-center justify-center text-[13px] font-bold">{initials(personName)}</span>
          <span className="desk-title min-w-0 truncate text-[15px]">{personName}</span>
        </DropdownMenuLabel>
        <div className="grid grid-cols-[1.15fr_1fr]">
          <div className="flex min-w-0 flex-col p-[6px]" role="group" aria-label="Recent">
            {recents.length === 0 && <p className="px-[10px] py-[12px] text-[12.5px] text-muted-foreground">Apps and files you open show up in this list.</p>}
            {recents.map((tile: RecentTile): JSX.Element => (
              <DropdownMenuItem key={tile.key} className="desk-menu-item" onSelect={tile.open} title={tile.about === null ? tile.name : `${tile.name}, ${tile.about}`} data-testid="desk-menu-recent">
                <RecentGlyph icon={tile.icon} size={30} />
                <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{tile.name}</span>{tile.about !== null && <span className="truncate text-[11.5px] opacity-80">{tile.about}</span>}</span>
              </DropdownMenuItem>
            ))}
            <div className="mt-auto border-t border-border pt-[4px]">
              <Place glyph="apps" label="All apps" hint={null} onSelect={(): void => onPlace('all-apps')} testId="desk-menu-all-apps" />
            </div>
          </div>
          <div className="desk-menu-side flex min-w-0 flex-col p-[6px]" role="group" aria-label="Places">
            <Place glyph="files" label="My files" hint="Yours, in this workspace" onSelect={(): void => onPlace('files')} testId="desk-menu-files" />
            <Place glyph="network" label="Network" hint="Folders you share with someone" onSelect={(): void => onPlace('network')} testId="desk-menu-network" />
            <Place glyph="store" label="App Store" hint="Find more apps" onSelect={(): void => onPlace('store')} testId="desk-menu-store" />
            <div className="mt-auto border-t border-border pt-[4px]">
              <Place glyph="style" label="Desktop style" hint="How your desktop looks" onSelect={(): void => onPlace('style')} testId="desk-menu-style" />
            </div>
          </div>
        </div>
        <div className="desk-menu-foot flex justify-end px-[6px] py-[2px]">
          <DropdownMenuItem className="desk-menu-item desk-menu-close font-semibold" onSelect={(): void => onPlace('close-desktop')} data-testid="desk-menu-close">
            <LookGlyph name="close" size={18} />Close the desktop
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

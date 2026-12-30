/**
 * The menu behind "Start": two columns under the person's name. On the left what they opened
 * last (apps here, files and documents) and the way to every app; on the right the places (files, the network, the App
 * Store). Its foot closes the desktop. A menu in the full sense: arrow keys walk it, typing a
 * letter jumps, Escape closes it and gives the focus back to its button.
 */
import { FolderOpen, LayoutGrid, Network, type LucideIcon } from 'lucide-react';
import { Power, Store } from '@/components/desktop/desktop-icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ReactNode } from 'react';
import type { RecentTile } from '../../desk-entries';
import { RecentGlyph } from '../../DeskGlyph';

import type { DeskPlace } from '../desk-look';

type MenuPlace = DeskPlace;

interface StartMenuProps {
  personName: string;
  /** The workspace's mark, left of "Start" (DeskMark.tsx). */
  mark: ReactNode;
  /** What this person opened last, newest first. */
  recents: readonly RecentTile[];
  onPlace: (place: MenuPlace) => void;
}

const initials = (name: string): string => name.split(/\s+/).filter((part: string): boolean => part !== '').slice(0, 2).map((part: string): string => part[0].toUpperCase()).join('');

function Place({ icon: Icon, label, hint, onSelect, testId }: { icon: LucideIcon; label: string; hint: string | null; onSelect: () => void; testId: string }): JSX.Element {
  return (
    <DropdownMenuItem className="desk-menu-item" onSelect={onSelect} data-testid={testId}>
      <Icon aria-hidden className="h-[20px] w-[20px] shrink-0" />
      <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{label}</span>{hint !== null && <span className="truncate text-[11.5px] opacity-80">{hint}</span>}</span>
    </DropdownMenuItem>
  );
}

export function StartMenu({ personName, mark, recents, onPlace }: StartMenuProps): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="desk-start" data-testid="desk-start" aria-label="Start: apps and places">
          {mark}Start
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={0} data-look="classic" className="desk desk-menu" data-testid="desk-menu">
        <DropdownMenuLabel className="desk-bar flex items-center gap-[10px] px-[12px] py-[10px]">
          <span aria-hidden="true" className="flex h-[36px] w-[36px] items-center justify-center rounded-[8px] border-2 border-current text-[13px] font-bold">{initials(personName)}</span>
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
              <Place icon={LayoutGrid} label="All apps" hint={null} onSelect={(): void => onPlace('all-apps')} testId="desk-menu-all-apps" />
            </div>
          </div>
          <div className="desk-menu-side flex flex-col p-[6px]" role="group" aria-label="Places">
            <Place icon={FolderOpen} label="My files" hint="Yours, in this workspace" onSelect={(): void => onPlace('files')} testId="desk-menu-files" />
            <Place icon={Network} label="Network" hint="Folders you share with someone" onSelect={(): void => onPlace('network')} testId="desk-menu-network" />
            <Place icon={Store} label="App Store" hint="Find more apps" onSelect={(): void => onPlace('store')} testId="desk-menu-store" />
          </div>
        </div>
        <div className="desk-bar flex justify-end px-[6px] py-[2px]">
          <DropdownMenuItem className="desk-menu-item !bg-transparent font-semibold text-[inherit] data-[highlighted]:underline" onSelect={(): void => onPlace('close-desktop')} data-testid="desk-menu-close">
            <Power aria-hidden className="h-[18px] w-[18px]" />Close the desktop
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

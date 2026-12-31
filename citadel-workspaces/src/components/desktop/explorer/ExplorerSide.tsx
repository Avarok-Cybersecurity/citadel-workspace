/**
 * The explorer's places, down its left side: the lists, the folders most used, and the
 * organisation from the workspace down to the space this desktop is on. In a narrow window it is
 * a drawer over the list, opened from the tools.
 */
import { FolderTree } from '@/components/desktop/desktop-icons';
import { Clock, Download, FileText, HardDrive, Send, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { placeKey, samePlace, type ExplorerPlace } from '@/lib/explorer/place';
import type { PlaceFolder } from '@/lib/explorer/place-tree';

export type SideIcon = 'recents' | 'people' | 'mine' | 'received' | 'sent' | 'documents' | 'space';
export interface SideRow extends PlaceFolder { readonly icon: SideIcon }
export interface SideSection { /** Null for the first, which needs no name. */ readonly heading: string | null; readonly rows: readonly SideRow[] }

const ICONS: Record<SideIcon, LucideIcon> = { recents: Clock, people: Users, mine: HardDrive, received: Download, sent: Send, documents: FileText, space: FolderTree };

interface ExplorerSideProps {
  sections: readonly SideSection[];
  here: ExplorerPlace;
  onGo: (place: ExplorerPlace) => void;
  /** Null where the places stand beside the list; otherwise whether the drawer is out. */
  drawer: boolean | null;
  onClose: () => void;
}

export function ExplorerSide({ sections, here, onGo, drawer, onClose }: ExplorerSideProps): JSX.Element {
  const nav: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  useEffect((): void => { if (drawer === true) nav.current?.querySelector<HTMLElement>('[aria-current], button')?.focus(); }, [drawer]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (drawer === true && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  return (
    <>
      {drawer !== null && <button type="button" className="fx-scrim" data-open={drawer} tabIndex={-1} aria-hidden="true" onClick={onClose} />}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape from any of its buttons closes the drawer: this only hears the key on its way up */}
      <nav ref={nav} aria-label="Places" className="fx-side" data-drawer={drawer !== null} data-open={drawer ?? undefined} data-testid="files-places" onKeyDown={onKeyDown}>
        {sections.map((section: SideSection): JSX.Element => (
          <div key={section.heading ?? ''} role="group" aria-label={section.heading ?? 'Lists'}>
            {section.heading !== null && <div className="fx-sec" aria-hidden="true">{section.heading}</div>}
            {section.rows.map((row: SideRow): JSX.Element => {
              const Icon: LucideIcon = ICONS[row.icon];
              return (
                <button key={placeKey(row.place)} type="button" className="fx-nav" title={row.name} aria-current={samePlace(row.place, here) ? 'page' : undefined} onClick={(): void => { onGo(row.place); onClose(); }} data-testid="files-place">
                  <Icon aria-hidden="true" /><span>{row.name}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </>
  );
}

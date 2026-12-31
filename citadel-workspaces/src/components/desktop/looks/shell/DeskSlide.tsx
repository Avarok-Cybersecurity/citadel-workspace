/**
 * One full-size layer of the stage, standing in its desktop's slot: a desktop's ground, or one
 * window. Which desktop is in front is a transform (structure.css), so going to another moves
 * layers and lays nothing out, and a window that goes along keeps its element. A layer out of
 * sight is not painted and takes neither pointer nor keyboard.
 */
import { useRef, type ReactNode, type RefObject } from 'react';
import { useInert } from './DeskSurface';

interface DeskSlideProps { readonly offset: number; /** In the hand: it stays under the pointer while the desktops move. */ readonly held?: boolean; readonly off: boolean; readonly z?: number; readonly hidden?: boolean; readonly enter?: 'left' | 'right' | null; readonly kind: 'ground' | 'window'; readonly desk: string; readonly children: ReactNode }

export function DeskSlide({ offset, held = false, off, z, hidden = false, enter = null, kind, desk, children }: DeskSlideProps): JSX.Element {
  const el: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useInert(el, !held && (off || offset !== 0));
  return (
    <div ref={el} hidden={hidden} className="desk-slide" data-kind={kind} data-desk={desk} data-near={held || offset === 0} data-held={held ? 'true' : undefined} data-enter={enter ?? undefined}
      style={{ zIndex: held ? undefined : z, transform: held ? 'none' : `translate3d(calc(${offset * 100}% + var(--desk-pull, 0px)), 0, 0)` }}>
      {children}
    </div>
  );
}

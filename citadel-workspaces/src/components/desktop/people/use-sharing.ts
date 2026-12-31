/**
 * Who may see what is open on a desktop, and the switch. A desktop started in a place starts so that
 * others there see its person in the apps they open; the first thing it does is say so, with the way back. One
 * kept from before there was a choice stays unseen until it is asked for.
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import type { ShareMode, StripDesk } from '@/lib/desktop/strip';
import { deskOf, sharedPlace } from '@/lib/desktop/strip';
import type { Sharing } from '../ground-model';
import type { DesksLive } from '../use-desks';
import type { NoticeBoard } from '../use-notice';

interface SharingAsked {
  /** The account's record the desktops belong to. */
  readonly of: string | null;
  readonly live: DesksLive;
  readonly notice: NoticeBoard;
  readonly placeName: (id: string) => string;
}

export function useSharing({ of, live, notice, placeName }: SharingAsked): (id: string) => Sharing | null {
  const { desks: { strip }, loaded, act } = live;
  const known: MutableRefObject<{ readonly of: string | null; readonly ids: ReadonlySet<string> } | null> = useRef(null);
  useEffect((): void => {
    if (!loaded) return;
    const was: typeof known.current = known.current;
    known.current = { of, ids: new Set(strip.desks.map((d: StripDesk): string => d.id)) };
    if (was === null || was.of !== of) return;
    const started: StripDesk | undefined = strip.desks.find((d: StripDesk): boolean => !was.ids.has(d.id) && sharedPlace(d) !== null);
    if (started === undefined) return;
    notice.say(`Others in ${placeName(started.base)} see you in the apps you open here.`, (): void => act({ kind: 'share', desk: started.id, as: 'off' }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a desktop that came is news; the name is read as it does
  }, [strip.desks, loaded, of]);
  return (id: string): Sharing | null => {
    const desk: StripDesk | null = deskOf(strip, id);
    return desk === null || desk.place === null ? null : { mode: desk.share, set: (as: ShareMode): void => act({ kind: 'share', desk: id, as }) };
  };
}

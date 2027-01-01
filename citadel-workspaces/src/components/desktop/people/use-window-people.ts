/**
 * Who else is in each window of the desktops, live. The rules are lib/desktop/people's; this hands
 * them what the desktops are now, and joins them to the signed-in session. It is the desktop's, and
 * outlives what any of its windows shows.
 */
import { useEffect, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { runningOf } from '@/components/office/app-zone/zone-state';
import { useDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { pathTo, type MapNode, type MapStep } from '@/lib/desktop/desk-map';
import { frameKey, memoryOn, type Desks } from '@/lib/desktop/desks';
import { sharedWindows, type SharedWindow } from '@/lib/desktop/people/seats';
import { WindowPeople, type PeopleWire } from '@/lib/desktop/people/window-people';
import type { StripDesk } from '@/lib/desktop/strip';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { PeoplePort } from './people-port';

interface PeopleAsked {
  readonly port: PeoplePort;
  readonly account: bigint | null;
  readonly desks: Desks;
  readonly node: (id: string) => MapNode | null;
  /** The installs that reach this person in a place. */
  readonly reachingIn: (place: string) => readonly AppInstall[];
}

export function useWindowPeople({ port, account, desks, node, reachingIn }: PeopleAsked): WindowPeople {
  const [people] = useState<WindowPeople>((): WindowPeople => new WindowPeople(port.world));
  const wire: PeopleWire | null = port.useWire(account);
  const present: boolean = port.usePresent();
  const disabled: ReadonlySet<string> = useDisabledForMe();
  const { strip } = desks;

  const all: { readonly desk: StripDesk; readonly windows: { readonly key: string; readonly win: DeskWindow }[] }[] = strip.desks.map((desk: StripDesk) => ({
    desk, windows: memoryOn(desks, desk.id).desk.windows.map((win: DeskWindow) => ({ key: frameKey(desks, { desk: desk.id, id: win.id }), win })),
  }));
  const shared: readonly SharedWindow[] = all.flatMap(({ desk, windows }): readonly SharedWindow[] => sharedWindows({
    desk, windows, current: desk.id === strip.current,
    // A place this person no longer sees is nobody's to be seen in.
    installOf: (appId: string): AppInstall | null => (node(desk.base) === null ? null : runningOf(reachingIn(desk.base).filter((i: AppInstall): boolean => i.app_id === appId), disabled)),
    ancestors: pathTo(desk.base, node).slice(0, -1).map((s: MapStep): string => s.nodeId),
  }));
  const windows: readonly string[] = all.flatMap((d): string[] => d.windows.map((w): string => w.key));

  // Joined first: what the desktops are is then said in the effect below, in the same pass.
  useEffect((): (() => void) => { people.join(wire); return (): void => people.stop(); }, [people, wire]);
  useEffect((): (() => void) => port.onRenamed((): void => people.renamed()), [port, people]);
  const now: string = JSON.stringify([windows, shared, present]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` is what these three are, and they are new objects every render
  useEffect((): void => people.update({ windows, shared, present }), [people, now]);
  return people;
}

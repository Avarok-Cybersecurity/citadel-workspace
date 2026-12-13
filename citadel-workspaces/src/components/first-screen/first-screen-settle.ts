/**
 * The first screen must not move a button out from under a tap.
 *
 * It decides between a new device's greeting and "Welcome back" from the accounts the device
 * knows, and those are a round trip to the agent. Drawn at once, the greeting came first and
 * then redrew as "Welcome back" with its buttons pushed down below the account list, so a tap
 * aimed at "Create an account" could land on an account card and open that account
 * (integration run 49060806154 lost a registration exactly that way).
 *
 * Two rules, here:
 *  - Until the accounts are known, the screen shows a placeholder with nothing to tap. Known
 *    means the agent has answered for its sessions and the saved list has been read. The wait
 *    is capped: a device whose agent does not answer gets the greeting after the cap. The cap
 *    runs from when the page has reached an agent, not from mount: on a cold load fetching and
 *    starting the agent client outlasts it, and a greeting drawn then was redrawn as "Welcome
 *    back" on every load. A page that never reaches an agent gets the greeting at the ceiling.
 *    A second tab can be answered "no sessions" at first and see them later, so it may still redraw.
 *  - After a redraw from one layout with buttons to another, a pointer tap within the guard is
 *    taken as aimed at the old layout and dropped. Not after the placeholder, which had nothing to
 *    aim at: a tap there is on what it sees. A key press is not dropped either: it acts on the
 *    focused control, which a redraw does not move.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';

/** How long the placeholder waits, once an agent is reached, for the device's accounts before drawing a new device's greeting. */
export const ACCOUNTS_WAIT_CAP_MS: number = 1_500;
/** How long the placeholder waits from mount for the page to reach an agent at all. */
export const AGENT_WAIT_CEILING_MS: number = 8_000;
/** After a redraw, how long a pointer tap is taken as aimed at the layout that was there before. */
export const REDRAW_TAP_GUARD_MS: number = 300;

export type FirstScreenLayout = 'pending' | 'new-device' | 'returning';

export function firstScreenLayout(settled: boolean, count: number): FirstScreenLayout {
  if (!settled) return 'pending';
  return count > 0 ? 'returning' : 'new-device';
}

/**
 * True once the accounts are known, or the cap has passed since an agent was reached, or the ceiling
 * since mount; and from then on: a later reload of the saved list (status back to loading) must not
 * take the screen back to its placeholder.
 */
export function useAccountsSettled(known: boolean, agentReached: boolean, capMs: number, ceilingMs: number): boolean {
  const [settled, setSettled] = useState<boolean>(known);
  useEffect((): void => {
    if (known) setSettled(true);
  }, [known]);
  useEffect((): (() => void) | undefined => {
    if (settled || !agentReached) return undefined;
    const timer: number = window.setTimeout((): void => setSettled(true), capMs);
    return (): void => window.clearTimeout(timer);
  }, [settled, agentReached, capMs]);
  useEffect((): (() => void) | undefined => {
    if (settled) return undefined;
    const timer: number = window.setTimeout((): void => setSettled(true), ceilingMs);
    return (): void => window.clearTimeout(timer);
  }, [settled, ceilingMs]);
  return settled || known;
}

/** Whether a tap at `now` falls inside the guard after a redraw at `redrawnAt` (null: never redrawn). */
export function tapLandsTooSoon(now: number, redrawnAt: number | null, guardMs: number): boolean {
  return redrawnAt !== null && now - redrawnAt < guardMs;
}

/** A click-capture handler that drops pointer taps landing within `guardMs` of a change of `layout` away from one with buttons. */
export function useRedrawTapGuard(layout: FirstScreenLayout, guardMs: number): (event: MouseEvent) => void {
  const shown: MutableRefObject<FirstScreenLayout> = useRef<FirstScreenLayout>(layout);
  const redrawnAt: MutableRefObject<number | null> = useRef<number | null>(null);
  useLayoutEffect((): void => {
    if (shown.current === layout) return;
    const from: FirstScreenLayout = shown.current;
    shown.current = layout;
    if (from !== 'pending') redrawnAt.current = performance.now();
  }, [layout]);
  return useCallback((event: MouseEvent): void => {
    // detail is 0 for a click made by the keyboard (Enter or Space on the focused control).
    if (event.detail === 0) return;
    if (!tapLandsTooSoon(performance.now(), redrawnAt.current, guardMs)) return;
    event.preventDefault();
    event.stopPropagation();
  }, [guardMs]);
}

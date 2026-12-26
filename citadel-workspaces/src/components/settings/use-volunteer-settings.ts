/**
 * The signed-in member's Volunteer Mode and consent on this agent, and what volunteering is doing
 * now: read when the page has a session, changed through the agent (optimistically, reverted when
 * the agent refuses), and followed from each VolunteerTunnelNotification for that session. The
 * settings can change outside this window (the menu-bar switch, another window), so `follow` reads
 * them again while something shows them.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VolunteerLimits, VolunteerSettings, VolunteerSettingsInfo } from 'citadel-internal-service-wasm-client';
import { readVolunteerSettings, saveVolunteerSettings } from '@/lib/volunteer/requests';
import { NO_ACTIVITY, tunnelEventOf, withEvent, type VolunteerActivity } from '@/lib/volunteer/tunnels';
import { eventEmitter } from '@/lib/event-emitter';
import { warnLog } from '@/lib/debug-config';
import { describeFailure } from '@/lib/failure-message';

/** The agent's own limits: what "Reset to defaults" restores, and how far each may go. */
export interface LimitBounds {
  defaults: VolunteerLimits;
  maxima: VolunteerLimits;
}

const boundsOf = (held: VolunteerSettingsInfo): LimitBounds => ({ defaults: held.defaults, maxima: held.maxima });

export interface VolunteerState {
  /** Null until the agent has said. */
  settings: VolunteerSettings | null;
  canVolunteer: boolean;
  /** Whether the agent's forwarding stops while its tab is in the background (an in-page agent). */
  pausesInBackground: boolean;
  /** Null until the agent has said, with the settings. */
  bounds: LimitBounds | null;
  activity: VolunteerActivity;
  saving: boolean;
  /** What went wrong reading it, in words. */
  error: string | null;
  update: (next: VolunteerSettings) => void;
  /** Reads it from the agent again, after `error`. */
  reread: () => void;
  /** Keeps the settings as the agent holds them until the returned function is called. */
  follow: () => () => void;
}

/** As often as the menu-bar panel asks for the same switch, near enough that the two move together. */
const FOLLOW_EVERY_MS: number = 2_000;

/**
 * `resolveCid` names the session this window acts as; `onSaved` and `onFailed` say how a change
 * went (the row toasts them; `onFailed` is told what was attempted, so it can be tried again).
 */
export function useVolunteerSettings(
  resolveCid: () => Promise<bigint | null>,
  onSaved: (held: VolunteerSettings) => void,
  onFailed: (message: string, attempted: VolunteerSettings) => void,
): VolunteerState {
  const [cid, setCid] = useState<bigint | null>(null);
  const [settings, setSettings] = useState<VolunteerSettings | null>(null);
  const [canVolunteer, setCan] = useState<boolean>(false);
  const [pausesInBackground, setPauses] = useState<boolean>(false);
  const [bounds, setBounds] = useState<LimitBounds | null>(null);
  const [activity, setActivity] = useState<VolunteerActivity>(NO_ACTIVITY);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState<number>(0);

  // Counts this window's changes, so an answer asked for before one is not put over it.
  const changes: React.MutableRefObject<number> = useRef<number>(0);

  useEffect((): (() => void) => {
    let live: boolean = true;
    const read = async (): Promise<void> => {
      const session: bigint | null = await resolveCid();
      if (!live || session === null) return;
      setCid(session);
      const held: VolunteerSettingsInfo = await readVolunteerSettings(session);
      if (!live) return;
      setSettings(held.settings);
      setCan(held.can_volunteer);
      // An agent that predates the field sends none: it is an installed one, which does not pause.
      setPauses(held.pauses_in_background === true);
      setBounds(boundsOf(held));
    };
    setError(null);
    read().catch((e: unknown): void => { if (live) setError(describeFailure(e, 'Volunteer Mode could not be read.')); });
    return (): void => { live = false; };
  }, [resolveCid, reads]);

  useEffect((): (() => void) | undefined => {
    if (cid === null) return undefined;
    const onMessage = (message: Record<string, unknown>): void => {
      const event: ReturnType<typeof tunnelEventOf> = tunnelEventOf(message, cid);
      if (event !== null) setActivity((now: VolunteerActivity): VolunteerActivity => withEvent(now, event, Date.now()));
    };
    eventEmitter.on('websocket-message', onMessage);
    return (): void => { eventEmitter.off('websocket-message', onMessage); };
  }, [cid]);

  const update: (next: VolunteerSettings) => void = useCallback((next: VolunteerSettings): void => {
    if (cid === null || settings === null) return;
    const before: VolunteerSettings = settings;
    changes.current += 1;
    setSettings(next);
    setSaving(true);
    saveVolunteerSettings(cid, next).then(
      (held: VolunteerSettingsInfo): void => { setSettings(held.settings); setBounds(boundsOf(held)); onSaved(held.settings); },
      (e: unknown): void => { setSettings(before); onFailed(describeFailure(e, 'The agent did not take it.'), next); },
    ).finally((): void => { changes.current += 1; setSaving(false); });
  }, [cid, settings, onSaved, onFailed]);

  const reread: () => void = useCallback((): void => setReads((n: number): number => n + 1), []);
  const follow: () => () => void = useCallback((): (() => void) => {
    if (cid === null) return (): void => undefined;
    let live: boolean = true;
    let asking: boolean = false;
    const ask = async (): Promise<void> => {
      if (asking || document.hidden) return;
      asking = true;
      const asOf: number = changes.current;
      try {
        const held: VolunteerSettingsInfo = await readVolunteerSettings(cid);
        if (live && changes.current === asOf) setSettings(held.settings);
      } catch (e: unknown) {
        // What is shown stays: it is the last thing the agent said, and the next ask may be answered.
        warnLog('Volunteer', 'the settings could not be read again', e);
      } finally {
        asking = false;
      }
    };
    const timer: ReturnType<typeof setInterval> = setInterval((): void => { void ask(); }, FOLLOW_EVERY_MS);
    return (): void => { live = false; clearInterval(timer); };
  }, [cid]);
  return { settings, canVolunteer, pausesInBackground, bounds, activity, saving, error, update, reread, follow };
}

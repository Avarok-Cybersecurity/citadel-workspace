/**
 * The signed-in account's VPN on this agent: read when the page has a session, changed through the
 * agent (optimistically, reverted when the agent refuses), and followed from each VpnNotification
 * for that session. Each view is stamped with when it arrived, so a reconnect's delay counts from
 * there and not from each render. A path the agent reports in place of another is kept for a few seconds,
 * for the quiet "Now through …" line.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VpnAction, VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { describeFailure } from '@/lib/failure-message';
import { actVpn, readVpn, saveVpn, vpnNotificationFor, type VpnAnswer } from '@/lib/vpn/requests';
import { livePath, samePath, type Carrier, type LivePath } from '@/lib/vpn/live';
import { VPN_COPY } from '@/lib/vpn/copy';

/** How long "Now through …" stays after the route changes. */
export const PATH_NOTE_MS: number = 5_000;

export interface VpnHeld {
  view: VpnView | null;
  /** Unix ms the view arrived. */
  receivedAtMs: number;
  /** The agent's last refusal; cleared by the next view. */
  refusal: VpnFailureReason | null;
  saving: boolean;
  /** Why the view could not be read, in words. */
  error: string | null;
  /** The path that has just replaced another. */
  pathNote: Carrier | null;
  update: (next: VpnSettings) => void;
  /**
   * Sends one agent action. A refusal or a lost answer reaches `onFailed` like any change; `settled`,
   * when given, is told the view the agent answered with, or null (consent waits on it).
   */
  act: (action: VpnAction, settled: ((now: VpnView | null) => void) | null) => void;
  reread: () => void;
}

/** A refusal carries its reason; a request that got no answer, its message. `retry` sends it again. */
export type VpnFailed = (reason: VpnFailureReason | null, message: string | null, retry: () => void) => void;

export function useVpn(
  resolveCid: () => Promise<bigint | null>,
  onFailed: VpnFailed,
): VpnHeld {
  const [cid, setCid] = useState<bigint | null>(null);
  const [view, setView] = useState<VpnView | null>(null);
  const [receivedAtMs, setReceivedAt] = useState<number>(0);
  const [refusal, setRefusal] = useState<VpnFailureReason | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pathNote, setPathNote] = useState<Carrier | null>(null);
  const [reads, setReads] = useState<number>(0);
  const pathBefore: MutableRefObject<Carrier | null> = useRef<Carrier | null>(null);
  // The latest view, so a change sent right after an action's answer starts from that answer.
  const latest: MutableRefObject<VpnView | null> = useRef<VpnView | null>(null);
  const show: (next: VpnView) => void = useCallback((next: VpnView): void => { latest.current = next; setView(next); }, []);

  const take: (next: VpnView) => void = useCallback((next: VpnView): void => {
    const before: Carrier | null = pathBefore.current;
    const path: LivePath = livePath(next.status, true);
    pathBefore.current = path.shown === 'path' ? path.carrier : null;
    if (path.shown !== 'path') setPathNote(null);
    else if (before !== null && !samePath(before, path.carrier)) setPathNote(path.carrier);
    show(next);
    setReceivedAt(Date.now());
    setRefusal(null);
  }, [show]);

  useEffect((): (() => void) => {
    let live: boolean = true;
    const read = async (): Promise<void> => {
      const session: bigint | null = await resolveCid();
      if (!live || session === null) return;
      setCid(session);
      const answer: VpnAnswer = await readVpn(session);
      if (!live) return;
      if (answer.ok) take(answer.view);
      else setRefusal(answer.reason);
    };
    setError(null);
    read().catch((e: unknown): void => { if (live) setError(describeFailure(e, VPN_COPY.readFailed)); });
    return (): void => { live = false; };
  }, [resolveCid, reads, take]);

  useEffect((): (() => void) | undefined => {
    if (cid === null) return undefined;
    const onMessage = (message: Record<string, unknown>): void => {
      const next: VpnView | null = vpnNotificationFor(message, cid);
      if (next !== null) take(next);
    };
    eventEmitter.on('websocket-message', onMessage);
    return (): void => { eventEmitter.off('websocket-message', onMessage); };
  }, [cid, take]);

  useEffect((): (() => void) | undefined => {
    if (pathNote === null) return undefined;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setPathNote(null), PATH_NOTE_MS);
    return (): void => clearTimeout(timer);
  }, [pathNote]);

  const reread: () => void = useCallback((): void => setReads((n: number): number => n + 1), []);

  const update: (next: VpnSettings) => void = useCallback((next: VpnSettings): void => {
    const before: VpnView | null = latest.current;
    if (cid === null || before === null) return;
    show({ ...before, settings: next });
    setSaving(true);
    const retry = (): void => update(next);
    saveVpn(cid, next).then(
      (answer: VpnAnswer): void => {
        if (answer.ok) { take(answer.view); return; }
        show(before);
        setRefusal(answer.reason);
        onFailed(answer.reason, null, retry);
      },
      (e: unknown): void => {
        // No answer to a turn-off says neither on nor off: the agent is asked what it holds.
        if (!next.enabled) { reread(); return; }
        show(before);
        onFailed(null, describeFailure(e, VPN_COPY.failed), retry);
      },
    ).finally((): void => setSaving(false));
  }, [cid, show, take, onFailed, reread]);

  const act: (action: VpnAction, settled: ((now: VpnView | null) => void) | null) => void = useCallback((action: VpnAction, settled: ((now: VpnView | null) => void) | null): void => {
    if (cid === null) { settled?.(null); return; }
    setSaving(true);
    const retry = (): void => act(action, settled);
    const done = (now: VpnView | null): void => { setSaving(false); settled?.(now); };
    actVpn(cid, action).then(
      (answer: VpnAnswer): void => {
        if (answer.ok) { take(answer.view); done(answer.view); return; }
        setRefusal(answer.reason);
        onFailed(answer.reason, null, retry);
        done(null);
      },
      (e: unknown): void => { onFailed(null, describeFailure(e, VPN_COPY.failed), retry); done(null); },
    );
  }, [cid, take, onFailed]);

  return { view, receivedAtMs, refusal, saving, error, pathNote, update, act, reread };
}

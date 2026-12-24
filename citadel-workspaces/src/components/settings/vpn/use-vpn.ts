/**
 * The signed-in account's VPN on this agent: read when the page has a session, changed through the
 * agent (optimistically, reverted when the agent refuses), and followed from each VpnNotification
 * for that session. Each view is stamped with when it arrived, so a reconnect's delay counts from
 * there and not from each render. A change of relay between two views is kept for a few seconds,
 * for the quiet "Now through …" line.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { describeFailure } from '@/lib/failure-message';
import { readVpn, saveVpn, vpnNotificationFor, type VpnAnswer } from '@/lib/vpn/requests';
import { VPN_COPY } from '@/lib/vpn/copy';

/** How long "Now through …" stays after the route changes. */
export const PATH_NOTE_MS: number = 5_000;

export interface PathNote {
  /** The relay now in use; null for a route that became direct. */
  relay: bigint | null;
}

export interface VpnHeld {
  view: VpnView | null;
  /** Unix ms the view arrived. */
  receivedAtMs: number;
  /** The agent's last refusal; cleared by the next view. */
  refusal: VpnFailureReason | null;
  saving: boolean;
  /** Why the view could not be read, in words. */
  error: string | null;
  pathNote: PathNote | null;
  update: (next: VpnSettings) => void;
  reread: () => void;
}

export function useVpn(
  resolveCid: () => Promise<bigint | null>,
  onFailed: (reason: VpnFailureReason | null, message: string | null, attempted: VpnSettings) => void,
): VpnHeld {
  const [cid, setCid] = useState<bigint | null>(null);
  const [view, setView] = useState<VpnView | null>(null);
  const [receivedAtMs, setReceivedAt] = useState<number>(0);
  const [refusal, setRefusal] = useState<VpnFailureReason | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pathNote, setPathNote] = useState<PathNote | null>(null);
  const [reads, setReads] = useState<number>(0);
  const relayBefore: MutableRefObject<bigint | null | undefined> = useRef<bigint | null | undefined>(undefined);

  const take: (next: VpnView) => void = useCallback((next: VpnView): void => {
    const before: bigint | null | undefined = relayBefore.current;
    relayBefore.current = next.status.relay;
    if (before !== undefined && before !== next.status.relay && next.status.state === 'Connected') setPathNote({ relay: next.status.relay });
    setView(next);
    setReceivedAt(Date.now());
    setRefusal(null);
  }, []);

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

  const update: (next: VpnSettings) => void = useCallback((next: VpnSettings): void => {
    if (cid === null || view === null) return;
    const before: VpnView = view;
    setView({ ...view, settings: next });
    setSaving(true);
    saveVpn(cid, next).then(
      (answer: VpnAnswer): void => {
        if (answer.ok) { take(answer.view); return; }
        setView(before);
        setRefusal(answer.reason);
        onFailed(answer.reason, null, next);
      },
      (e: unknown): void => { setView(before); onFailed(null, describeFailure(e, VPN_COPY.failed), next); },
    ).finally((): void => setSaving(false));
  }, [cid, view, take, onFailed]);

  const reread: () => void = useCallback((): void => setReads((n: number): number => n + 1), []);
  return { view, receivedAtMs, refusal, saving, error, pathNote, update, reread };
}

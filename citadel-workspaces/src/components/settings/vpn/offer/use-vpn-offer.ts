/**
 * The account's offer of its connection, held as the agent last said it: read once the session is
 * known, saved through the agent, and followed from each VpnOfferNotification for that session. Nothing
 * is shown as saved before the agent says so: who may use the line is not guessed at.
 */
import { useCallback, useEffect, useState } from 'react';
import type { VpnOffer, VpnOfferRefusal, VpnOfferView } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { describeFailure } from '@/lib/failure-message';
import { offerNotificationFor, readOffer, saveOffer, type OfferAnswer } from '@/lib/vpn/offer-requests';
import { OFFER_COPY } from '@/lib/vpn/offer-copy';

export interface OfferHeld {
  view: VpnOfferView | null;
  refusal: VpnOfferRefusal | null;
  /** Why the offer could not be read, in words. */
  error: string | null;
  saving: boolean;
  save: (next: VpnOffer) => void;
  reread: () => void;
}

export function useVpnOffer(cid: bigint, onLost: (message: string, retry: () => void) => void): OfferHeld {
  const [view, setView] = useState<VpnOfferView | null>(null);
  const [refusal, setRefusal] = useState<VpnOfferRefusal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [reads, setReads] = useState<number>(0);
  const reread: () => void = useCallback((): void => setReads((n: number): number => n + 1), []);

  const take: (answer: OfferAnswer) => void = useCallback((answer: OfferAnswer): void => {
    if (answer.ok) setView(answer.view);
    setRefusal(answer.ok ? null : answer.reason);
  }, []);

  useEffect((): (() => void) => {
    let live: boolean = true;
    setError(null);
    readOffer(cid).then(
      (answer: OfferAnswer): void => { if (live) take(answer); },
      (e: unknown): void => { if (live) setError(describeFailure(e, OFFER_COPY.readFailed)); },
    );
    const onMessage = (message: Record<string, unknown>): void => {
      const next: VpnOfferView | null = offerNotificationFor(message, cid);
      if (next !== null) setView(next);
    };
    eventEmitter.on('websocket-message', onMessage);
    return (): void => { live = false; eventEmitter.off('websocket-message', onMessage); };
  }, [cid, reads, take]);

  const save: (next: VpnOffer) => void = useCallback((next: VpnOffer): void => {
    setSaving(true);
    saveOffer(cid, next).then(take, (e: unknown): void => {
      // No answer says neither saved nor not: the agent is asked what it holds.
      reread();
      onLost(describeFailure(e, OFFER_COPY.notSaved), (): void => save(next));
    }).finally((): void => setSaving(false));
  }, [cid, take, reread, onLost]);

  return { view, refusal, error, saving, save, reread };
}

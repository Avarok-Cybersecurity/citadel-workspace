/**
 * The card of the link being written: asked for once typing settles, shown above the message box,
 * and taken off with its x. Sending never waits for it -- what is on screen at Send is what goes.
 */
import { useCallback, useEffect, useState } from 'react';
import { addressToPreview, type LinkCard } from '@/lib/chat/link-card/link-card';
import type { LinkPreviewPort } from '@/lib/chat/link-card/link-preview-port';

/** How long an address must stand unchanged before its site is asked: half an address is another site's. */
export const SETTLE_MS: number = 700;

export interface LinkCardDraft {
  readonly card: LinkCard | null;
  /** Takes the card off this message; the link stays, and gets no card until it has gone. */
  readonly dismiss: () => void;
}

interface Found {
  readonly address: string;
  readonly card: LinkCard | null;
}

/** `text` is what is being written, or null while nothing written could carry a card (an edit). */
export function useLinkCard(text: string | null, previews: LinkPreviewPort | null): LinkCardDraft {
  const address: string | null = text === null || previews === null ? null : addressToPreview(text);
  const [found, setFound] = useState<Found | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect((): (() => void) | undefined => {
    // A card taken off belongs to this writing of the link: sent or deleted, the next is asked for afresh.
    if (address === null) { setFound(null); setDismissed(null); return undefined; }
    if (previews === null) return undefined;
    let current: boolean = true;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
      void previews.preview(address).then((card: LinkCard | null): void => { if (current) setFound({ address, card }); });
    }, SETTLE_MS);
    return (): void => { current = false; clearTimeout(timer); };
  }, [address, previews]);

  const dismiss: () => void = useCallback((): void => setDismissed(address), [address]);
  const card: LinkCard | null = found !== null && found.address === address && dismissed !== address ? found.card : null;
  return { card, dismiss };
}

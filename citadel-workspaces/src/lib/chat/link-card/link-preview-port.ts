/** Where the composer gets a link's card from; a transport without one sends no cards. */
import type { LinkCard } from './link-card';

export interface LinkPreviewPort {
  /**
   * The card of `address` (a `previewAddress`). Null whenever there is none to show, whatever the
   * reason: a card is a nicety, so nothing about it is ever reported as a failure.
   */
  preview(address: string): Promise<LinkCard | null>;
}

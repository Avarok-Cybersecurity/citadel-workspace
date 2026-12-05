/**
 * The document's context menu, offered to the ribbon: the page view's menu (DocumentMenu) offers
 * how to open it at the caret, and the phone ribbon's More shows a button that does, so a phone
 * reaches the menu's commands (the table's rows and columns, the picture's, Paste as plain text)
 * without a long press. One menu, opened two ways: the commands are defined once (menu-items.ts).
 */
import { createContext, useContext, useEffect, type Context } from 'react';

/** Opens the document's context menu at the caret. */
export type OpenDocumentActions = () => void;
/** Offers the opener, or withdraws it with null. */
export type OfferDocumentActions = (open: OpenDocumentActions | null) => void;

export const DocumentActionsContext: Context<OfferDocumentActions | null> = createContext<OfferDocumentActions | null>(null);

/** Offers `open` while the caller is mounted; outside a ribbon there is no one to offer it to. */
export function useOfferDocumentActions(open: OpenDocumentActions): void {
  const offer: OfferDocumentActions | null = useContext(DocumentActionsContext);
  useEffect((): (() => void) | undefined => {
    if (offer === null) return undefined;
    offer(open);
    return (): void => offer(null);
  }, [offer, open]);
}

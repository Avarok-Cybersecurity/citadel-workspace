/** The cards among what stands on a desktop's ground. Pure. */
import { pathElsewhere, MAX_CARDS, type DeskCard } from '@/lib/desktop/desk-cards';
import { widgetAppFor, type CreatableFile } from '@/lib/desktop/create-file';
import type { IconsAsked } from '@/lib/desktop/desk-actions';
import type { GroundItem } from './ground-model';

const OWN: string = 'file:';

/** `icons` with each card in place of its icon. A card whose file is not in the list stands all the same: the list may not be read yet, and one that is gone says so itself. */
export function withCards(icons: readonly GroundItem[], cards: readonly DeskCard[], home: string | null): GroundItem[] {
  if (cards.length === 0) return [...icons];
  const shown: ReadonlyMap<string, DeskCard> = new Map(cards.map((c: DeskCard): [string, DeskCard] => [c.key, c]));
  const there: ReadonlySet<string> = new Set(icons.map((i: GroundItem): string => i.key));
  return [
    ...icons.map((i: GroundItem): GroundItem => ({ ...i, card: shown.get(i.key) ?? null })),
    ...cards.filter((c: DeskCard): boolean => !there.has(c.key)).map((card: DeskCard): GroundItem => {
      const elsewhere: string | null = pathElsewhere(card.key);
      const name: string = elsewhere === null ? card.key.slice(OWN.length) : elsewhere.slice(elsewhere.lastIndexOf('/') + 1);
      return { key: card.key, kind: 'file', name, entry: null, file: { name, kind: 'file', path: elsewhere ?? `${home ?? ''}/${name}` }, card };
    }),
  ];
}

/** What the menu says of a card: this file is one, or can be one in the app that makes such files; null for any other thing. */
export function cardRowFor(item: GroundItem, creatable: readonly CreatableFile[], standing: number): IconsAsked['card'] {
  if (item.card !== null) return { on: true };
  const appId: string | null = item.kind === 'file' ? widgetAppFor(item.name, creatable) : null;
  return appId === null ? null : { on: false, appId, off: standing >= MAX_CARDS ? `This desktop has ${MAX_CARDS} widgets already` : null };
}

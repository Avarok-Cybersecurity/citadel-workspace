/**
 * How much of the bottom of the viewport the floating notices cover, so a page can keep its own
 * bottom content (the first screen's legal links) clear of them. The agent notices float over the
 * page (`fixed bottom-4`); at 1280 px the local-network explainer sat on the first screen's footer.
 *
 * Each notice reports the height it covers from the viewport's bottom edge while shown, under its
 * own name; the inset is the largest, since they share one place and do not stack. Pure state:
 * the measuring is in hooks/use-bottom-notice-inset.ts.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface BottomNoticeInset {
  readonly px: ValueStore<number>;
  report(name: string, coveredPx: number): void;
  clear(name: string): void;
}

export function createBottomNoticeInset(): BottomNoticeInset {
  const covered: Map<string, number> = new Map<string, number>();
  const px: ValueStore<number> = createValueStore<number>('bottom-notice-inset', 0);
  const update = (): void => px.set(Math.max(0, ...covered.values()));
  return {
    px,
    report: (name: string, coveredPx: number): void => {
      if (!Number.isFinite(coveredPx) || coveredPx < 0) throw new Error(`a notice covers a positive height, not ${coveredPx}`);
      covered.set(name, Math.ceil(coveredPx));
      update();
    },
    clear: (name: string): void => { covered.delete(name); update(); },
  };
}

/** The page's one. */
export const bottomNoticeInset: BottomNoticeInset = createBottomNoticeInset();

/**
 * Home's catch-up strip, above the workspace's page: one button per thing waiting (catch-up.ts),
 * each opening the place it names. Nothing waiting draws nothing, so the page starts where it
 * always did. The buttons wrap; on a touch screen each is a full 44px target.
 */
import type { CatchUpItem, CatchUpTarget } from '@/lib/home/catch-up';

interface CatchUpStripProps {
  readonly items: readonly CatchUpItem[];
  readonly onOpen: (target: CatchUpTarget) => void;
}

export function CatchUpStrip({ items, onOpen }: CatchUpStripProps): JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label="Catch up" data-testid="home-catch-up" className="flex min-w-0 flex-wrap gap-[8px] rounded-xl border border-border bg-card p-[8px]">
      {items.map((item: CatchUpItem) => (
        <button
          key={item.key} type="button" onClick={(): void => onOpen(item.target)} data-testid="home-catch-up-item" data-kind={item.target.kind}
          className="inline-flex min-h-[36px] min-w-0 max-w-full items-center gap-[6px] rounded-lg bg-foreground/10 px-[12px] text-left text-sm text-foreground transition-colors duration-150 hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-[44px] coarse:min-h-[44px]"
        >
          <b className="shrink-0 font-semibold tabular-nums">{item.lead}</b>{' '}
          <span className="min-w-0 truncate">{item.rest}</span>
        </button>
      ))}
    </div>
  );
}

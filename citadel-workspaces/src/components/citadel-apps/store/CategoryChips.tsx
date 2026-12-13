/**
 * The registry's ten categories as a row of toggle chips: one chosen at a time, chosen again to
 * clear it. Wraps on a phone rather than scrolling out of sight.
 */
import type { AppCategory } from 'citadel-workspace-client-ts';
import { cn } from '@/lib/utils';
import { CATEGORY_LABEL, STORE_CATEGORIES } from '@/lib/citadel-apps/store/catalogue-view';

interface CategoryChipsProps {
  chosen: AppCategory | null;
  onChoose: (category: AppCategory | null) => void;
}

export function CategoryChips({ chosen, onChoose }: CategoryChipsProps): JSX.Element {
  return (
    <div role="group" aria-label="Categories" className="flex flex-wrap gap-[8px]" data-testid="store-categories">
      {STORE_CATEGORIES.map((c: AppCategory) => (
        <button
          key={c}
          type="button"
          aria-pressed={chosen === c}
          onClick={(): void => onChoose(chosen === c ? null : c)}
          data-testid="store-category"
          data-category={c}
          className={cn(
            'min-h-[44px] rounded-full border px-[14px] text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            chosen === c ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted/60',
          )}
        >
          {CATEGORY_LABEL[c]}
        </button>
      ))}
    </div>
  );
}

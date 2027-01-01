/**
 * The registry's ten categories as a row of toggle chips: one chosen at a time, chosen again to
 * clear it. Wraps on a phone rather than scrolling out of sight. "Desktop themes" stands last: a
 * category of the store that is not one of the registry's, because a theme is not an app.
 */
import type { AppCategory } from 'citadel-workspace-client-ts';
import { cn } from '@/lib/utils';
import { CATEGORY_LABEL, STORE_CATEGORIES } from '@/lib/citadel-apps/store/catalogue-view';

interface CategoryChipsProps {
  chosen: AppCategory | null;
  onChoose: (category: AppCategory | null) => void;
  themes: boolean;
  onThemes: (themes: boolean) => void;
}

const CHIP: string = 'min-h-[44px] rounded-full border px-[14px] text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ON: string = 'border-primary bg-primary text-primary-foreground';
const OFF: string = 'border-border bg-card text-foreground hover:bg-muted/60';

export function CategoryChips({ chosen, onChoose, themes, onThemes }: CategoryChipsProps): JSX.Element {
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
          className={cn(CHIP, chosen === c ? ON : OFF)}
        >
          {CATEGORY_LABEL[c]}
        </button>
      ))}
      <button type="button" aria-pressed={themes} onClick={(): void => onThemes(!themes)} data-testid="store-desktop-themes" className={cn(CHIP, themes ? ON : OFF)}>Desktop themes</button>
    </div>
  );
}

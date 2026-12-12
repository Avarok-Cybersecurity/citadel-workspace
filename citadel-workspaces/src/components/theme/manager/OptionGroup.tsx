import { useId, type ReactNode } from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { cn } from '@/lib/utils';

export interface LookOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  swatch?: ReactNode;
}

interface OptionGroupProps<T extends string> {
  legend: string;
  description?: string;
  options: readonly LookOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Narrow cards (a palette grid) or wide ones (three or four choices in a row). */
  dense?: boolean;
  testId: string;
}

/**
 * One question, a set of cards, exactly one chosen: a radio group, so arrow keys move the choice,
 * Tab leaves the group, and a screen reader says "3 of 4". Cards are at least 44px tall in px, since
 * the 14px root shrinks rem sizes.
 */
export function OptionGroup<T extends string>({ legend, description, options, value, onChange, disabled = false, dense = false, testId }: OptionGroupProps<T>): JSX.Element {
  const legendId: string = useId();
  const descriptionId: string = useId();
  return (
    <div className="space-y-2" data-testid={testId}>
      <div>
        <p id={legendId} className="text-sm font-medium text-foreground">{legend}</p>
        {description !== undefined && <p id={descriptionId} className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <RadioGroupPrimitive.Root
        aria-labelledby={legendId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        value={value}
        onValueChange={(next: string): void => onChange(next as T)}
        disabled={disabled}
        className={cn('grid gap-2', dense ? 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]' : 'grid-cols-[repeat(auto-fit,minmax(140px,1fr))]')}
      >
        {options.map((option: LookOption<T>): JSX.Element => (
          <RadioGroupPrimitive.Item
            key={option.value}
            value={option.value}
            data-testid={`${testId}-${option.value}`}
            className={cn(
              'flex min-h-[44px] min-w-0 items-start gap-[10px] rounded-lg border px-[12px] py-[8px] text-left text-sm transition-colors',
              'border-border hover:bg-surface data-[state=checked]:border-primary-accent data-[state=checked]:shadow-[inset_0_0_0_1px_hsl(var(--primary-accent))]',
              // A tint, so it wears the page's foreground, not the solid fill's (selected-states test).
              'data-[state=checked]:bg-primary/15 text-foreground',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              'disabled:cursor-not-allowed disabled:opacity-60',
            )}
          >
            {option.swatch}
            <span className="min-w-0 flex-1">
              <span className="block font-medium [overflow-wrap:anywhere]">{option.label}</span>
              {option.hint !== undefined && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{option.hint}</span>}
            </span>
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroupPrimitive.Root>
    </div>
  );
}

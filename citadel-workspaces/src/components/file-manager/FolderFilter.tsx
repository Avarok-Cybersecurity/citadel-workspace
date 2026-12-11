/** The field that narrows the open folder to names holding what is typed, with its own way to clear it. */
import { forwardRef, type ForwardedRef, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface FolderFilterProps {
  text: string;
  onChange: (text: string) => void;
  className?: string;
}

export const FolderFilter: ForwardRefExoticComponent<FolderFilterProps & RefAttributes<HTMLInputElement>> = forwardRef<HTMLInputElement, FolderFilterProps>(
  function FolderFilter({ text, onChange, className }: FolderFilterProps, ref: ForwardedRef<HTMLInputElement>): JSX.Element {
    return (
      <div className={cn('relative', className)}>
        <Search className="pointer-events-none absolute left-[10px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          ref={ref} type="search" value={text} onChange={(e) => onChange(e.target.value)}
          placeholder="Filter this folder" aria-label="Filter this folder"
          className="h-[32px] w-full bg-background pl-[30px] pr-[30px] text-sm"
        />
        {text && (
          <button type="button" aria-label="Clear filter" onClick={() => onChange('')}
            className="absolute right-[4px] top-1/2 grid h-[24px] w-[24px] -translate-y-1/2 place-items-center rounded coarse:right-0 coarse:h-[44px] coarse:w-[44px] text-muted-foreground hover:text-foreground">
            <X className="h-[13px] w-[13px]" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  },
);

/** The orders a folder can be in. Choosing the one in force turns it round. */
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { SortDirection, SortField } from './vfs-content-helpers';

export const SORT_LABELS: Readonly<Record<SortField, string>> = { name: 'Name', date: 'Modified' };

interface SortItemsProps {
  sortField: SortField;
  sortDirection: SortDirection;
  onSortChange: (field: SortField, direction: SortDirection) => void;
  /** What a row says for an order: its name alone under a "Sort" button, a whole phrase in a longer menu. */
  words: (name: string) => string;
}

export function SortItems({ sortField, sortDirection, onSortChange, words }: SortItemsProps): JSX.Element {
  return (
    <>
      {(Object.keys(SORT_LABELS) as SortField[]).map((field: SortField) => (
        <DropdownMenuItem
          key={field} onSelect={() => onSortChange(field, field === sortField && sortDirection === 'asc' ? 'desc' : 'asc')}
          className={cn('cursor-pointer', field === sortField && 'text-primary-accent')}
        >
          {words(SORT_LABELS[field])}
          {field === sortField && (
            <span className="ml-auto pl-[12px] text-xs">
              <span aria-hidden="true">{sortDirection === 'asc' ? '↑' : '↓'}</span>
              <span className="sr-only">{sortDirection === 'asc' ? ', ascending' : ', descending'}</span>
            </span>
          )}
        </DropdownMenuItem>
      ))}
    </>
  );
}

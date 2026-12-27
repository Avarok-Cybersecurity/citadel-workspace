/**
 * The search itself: one field and the list under it. The field keeps the focus; the arrow keys move
 * the choice through the list (a combobox over a listbox), Enter opens it, and so does a click or a
 * tap. On a phone it is the whole screen, sized to what the keyboard leaves (--app-height), with
 * rows a thumb can hit.
 */
import { useId, useMemo, useState } from 'react';
import { ArrowRight, FileText, Folder, Search as SearchIcon, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { isEnterCommit } from '@/lib/keyboard-commit';
import type { Found, FoundGroup } from '@/lib/search/find-everything';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';

interface SearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  find: (query: string) => FoundGroup[];
  onPick: (found: Found) => void;
}

const ICONS: Record<Exclude<Found['kind'], 'person'>, LucideIcon> = { space: Folder, file: FileText, action: ArrowRight };
const PANEL: string = 'flex flex-col gap-0 overflow-hidden p-0 max-w-xl translate-y-0 top-[calc(var(--app-top,0px)+12vh)] max-h-[min(560px,calc(var(--app-height,100dvh)-16vh))] '
  + 'max-md:top-[var(--app-top,0px)] max-md:h-[var(--app-height,100dvh)] max-md:max-h-none max-md:w-full max-md:max-w-none max-md:rounded-none max-md:border-0 max-md:pb-[env(safe-area-inset-bottom)]';

export function SearchDialog({ open, onOpenChange, find, onPick }: SearchDialogProps): JSX.Element {
  const [query, setQuery] = useState<string>('');
  const [at, setAt] = useState<number>(0);
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const id: string = useId();
  const groups: FoundGroup[] = useMemo((): FoundGroup[] => (open ? find(query) : []), [open, find, query]);
  const rows: Found[] = useMemo((): Found[] => groups.flatMap((group: FoundGroup): Found[] => group.rows), [groups]);
  const chosen: number = Math.min(at, Math.max(0, rows.length - 1));
  const optionId = (index: number): string => `${id}-option-${index}`;

  const change = (next: boolean): void => {
    if (!next) { setQuery(''); setAt(0); }
    onOpenChange(next);
  };
  const choose = (found: Found): void => { change(false); onPick(found); };
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length > 0) setAt((chosen + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (isEnterCommit(event) && rows[chosen] !== undefined) {
      event.preventDefault();
      choose(rows[chosen]);
    }
  };

  let index: number = -1;
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className={PANEL} data-testid="search-dialog" data-fills-phone="">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Type to find a space, a person, a file on this device or something to do.</DialogDescription>
        <div className="flex min-h-[56px] shrink-0 items-center gap-3 border-b border-border pl-4 pr-14">
          <SearchIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            {...optOut}
            // 16px, so iOS does not zoom the page when the field takes focus.
            className="h-[44px] min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-muted-foreground"
            role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={rows.length > 0 ? optionId(chosen) : undefined}
            aria-label="Search spaces, people, files and actions" placeholder="Search spaces, people, files and actions"
            autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            value={query} onChange={(event): void => { setQuery(event.target.value); setAt(0); }} onKeyDown={onKeyDown} data-testid="search-input"
          />
        </div>
        <div id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {groups.map((group: FoundGroup): JSX.Element => (
            <div key={group.heading} role="group" aria-label={group.heading}>
              <div className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-foreground" aria-hidden="true">{group.heading}</div>
              {group.rows.map((found: Found): JSX.Element => {
                index += 1;
                const mine: number = index;
                const Icon: LucideIcon | null = found.kind === 'person' ? null : ICONS[found.kind];
                return (
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the field holds the focus and its keys act on the chosen option
                  <div
                    key={`${found.kind}:${found.title}:${found.context}`} id={optionId(mine)} role="option" tabIndex={-1} aria-selected={mine === chosen}
                    className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md px-3 py-1 max-md:min-h-[52px] ${mine === chosen ? 'bg-primary/20 text-foreground' : 'text-foreground hover:bg-foreground/10'}`}
                    onClick={(): void => choose(found)} onMouseMove={(): void => setAt(mine)} data-testid={`search-result-${found.kind}`}
                  >
                    {found.kind === 'person'
                      ? <MemberAvatar username={found.username} name={found.title} className="h-6 w-6 shrink-0 text-xs" />
                      : Icon !== null && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                    <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-baseline md:gap-3">
                      <span className="min-w-0 truncate">{found.title}</span>
                      {found.context !== '' && <span className="min-w-0 truncate text-xs text-muted-foreground md:ml-auto">{found.context}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
          {rows.length === 0 && <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches “{query.trim()}”.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The guide's two pages that are more than a choice: picking a calendar file from the device, and
 * picking which calendars to show, each with its colour.
 */
import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { FileUp } from '../calendar-icons';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { cn } from '@/lib/utils';
import type { CalendarSource } from '@/lib/calendar/sources/calendar-sources';
import type { OpenedFile } from '@/lib/citadel-apps/runtime/opened-files';
import { TINT_DOT } from '../tints';

export function FilePage({ onFile }: { onFile: (file: OpenedFile) => void }): JSX.Element {
  const id: string = useId();
  const [unread, setUnread] = useState<File | null>(null);
  const read = (file: File | undefined): void => {
    if (file === undefined) return;
    setUnread(null);
    file.arrayBuffer().then((buffer: ArrayBuffer): void => onFile({ name: file.name, mime: file.type === '' ? 'text/calendar' : file.type, bytes: new Uint8Array(buffer) }), (e: unknown): void => {
      console.error('[calendar] the chosen file could not be read', e);
      setUnread(file);
    });
  };
  return (
    <div className="flex flex-col gap-[12px]">
      <label htmlFor={id} className="flex min-h-[96px] max-w-md cursor-pointer flex-col items-center justify-center gap-[8px] rounded-xl border-2 border-dashed border-primary/60 bg-primary/5 px-[16px] py-[14px] text-center text-base font-medium text-foreground transition-colors hover:bg-primary/10 focus-within:ring-2 focus-within:ring-ring">
        <FileUp className="h-[28px] w-[28px] text-primary" aria-hidden="true" />
        <span>Choose a calendar file</span>
        <span className="text-sm font-normal text-muted-foreground">It ends in .ics</span>
        <input id={id} type="file" accept=".ics,text/calendar" className="sr-only" data-testid="calendar-guide-file" onChange={(e: React.ChangeEvent<HTMLInputElement>): void => read(e.target.files?.[0])} />
      </label>
      {unread !== null && <RecoveryNotice recovery={recovery('calendar.guide-unfinished', { retry: async (): Promise<void> => read(unread) })} message={`${unread.name} could not be read.`} />}
    </div>
  );
}

export function SourcesPage({ sources, onShow }: { sources: readonly CalendarSource[]; onShow: (on: string[]) => void }): JSX.Element {
  const [on, setOn] = useState<readonly string[]>(sources.map((s: CalendarSource) => s.id));
  const toggle = (id: string): void => setOn(on.includes(id) ? on.filter((x: string) => x !== id) : [...on, id]);
  return (
    <div className="flex flex-col gap-[12px]">
      <ul className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
        {sources.map((s: CalendarSource) => (
          <li key={s.id}>
            <button type="button" aria-pressed={on.includes(s.id)} onClick={(): void => toggle(s.id)} data-testid={`calendar-guide-source-${s.id}`}
              className={cn('flex min-h-[52px] w-full items-center gap-[12px] rounded-xl border-2 px-[14px] text-left text-base shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on.includes(s.id) ? 'border-primary bg-primary/10' : 'border-control-border bg-background hover:border-primary')}>
              <span className={cn('flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md', TINT_DOT[s.tint])} aria-hidden="true">
                {on.includes(s.id) && <Check className="h-[16px] w-[16px] text-background" />}
              </span>
              <span className="min-w-0 truncate">{s.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" className="h-[48px] min-w-[120px] self-start rounded-xl px-[20px] text-base" disabled={on.length === 0} onClick={(): void => onShow([...on])} data-testid="calendar-guide-next">Show these</Button>
    </div>
  );
}

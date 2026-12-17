/**
 * "Messaging" and "Video/Audio media": each traffic class picks its own path, so each has a tab.
 * A tablist with roving focus: Left and Right (and Home, End) move between the two.
 */
import { useRef, type KeyboardEvent, type MutableRefObject } from 'react';
import { MessageSquare, Video, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CLASS_COPY } from '@/lib/network-path/copy';
import { TRAFFIC_CLASSES, type TrafficClass } from '@/lib/network-path/model';

const ICON: Readonly<Record<TrafficClass, LucideIcon>> = { messaging: MessageSquare, media: Video };

export const tabId = (cls: TrafficClass): string => `np-tab-${cls}`;
export const PANEL_ID: string = 'np-tabpanel';

export function ClassTabs({ cls, onChange }: { cls: TrafficClass; onChange: (cls: TrafficClass) => void }): JSX.Element {
  const refs: MutableRefObject<{ [K in TrafficClass]: HTMLButtonElement | null }> = useRef<{ [K in TrafficClass]: HTMLButtonElement | null }>({ messaging: null, media: null });
  const move = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const i: number = TRAFFIC_CLASSES.indexOf(cls);
    const n: number = TRAFFIC_CLASSES.length;
    const next: Readonly<Record<string, number>> = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 };
    if (next[event.key] === undefined) return;
    event.preventDefault();
    const to: TrafficClass = TRAFFIC_CLASSES[next[event.key]];
    onChange(to);
    refs.current[to]?.focus();
  };
  return (
    <div role="tablist" aria-label="Traffic class" className="grid grid-cols-2 border-b border-border">
      {TRAFFIC_CLASSES.map((c: TrafficClass) => {
        const Icon: LucideIcon = ICON[c];
        const selected: boolean = c === cls;
        return (
          <button key={c} ref={(el: HTMLButtonElement | null): void => { refs.current[c] = el; }} type="button" role="tab" id={tabId(c)}
            aria-selected={selected} aria-controls={PANEL_ID} tabIndex={selected ? 0 : -1} onClick={(): void => onChange(c)} onKeyDown={move} data-testid={`np-tab-${c}`}
            className={cn('-mb-px flex min-h-[38px] items-center justify-center gap-[6px] border-b-2 text-[13px] font-medium max-md:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selected ? 'border-primary-accent text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            <Icon className="h-[14px] w-[14px]" aria-hidden="true" />{CLASS_COPY[c].label}
          </button>
        );
      })}
    </div>
  );
}

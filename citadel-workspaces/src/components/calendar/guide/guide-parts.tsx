/**
 * The guide's building blocks: a page's one question, the big choices it is answered with, a field
 * with its Next button, and the people picker. Every target is at least 44px, set in px (the root
 * font is 14px, so h-11 is not 44px here), and every choice says what it does in plain words.
 */
import { useId, useState, type ComponentType, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { cn } from '@/lib/utils';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';

export interface ChoiceItem {
  readonly value: string;
  readonly label: string;
  /** A second line in smaller type: "9:00 in the morning". */
  readonly hint: string | null;
  readonly icon: ComponentType<{ className?: string }> | null;
}

export function Question({ children }: { children: ReactNode }): JSX.Element {
  return <h3 className="text-lg font-semibold tracking-tight text-foreground" data-testid="calendar-guide-question" tabIndex={-1}>{children}</h3>;
}

/** One decision: a tall button per choice, two to a row where there is room. */
export function Choices({ items, chosen, onChoose }: { items: readonly ChoiceItem[]; chosen: string | null; onChoose: (value: string) => void }): JSX.Element {
  return (
    <ul className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
      {items.map((item: ChoiceItem) => {
        const Icon: ComponentType<{ className?: string }> | null = item.icon;
        return (
          <li key={item.value}>
            <button
              type="button"
              // Focused first: Safari does not focus a button it is clicked on, and what a choice opens
              // (the custom length's dialog) gives focus back to whatever had it.
              onClick={(e: React.MouseEvent<HTMLButtonElement>): void => { e.currentTarget.focus(); onChoose(item.value); }}
              aria-pressed={chosen === item.value}
              data-testid={`calendar-guide-choice-${item.value}`}
              className={cn(
                'flex min-h-[56px] w-full items-center gap-[12px] rounded-xl border-2 bg-background px-[14px] py-[10px] text-left shadow-sm',
                'transition-[border-color,background-color,transform] duration-150 motion-safe:hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                chosen === item.value ? 'border-primary bg-primary/10' : 'border-control-border',
              )}
            >
              {Icon !== null && <Icon className="h-[22px] w-[22px] shrink-0 text-primary" aria-hidden="true" />}
              <span className="flex min-w-0 flex-col">
                <span className="text-base font-medium text-foreground">{item.label}</span>
                {item.hint !== null && <span className="text-sm text-muted-foreground">{item.hint}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A typed answer: the field, and Next once it holds something. */
export function FieldPage({ label, type, initial, placeholder, onNext }: { label: string; type: 'text' | 'date' | 'time'; initial: string; placeholder: string | null; onNext: (value: string) => void }): JSX.Element {
  const id: string = useId();
  const [value, setValue] = useState<string>(initial);
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const ready: boolean = value.trim() !== '';
  return (
    <form className="flex flex-col gap-[12px]" onSubmit={(e: React.FormEvent): void => { e.preventDefault(); if (ready) onNext(value.trim()); }}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <input
        {...optOut}
        id={id}
        type={type}
        value={value}
        placeholder={placeholder ?? undefined}
        onChange={(e: React.ChangeEvent<HTMLInputElement>): void => setValue(e.target.value)}
        data-testid="calendar-guide-field"
        className="h-[52px] w-full max-w-md rounded-xl border-2 border-control-border bg-background px-[14px] text-base text-foreground shadow-sm focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button type="submit" className="h-[48px] min-w-[120px] self-start rounded-xl px-[20px] text-base" disabled={!ready} data-testid="calendar-guide-next">Next</Button>
    </form>
  );
}

/** Several people at once: one big row each, then Next. */
export function PeoplePage({ people, initial, onNext }: { people: readonly string[]; initial: readonly string[]; onNext: (chosen: string[]) => void }): JSX.Element {
  const [chosen, setChosen] = useState<readonly string[]>(initial);
  if (people.length === 0) return <p className="text-base text-muted-foreground" data-testid="calendar-guide-nobody">There is nobody else here yet. Invite someone to this page first.</p>;
  const toggle = (name: string): void => setChosen(chosen.includes(name) ? chosen.filter((n: string) => n !== name) : [...chosen, name]);
  return (
    <div className="flex flex-col gap-[12px]">
      <ul className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
        {people.map((name: string) => (
          <li key={name}>
            <button type="button" aria-pressed={chosen.includes(name)} onClick={(): void => toggle(name)} data-testid={`calendar-guide-person-${name}`}
              className={cn('flex min-h-[52px] w-full items-center gap-[12px] rounded-xl border-2 px-[14px] text-left text-base shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                chosen.includes(name) ? 'border-primary bg-primary/10' : 'border-control-border bg-background hover:border-primary')}>
              <span className={cn('flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md border-2', chosen.includes(name) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground')} aria-hidden="true">
                {chosen.includes(name) && <Check className="h-[16px] w-[16px]" />}
              </span>
              <span className="min-w-0 truncate">{name}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" className="h-[48px] min-w-[120px] self-start rounded-xl px-[20px] text-base" disabled={chosen.length === 0} onClick={(): void => onNext([...chosen])} data-testid="calendar-guide-next">Next</Button>
    </div>
  );
}

/** The last page: what will happen, and the one button that does it. */
export function ConfirmPage({ summary, action, onConfirm }: { summary: string; action: string; onConfirm: () => Promise<string | null> }): JSX.Element {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'working' } | { kind: 'failed'; why: string }>({ kind: 'idle' });
  const go = (): void => {
    setState({ kind: 'working' });
    onConfirm().then((why: string | null): void => { if (why !== null) setState({ kind: 'failed', why }); }, (e: unknown): void => {
      console.error('[calendar] the guide could not finish', e);
      setState({ kind: 'failed', why: 'Something went wrong. Please try again.' });
    });
  };
  return (
    <div className="flex flex-col gap-[14px]">
      <p className="rounded-xl bg-muted/60 px-[14px] py-[12px] text-base text-foreground" data-testid="calendar-guide-summary">{summary}</p>
      {state.kind === 'failed' && <RecoveryNotice recovery={recovery('calendar.guide-unfinished', { retry: async (): Promise<void> => go() })} message={state.why} />}
      <Button type="button" className="h-[52px] min-w-[160px] self-start rounded-xl px-[24px] text-base" disabled={state.kind === 'working'} onClick={go} data-testid="calendar-guide-confirm">
        {state.kind === 'working' ? 'Saving…' : action}
      </Button>
    </div>
  );
}

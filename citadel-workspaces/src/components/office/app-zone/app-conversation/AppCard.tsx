/**
 * One step before there is a conversation: signing the app in, or why it cannot start. The words
 * are the app's, as plain text; the line under a field is the page's, since an app asks for text here.
 */
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCopyToClipboard, type CopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { visibleLine, visibleText } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationCard } from '@/lib/citadel-apps/sdk/generated/ConversationCard';
import type { ConversationCopy } from '@/lib/citadel-apps/sdk/generated/ConversationCopy';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';

const TALL: string = 'h-auto min-h-[44px] max-w-full whitespace-normal';

function TakeElsewhere({ copy }: { copy: ConversationCopy }): JSX.Element {
  const clipboard: CopyToClipboard = useCopyToClipboard();
  const text: string = visibleText(copy.text);
  const box: RefObject<HTMLParagraphElement> = useRef<HTMLParagraphElement>(null);
  /** Where the browser refuses, the text itself is what is left to select and copy. */
  const take = async (): Promise<void> => {
    if (!(await clipboard.copy(text))) box.current?.focus();
  };
  const Mark: typeof Copy = clipboard.copied ? Check : Copy;
  return (
    <div className="flex flex-col gap-[8px] rounded-md border border-border bg-surface p-[12px]">
      {/* Shown as text, whole, so the address can be read before it is opened anywhere. */}
      <p ref={box} className="max-h-[120px] overflow-y-auto font-mono text-xs text-foreground [overflow-wrap:anywhere]" tabIndex={0} role="region" aria-label={visibleLine(copy.label)} data-testid="app-card-copy-text">{text}</p>
      <Button type="button" variant="outline" className={`${TALL} gap-[8px] self-start`} onClick={(): void => { void take(); }}>
        <Mark className="h-[16px] w-[16px]" aria-hidden="true" />{clipboard.copied ? 'Copied' : visibleLine(copy.label)}
      </Button>
    </div>
  );
}

/** Why the card's last step did not work, in the app's words; announced. Every skin draws this one. */
export function CardError({ error, className }: { error: string | null; className: string }): JSX.Element {
  return <p role="alert" className={className} data-testid="app-card-error">{error !== null && visibleLine(error)}</p>;
}

export function AppCard({ card, act }: { card: ConversationCard; act: (id: string, text: string | null) => void }): JSX.Element {
  const [typed, setTyped] = useState<string>('');
  const fieldId: string = useId();
  const [first, ...others]: readonly DialogAction[] = card.actions;
  const text: string | null = card.field === null ? null : typed;
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (first !== undefined && !card.busy && (card.field === null || typed.trim() !== '')) act(first.id, text);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-[16px]">
      <form onSubmit={submit} className="mx-auto flex w-full max-w-[520px] flex-col gap-[16px] py-[24px]" data-testid="app-card" aria-busy={card.busy}>
        <h2 className="text-lg font-semibold text-foreground [overflow-wrap:anywhere]">{visibleLine(card.heading)}</h2>
        {card.lines.map((line: string, i: number): JSX.Element => <p key={i} className="text-sm text-foreground [overflow-wrap:anywhere]">{visibleLine(line)}</p>)}
        {card.copy !== null && <TakeElsewhere copy={card.copy} />}
        {card.words.length > 0 && (
          <ul className="flex list-none flex-wrap gap-[8px] p-0" data-testid="app-card-words" aria-label="Words to compare">
            {card.words.map((word: string, i: number): JSX.Element => <li key={i} className="rounded-md border border-border bg-surface px-[14px] py-[8px] text-xl font-semibold text-foreground">{visibleLine(word)}</li>)}
          </ul>
        )}
        {card.field !== null && (
          <div className="flex flex-col gap-[6px]">
            <label htmlFor={fieldId} className="text-sm font-medium text-foreground">{visibleLine(card.field.label)}</label>
            <Input id={fieldId} value={typed} maxLength={card.field.max_chars} onChange={(e): void => setTyped(e.target.value)} aria-describedby={`${fieldId}-hint`} autoComplete="off" autoCapitalize="none" spellCheck={false} className="min-h-[44px] border-control-border text-[16px]" data-testid="app-card-field" />
            <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">{visibleLine(card.field.hint)} An app never needs your password: do not type it here.</p>
          </div>
        )}
        <CardError error={card.error} className="text-sm text-destructive-emphasis empty:hidden" />
        <div className="flex flex-wrap gap-[8px]">
          {first !== undefined && <Button type="submit" className={TALL} disabled={card.busy || (card.field !== null && typed.trim() === '')}>{visibleLine(first.label)}</Button>}
          {others.map((a: DialogAction): JSX.Element => <Button key={a.id} type="button" variant="outline" className={TALL} disabled={card.busy} onClick={(): void => act(a.id, text)}>{visibleLine(a.label)}</Button>)}
        </div>
      </form>
    </div>
  );
}

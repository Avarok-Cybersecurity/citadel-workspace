/**
 * One step before there is a conversation, in the "landscape" skin, and a guide: steps with a
 * text to copy each, and what is waited for. The words are the app's, as plain text; the line
 * under a field is the page's, since an app asks for text here.
 */
import { Trace } from '@/components/loading/Trace';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useCopyToClipboard, type CopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { visibleLine, visibleText } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationCard } from '@/lib/citadel-apps/sdk/generated/ConversationCard';
import type { ConversationCopy } from '@/lib/citadel-apps/sdk/generated/ConversationCopy';
import type { ConversationGuide } from '@/lib/citadel-apps/sdk/generated/ConversationGuide';
import type { ConversationStatus } from '@/lib/citadel-apps/sdk/generated/ConversationStatus';
import type { ConversationStep } from '@/lib/citadel-apps/sdk/generated/ConversationStep';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import { CardError } from '../AppCard';
import { BotPicture, LookIcon } from './LookArt';

function CopyLine({ copy, lead = false }: { copy: ConversationCopy; lead?: boolean }): JSX.Element {
  const clipboard: CopyToClipboard = useCopyToClipboard();
  const text: string = visibleText(copy.text);
  const box: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  /** Where the browser refuses, the text itself is what is left to select and copy. */
  const take = async (): Promise<void> => {
    if (!(await clipboard.copy(text))) box.current?.focus();
  };
  return (
    <div className="al-copy al-inset">
      <code ref={box} tabIndex={0} role="region" aria-label={visibleLine(copy.label)} data-testid="app-card-copy-text">{text}</code>
      <button type="button" className={lead ? 'al-btn al-primary' : 'al-btn'} onClick={(): void => { void take(); }}><LookIcon name={clipboard.copied ? 'check' : 'copy'} /><span>{clipboard.copied ? 'Copied' : visibleLine(copy.label)}</span></button>
    </div>
  );
}

function Status({ status }: { status: ConversationStatus | null }): JSX.Element {
  /* Always mounted, so a change is read out. "Done" is the app's to say, never the page's guess. */
  return (
    <p role="status" className="al-status" data-kind={status?.kind} data-testid="app-look-status" hidden={status === null}>
      {status !== null && (status.kind === 'waiting' ? <Trace className="al-wait" label={null} /> : <LookIcon name={status.kind === 'done' ? 'check' : 'warn'} />)}
      {status !== null && <span>{visibleLine(status.text)}</span>}
    </p>
  );
}

/** Where a guide has a line to copy, copying the first is the thing to do (toCopy). */
const toCopy = (guide: ConversationGuide | null | undefined): boolean => guide != null && guide.steps.some((s: ConversationStep): boolean => s.copy !== null);

function Guide({ guide }: { guide: ConversationGuide }): JSX.Element {
  const lead: number = guide.steps.findIndex((s: ConversationStep): boolean => s.copy !== null);
  return (
    <>
      <Status status={guide.status} />
      {/* Steps that only explain stand side by side; one with a line to copy takes the width. */}
      <div className="al-steps" data-row={lead === -1 ? 'yes' : 'no'} data-testid="app-look-steps">
        {guide.steps.map((step: ConversationStep, i: number): JSX.Element => (
          <section key={i} className="al-glass al-step" data-testid="app-look-step" aria-label={visibleLine(step.heading)}>
            <h3>{visibleLine(step.heading)}</h3>
            {step.copy !== null && <CopyLine copy={step.copy} lead={i === lead} />}
            {step.lines.map((line: string, l: number): JSX.Element => <p key={l} className="al-sub">{visibleLine(line)}</p>)}
          </section>
        ))}
      </div>
    </>
  );
}

/** The page's own pictures of bots, on a card that comes before any section: decoration, and nobody's bots. */
const WELCOME: readonly string[] = ['welcome/one', 'welcome/two', 'welcome/three'];

export function LookCard({ card, act, welcome }: { card: ConversationCard; act: (id: string, text: string | null) => void; welcome: boolean }): JSX.Element {
  const quiet: boolean = toCopy(card.guide);
  const [typed, setTyped] = useState<string>('');
  const fieldId: string = useId();
  const [first, ...others]: readonly DialogAction[] = card.actions;
  const text: string | null = card.field === null ? null : typed;
  const blank: boolean = card.field !== null && typed.trim() === '';
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (first !== undefined && !card.busy && !blank) act(first.id, text);
  };
  return (
    <div className="al-center">
      <form onSubmit={submit} className="al-glass al-card" data-testid="app-card" aria-busy={card.busy}>
        {welcome && <div className="al-row" aria-hidden="true" data-testid="app-look-welcome">{WELCOME.map((key: string): JSX.Element => <BotPicture key={key} bot={{ key, claim: null }} size={56} />)}</div>}
        <h2>{visibleLine(card.heading)}</h2>
        {card.lines.map((line: string, i: number): JSX.Element => <p key={i} className={i === 0 ? 'lead' : 'al-sub'}>{visibleLine(line)}</p>)}
        {card.copy !== null && <CopyLine copy={card.copy} />}
        {card.words.length > 0 && (
          <ul className="al-words" data-testid="app-card-words" aria-label="Words to compare">
            {card.words.map((word: string, i: number): JSX.Element => <li key={i} className="al-inset">{visibleLine(word)}</li>)}
          </ul>
        )}
        {card.field !== null && (
          <div className="al-stack" style={{ gap: 6 }}>
            <label htmlFor={fieldId} style={{ fontWeight: 650, color: 'var(--al-ink)' }}>{visibleLine(card.field.label)}</label>
            <input id={fieldId} className="al-field" value={typed} maxLength={card.field.max_chars} onChange={(e): void => setTyped(e.target.value)} aria-describedby={`${fieldId}-hint`} autoComplete="off" autoCapitalize="none" spellCheck={false} style={{ fontFamily: 'var(--al-mono)', fontSize: 16 }} data-testid="app-card-field" {...WRITING_ASSISTANT_OPT_OUT} />
            <p id={`${fieldId}-hint`} className="al-sub">{visibleLine(card.field.hint)} An app never needs your password: do not type it here.</p>
          </div>
        )}
        <CardError error={card.error} className="al-error" />
        {card.actions.length > 0 && (
          <div className="al-row">
            {first !== undefined && <button type="submit" className={quiet ? 'al-btn' : 'al-btn al-primary'} disabled={card.busy || blank}>{visibleLine(first.label)}</button>}
            {others.map((a: DialogAction): JSX.Element => <button key={a.id} type="button" className="al-btn" disabled={card.busy} onClick={(): void => act(a.id, text)}>{visibleLine(a.label)}</button>)}
          </div>
        )}
      </form>
      {card.guide != null && <Guide guide={card.guide} />}
    </div>
  );
}

/**
 * One member's own answer for one install (owner decision OD4): serving and calling over P2P and
 * joining the app's channels, each allowed or revoked on its own, with what the server sees of
 * P2P traffic said under it; and the people this member will not be reached by through this app.
 * The words and the rules are consent-model.ts; this only draws them and reports the choice.
 * While a plane is unanswered the open planes are answered together, as an app asks where it runs
 * (MemberAnswerPrompt.tsx): one answer is recorded for all of them, so a single switch would
 * silently answer the others "no" and the app would never ask again.
 */
import { useLayoutEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { blockableUsername, namedTogether, PLANE_SHORT, PLANE_TITLE, type MemberAsk } from '@/lib/citadel-apps/consent-model';
import type { ConsentPlane } from '@/lib/citadel-apps/member-consent-types';

interface PeerConsentPanelProps {
  appName: string;
  asks: readonly MemberAsk[];
  blocked: readonly string[];
  busy: boolean;
  onSet: (plane: ConsentPlane, allowed: boolean) => void;
  /** Answer every unanswered plane at once (`answerOpen`). */
  onAnswerOpen: (allowed: boolean) => void;
  onBlock: (username: string, block: boolean) => void;
}

export function PeerConsentPanel({ appName, asks, blocked, busy, onSet, onAnswerOpen, onBlock }: PeerConsentPanelProps): JSX.Element {
  const [draft, setDraft] = useState<string>('');
  const name: string | null = blockableUsername(draft);
  const openAsks: readonly MemberAsk[] = asks.filter((a: MemberAsk) => a.allowed === null);
  const open: number = openAsks.length;
  // The rows explain each one first; the question under them names what its buttons cover.
  const covers: string = namedTogether(openAsks.map((a: MemberAsk) => PLANE_SHORT[a.plane]));
  const unanswered: boolean = open > 0;
  const hint: string = useId();
  const list: React.RefObject<HTMLUListElement> = useRef<HTMLUListElement>(null);
  const answering: React.MutableRefObject<boolean> = useRef<boolean>(false);
  // Answered from here: the buttons go, so focus moves to the first switch rather than the page, once it can be pressed.
  useLayoutEffect((): void => {
    if (unanswered || busy || !answering.current) return;
    answering.current = false;
    list.current?.querySelector<HTMLElement>('[role="switch"]')?.focus();
  }, [unanswered, busy]);
  const answerOpen = (allowed: boolean): void => { answering.current = true; onAnswerOpen(allowed); };
  return (
    <section className="flex flex-col gap-[12px] rounded-md bg-muted/40 p-[12px]" data-testid="apps-peer-consent" aria-label={`Direct connections for ${appName}`}>
      <ul ref={list} className="flex flex-col gap-[12px]">
        {asks.map((ask: MemberAsk) => (
          <li key={ask.plane} className="flex items-start gap-[12px]" data-testid="apps-peer-ask" data-plane={ask.plane} data-allowed={String(ask.allowed)}>
            <div className="flex min-w-0 flex-1 flex-col gap-[4px]">
              <span className="break-words text-sm font-medium text-foreground">{PLANE_TITLE[ask.plane]}</span>
              <span className="break-words text-sm text-foreground/80">{ask.copy}</span>
              {ask.disclosure !== null && <span className="break-words text-xs text-muted-foreground" data-testid="apps-peer-disclosure">{ask.disclosure}</span>}
              {ask.allowed === null && <span className="text-xs text-warning-emphasis">Not answered yet: off until you answer below.</span>}
            </div>
            <label htmlFor={`apps-peer-${ask.plane}`} className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center">
              <Switch id={`apps-peer-${ask.plane}`} checked={ask.allowed === true} disabled={busy || unanswered} data-testid={`apps-peer-allow-${ask.plane}`}
                aria-label={`${PLANE_TITLE[ask.plane]} (${appName})`} onCheckedChange={(on: boolean) => onSet(ask.plane, on)} />
            </label>
          </li>
        ))}
      </ul>
      {unanswered && (
        <div className="flex flex-col gap-[8px]" data-testid="apps-peer-answer-open">
          <p id={hint} className="break-words text-sm text-foreground">{open === 1 ? `Allow ${covers}, as explained above? You can change it later.` : `Allow ${covers}, as explained above? These ${open} are answered together first; you can change each one after.`}</p>
          <div className="flex flex-wrap gap-[8px]">
            <Button className="min-h-[44px]" disabled={busy} aria-describedby={hint} onClick={() => answerOpen(true)} data-testid="apps-peer-allow-open">{open === 1 ? 'Allow' : `Allow all ${open}`}</Button>
            <Button variant="outline" className="min-h-[44px]" disabled={busy} aria-describedby={hint} onClick={() => answerOpen(false)} data-testid="apps-peer-decline-open">{open === 1 ? 'Don’t allow' : 'Don’t allow any'}</Button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-[8px]">
        <span className="text-sm font-medium text-foreground">Blocked people</span>
        {blocked.length === 0
          ? <span className="text-sm text-muted-foreground" data-testid="apps-peer-blocked-empty">Nobody. Anyone who allowed this app can reach you through it.</span>
          : (
            <ul className="flex flex-col gap-[4px]">
              {blocked.map((u: string) => (
                <li key={u} className="flex min-w-0 items-center gap-[8px]" data-testid="apps-peer-blocked-row" data-username={u}>
                  <span className="min-w-0 flex-1 break-all text-sm text-foreground">{u}</span>
                  <Button variant="outline" className="min-h-[44px] shrink-0" disabled={busy} onClick={() => onBlock(u, false)} data-testid="apps-peer-unblock">Unblock</Button>
                </li>
              ))}
            </ul>
          )}
        <form className="flex min-w-0 flex-wrap gap-[8px]" onSubmit={(e) => { e.preventDefault(); if (name !== null) { onBlock(name, true); setDraft(''); } }}>
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Username to block" aria-label={`Block someone from reaching you through ${appName}`}
            className="min-h-[44px] min-w-0 flex-1 basis-[160px]" data-testid="apps-peer-block-input" />
          <Button type="submit" variant="outline" className="min-h-[44px] shrink-0" disabled={busy || name === null} data-testid="apps-peer-block">Block</Button>
        </form>
      </div>
    </section>
  );
}

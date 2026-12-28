/**
 * What Test connection found for one saved server: while it runs, that it runs; then the agent's
 * report (the quickest Allocate, the transports that worked, and each URL's attempt: transport,
 * allocated or not, and how long), or its refusal drawn with its RecoveryRoute surface.
 */
import { Check, X } from 'lucide-react';
import type { TurnTestAttempt, TurnTestRefusal, TurnTestResponse } from 'citadel-internal-service-wasm-client';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import { cn } from '@/lib/utils';
import { testSummary, TRANSPORT_COPY } from '@/lib/turn-servers/copy';
import { refusalKind, refusalText } from '@/lib/turn-servers/test-refusal';
import type { TurnTestState } from './use-turn-tests';
import { TurnUrl } from './TurnUrl';
import { MONO, MUTED } from './network-styles';

interface TurnTestResultProps {
  urls: readonly string[];
  state: TurnTestState;
  again: () => Promise<void>;
}

function refusalRecovery(refusal: TurnTestRefusal, again: () => Promise<void>): Recovery {
  switch (refusalKind(refusal)) {
    case 'Unsupported': return recovery('turn-test.unsupported', {});
    case 'NotConfigured': return recovery('turn-test.not-configured', { retry: again });
    case 'Session': return recovery('turn-test.session', {});
    case 'NoCredentials': return recovery('turn-test.no-credentials', { retry: again });
  }
}

function Attempt({ attempt, url }: { attempt: TurnTestAttempt; url: string }): JSX.Element {
  const tried: boolean = attempt.transport !== null;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-[10px] gap-y-[2px] py-[3px]" data-testid="turn-test-attempt">
      <code className={cn(MONO, 'min-w-0')}><TurnUrl url={url} /></code>
      <span className="inline-flex items-center gap-[6px] whitespace-nowrap text-[12px] tabular-nums text-foreground">
        {attempt.transport === null ? 'unreadable URL' : TRANSPORT_COPY[attempt.transport]}
        {attempt.allocated
          ? <Check className="h-[13px] w-[13px] text-success-emphasis" aria-label="allocated" />
          : <X className="h-[13px] w-[13px] text-destructive-emphasis" aria-label="not allocated" />}
        {tried ? `${attempt.elapsed_ms} ms` : 'not tried'}
      </span>
    </li>
  );
}

function Report({ report, urls }: { report: TurnTestResponse; urls: readonly string[] }): JSX.Element {
  const ok: boolean = report.allocation_ms !== null;
  const attempts: TurnTestAttempt[] = [...report.attempts].sort((a: TurnTestAttempt, b: TurnTestAttempt): number => a.url_index - b.url_index);
  return (
    <div role="status" className="grid gap-[4px]" data-testid="turn-test-report">
      <p className={cn('m-0 text-[13px] font-medium', ok ? 'text-success-emphasis' : 'text-destructive-emphasis')} data-testid="turn-test-summary">{testSummary(report)}</p>
      <ul className="m-0 list-none p-0">
        {attempts.map((a: TurnTestAttempt): JSX.Element => <Attempt key={a.url_index} attempt={a} url={urls[a.url_index] ?? `URL ${a.url_index + 1}`} />)}
      </ul>
    </div>
  );
}

export function TurnTestResult({ urls, state, again }: TurnTestResultProps): JSX.Element {
  return (
    <div className="basis-full rounded-[9px] border border-border bg-background/50 px-[10px] py-[8px]" data-testid="turn-test-result">
      {state.kind === 'testing' && <p role="status" className={`m-0 ${MUTED}`}>Testing from this device… each URL is tried in turn, so this can take a while.</p>}
      {state.kind === 'answered' && state.outcome.kind === 'report' && <Report report={state.outcome.report} urls={urls} />}
      {state.kind === 'answered' && state.outcome.kind === 'refused' && (
        <RecoveryNotice className="text-[13px]" title="The test didn't run" recovery={refusalRecovery(state.outcome.refusal, again)} message={refusalText(state.outcome.refusal)} />
      )}
      {state.kind === 'no-answer' && (
        <RecoveryNotice className="text-[13px]" title="The test didn't finish" recovery={recovery('turn-test.no-answer', { retry: again })} message={state.message} />
      )}
    </div>
  );
}

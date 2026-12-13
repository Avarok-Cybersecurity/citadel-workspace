/**
 * How an install's topic joins stand on this page (runtime/topic-rejoin.ts), above the app on every
 * surface it runs on (zone, page, tab), as a small inline indicator, and only when something is
 * wrong: a join under way, or a wait that keeps trying by itself, is normal (an app's changes still
 * arrive through storage, a little later), so it is not shown. A wait that no longer tries by
 * itself shows a one-line indicator with Try again. A topic the server does not offer this member
 * (`unavailable`) is not shown at all: nothing the member can do changes it, and the app's changes
 * still arrive through storage, so a row saying so was noise ("Live updates off here"); "Why?" opens, in the page's flow, who or what it
 * waits on. Once Try again is pressed the row says it is trying until the join is in or fails again,
 * so neither it nor the focus on it vanishes mid-try. A member is never told to wait for themselves: a topic whose group is gone is hosted
 * by whoever opens it next (topic-port.ts).
 */
import { useId, useState, useSyncExternalStore } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { onTopicJoins, topicJoinsOf, tryTopicAgain } from '@/lib/citadel-apps/topic-join-store';
import type { TopicJoin, WaitReason } from '@/lib/citadel-apps/runtime/topic-rejoin';

interface TopicJoinNoticeProps {
  readonly installId: string;
  readonly appName: string;
}

/** The clock time a wait stops trying by itself, as the member reads clocks. */
export function untilWords(deadlineMs: number): string {
  return new Date(deadlineMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Says why, on whom, and what happens next: a wait that ends by itself says until when; one that does not says what to do. */
export function joinWords(join: Extract<TopicJoin, { kind: 'joining' }> | Problem, appName: string): string {
  if (join.kind === 'joining') return `Joining ${appName}'s live updates: attempt ${join.attempt} of ${join.of}`;
  const owner: string | null = join.owner?.username ?? null;
  const by: string | null = join.wake.kind === 'auto' ? untilWords(join.wake.deadlineMs) : null;
  // Neutral on purpose: a host's refusal reads the same whether it turned this member off, blocked
  // them or cannot take them now, so the words are true in each case and do not say which.
  if (join.reason === 'refused') {
    const head: string = owner === null ? `You could not join ${appName}'s live updates` : `${owner} hosts ${appName}'s live updates, and you could not join them`;
    return `${head}. ${appName} still shows changes, a little later. Try again later`;
  }
  if (join.reason === 'owner-offline' && owner !== null) {
    return by === null
      ? `${owner} hosts ${appName}'s live updates and is still offline. Try again once they are back`
      : `${owner} hosts ${appName}'s live updates and is offline. You will join by yourself if they are back before ${by}`;
  }
  const head: string = owner === null ? `Nobody hosting ${appName}'s live updates has let you in yet` : `${owner} has not let you in to ${appName}'s live updates yet; they need ${appName} open`;
  if (by !== null) return `${head}. Trying again by itself until ${by}`;
  return owner === null ? `${head}. Try again; if it keeps failing, reload the page` : `${head}. Try again once they have it open`;
}

type Problem = Extract<TopicJoin, { kind: 'waiting' }> & { readonly reason: Exclude<WaitReason, 'unavailable'> };

/** A join worth a member's attention: one that no longer tries by itself, or that someone or something refused. */
export function isJoinProblem(join: TopicJoin): join is Problem {
  if (join.kind !== 'waiting' || join.reason === 'owner-offline' || join.reason === 'unavailable') return false;
  return join.reason === 'refused' || join.wake.kind === 'manual';
}

const SHORT: Readonly<Record<Problem['reason'], string>> = {
  refused: 'Live updates not joined',
  timeout: 'Live updates not connected',
  'owner-offline': 'Live updates waiting',
};

function Indicator({ installId, topic, join, appName, retrying, onRetry }: { installId: string; topic: string; join: TopicJoin; appName: string; retrying: boolean; onRetry: () => void }): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const id: string = useId();
  const problem: Problem | null = isJoinProblem(join) ? join : null;
  // Once Try again is pressed the row stays, saying so, until the join is in or fails again.
  const trying: boolean = retrying && problem === null;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground" data-reason={problem?.reason ?? 'trying'}>
      <div className="flex min-w-0 items-center gap-1.5">
        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-warning-emphasis" aria-hidden="true" />
        <span role="status" className="min-w-0 truncate" data-testid="topic-join-short">{trying || problem === null ? 'Live updates: trying again…' : SHORT[problem.reason]}</span>
        {problem !== null && (
          <button type="button" aria-expanded={open} aria-controls={id} onClick={(): void => setOpen(!open)} data-testid="topic-join-why"
            className="min-h-[44px] shrink-0 rounded-md px-2 font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {open ? 'Hide' : 'Why?'}
          </button>
        )}
        <Button variant="outline" size="sm" className="min-h-[44px] min-w-[44px] shrink-0" aria-disabled={trying} data-testid="topic-join-retry"
          onClick={(): void => { if (trying) return; onRetry(); tryTopicAgain(installId, topic); }}>
          {trying ? 'Trying…' : 'Try again'}
        </Button>
      </div>
      {open && problem !== null && <p id={id} className="pb-1" data-testid="topic-join-words">{joinWords(problem, appName)}</p>}
    </div>
  );
}

export function TopicJoinNotice({ installId, appName }: TopicJoinNoticeProps): JSX.Element | null {
  const joins: ReadonlyMap<string, TopicJoin> = useSyncExternalStore(onTopicJoins, (): ReadonlyMap<string, TopicJoin> => topicJoinsOf(installId));
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const shown: [string, TopicJoin][] = [...joins.entries()].filter(([topic, join]: [string, TopicJoin]) => isJoinProblem(join) || (retrying.has(topic) && join.kind !== 'in'));
  if (shown.length === 0) return null;
  return (
    // Its own gap above and below: it sits under a tab row's border and over the app.
    <div className="flex flex-col py-[8px]" data-testid="topic-join-notice">
      {shown.map(([topic, join]: [string, TopicJoin]) => <Indicator key={topic} installId={installId} topic={topic} join={join} appName={appName}
        retrying={retrying.has(topic)} onRetry={(): void => setRetrying((was: ReadonlySet<string>) => new Set([...was, topic]))} />)}
    </div>
  );
}

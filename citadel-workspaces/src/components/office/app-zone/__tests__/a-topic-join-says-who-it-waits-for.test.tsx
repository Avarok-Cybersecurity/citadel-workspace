/**
 * What every surface an app runs on shows while one of its topics is not joined
 * (TopicJoinNotice.tsx over topic-join-store.ts): nothing while a join is under way or a wait still
 * tries by itself, since changes still arrive through storage; a one-line indicator once a wait no
 * longer tries by itself or something refused; "Why?" opens why it waits, on whom, and what the
 * member does, with Try again reaching the install's running instances; nothing once joined.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { joinWords, TopicJoinNotice, untilWords } from '../TopicJoinNotice';
import { offerTopicRetry, showTopicJoin } from '@/lib/citadel-apps/topic-join-store';
import type { TopicJoin, TopicOwner, WaitReason } from '@/lib/citadel-apps/runtime/topic-rejoin';

const AMY: TopicOwner = { username: 'amy', cid: 5n };
const DEADLINE: number = Date.UTC(2026, 10, 27, 15, 5);
type Waiting = Extract<TopicJoin, { kind: 'waiting' }>;
const wait = <R extends WaitReason>(reason: R, owner: TopicOwner | null, deadlineMs: number | null): Waiting & { readonly reason: R } =>
  ({ kind: 'waiting', reason, owner, wake: deadlineMs === null ? { kind: 'manual' } : { kind: 'auto', deadlineMs } });

describe('a topic join on the page', () => {
  it('shows nothing while it is normal, a short indicator once it is a problem, its reason on Why?, and nothing once in', () => {
    const asked: string[] = [];
    const stop: () => void = offerTopicRetry('i1', (topic: string): void => { asked.push(topic); });
    render(<TopicJoinNotice installId="i1" appName="Calendar" />);
    act(() => showTopicJoin('i1', 'cal', { kind: 'joining', attempt: 2, of: 3 }));
    expect(screen.queryByTestId('topic-join-notice')).toBeNull();
    act(() => showTopicJoin('i1', 'cal', wait('timeout', AMY, DEADLINE)));
    expect(screen.queryByTestId('topic-join-notice'), 'a wait that tries by itself is not shown').toBeNull();
    act(() => showTopicJoin('i1', 'cal', wait('owner-offline', AMY, null)));
    expect(screen.queryByTestId('topic-join-notice'), 'an owner who is away is not a problem').toBeNull();
    act(() => showTopicJoin('i1', 'cal', wait('timeout', AMY, null)));
    expect(screen.getByTestId('topic-join-short').textContent).toBe('Live updates not connected');
    expect(screen.queryByTestId('topic-join-words')).toBeNull();
    fireEvent.click(screen.getByTestId('topic-join-why'));
    expect(screen.getByTestId('topic-join-words').textContent).toBe("amy has not let you in to Calendar's live updates yet; they need Calendar open. Try again once they have it open");
    fireEvent.click(screen.getByTestId('topic-join-retry'));
    expect(asked).toEqual(['cal']);
    act(() => showTopicJoin('i1', 'cal', { kind: 'joining', attempt: 1, of: 3 }));
    expect(screen.getByTestId('topic-join-short').textContent, 'a retry under way keeps its row').toBe('Live updates: trying again…');
    expect(screen.getByTestId('topic-join-retry').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByTestId('topic-join-retry'));
    expect(asked, 'pressed again mid-try, nothing is asked twice').toEqual(['cal']);
    act(() => showTopicJoin('i1', 'cal', wait('timeout', AMY, null)));
    expect(screen.getByTestId('topic-join-short').textContent, 'failing again, it says so').toBe('Live updates not connected');
    act(() => showTopicJoin('i1', 'cal', { kind: 'in' }));
    expect(screen.queryByTestId('topic-join-notice')).toBeNull();
    act(() => stop());
  });

  it('says each reason, and what to do once nothing tries by itself', () => {
    expect(joinWords({ kind: 'joining', attempt: 2, of: 3 }, 'Calendar')).toBe("Joining Calendar's live updates: attempt 2 of 3");
    expect(joinWords(wait('timeout', AMY, DEADLINE), 'Calendar'))
      .toBe(`amy has not let you in to Calendar's live updates yet; they need Calendar open. Trying again by itself until ${untilWords(DEADLINE)}`);
    expect(joinWords(wait('owner-offline', AMY, DEADLINE), 'Calendar'))
      .toBe(`amy hosts Calendar's live updates and is offline. You will join by yourself if they are back before ${untilWords(DEADLINE)}`);
    expect(joinWords(wait('owner-offline', AMY, null), 'Calendar')).toBe("amy hosts Calendar's live updates and is still offline. Try again once they are back");
    expect(joinWords(wait('refused', AMY, null), 'Calendar')).toBe("amy hosts Calendar's live updates, and you could not join them. Calendar still shows changes, a little later. Try again later");
  });

  // A refusal reads the same whether the host turned this member's access off, blocked them or
  // cannot take them right now: the words are true in each case, and say nothing of which it was.
  it('words a refusal so it does not say the host refused, blocked or did not allow this member', () => {
    for (const owner of [AMY, null]) {
      const words: string = joinWords(wait('refused', owner, null), 'Calendar');
      expect(words).not.toMatch(/let you in|allow|block|refus|declin|offline|not running/i);
    }
  });

  it('never names a member who is not known, nor promises a join nothing will make', () => {
    const words: string = joinWords(wait('timeout', null, null), 'Calendar');
    expect(words).toBe("Nobody hosting Calendar's live updates has let you in yet. Try again; if it keeps failing, reload the page");
    expect(words).not.toMatch(/member who started it|when they do/);
    expect(joinWords(wait('refused', null, null), 'Calendar')).toBe("You could not join Calendar's live updates. Calendar still shows changes, a little later. Try again later");
  });

  it('shows nothing for a topic the server does not offer: the app’s changes still arrive by storage', () => {
    render(<TopicJoinNotice installId="i4" appName="Calendar" />);
    act(() => showTopicJoin('i4', 'cal', wait('unavailable', null, null)));
    expect(screen.queryByTestId('topic-join-notice')).toBeNull();
  });

  it('another install’s join is not shown here', () => {
    render(<TopicJoinNotice installId="i2" appName="Compute Pool" />);
    act(() => showTopicJoin('i3', 'pool', wait('timeout', null, null)));
    expect(screen.queryByTestId('topic-join-notice')).toBeNull();
  });
});

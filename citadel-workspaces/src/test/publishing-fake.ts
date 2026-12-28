/**
 * The published page's requests answered as the workspace server answers them
 * (citadel-workspace-server-kernel kernel/publishing): a draft replaced only by who read it, a
 * release per publish, and one page up. For the screen's tests and the polish harness; it is the
 * PublishingApi port, not a mock of the screen.
 */
import type { PublishAction, PublishContent, PublishDraft, PublishEvent, PublishHealth, PublishingState, PublishPlace, PublishRefusal, ReleaseSummary } from 'citadel-workspace-client-ts';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { PublishRefusedError, type PublishingApi } from '@/lib/publishing/types';

export const PLACE: PublishPlace = { At: { page: 'https://tidewater.work.avarok.net/', direct: 'https://tidewater.published.example/' } };
/** Unix seconds, so a drawn page always says the same dates. */
const START: bigint = 1_797_500_000n;

export interface FakePublishing extends PublishingApi {
  state: PublishingState;
  /** The next request of any kind is refused so, once. */
  refuseNext: { refusal: PublishRefusal; reason: string } | null;
  /** Somebody else saves the draft. */
  saveElsewhere: (content: PublishContent, by: string) => void;
}

export function content(html: string, title: string = 'Tidewater Labs'): PublishContent {
  return { title, description: 'We measure tides.', files: [{ path: 'index.html', text: html }] };
}

export function fakePublishing(place: PublishPlace, me: string): FakePublishing {
  let clock: bigint = START;
  const kept: Map<string, PublishContent> = new Map();
  const now = (): bigint => { clock += 5400n; return clock; };
  const draftOf = (c: PublishContent, by: string): PublishDraft => ({ content: c, hash: `draft:${JSON.stringify(c)}`, by, at: now() });
  const refuse = (refusal: PublishRefusal, reason: string): never => { throw new PublishRefusedError(refusal, reason); };
  const up = (live: string | null): Pick<PublishingState, 'live' | 'health'> => ({ live, health: (live === null ? 'Down' : 'Up') satisfies PublishHealth });
  /** The state after `action`, noted with who and when. */
  const noted = (action: PublishAction, release: ReleaseSummary | undefined, at: bigint): Pick<PublishingState, 'history'> => {
    const event: PublishEvent = { action, release: release ?? null, by: me, at };
    return { history: [event, ...fake.state.history] };
  };
  const releaseOf = (id: string | null): ReleaseSummary | undefined => fake.state.releases.find((r: ReleaseSummary): boolean => r.id === id);
  const answer = async (change: () => void): Promise<PublishingState> => {
    const refused: FakePublishing['refuseNext'] = fake.refuseNext;
    fake.refuseNext = null;
    if (refused !== null) return refuse(refused.refusal, refused.reason);
    change();
    return fake.state;
  };
  const fake: FakePublishing = {
    state: {
      node_id: WORKSPACE_ROOT_ID, draft: null, live: null, health: 'Down', releases: [], history: [], place,
      limits: { max_bytes: 524_288, max_title_chars: 80, max_description_chars: 200, max_releases: 20 },
    },
    refuseNext: null,
    saveElsewhere: (c: PublishContent, by: string): void => { fake.state = { ...fake.state, draft: draftOf(c, by) }; },
    read: (): Promise<PublishingState> => answer((): void => undefined),
    saveDraft: (c: PublishContent, replaces: string | null): Promise<PublishingState> => answer((): void => {
      if ((fake.state.draft?.hash ?? null) !== replaces) refuse('Changed', 'Someone saved this draft after you opened it');
      fake.state = { ...fake.state, draft: draftOf(c, me) };
    }),
    publish: (draftHash: string): Promise<PublishingState> => answer((): void => {
      const { draft, releases } = fake.state;
      if (draft === null) return refuse('NotFound', 'There is no draft to publish');
      if (draft.hash !== draftHash) refuse('Changed', 'The draft changed since you read it');
      const release: ReleaseSummary = { id: `release-${releases.length + 1}`, draft_hash: draft.hash, title: draft.content.title, by: me, at: now() };
      kept.set(release.id, draft.content);
      fake.state = { ...fake.state, releases: [release, ...releases], ...noted('Published', release, release.at), ...up(release.id) };
    }),
    restore: (releaseId: string): Promise<PublishingState> => answer((): void => {
      if (!kept.has(releaseId)) refuse('NotFound', 'That version is no longer kept');
      fake.state = { ...fake.state, ...noted('PutBack', releaseOf(releaseId), now()), ...up(releaseId) };
    }),
    takeDown: (): Promise<PublishingState> => answer((): void => {
      fake.state = { ...fake.state, ...noted('TakenDown', releaseOf(fake.state.live), now()), ...up(null) };
    }),
  };
  return fake;
}

/** What the published page's screen asks for; the answer is always the whole state, or a refusal. */
import type { PublishContent, PublishingState, PublishRefusal } from 'citadel-workspace-client-ts';

export interface PublishingApi {
  read: () => Promise<PublishingState>;
  /** `replaces`: the hash of the draft these words started from, null for none. */
  saveDraft: (content: PublishContent, replaces: string | null) => Promise<PublishingState>;
  publish: (draftHash: string) => Promise<PublishingState>;
  restore: (releaseId: string) => Promise<PublishingState>;
  takeDown: () => Promise<PublishingState>;
}

/** A `Refused` answer: the server's kind and its reason, in its words. */
export class PublishRefusedError extends Error {
  readonly refusal: PublishRefusal;

  constructor(refusal: PublishRefusal, reason: string) {
    super(reason);
    this.name = 'PublishRefusedError';
    this.refusal = refusal;
  }
}

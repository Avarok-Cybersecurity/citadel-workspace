/**
 * The published page as the server holds it, and the fields being typed over its draft. Nothing is
 * shown as saved, published or taken down until the server says so. What is typed is never
 * replaced by an answer that arrives meanwhile: only by a save of it, or by loading the server's.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { PublishingState } from 'citadel-workspace-client-ts';
import { contentOf, fieldsOf, sameFields, type DraftFields } from '@/lib/publishing/draft-form';
import { publishFailureOf, type PublishFailure } from '@/lib/publishing/refusal';
import type { PublishingApi } from '@/lib/publishing/types';

export type PublishingStep = 'read' | 'save' | 'publish' | 'restore' | 'take-down';

/** What did not happen, why, and how to send it again. */
export interface FailedStep {
  step: PublishingStep;
  failure: PublishFailure;
  again: () => Promise<void>;
}

export interface Publishing {
  /** undefined until the server has answered once. */
  state: PublishingState | undefined;
  fields: DraftFields;
  setFields: (fields: DraftFields) => void;
  unsaved: boolean;
  busy: PublishingStep | null;
  failed: FailedStep | null;
  dismiss: () => void;
  /** Shows the server's draft, dropping what is typed. */
  reload: () => Promise<void>;
  save: () => Promise<void>;
  publish: () => Promise<void>;
  restore: (releaseId: string) => Promise<void>;
  takeDown: () => Promise<void>;
}

const BLANK: DraftFields = { title: '', description: '', html: '' };

export function usePublishing(api: PublishingApi, workspaceName: string): Publishing {
  const [state, setState] = useState<PublishingState | undefined>(undefined);
  const [fields, setFields] = useState<DraftFields>(BLANK);
  const [busy, setBusy] = useState<PublishingStep | null>(null);
  const [failed, setFailed] = useState<FailedStep | null>(null);
  /** The draft the fields started from: what a save says it replaces. */
  const [base, setBase] = useState<{ hash: string | null; fields: DraftFields }>({ hash: null, fields: BLANK });
  const live: MutableRefObject<boolean> = useRef<boolean>(true);
  const name: MutableRefObject<string> = useRef<string>(workspaceName);
  name.current = workspaceName;

  /** `typed`: the fields a save sent, kept in place of the server's trimmed copy if typing went on. */
  const adopt: (answer: PublishingState, typed: DraftFields | null) => void = useCallback((answer: PublishingState, typed: DraftFields | null): void => {
    const saved: DraftFields = fieldsOf(answer, name.current);
    setBase({ hash: answer.draft?.hash ?? null, fields: saved });
    setFields((now: DraftFields): DraftFields => (typed === null || sameFields(now, typed) ? saved : now));
  }, []);

  const run: (step: PublishingStep, send: () => Promise<PublishingState>, typed?: DraftFields | null) => Promise<void> = useCallback(
    async (step: PublishingStep, send: () => Promise<PublishingState>, typed?: DraftFields | null): Promise<void> => {
      setBusy(step);
      setFailed(null);
      try {
        const answer: PublishingState = await send();
        if (!live.current) return;
        setState(answer);
        if (typed !== undefined) adopt(answer, typed);
      } catch (error: unknown) {
        if (live.current) setFailed({ step, failure: publishFailureOf(error), again: (): Promise<void> => run(step, send, typed) });
      } finally {
        if (live.current) setBusy(null);
      }
    }, [adopt]);

  const reload: () => Promise<void> = useCallback((): Promise<void> => run('read', api.read, null), [run, api]);
  useEffect((): (() => void) => {
    live.current = true;
    void reload();
    return (): void => { live.current = false; };
  }, [reload]);

  const save = async (): Promise<void> => {
    if (state !== undefined) await run('save', (): Promise<PublishingState> => api.saveDraft(contentOf(fields, state), base.hash), fields);
  };
  const publish = async (): Promise<void> => {
    // The draft these fields show, so a newer one of somebody else's is never published unread.
    const { hash } = base;
    if (hash !== null) await run('publish', (): Promise<PublishingState> => api.publish(hash));
  };
  return {
    state, fields, setFields, busy, failed, reload, save, publish,
    // A page nobody has written yet is not somebody's unsaved work until they type.
    unsaved: state !== undefined && !sameFields(fields, base.fields),
    dismiss: (): void => setFailed(null),
    restore: (releaseId: string): Promise<void> => run('restore', (): Promise<PublishingState> => api.restore(releaseId)),
    takeDown: (): Promise<void> => run('take-down', api.takeDown),
  };
}

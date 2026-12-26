/**
 * A TURN server form's state, shared by Add TURN server and a row's new-credentials form: the
 * draft as typed, which fields were left, the wire draft it becomes, and a submit that empties
 * every credential field afterwards, saved or refused (they are write-only).
 */
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import type { WorkspaceTurnLimits, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { turnFailureOf, type TurnFailure } from '@/lib/turn-servers/refusal';
import { draftErrors, touchedErrors, wireDraft, withoutSecrets, type DraftErrors, type DraftField, type TurnServerDraft } from '@/lib/turn-servers/draft';

export interface TurnDraftForm {
  draft: TurnServerDraft;
  shown: DraftErrors;
  wire: WorkspaceTurnServerDraft | null;
  saving: boolean;
  /** Why the last save failed: the server's refusal, or no answer. */
  problem: TurnFailure | null;
  form: RefObject<HTMLFormElement>;
  change: (patch: Partial<TurnServerDraft>) => void;
  touch: (field: DraftField) => void;
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  /** The same save, through another action (Add's Test connection saves it disabled first). */
  saveWith: (save: (draft: WorkspaceTurnServerDraft) => Promise<void>) => Promise<void>;
}

/** `limits`: the served WorkspaceTurnLimits every rule is checked against. */
export function useTurnDraft(initial: TurnServerDraft, limits: WorkspaceTurnLimits, onSave: (draft: WorkspaceTurnServerDraft) => Promise<void>): TurnDraftForm {
  const [draft, setDraft] = useState<TurnServerDraft>(initial);
  const [touched, setTouched] = useState<ReadonlySet<DraftField>>(new Set());
  const [saving, setSaving] = useState<boolean>(false);
  const [problem, setProblem] = useState<TurnFailure | null>(null);
  const form: RefObject<HTMLFormElement> = useRef<HTMLFormElement>(null);
  const wire: WorkspaceTurnServerDraft | null = wireDraft(draft, limits);

  const saveWith = async (save: (draft: WorkspaceTurnServerDraft) => Promise<void>): Promise<void> => {
    if (wire === null || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      await save(wire);
    } catch (error: unknown) {
      setProblem(turnFailureOf(error));
    } finally {
      // Kept or refused, the secrets typed are not held: a refusal asks for them again.
      setDraft(withoutSecrets);
      setSaving(false);
    }
  };
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    await saveWith(onSave);
  };

  return {
    draft, wire, saving, problem, form, submit, saveWith,
    shown: touchedErrors(draftErrors(draft, limits), touched),
    change: (patch: Partial<TurnServerDraft>): void => setDraft((d: TurnServerDraft): TurnServerDraft => ({ ...d, ...patch })),
    touch: (field: DraftField): void => setTouched((t: ReadonlySet<DraftField>): ReadonlySet<DraftField> => new Set([...t, field])),
  };
}

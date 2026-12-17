/**
 * Add TURN server: name, region, URLs, credentials, priority, enabled, a real test from this
 * admin's agent, and Save, which stays disabled until every rule is met. Errors appear once a
 * field has been left. After a save every credential field is emptied: they are write-only.
 */
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { testResultText } from '@/lib/turn-servers/copy';
import { BLANK_DRAFT, DRAFT_FIELDS, draftErrors, inputFromDraft, MAX_LABEL_CHARS, touchedErrors, withoutSecrets, type DraftErrors, type DraftField, type TurnServerDraft } from '@/lib/turn-servers/draft';
import { TURN_REGIONS, type CredentialKind, type TurnPriority, type TurnServerInput, type TurnTestResult } from '@/lib/turn-servers/types';
import { CredentialFields } from './CredentialFields';
import { PriorityField } from './PriorityField';
import { fieldA11y, FormField } from './FormField';
import { BUTTON, BUTTON_PRIMARY, CONTROL } from './network-styles';

interface TurnServerFormProps {
  onSave: (input: TurnServerInput) => Promise<void>;
  onTest: (input: TurnServerInput) => Promise<TurnTestResult>;
  onCancel: () => void;
}

type TestLine = { kind: 'none' } | { kind: 'testing' } | { kind: 'fix-first' } | { kind: 'result'; result: TurnTestResult } | { kind: 'failed'; message: string };

/** The credential field a refused save emptied, which the way out focuses. */
const SECRET_FIELD: { readonly [K in CredentialKind]: string } = { static: 'turn-password', secret: 'turn-secret' };

function TestResultLine({ line }: { line: TestLine }): JSX.Element {
  const good: boolean = line.kind === 'result' && line.result.ok;
  const bad: boolean = line.kind === 'fix-first' || line.kind === 'failed' || (line.kind === 'result' && !line.result.ok);
  const text: string = line.kind === 'testing' ? 'Testing from this device…'
    : line.kind === 'fix-first' ? 'Fix the highlighted fields first.'
      : line.kind === 'failed' ? line.message
        : line.kind === 'result' ? testResultText(line.result) : '';
  return (
    <span role="status" data-testid="turn-test-result" className={cn('inline-flex min-w-0 items-center gap-[5px] text-[13px]', good && 'text-success-emphasis', bad && 'text-destructive-emphasis')}>
      {good && <Check className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />}
      {bad && <AlertTriangle className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />}
      {text}
    </span>
  );
}

export function TurnServerForm({ onSave, onTest, onCancel }: TurnServerFormProps): JSX.Element {
  const [draft, setDraft] = useState<TurnServerDraft>({ ...BLANK_DRAFT });
  const [touched, setTouched] = useState<ReadonlySet<DraftField>>(new Set());
  const [test, setTest] = useState<TestLine>({ kind: 'none' });
  const [saving, setSaving] = useState<boolean>(false);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect((): void => { first.current?.focus(); }, []);

  const shown: DraftErrors = touchedErrors(draftErrors(draft), touched);
  const input: TurnServerInput | null = inputFromDraft(draft);
  const change = (patch: Partial<TurnServerDraft>): void => { setDraft((d: TurnServerDraft): TurnServerDraft => ({ ...d, ...patch })); setTest({ kind: 'none' }); };
  const touch = (field: DraftField): void => setTouched((t: ReadonlySet<DraftField>): ReadonlySet<DraftField> => new Set([...t, field]));

  const runTest = async (): Promise<void> => {
    if (input === null) { setTouched(new Set(DRAFT_FIELDS)); setTest({ kind: 'fix-first' }); return; }
    setTest({ kind: 'testing' });
    try { setTest({ kind: 'result', result: await onTest(input) }); } catch (error: unknown) { setTest({ kind: 'failed', message: describeFailure(error, 'The test could not be run.') }); }
  };
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (input === null || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      await onSave(input);
    } catch (error: unknown) {
      setProblem(describeFailure(error, 'The server did not accept this TURN server.'));
    } finally {
      // Kept or refused, the secrets typed are not held: a refusal asks for them again.
      setDraft(withoutSecrets);
      setSaving(false);
    }
  };

  return (
    <form ref={form} noValidate aria-labelledby="turn-form-title" data-testid="turn-server-form" onSubmit={(e: FormEvent<HTMLFormElement>): void => { void submit(e); }}
      className="grid gap-[14px] border-t border-border bg-background/50 p-[16px]">
      <h4 id="turn-form-title" className="text-[14px] font-semibold text-foreground">Add TURN server</h4>
      <div className="grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
        <FormField id="turn-label" label="Label" error={shown.label}>
          <input ref={first} {...fieldA11y('turn-label', shown.label)} className={CONTROL} maxLength={MAX_LABEL_CHARS} autoComplete="off" value={draft.label}
            onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ label: e.target.value })} onBlur={(): void => touch('label')} />
        </FormField>
        <FormField id="turn-region" label="Region" error={shown.region}>
          <select {...fieldA11y('turn-region', shown.region)} className={CONTROL} value={draft.region}
            onChange={(e: ChangeEvent<HTMLSelectElement>): void => change({ region: e.target.value })} onBlur={(): void => touch('region')}>
            <option value="">Choose a region…</option>
            {TURN_REGIONS.map((r: string): JSX.Element => <option key={r} value={r}>{r}</option>)}
          </select>
        </FormField>
      </div>
      <FormField id="turn-urls" error={shown.urls} label={<>Server URLs <span className="font-normal text-muted-foreground">· one per line · <code>turn:</code> or <code>turns:</code>, optional <code>?transport=udp|tcp</code></span></>}>
        <textarea {...fieldA11y('turn-urls', shown.urls)} className={cn(CONTROL, 'resize-y font-mono text-[12.5px]')} rows={3} spellCheck={false} value={draft.urlsText}
          placeholder="turns:turn.example.org:5349?transport=tcp"
          onChange={(e: ChangeEvent<HTMLTextAreaElement>): void => change({ urlsText: e.target.value })} onBlur={(): void => touch('urls')} />
      </FormField>
      <CredentialFields draft={draft} errors={shown} change={change} touch={touch} />
      <PriorityField value={draft.priority} onChange={(priority: TurnPriority): void => change({ priority })} />
      <div className="flex items-center gap-[8px]">
        <Switch id="turn-enabled" checked={draft.enabled} onCheckedChange={(enabled: boolean): void => change({ enabled })} aria-labelledby="turn-enabled-label" data-testid="turn-enabled" />
        <span id="turn-enabled-label" className="text-[13px] text-foreground">Enabled</span>
      </div>
      {problem !== null && (
        <RecoveryNotice className="text-[13px]" title="This TURN server was not saved" message={`${problem} Type the ${draft.credentialKind === 'static' ? 'password' : 'shared secret'} again, then save.`}
          recovery={recovery('turn-server.save-refused', { focus: (): void => form.current?.querySelector<HTMLInputElement>(`#${SECRET_FIELD[draft.credentialKind]}`)?.focus() })} />
      )}
      <div className="flex flex-wrap items-center gap-[8px]">
        <button type="button" className={BUTTON} onClick={(): void => { void runTest(); }} disabled={test.kind === 'testing'} data-testid="turn-test">Test connection</button>
        <TestResultLine line={test} />
        <span className="flex-1" />
        <button type="button" className={BUTTON} onClick={onCancel} data-testid="turn-cancel">Cancel</button>
        <button type="submit" className={BUTTON_PRIMARY} disabled={input === null || saving} data-testid="turn-save">{saving ? 'Saving…' : 'Save server'}</button>
      </div>
    </form>
  );
}

/**
 * Add TURN server: name, region, URLs, credentials, priority and enabled, Save, and Test
 * connection, which saves it disabled and then tests it; both stay off until every rule the
 * server applies is met. Errors appear once a field has been left;
 * a server refusal appears in its words. After a save every credential field is emptied.
 */
import { useEffect, useRef, type ChangeEvent, type FormEvent, type RefObject } from 'react';
import type { WorkspaceTurnLimits, WorkspaceTurnPriority, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { ChevronDown } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { BLANK_DRAFT } from '@/lib/turn-servers/draft';
import { SAVE_AND_TEST_HINT } from '@/lib/turn-servers/copy';
import { TURN_REGIONS } from '@/lib/turn-servers/types';
import { CredentialFields } from './CredentialFields';
import { PriorityField } from './PriorityField';
import { fieldA11y, FormField } from './FormField';
import { SaveRefusal } from './SaveRefusal';
import { useTurnDraft, type TurnDraftForm } from './use-turn-draft';
import { BUTTON, BUTTON_PRIMARY, CONTROL } from './network-styles';

interface TurnServerFormProps {
  /** The served limits: the form exists only once a `Servers` answer brought them. */
  limits: WorkspaceTurnLimits;
  /** Reads the list again, the way out of the limit or a deleted server. */
  reList: () => Promise<void>;
  onSave: (draft: WorkspaceTurnServerDraft) => Promise<void>;
  /** Saves the server disabled, then tests it: a test runs on a saved server only. */
  onSaveAndTest: (draft: WorkspaceTurnServerDraft) => Promise<void>;
  onCancel: () => void;
}

export function TurnServerForm({ limits, reList, onSave, onSaveAndTest, onCancel }: TurnServerFormProps): JSX.Element {
  const f: TurnDraftForm = useTurnDraft({ ...BLANK_DRAFT }, limits, onSave);
  const { draft, shown, change, touch } = f;
  const first: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  useEffect((): void => { first.current?.focus(); }, []);

  return (
    <form ref={f.form} noValidate aria-labelledby="turn-form-title" data-testid="turn-server-form" onSubmit={(e: FormEvent<HTMLFormElement>): void => { void f.submit(e); }}
      className="grid gap-[14px] border-t border-border bg-background/50 p-[16px]">
      <h4 id="turn-form-title" className="text-[14px] font-semibold text-foreground">Add TURN server</h4>
      <div className="grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
        <FormField id="turn-label" label="Label" error={shown.label}>
          <input ref={first} {...fieldA11y('turn-label', shown.label)} className={CONTROL} maxLength={limits.max_label_chars} autoComplete="off" value={draft.label}
            onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ label: e.target.value })} onBlur={(): void => touch('label')} />
        </FormField>
        <FormField id="turn-region" label="Region" error={shown.region}>
          {/* Drawn by us, not the engine: WebKit's native menu list keeps its own 24px height whatever min-height says. */}
          <div className="relative">
            <select {...fieldA11y('turn-region', shown.region)} className={cn(CONTROL, 'appearance-none pr-[30px]')} value={draft.region}
              onChange={(e: ChangeEvent<HTMLSelectElement>): void => change({ region: e.target.value })} onBlur={(): void => touch('region')}>
              <option value="">Choose a region…</option>
              {TURN_REGIONS.map((r: string): JSX.Element => <option key={r} value={r}>{r}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-[10px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          </div>
        </FormField>
      </div>
      <FormField id="turn-urls" error={shown.urls} label={<>Server URLs <span className="font-normal text-muted-foreground">· one per line · <code>turn:</code> or <code>turns:</code>, optional <code>?transport=udp|tcp</code> (<code>turns:</code> tcp only)</span></>}>
        <textarea {...fieldA11y('turn-urls', shown.urls)} className={cn(CONTROL, 'resize-y font-mono text-[12.5px]')} rows={3} spellCheck={false} value={draft.urlsText}
          placeholder="turns:turn.example.org:5349?transport=tcp"
          onChange={(e: ChangeEvent<HTMLTextAreaElement>): void => change({ urlsText: e.target.value })} onBlur={(): void => touch('urls')} />
      </FormField>
      <CredentialFields draft={draft} errors={shown} limits={limits} change={change} touch={touch} />
      <PriorityField value={draft.priority} onChange={(priority: WorkspaceTurnPriority): void => change({ priority })} />
      <div className="flex items-center gap-[8px]">
        <Switch id="turn-enabled" checked={draft.enabled} onCheckedChange={(enabled: boolean): void => change({ enabled })} aria-labelledby="turn-enabled-label" data-testid="turn-enabled" />
        <span id="turn-enabled-label" className="text-[13px] text-foreground">Enabled</span>
      </div>
      {f.problem !== null && <SaveRefusal failure={f.problem} kind={draft.credentialKind} form={f.form} reList={reList} />}
      <div className="flex flex-wrap items-center gap-[8px]">
        <button type="button" className={BUTTON} onClick={(): void => { void f.saveWith(onSaveAndTest); }} disabled={f.wire === null || f.saving}
          aria-describedby="turn-save-and-test-hint" data-testid="turn-save-and-test">Test connection</button>
        <span id="turn-save-and-test-hint" className="text-[12px] text-muted-foreground">{SAVE_AND_TEST_HINT}</span>
        <span className="flex-1" />
        <button type="button" className={BUTTON} onClick={onCancel} data-testid="turn-cancel">Cancel</button>
        <button type="submit" className={BUTTON_PRIMARY} disabled={f.wire === null || f.saving} data-testid="turn-save">{f.saving ? 'Saving…' : 'Save server'}</button>
      </div>
    </form>
  );
}

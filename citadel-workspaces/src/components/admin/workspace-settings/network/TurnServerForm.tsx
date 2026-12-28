/**
 * Add TURN server: name, region, country, URLs, credentials, priority and enabled, Save, and Test
 * connection, which saves it disabled and then tests it; both stay off until every rule the
 * server applies is met. Errors appear once a field has been left;
 * a server refusal appears in its words. After a save every credential field is emptied.
 */
import { useEffect, useRef, type ChangeEvent, type FormEvent, type RefObject } from 'react';
import type { WorkspaceTurnLimits, WorkspaceTurnPriority, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { countryName } from '@/lib/country/country-flag';
import { BLANK_DRAFT } from '@/lib/turn-servers/draft';
import { SAVE_AND_TEST_HINT } from '@/lib/turn-servers/copy';
import { CredentialFields } from './CredentialFields';
import { PriorityField } from './PriorityField';
import { fieldA11y, FormField } from './FormField';
import { SaveRefusal } from './SaveRefusal';
import { useTurnDraft, type TurnDraftForm } from './use-turn-draft';
import { BUTTON, BUTTON_PRIMARY, CONTROL } from './network-styles';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';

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
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  useEffect((): void => { first.current?.focus(); }, []);

  return (
    <form ref={f.form} noValidate aria-labelledby="turn-form-title" data-testid="turn-server-form" onSubmit={(e: FormEvent<HTMLFormElement>): void => { void f.submit(e); }}
      className="grid gap-[14px] border-t border-border bg-background/50 p-[16px]">
      <h4 id="turn-form-title" className="text-[14px] font-semibold text-foreground">Add TURN server</h4>
      <div className="grid grid-cols-[2fr_2fr_1fr] gap-[10px] max-md:grid-cols-1">
        <FormField id="turn-label" label="Label" error={shown.label}>
          <input ref={first} {...optOut} {...fieldA11y('turn-label', shown.label)} className={CONTROL} maxLength={limits.max_label_chars} autoComplete="off" value={draft.label}
            onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ label: e.target.value })} onBlur={(): void => touch('label')} />
        </FormField>
        {/* Shown to members exactly as typed; left blank, they are shown no region for this server. */}
        <FormField id="turn-region" label={<>Region <span className="font-normal text-muted-foreground">· optional, shown to members</span></>} error={shown.region}>
          <input {...optOut} {...fieldA11y('turn-region', shown.region)} className={CONTROL} maxLength={limits.max_region_chars} autoComplete="off" value={draft.region}
            onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ region: e.target.value })} onBlur={(): void => touch('region')} />
        </FormField>
        {/* Members are shown this country's flag beside the server; left blank, no flag (never a guess). */}
        <FormField id="turn-country" label={<>Country <span className="font-normal text-muted-foreground">· optional, ISO code</span></>} error={shown.country}>
          <input {...optOut} {...fieldA11y('turn-country', shown.country)} className={cn(CONTROL, 'font-mono uppercase')} maxLength={2} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            placeholder="DE" value={draft.country} onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ country: e.target.value.toUpperCase() })} onBlur={(): void => touch('country')} />
          {countryName(draft.country.trim()) !== null && (
            <span className="inline-flex items-center gap-[4px] text-[12px] text-muted-foreground" data-testid="turn-country-name">
              <CountryFlag code={draft.country.trim()} />{countryName(draft.country.trim())}
            </span>
          )}
        </FormField>
      </div>
      <FormField id="turn-urls" error={shown.urls} label={<>Server URLs <span className="font-normal text-muted-foreground">· one per line · <code>turn:</code> or <code>turns:</code>, optional <code>?transport=udp|tcp</code> (<code>turns:</code> tcp only)</span></>}>
        <textarea {...optOut} {...fieldA11y('turn-urls', shown.urls)} className={cn(CONTROL, 'resize-y font-mono text-[12.5px]')} rows={3} spellCheck={false} value={draft.urlsText}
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

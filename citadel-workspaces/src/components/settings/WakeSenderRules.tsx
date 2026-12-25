/**
 * The designer's rules for particular people: a person muted here shows only the generic text, a
 * person allowed shows details even where their kind's are off, and either may name their own
 * choice of what shows. Who may wake you at all is the server's, set elsewhere; this is only what
 * a notification from them says on this browser.
 */
import { useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/calendar/NativeSelect';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import type { SenderMode, SenderRule, WakeRules, WakeShow } from '@/lib/push/wake-display';
import { withSender } from '@/lib/push/wake-rules-edit';
import { ShownParts } from './WakeKindRules';

export interface WakePerson { id: string; name: string }

const MODE_LABEL: Readonly<Record<SenderMode, string>> = {
  default: 'As their kind says',
  mute: 'Show nothing about them',
  allow: 'Always show details',
};
const MODES: readonly SenderMode[] = ['default', 'mute', 'allow'];

interface SenderRulesProps {
  people: readonly WakePerson[];
  rules: WakeRules;
  maxSenders: number;
  save: (next: WakeRules) => Promise<void>;
}

const nameOf = (people: readonly WakePerson[], id: string): string => people.find((p: WakePerson) => p.id === id)?.name ?? id;

function SenderRow({ id, name, rule, onChange, onRemove }: { id: string; name: string; rule: SenderRule; onChange: (rule: SenderRule) => void; onRemove: () => void }): JSX.Element {
  const key: string = `wake-sender-${id}`;
  const shown: WakeShow | null = rule.show;
  return (
    <li className="space-y-2 rounded-md border border-border p-3" data-testid={key}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words text-sm font-medium text-foreground">{name}</span>
        <Button type="button" variant="outline" className="min-h-[44px] min-w-[44px]" onClick={onRemove} aria-label={`Remove the rule for ${name}`}>Remove</Button>
      </div>
      <NativeSelect
        className="w-full"
        aria-label={`What a notification from ${name} shows`}
        value={rule.mode}
        onChange={(e: ChangeEvent<HTMLSelectElement>): void => { const mode: SenderMode | undefined = MODES.find((m: SenderMode) => m === e.target.value); if (mode) onChange({ ...rule, mode }); }}
        data-testid={`${key}-mode`}
      >
        {MODES.map((mode: SenderMode) => <option key={mode} value={mode}>{MODE_LABEL[mode]}</option>)}
      </NativeSelect>
      {rule.mode !== 'mute' && (
        <div className="space-y-1">
          <div className="flex min-h-[44px] items-center gap-3">
            <Checkbox
              id={`${key}-own`}
              checked={shown !== null}
              onCheckedChange={(checked: boolean | 'indeterminate'): void => onChange({ ...rule, show: checked === true ? { sender: true, type: true, header: false } : null })}
              data-testid={`${key}-own`}
            />
            <Label htmlFor={`${key}-own`} className="cursor-pointer text-sm font-normal">Choose what shows for {name}</Label>
          </div>
          {shown !== null && (
            <div className="pl-7">
              <ShownParts id={key} show={shown} disabled={false} onChange={(part: keyof WakeShow, on: boolean): void => onChange({ ...rule, show: { ...shown, [part]: on } })} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function WakeSenderRules({ people, rules, maxSenders, save }: SenderRulesProps): JSX.Element {
  const [picked, setPicked] = useState<string>('');
  const [refused, setRefused] = useState<string | null>(null);
  const list: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const ruled: string[] = Object.keys(rules.senders).sort((a: string, b: string) => nameOf(people, a).localeCompare(nameOf(people, b)));
  const addable: WakePerson[] = people.filter((p: WakePerson) => !(p.id in rules.senders));
  const change = (id: string, rule: SenderRule | null): void => {
    try {
      void save(withSender(rules, id, rule, maxSenders));
      setRefused(null);
    } catch (error: unknown) {
      setRefused(error instanceof Error ? error.message : String(error));
    }
  };
  const add = (): void => {
    if (picked === '') return;
    change(picked, { mode: 'mute', show: null });
    setPicked('');
  };

  return (
    <div ref={list} className="space-y-3" data-testid="wake-senders">
      <h5 className="text-sm font-medium text-foreground">For particular people</h5>
      {ruled.length === 0 && <p className="text-xs text-muted-foreground">Nobody has a rule of their own: everyone&rsquo;s notifications follow their kind.</p>}
      {ruled.length > 0 && (
        <ul className="space-y-2">
          {ruled.map((id: string) => (
            <SenderRow key={id} id={id} name={nameOf(people, id)} rule={rules.senders[id]} onChange={(rule: SenderRule): void => change(id, rule)} onRemove={(): void => change(id, null)} />
          ))}
        </ul>
      )}
      {addable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect className="min-w-0 flex-1 basis-48" aria-label="Someone to give a rule of their own" value={picked} onChange={(e: ChangeEvent<HTMLSelectElement>): void => setPicked(e.target.value)} data-testid="wake-sender-pick">
            <option value="">Choose someone…</option>
            {addable.map((p: WakePerson) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
          <Button type="button" className="min-h-[44px] min-w-[44px] px-4" disabled={picked === ''} onClick={add} data-testid="wake-sender-add">Add</Button>
        </div>
      )}
      {refused !== null && (
        <RecoveryNotice
          recovery={recovery('push.display-too-many', { focus: (): void => list.current?.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')?.focus() })}
          message={`${refused} Remove someone's to add another.`}
        />
      )}
    </div>
  );
}

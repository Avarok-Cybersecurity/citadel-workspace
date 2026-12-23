/**
 * The designer's rows per kind of wake: whether its notification names anything at all, and
 * if so, which of the sender, the kind and the account it names.
 */
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { KindRule, WakeKind, WakeRules, WakeShow } from '@/lib/push/wake-display';
import { withKind, withKindShown } from '@/lib/push/wake-rules-edit';

export const KIND_LABEL: Readonly<Record<WakeKind, { name: string; detail: string }>> = {
  Basic: { name: 'Notifications', detail: 'Someone wants you to know something.' },
  Persistent: { name: 'Needs your attention', detail: 'Stays on screen until you dismiss it, and marks the app\'s icon.' },
  Call: { name: 'Calls', detail: 'Stays on screen until you dismiss it, and marks the app\'s icon.' },
};

export const PART_LABEL: Readonly<Record<keyof WakeShow, string>> = {
  sender: 'Who sent it',
  type: 'What kind it is',
  header: 'Which account and workspace it is for',
};

export const PARTS: readonly (keyof WakeShow)[] = ['sender', 'type', 'header'];

interface PartsProps {
  id: string;
  show: WakeShow;
  disabled: boolean;
  onChange: (part: keyof WakeShow, on: boolean) => void;
}

/** The three things a notification may name, as checkboxes; shared with a person's own rule. */
export function ShownParts({ id, show, disabled, onChange }: PartsProps): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      {PARTS.map((part: keyof WakeShow) => (
        <div key={part} className="flex min-h-[44px] items-center gap-3">
          <Checkbox
            id={`${id}-${part}`}
            checked={show[part]}
            disabled={disabled}
            onCheckedChange={(checked: boolean | 'indeterminate'): void => onChange(part, checked === true)}
            data-testid={`${id}-${part}`}
          />
          <Label htmlFor={`${id}-${part}`} className="cursor-pointer text-sm font-normal">{PART_LABEL[part]}</Label>
        </div>
      ))}
    </div>
  );
}

interface KindRulesProps {
  kinds: readonly WakeKind[];
  rules: WakeRules;
  save: (next: WakeRules) => Promise<void>;
}

export function WakeKindRules({ kinds, rules, save }: KindRulesProps): JSX.Element {
  return (
    <div className="space-y-3">
      {kinds.map((kind: WakeKind) => {
        const rule: KindRule = rules.kinds[kind];
        const id: string = `wake-kind-${kind}`;
        return (
          <fieldset key={kind} className="space-y-2 rounded-md border border-border p-3" data-testid={id}>
            <legend className="px-1 text-sm font-medium text-foreground">{KIND_LABEL[kind].name}</legend>
            <p className="text-xs text-muted-foreground">{KIND_LABEL[kind].detail}</p>
            <div className="flex min-h-[44px] items-center justify-between gap-4">
              <Label htmlFor={`${id}-details`} className="text-sm font-normal">Show details</Label>
              <Switch
                id={`${id}-details`}
                checked={rule.details}
                onCheckedChange={(on: boolean): void => { void save(withKind(rules, kind, { details: on })); }}
                data-testid={`${id}-details`}
              />
            </div>
            {!rule.details && <p className="text-xs text-muted-foreground">Off: it says only &ldquo;Something new is waiting&rdquo;.</p>}
            <ShownParts id={id} show={rule.show} disabled={!rule.details} onChange={(part: keyof WakeShow, on: boolean): void => { void save(withKindShown(rules, kind, part, on)); }} />
          </fieldset>
        );
      })}
    </div>
  );
}

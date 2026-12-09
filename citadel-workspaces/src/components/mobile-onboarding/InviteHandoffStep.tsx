import { useId, useRef, useState } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { readHandedOffInvite, type PendingInvite } from '@/lib/mobile-onboarding/invite-handoff';
import type { OnboardingEvent } from '@/lib/mobile-onboarding/onboarding-machine';
import { OnboardingScreen, TAP } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone.handoff = AGENT_SETUP_COPY.phone.handoff;

/**
 * The installed app's first launch on a device whose browser storage it does not share: take
 * the invite over by paste or by typing. Reading the clipboard needs the tap, so it is a
 * button, and a refusal leaves the field to paste into by hand.
 */
export function InviteHandoffStep({ dispatch }: { dispatch: (e: OnboardingEvent) => void }): JSX.Element {
  const [value, setValue] = useState<string>('');
  const [problem, setProblem] = useState<string | null>(null);
  const fieldId: string = useId();
  const problemId: string = useId();
  // A problem is said by the field itself (aria-invalid and its description) and focus returns
  // there, the one place to fix it: the field and the skip below are the way on.
  const field: React.MutableRefObject<HTMLInputElement | null> = useRef<HTMLInputElement | null>(null);
  const complain = (problem: string): void => {
    setProblem(problem);
    field.current?.focus();
  };

  const accept = (raw: string): void => {
    const invite: PendingInvite | null = readHandedOffInvite(raw);
    if (invite === null) {
      setValue(raw);
      complain(COPY.invalid);
      return;
    }
    dispatch({ type: 'invite-handed-off', invite });
  };

  const paste = (): void => {
    navigator.clipboard.readText().then(accept, () => complain(COPY.pasteRefused));
  };

  return (
    <OnboardingScreen step="invite-handoff" heading={COPY.heading}>
      <p className="text-sm text-muted-foreground">{COPY.body}</p>
      <Button className={`${TAP} self-start`} onClick={paste} data-testid="handoff-paste">
        <ClipboardPaste aria-hidden="true" />{COPY.paste}
      </Button>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); accept(value); }}
      >
        <Label htmlFor={fieldId}>{COPY.fieldLabel}</Label>
        <Input
          id={fieldId}
          ref={field}
          data-testid="handoff-field"
          className="min-h-[44px]"
          value={value}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          aria-invalid={problem !== null}
          aria-describedby={problem !== null ? problemId : undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setValue(e.target.value); setProblem(null); }}
        />
        {problem !== null && <p id={problemId} data-testid="handoff-problem" className="text-sm text-destructive-emphasis">{problem}</p>}
        <Button type="submit" variant="outline" className={`${TAP} self-start`} data-testid="handoff-submit">{COPY.submit}</Button>
      </form>
      <Button variant="ghost" className={`${TAP} self-start px-0 text-muted-foreground`} data-testid="handoff-skip" onClick={() => dispatch({ type: 'handoff-skipped' })}>
        {COPY.skip}
      </Button>
    </OnboardingScreen>
  );
}

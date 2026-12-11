/**
 * Removing an install: whether its stored data goes too has no default. Uninstall stays disabled
 * until the person has chosen, so nobody deletes an app's data, or keeps it, without saying so.
 * Opened, it takes focus, so a keyboard or screen reader user is told what is asked; Escape is
 * Cancel. Its words are the caller's (`uninstallWords` for an app; a chat names its own).
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/** What the confirmation says: its question, its button, and what keeping or deleting the data means. */
export interface UninstallWords {
  question: string;
  go: string;
  keep: string;
  purge: string;
}

export const uninstallWords = (appName: string): UninstallWords => ({
  question: `Uninstall ${appName}?`,
  go: 'Uninstall',
  keep: 'Installing it again later finds what it saved.',
  purge: 'Everything it saved for this install is removed for good.',
});

interface UninstallConfirmProps {
  words: UninstallWords;
  onConfirm: (purgeStorage: boolean) => void;
  onCancel: () => void;
  busy: boolean;
}

export function UninstallConfirm({ words, onConfirm, onCancel, busy }: UninstallConfirmProps): JSX.Element {
  const [purge, setPurge] = useState<boolean | null>(null);
  const box: React.RefObject<HTMLFieldSetElement> = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  // Escape anywhere inside is Cancel, as it is in a dialog; not while the removal runs.
  useEffect(() => {
    const el: HTMLFieldSetElement | null = box.current;
    if (el === null) return undefined;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onCancel(); } };
    el.addEventListener('keydown', onKey);
    return (): void => el.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  const option = (value: boolean, label: string, detail: string): JSX.Element => {
    const id: string = `apps-uninstall-${value ? 'purge' : 'keep'}`;
    return (
      <label htmlFor={id} className="flex min-h-[44px] cursor-pointer items-start gap-[10px] rounded-md px-[8px] py-[6px] hover:bg-muted/50">
        <input id={id} type="radio" name="apps-uninstall-data" className="mt-[4px] h-[18px] w-[18px] shrink-0" checked={purge === value} onChange={() => setPurge(value)} data-testid={id} />
        <span className="flex flex-col text-sm text-foreground">
          {label}
          <span className="text-xs text-muted-foreground">{detail}</span>
        </span>
      </label>
    );
  };
  return (
    <fieldset ref={box} tabIndex={-1} className="flex flex-col gap-[6px] rounded-lg border border-border p-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="apps-uninstall-confirm">
      <legend className="px-[4px] text-sm font-medium text-foreground">{words.question}</legend>
      {option(false, 'Keep its data', words.keep)}
      {option(true, 'Delete its data', words.purge)}
      <div className="flex flex-wrap gap-[8px] pt-1">
        <Button variant="outline" className="min-h-[44px]" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="destructive" className="min-h-[44px]" disabled={purge === null || busy} onClick={() => { if (purge !== null) onConfirm(purge); }} data-testid="apps-uninstall-go">
          {words.go}
        </Button>
      </div>
    </fieldset>
  );
}

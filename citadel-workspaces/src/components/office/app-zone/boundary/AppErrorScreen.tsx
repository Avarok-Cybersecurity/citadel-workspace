/**
 * What an app that failed shows in its own place, and nowhere else: its name, what happened in a
 * member's words, the details folded away, "Reload app", and "Uninstall" for a member who may
 * (uninstall-choice.ts), through the marketplace's own confirmation (UninstallConfirm.tsx).
 * Works at 390px; every control is at least 44px tall.
 */
import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UninstallConfirm, uninstallWords } from '@/components/citadel-apps/marketplace/UninstallConfirm';
import { AppStopped } from './app-failure';
import type { Uninstall } from './uninstall-choice';

interface AppErrorScreenProps {
  readonly name: string;
  readonly failure: Error;
  readonly onReload: () => void;
  readonly uninstall: Uninstall | null;
}

type Removal = { kind: 'idle' } | { kind: 'confirming' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'refused'; why: string };

export function AppErrorScreen({ name, failure, onReload, uninstall }: AppErrorScreenProps): JSX.Element {
  const [removal, setRemoval] = useState<Removal>({ kind: 'idle' });
  const unloaded: boolean = failure instanceof AppStopped && !failure.ran;
  const title: string = unloaded ? `${name} could not be loaded` : `${name} stopped`;
  const said: string = failure instanceof AppStopped ? failure.message : `${name} ran into a problem and was stopped.`;
  const remove = (purge: boolean): void => {
    if (uninstall === null) return;
    setRemoval({ kind: 'busy' });
    uninstall(purge).then((why: string | null): void => setRemoval(why === null ? { kind: 'done' } : { kind: 'refused', why }), (e: unknown): void => {
      console.error(`[apps] uninstalling ${name} failed`, e);
      setRemoval({ kind: 'refused', why: 'the server did not answer' });
    });
  };
  return (
    <section role="alert" aria-label={title} data-testid="app-error-screen"
      className="mx-auto flex w-full min-w-0 max-w-xl flex-col gap-[12px] rounded-xl border border-destructive/40 bg-surface p-[16px] text-foreground">
      <div className="flex min-w-0 items-start gap-[10px]">
        <AlertTriangle className="mt-[2px] h-5 w-5 shrink-0 text-destructive-emphasis" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-[4px]">
          <h2 className="break-words text-base font-semibold">{title}</h2>
          <p className="break-words text-sm text-muted-foreground">{said} The rest of the workspace is unaffected.</p>
        </div>
      </div>
      <details className="min-w-0 text-sm">
        <summary className="flex min-h-[44px] cursor-pointer items-center text-muted-foreground">Details</summary>
        <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-[8px] text-xs" data-testid="app-error-details">{`${failure.name}: ${failure.message}`}</pre>
      </details>
      {removal.kind === 'done' && <p role="status" className="text-sm">{name} was uninstalled.</p>}
      {removal.kind === 'refused' && <p role="status" className="break-words text-sm text-destructive-emphasis">{name} was not uninstalled: {removal.why}.</p>}
      {(removal.kind === 'confirming' || removal.kind === 'busy') && uninstall !== null ? (
        <UninstallConfirm words={uninstallWords(name)} busy={removal.kind === 'busy'} onCancel={(): void => setRemoval({ kind: 'idle' })} onConfirm={remove} />
      ) : removal.kind !== 'done' && (
        <div className="flex flex-wrap gap-[8px]">
          <Button className="min-h-[44px]" onClick={onReload} data-testid="app-error-reload">{unloaded ? 'Try again' : 'Reload app'}</Button>
          {uninstall !== null && (
            <Button variant="outline" className="min-h-[44px]" onClick={(): void => setRemoval({ kind: 'confirming' })} data-testid="app-error-uninstall">Uninstall</Button>
          )}
        </div>
      )}
    </section>
  );
}

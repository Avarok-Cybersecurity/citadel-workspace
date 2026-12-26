/**
 * The call's Output control: which speaker the call plays through. Drawn only where the browser
 * can route an element's audio (lib/call/audio-output); a desktop menu, or an in-flow list in the
 * phone's tray.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DEFAULT_OUTPUT_LABEL, canChooseOutput, chosenOutput, listOutputs, outputLabel, type AudioOutput } from '@/lib/call/audio-output';
import { warnLog } from '@/lib/debug-config';
import { cn } from '@/lib/utils';
import { CALL_BUTTON_SIZE } from './CallToggleButton';

/** Whether this browser offers the control at all. */
export function outputControlOffered(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && canChooseOutput(HTMLMediaElement.prototype);
}

/** The speakers, read when the control opens (a list read once goes stale as headphones come and go). */
function useAudioOutputs(open: boolean): AudioOutput[] {
  const [outputs, setOutputs] = useState<AudioOutput[]>([{ id: '', label: DEFAULT_OUTPUT_LABEL }]);
  useEffect(() => {
    if (!open || typeof navigator === 'undefined' || navigator.mediaDevices === undefined) return undefined;
    let current: boolean = true;
    listOutputs(navigator.mediaDevices)
      .then((next: AudioOutput[]): void => { if (current) setOutputs(next); })
      .catch((error: unknown): void => warnLog('Call', 'could not list speakers:', error instanceof Error ? error.message : String(error)));
    return (): void => { current = false; };
  }, [open]);
  return outputs;
}

export function useChosenOutput(): string {
  return useSyncExternalStore(chosenOutput.subscribe, chosenOutput.get);
}

export function CallOutputMenu(): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const outputs: AudioOutput[] = useAudioOutputs(open);
  const chosen: string = useChosenOutput();
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Output" title={`Output: ${outputLabel(outputs, chosen)}`} data-testid="call-output"
          className={cn(CALL_BUTTON_SIZE.desktop, 'shrink-0 rounded-full bg-surface text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-surface/80')}>
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px]">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Play the call through</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={chosen} onValueChange={(id: string): void => chosenOutput.set(id)}>
          {outputs.map((o: AudioOutput) => (
            <DropdownMenuRadioItem key={o.id || 'default'} value={o.id} className="min-h-[36px]">{o.label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same choice as in-flow rows, for the phone's tray: nothing floats over the conversation. */
export function CallOutputList({ onChosen }: { onChosen: () => void }): JSX.Element {
  const outputs: AudioOutput[] = useAudioOutputs(true);
  const chosen: string = useChosenOutput();
  return (
    <div role="radiogroup" aria-label="Play the call through" className="mt-2 flex flex-col gap-1" data-testid="call-output-list">
      {outputs.map((o: AudioOutput) => (
        <button key={o.id || 'default'} type="button" role="radio" aria-checked={o.id === chosen}
          onClick={(): void => { chosenOutput.set(o.id); onChosen(); }}
          className="flex min-h-[44px] items-center gap-2 rounded-lg bg-surface px-3 text-left text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Check className={cn('h-4 w-4 shrink-0', o.id === chosen ? 'text-primary-accent' : 'invisible')} aria-hidden="true" />
          <span className="truncate">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

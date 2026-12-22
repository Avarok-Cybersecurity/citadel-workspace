/**
 * Choose the microphone a live call takes sound from, without leaving the call. Opened from the
 * silent-microphone notice; fetched only then (CallHealthNotice lazy-loads it).
 *
 * In-flow rows rather than a menu, as the output list in the phone's tray: on a 390px screen a
 * floating menu covers the very notice that explains it.
 */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useCall } from '@/lib/call/call-context';
import { chosenInput, listInputs, type AudioInput } from '@/lib/call/audio-input';
import type { CallHealth } from '@/lib/call/call-health';
import type { CaptureFailure } from '@/lib/call/media-capture';
import { warnLog } from '@/lib/debug-config';
import { cn } from '@/lib/utils';

export interface MicrophoneListProps {
  /** Null while the devices are being read. */
  inputs: AudioInput[] | null;
  chosen: string;
  onChoose: (id: string) => void;
  /** What happened to the last choice, read out politely. */
  said: string;
}

export function MicrophoneList({ inputs, chosen, onChoose, said }: MicrophoneListProps): JSX.Element {
  return (
    <div className="mt-2 w-full" data-testid="call-microphone-chooser">
      <div role="radiogroup" aria-label="Take sound from" className="flex flex-col gap-1">
        {inputs === null ? <p className="text-sm text-muted-foreground">Looking for microphones…</p> : inputs.map((input: AudioInput) => (
          <button key={input.id || 'default'} type="button" role="radio" aria-checked={input.id === chosen} onClick={(): void => onChoose(input.id)}
            data-testid="call-microphone-option"
            className="flex min-h-[44px] items-center gap-2 rounded-lg bg-surface px-3 text-left text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-[36px]">
            <Check className={cn('h-4 w-4 shrink-0', input.id === chosen ? 'text-primary-accent' : 'invisible')} aria-hidden="true" />
            <span className="min-w-0 truncate">{input.label}</span>
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-1 text-sm text-muted-foreground empty:hidden" data-testid="call-microphone-said">{said}</p>
    </div>
  );
}

/** The live list: the devices read when it opens, the call's own device marked, a choice applied to the call. */
export function MicrophoneChooser(): JSX.Element {
  const { health } = useCall();
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [chosen, setChosen] = useState<string>('');
  const [said, setSaid] = useState<string>('');
  useEffect(() => {
    let current: boolean = true;
    listInputs(navigator.mediaDevices)
      .then((next: AudioInput[]): void => {
        if (!current) return;
        setInputs(next);
        setChosen(chosenInput(next, health()?.microphoneId() ?? null));
      })
      .catch((error: unknown): void => {
        warnLog('Call', 'could not list microphones:', error instanceof Error ? error.message : String(error));
        if (current) { setInputs([]); setSaid('The microphones on this device could not be listed.'); }
      });
    return (): void => { current = false; };
  }, [health]);
  const choose = (id: string): void => {
    const call: CallHealth | null = health();
    if (call === null) return;
    setSaid('Switching…');
    void call.chooseMicrophone(id).then((failure: CaptureFailure | null): void => {
      if (failure === null) { setChosen(id); setSaid('Switched. Say something to check.'); } else setSaid(failure.message);
    }, (error: unknown): void => {
      warnLog('Call', 'could not switch microphone:', error instanceof Error ? error.message : String(error));
      setSaid('That microphone could not be used.');
    });
  };
  return <MicrophoneList inputs={inputs} chosen={chosen} onChoose={choose} said={said} />;
}

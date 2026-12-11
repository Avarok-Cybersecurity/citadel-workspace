import { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { loadCallSoundSettings, saveCallSoundSettings } from '@/lib/call/call-sound-preferences';
import { SETTING_ROW } from './setting-row';

/**
 * Whether a call rings on this device. Saved on change, as the privacy switches are: it is a
 * device preference, with no form to wait on.
 */
export function CallSoundsRow(): JSX.Element {
  const [enabled, setEnabled] = useState<boolean>((): boolean => loadCallSoundSettings().enabled);
  const change = (next: boolean): void => {
    setEnabled(next);
    saveCallSoundSettings({ enabled: next });
  };
  return (
    <div className={SETTING_ROW}>
      <div className="min-w-0">
        {/* htmlFor/id, not proximity: a Switch is a button with no text of its own. */}
        <Label htmlFor="call-sounds">Call sounds</Label>
        <p id="call-sounds-description" className="text-xs text-muted-foreground">
          Ring for incoming calls and while waiting for someone to answer.
        </p>
      </div>
      <Switch id="call-sounds" aria-describedby="call-sounds-description" checked={enabled} onCheckedChange={change} data-testid="call-sounds-toggle" />
    </div>
  );
}

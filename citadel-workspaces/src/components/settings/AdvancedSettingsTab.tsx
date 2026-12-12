/**
 * Settings -> Advanced: what this device shows beyond what using the product needs. Dev mode is
 * per device (lib/dev-mode.ts) and off until turned on here.
 */
import { useId, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { useDevMode } from '@/hooks/use-dev-mode';
import { devMode } from '@/lib/dev-mode-device';
import { describeFailure } from '@/lib/failure-message';
import { SETTING_ROW } from './setting-row';

export function AdvancedSettingsTab(): JSX.Element {
  const on: boolean | null = useDevMode();
  const [error, setError] = useState<string | null>(null);
  const switchId: string = useId();
  const hintId: string = useId();
  const change = (next: boolean): void => {
    setError(null);
    devMode.change(next).catch((e: unknown): void => { setError(describeFailure(e, 'Dev mode was not saved.')); });
  };
  return (
    <div data-testid="settings-advanced">
      <section className={SETTING_ROW}>
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0">
            <label htmlFor={switchId} className="text-sm font-medium text-foreground">Dev mode</label>
            <p id={hintId} className="text-xs text-muted-foreground">
              Shows internals on this device, such as whether this tab leads the others or follows. For this device only.
            </p>
            {error !== null && <p role="alert" className="mt-1 text-xs text-destructive-emphasis">{error}</p>}
          </div>
        </div>
        <Switch id={switchId} checked={on === true} disabled={on === null} aria-describedby={hintId} data-testid="dev-mode-switch" onCheckedChange={change} />
      </section>
    </div>
  );
}

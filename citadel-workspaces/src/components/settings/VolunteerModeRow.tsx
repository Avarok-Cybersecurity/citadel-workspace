/**
 * Settings → Volunteer → General: "Volunteer Mode", with the green heart (VOLUNTEER-RELAY.md
 * §4.1). Off until the member turns it on. When on: calls, and what it is doing now. An agent that
 * cannot forward shows the row disabled, saying why; an in-page agent, which forwards only while
 * its tab runs, says so. On a phone the switch stays on the title line
 * and the controls go full width; every target is sized in px (the root is 14px). The limits are
 * on the Network tab.
 */
import type { VolunteerMode, VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { HeartHandshake, Lock } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import type { VolunteerActivity } from '@/lib/volunteer/tunnels';
import { SETTING_BLOCK } from './setting-row';
import { VolunteerStatus } from './volunteer/VolunteerStatus';

interface Props {
  settings: VolunteerSettings;
  canVolunteer: boolean;
  pausesInBackground: boolean;
  activity: VolunteerActivity;
  saving: boolean;
  onChange: (next: VolunteerSettings) => void;
}

export function VolunteerModeRow({ settings, canVolunteer, pausesInBackground, activity, saving, onChange }: Props): JSX.Element {
  const mode: VolunteerMode = settings.mode;
  const set = (next: Partial<VolunteerMode>): void => onChange({ ...settings, mode: { ...mode, ...next } });
  const on: boolean = canVolunteer && mode.enabled;
  return (
    <div className={SETTING_BLOCK} data-testid="volunteer-mode-setting" data-on={on}>
      <div className="flex items-start justify-between gap-[16px]">
        <div className="flex min-w-0 gap-[10px]">
          <HeartHandshake className="mt-[2px] h-[20px] w-[20px] shrink-0 text-success-emphasis" aria-hidden="true" data-testid="volunteer-heart" />
          <div className="min-w-0 space-y-[4px]">
            <Label htmlFor="volunteer-mode" className="cursor-pointer font-medium text-foreground">{VOLUNTEER_COPY.title}</Label>
            <p className="text-xs text-muted-foreground">{VOLUNTEER_COPY.what}</p>
            <p className="flex gap-[6px] text-xs text-muted-foreground">
              <Lock className="mt-[1px] h-[12px] w-[12px] shrink-0" aria-hidden="true" />
              <span>{VOLUNTEER_COPY.privacy}</span>
            </p>
            {canVolunteer && pausesInBackground && <p className="text-xs text-muted-foreground" data-testid="volunteer-background">{VOLUNTEER_COPY.background}</p>}
            {!canVolunteer && <p className="text-xs text-muted-foreground" data-testid="volunteer-cannot">{VOLUNTEER_COPY.cannot}</p>}
          </div>
        </div>
        <Switch id="volunteer-mode" checked={on} disabled={!canVolunteer || saving}
          onCheckedChange={(enabled: boolean): void => set({ enabled })} />
      </div>
      {on && (
        <div className="space-y-[12px] pl-0 sm:pl-[30px]" data-testid="volunteer-mode-controls">
          <Label htmlFor="volunteer-calls" className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm">
            <Checkbox id="volunteer-calls" checked={mode.help_with_calls} disabled={saving}
              onCheckedChange={(c: boolean | 'indeterminate'): void => set({ help_with_calls: c === true })} />
            {VOLUNTEER_COPY.calls}
          </Label>
          <VolunteerStatus activity={activity} tunnelLimit={mode.limits.network.tunnels.total} saving={saving}
            onStop={(): void => set({ enabled: false })} />
        </div>
      )}
    </div>
  );
}

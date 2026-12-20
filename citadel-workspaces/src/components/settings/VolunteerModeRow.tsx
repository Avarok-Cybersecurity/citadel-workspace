/**
 * Settings → Connections: "Volunteer Mode", with the green heart (VOLUNTEER-RELAY.md §4.1). Off
 * until the member turns it on. When on: the bandwidth limit, calls, what it is doing now with
 * "Stop now" while it helps anyone, and the last starts and stops. An agent that cannot forward
 * shows the row disabled, saying why. On a phone the switch stays on the title line and the
 * controls go full width; every target is sized in px (the root is 14px).
 */
import { useEffect, useRef, useState } from 'react';
import type { VolunteerBandwidth, VolunteerMode, VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { HeartHandshake, Lock } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { rosterPeerName } from '@/lib/roster-peer-name';
import { amountCopy, BANDWIDTH_COPY, BANDWIDTHS, STOP_REASON_COPY, VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import type { RecentEntry, VolunteerActivity } from '@/lib/volunteer/tunnels';
import { SETTING_BLOCK } from './setting-row';

/** The count is announced at most this often, so a busy volunteer does not talk over everything. */
const ANNOUNCE_EVERY_MS: number = 10_000;

function liveLine(activity: VolunteerActivity): string {
  const n: number = activity.helping.size;
  return n === 0 ? VOLUNTEER_COPY.idle : VOLUNTEER_COPY.helping(n, amountCopy(activity.forwardedBytes));
}

/** `text`, changed for screen readers no more than once per ANNOUNCE_EVERY_MS. */
function useThrottled(text: string): string {
  const [said, setSaid] = useState<string>(text);
  const last: React.MutableRefObject<number> = useRef<number>(0);
  useEffect((): (() => void) => {
    const wait: number = Math.max(0, last.current + ANNOUNCE_EVERY_MS - Date.now());
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => { last.current = Date.now(); setSaid(text); }, wait);
    return (): void => clearTimeout(timer);
  }, [text]);
  return said;
}

function entryLine(entry: RecentEntry): string {
  const [a, b] = entry.between.map(rosterPeerName);
  return entry.stopped === null
    ? VOLUNTEER_COPY.started(a, b)
    : VOLUNTEER_COPY.stopped(a, b, STOP_REASON_COPY[entry.stopped.reason], amountCopy(entry.stopped.bytes));
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface Props {
  settings: VolunteerSettings;
  canVolunteer: boolean;
  activity: VolunteerActivity;
  saving: boolean;
  onChange: (next: VolunteerSettings) => void;
}

export function VolunteerModeRow({ settings, canVolunteer, activity, saving, onChange }: Props): JSX.Element {
  const mode: VolunteerMode = settings.mode;
  const set = (next: Partial<VolunteerMode>): void => onChange({ ...settings, mode: { ...mode, ...next } });
  const live: string = liveLine(activity);
  const announced: string = useThrottled(live);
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
            {!canVolunteer && <p className="text-xs text-muted-foreground" data-testid="volunteer-cannot">{VOLUNTEER_COPY.cannot}</p>}
          </div>
        </div>
        <Switch id="volunteer-mode" checked={on} disabled={!canVolunteer || saving}
          onCheckedChange={(enabled: boolean): void => set({ enabled })} />
      </div>
      {on && (
        <div className="space-y-[12px] pl-0 sm:pl-[30px]" data-testid="volunteer-mode-controls">
          <div className="space-y-[6px]">
            <p className="text-sm" id="volunteer-bandwidth">{VOLUNTEER_COPY.bandwidth}</p>
            <RadioGroup value={mode.bandwidth} aria-labelledby="volunteer-bandwidth" disabled={saving}
              onValueChange={(v: string): void => { const b: VolunteerBandwidth | undefined = BANDWIDTHS.find((x: VolunteerBandwidth): boolean => x === v); if (b) set({ bandwidth: b }); }}
              className="grid grid-cols-3 gap-[8px] sm:flex sm:flex-wrap">
              {BANDWIDTHS.map((b: VolunteerBandwidth): JSX.Element => (
                <Label key={b} htmlFor={`volunteer-bw-${b}`} className="flex min-h-[44px] cursor-pointer items-center justify-center gap-[8px] whitespace-nowrap rounded-md border border-border px-[8px] text-sm sm:px-[12px]">
                  <RadioGroupItem id={`volunteer-bw-${b}`} value={b} />{BANDWIDTH_COPY[b]}
                </Label>
              ))}
            </RadioGroup>
          </div>
          <Label htmlFor="volunteer-calls" className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm">
            <Checkbox id="volunteer-calls" checked={mode.help_with_calls} disabled={saving}
              onCheckedChange={(c: boolean | 'indeterminate'): void => set({ help_with_calls: c === true })} />
            {VOLUNTEER_COPY.calls}
          </Label>
          <div className="flex flex-wrap items-center justify-between gap-[8px]">
            <p className="text-sm" data-testid="volunteer-live">
              <span aria-hidden="true" className={activity.helping.size > 0 ? 'text-success-emphasis' : 'text-muted-foreground'}>● </span>{live}
            </p>
            <span className="sr-only" aria-live="polite">{announced}</span>
            {activity.helping.size > 0 && (
              <Button variant="outline" className="min-h-[44px]" disabled={saving} onClick={(): void => set({ enabled: false })} data-testid="volunteer-stop">
                {VOLUNTEER_COPY.stop}
              </Button>
            )}
          </div>
          {activity.recent.length > 0 && (
            <div className="space-y-[4px]" data-testid="volunteer-recent">
              <p className="text-xs font-medium text-muted-foreground">{VOLUNTEER_COPY.recent}</p>
              <ul className="space-y-[2px] text-xs text-muted-foreground">
                {activity.recent.map((entry: RecentEntry, i: number): JSX.Element => (
                  <li key={`${entry.at}-${i}`} className="break-words"><span className="tabular-nums">{timeOf(entry.at)}</span>  {entryLine(entry)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

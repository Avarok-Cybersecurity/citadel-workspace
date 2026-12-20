/**
 * "Connect through volunteers" (VOLUNTEER-RELAY.md §4.1, endpoint consent): whether a workspace
 * member both peers reach may carry this account's encrypted traffic when nothing direct works.
 * Disclosed here and on the path chip ("Via Sam (volunteer)").
 */
import type { PeerRelayConsent, VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { CONSENT_COPY } from '@/lib/volunteer/copy';
import { SETTING_BLOCK } from './setting-row';

const CHOICES: readonly PeerRelayConsent[] = ['workspace', 'never'];

export function PeerRelayConsentRow({ settings, saving, onChange }: {
  settings: VolunteerSettings; saving: boolean; onChange: (next: VolunteerSettings) => void;
}): JSX.Element {
  return (
    <div className={SETTING_BLOCK} data-testid="peer-relay-consent-setting">
      <div className="min-w-0">
        <p className="text-sm font-medium" id="peer-relay-consent">{CONSENT_COPY.title}</p>
        <p className="text-xs text-muted-foreground">{CONSENT_COPY.why}</p>
      </div>
      <RadioGroup value={settings.relay_use} aria-labelledby="peer-relay-consent" disabled={saving} className="space-y-1"
        onValueChange={(v: string): void => { const c: PeerRelayConsent | undefined = CHOICES.find((x: PeerRelayConsent): boolean => x === v); if (c) onChange({ ...settings, relay_use: c }); }}>
        {CHOICES.map((c: PeerRelayConsent): JSX.Element => (
          <Label key={c} htmlFor={`peer-relay-${c}`} className="flex min-h-[44px] cursor-pointer items-center gap-[10px]">
            <RadioGroupItem id={`peer-relay-${c}`} value={c} />
            <span className="min-w-0"><span className="block text-sm">{CONSENT_COPY.choices[c].label}</span>
              <span className="block text-xs text-muted-foreground">{CONSENT_COPY.choices[c].hint}</span></span>
          </Label>
        ))}
      </RadioGroup>
    </div>
  );
}

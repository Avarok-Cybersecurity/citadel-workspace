/**
 * The invitation to volunteer, as a slide: the picture of Alice, Bob, Charlie and their server,
 * the case for it in plain words, and Volunteer Mode's switch right there in its settings row. The
 * switch changes the one Volunteer Mode the agent holds (useToastedVolunteerSettings), exactly as
 * Settings, Volunteer does; it starts off, and only the member turns it on.
 */
import { useId } from 'react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { HeartHandshake, Lock, Route } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { Slide } from '@/components/slideshow/slide';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import { VOLUNTEER_FEATURE_ID, VOLUNTEER_INVITE_COPY, VOLUNTEER_INVITE_IMAGE } from '@/lib/new-features/volunteer-invite';

const ICON: string = 'mt-[3px] h-[16px] w-[16px] shrink-0 text-muted-foreground';

function VolunteerInviteBody(): JSX.Element {
  return (
    <>
      <p>{VOLUNTEER_INVITE_COPY.lead}</p>
      <p className="flex gap-[10px]"><Lock className={ICON} aria-hidden="true" /><span>{VOLUNTEER_INVITE_COPY.sealed}</span></p>
      <p className="flex gap-[10px]"><Route className={ICON} aria-hidden="true" /><span>{VOLUNTEER_INVITE_COPY.familiar}</span></p>
    </>
  );
}

interface ToggleProps {
  settings: VolunteerSettings;
  saving: boolean;
  pausesInBackground: boolean;
  onChange: (next: VolunteerSettings) => void;
}

/** The whole row is the switch's 44px target; the switch is named by its title alone. */
export function VolunteerInviteToggle({ settings, saving, pausesInBackground, onChange }: ToggleProps): JSX.Element {
  const id: string = useId();
  return (
    <Label htmlFor={`${id}-switch`} className="flex min-h-[44px] cursor-pointer items-center justify-between gap-[12px]" data-testid="volunteer-invite-row">
      <span className="flex min-w-0 items-start gap-[10px]" data-testid="volunteer-invite-words">
        <HeartHandshake className="mt-[1px] h-[20px] w-[20px] shrink-0 text-success-emphasis" aria-hidden="true" />
        <span className="min-w-0">
          <span id={`${id}-title`} className="block text-[14px] font-medium leading-[20px] text-foreground">{VOLUNTEER_INVITE_COPY.toggle}</span>
          <span id={`${id}-hint`} className="block text-[12px] font-normal leading-[18px] text-muted-foreground">
            {VOLUNTEER_INVITE_COPY.toggleHint}{pausesInBackground ? ` ${VOLUNTEER_COPY.background}` : ''}
          </span>
        </span>
      </span>
      <Switch id={`${id}-switch`} aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`}
        checked={settings.mode.enabled} disabled={saving} data-testid="volunteer-invite-switch"
        onCheckedChange={(enabled: boolean): void => onChange({ ...settings, mode: { ...settings.mode, enabled } })} />
    </Label>
  );
}

export function volunteerInviteSlide(toggle: ToggleProps): Slide {
  return {
    id: VOLUNTEER_FEATURE_ID,
    name: VOLUNTEER_INVITE_COPY.slideName,
    image: { src: VOLUNTEER_INVITE_IMAGE.animated, stillSrc: VOLUNTEER_INVITE_IMAGE.still, alt: VOLUNTEER_INVITE_IMAGE.alt, width: VOLUNTEER_INVITE_IMAGE.width, height: VOLUNTEER_INVITE_IMAGE.height },
    body: <VolunteerInviteBody />,
    settings: <VolunteerInviteToggle {...toggle} />,
  };
}

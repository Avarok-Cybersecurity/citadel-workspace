/**
 * The new-features modal's invitation to volunteer, as the app draws it (the real slide, switch and
 * picture, which serve.mjs copies from public/new-features), and SlideshowModal on its own with
 * three slides: a picture, a long name with a settings row, and text alone.
 */
import { useState } from 'react';
import { NewFeaturesModal } from '@/components/new-features/NewFeaturesModal';
import { volunteerInviteSlide } from '@/components/new-features/volunteer/VolunteerInviteSlide';
import { SlideshowModal } from '@/components/slideshow/SlideshowModal';
import { Switch } from '@/components/ui/switch';
import { VOLUNTEER_INVITE_IMAGE } from '@/lib/new-features/volunteer-invite';

const limits = { network: { bandwidth_kbps: { total: 5_000, per_peer: 2_000 }, tunnels: { total: 4, per_peer: 3 } } };
/** @type {import('citadel-internal-service-wasm-client').VolunteerSettings} */
const OFF = { mode: { enabled: false, limits, help_with_calls: false, vpn_relay: false, vpn_limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: 'Unlimited' } } }, relay_use: 'workspace' };

function Invitation({ inPage }) {
  const [settings, setSettings] = useState(OFF);
  const [open, setOpen] = useState(true);
  const slide = volunteerInviteSlide({ settings, saving: false, pausesInBackground: inPage, onChange: setSettings });
  return (
    <>
      <p data-testid="closed-with">{open ? '' : 'closed'}</p>
      <NewFeaturesModal open={open} slides={[slide]} onClose={() => setOpen(false)} />
    </>
  );
}

const LABELS = {
  skip: 'Skip', next: 'Next', finish: 'Finish', previousSlide: 'Previous slide', nextSlide: 'Next slide',
  pauseAnimation: 'Pause animation', playAnimation: 'Play animation',
  position: (n, count, name) => `Slide ${n} of ${count}: ${name}`,
};

function Three() {
  /** True while open; then how it was closed. */
  const [open, setOpen] = useState(/** @type {true | import('@/components/slideshow/slide').SlideshowExit} */ (true));
  const [on, setOn] = useState(false);
  const slides = [
    { id: 'one', name: 'A picture first', body: <p>Text under a picture.</p>, settings: null,
      image: { src: VOLUNTEER_INVITE_IMAGE.animated, stillSrc: VOLUNTEER_INVITE_IMAGE.still, alt: VOLUNTEER_INVITE_IMAGE.alt, width: VOLUNTEER_INVITE_IMAGE.width, height: VOLUNTEER_INVITE_IMAGE.height } },
    { id: 'two', name: 'A much longer slide name that has to wrap onto a second line on a phone', image: null,
      body: <p>Settings below this text. {'Words that keep going. '.repeat(8)}</p>,
      settings: (
        <label htmlFor="three-switch" className="flex min-h-[44px] items-center justify-between gap-[12px] text-[14px]" data-testid="three-setting">
          <span>A setting this slide needs</span>
          <Switch id="three-switch" checked={on} onCheckedChange={setOn} />
        </label>
      ) },
    { id: 'three', name: 'Text alone', image: null, body: <p>The last slide.</p>, settings: null },
  ];
  return (
    <>
      <p data-testid="closed-with">{open === true ? '' : open}</p>
      <SlideshowModal open={open === true} title="Window name" slides={slides} labels={LABELS} onClose={(exit) => setOpen(exit)} testId="three-slides" />
    </>
  );
}

export const NEW_FEATURES_SCENARIOS = {
  'new-features-volunteer': () => <Invitation inPage={false} />,
  'new-features-volunteer-in-page': () => <Invitation inPage />,
  'slideshow-three': () => <Three />,
};

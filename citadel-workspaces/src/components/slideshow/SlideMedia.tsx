/**
 * A slide's picture: the app's skeleton holds its exact shape until it has loaded, so nothing
 * moves when it lands. An animated one plays only where motion is allowed (useMotionTier: the
 * OS's reduced motion and Animations off both mean still) and can always be paused, since it loops
 * for longer than five seconds (WCAG 2.2.2). Still means the first frame, as its own file: an
 * animated GIF cannot be told to stop. A picture that does not load is left out, and said.
 */
import { useState } from 'react';
import { Pause, Play } from './slideshow-icons';
import { Skeleton } from '@/components/ui/skeleton';
import { useMotionTier } from '@/hooks/use-motion-tier';
import type { MotionTier } from '@/lib/motion-tier';
import type { SlideImage, SlideshowLabels } from './slide';

type Choice = 'as-motion-allows' | 'play' | 'pause';

/** The most of the screen's height a picture takes: narrowed, never cropped, so a short laptop screen keeps the text and its settings in view. */
const TALLEST_SHARE: number = 0.28;

interface Props {
  image: SlideImage;
  labels: Pick<SlideshowLabels, 'pauseAnimation' | 'playAnimation'>;
}

export function SlideMedia({ image, labels }: Props): JSX.Element | null {
  const tier: MotionTier = useMotionTier();
  const [choice, setChoice] = useState<Choice>('as-motion-allows');
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<boolean>(false);
  const playing: boolean = choice === 'as-motion-allows' ? tier !== 'off' : choice === 'play';
  const src: string = playing ? image.src : image.stillSrc;
  if (failed) return null;
  return (
    <figure className="relative mx-auto overflow-hidden rounded-[14px] border border-border bg-muted"
      style={{ aspectRatio: `${image.width} / ${image.height}`, width: `min(100%, calc(var(--app-height, 100dvh) * ${TALLEST_SHARE} * ${image.width / image.height}))` }} data-testid="slide-media" data-playing={playing}>
      {loaded !== src && <Skeleton className="absolute inset-0 h-full w-full rounded-none" data-testid="slide-media-skeleton" />}
      <img src={src} alt={image.alt} width={image.width} height={image.height} decoding="async"
        className="block h-full w-full object-cover" data-testid="slide-media-image"
        onLoad={(): void => setLoaded(src)}
        onError={(): void => { console.warn(`[slideshow] the picture ${src} did not load; the slide goes on without it`); setFailed(true); }} />
      <button type="button" onClick={(): void => setChoice(playing ? 'pause' : 'play')}
        aria-label={playing ? labels.pauseAnimation : labels.playAnimation}
        className="absolute right-[8px] top-[8px] inline-flex h-[44px] w-[44px] items-center justify-center rounded-full bg-background/85 text-foreground shadow-md ring-1 ring-border backdrop-blur-sm transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="slide-media-toggle">
        {playing ? <Pause className="h-[18px] w-[18px]" aria-hidden="true" /> : <Play className="h-[18px] w-[18px]" aria-hidden="true" />}
      </button>
    </figure>
  );
}

/** The new-features modal's own words: its name and the slideshow's controls. */
import type { SlideshowLabels } from '@/components/slideshow/slide';

export const NEW_FEATURES_TITLE: string = 'What’s new';

export const NEW_FEATURES_LABELS: SlideshowLabels = {
  skip: 'Skip',
  next: 'Next',
  finish: 'Finish',
  previousSlide: 'Previous feature',
  nextSlide: 'Next feature',
  pauseAnimation: 'Pause animation',
  playAnimation: 'Play animation',
  position: (number: number, count: number, name: string): string => `Feature ${number} of ${count}: ${name}`,
};

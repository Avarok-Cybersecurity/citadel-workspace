/**
 * SlideshowModal, specialised for announcing what is new: its name and controls are fixed here
 * (lib/new-features/copy.ts); the slides come from the features that are due (registry.ts).
 */
import { SlideshowModal } from '@/components/slideshow/SlideshowModal';
import type { Slide, SlideshowExit } from '@/components/slideshow/slide';
import { NEW_FEATURES_LABELS, NEW_FEATURES_TITLE } from '@/lib/new-features/copy';

interface Props {
  open: boolean;
  slides: readonly Slide[];
  onClose: (exit: SlideshowExit) => void;
}

export function NewFeaturesModal({ open, slides, onClose }: Props): JSX.Element {
  return <SlideshowModal open={open} title={NEW_FEATURES_TITLE} slides={slides} labels={NEW_FEATURES_LABELS} onClose={onClose} testId="new-features-modal" />;
}

/**
 * What a SlideshowModal is given: every part of it comes from its caller, with no defaults of its
 * own. A slide with no picture or no settings says so with null.
 */
import type { ReactNode } from 'react';

export interface SlideImage {
  /** Plays where motion is allowed. */
  readonly src: string;
  /** The first frame, shown instead under reduced motion or Animations off, and while paused. */
  readonly stillSrc: string;
  /** What the picture shows, as a story: it is the only way some people see it. */
  readonly alt: string;
  /** Its intrinsic size: the frame keeps this aspect while it loads, so nothing moves when it lands. */
  readonly width: number;
  readonly height: number;
}

export interface Slide {
  readonly id: string;
  /** Under the window's name, in a different face. */
  readonly name: string;
  readonly image: SlideImage | null;
  /** The main text, under the picture. */
  readonly body: ReactNode;
  /** The row of controls this slide needs, at the foot of its content. */
  readonly settings: ReactNode | null;
}

export interface SlideshowLabels {
  readonly skip: string;
  readonly next: string;
  readonly finish: string;
  /** The chevrons' names. */
  readonly previousSlide: string;
  readonly nextSlide: string;
  readonly pauseAnimation: string;
  readonly playAnimation: string;
  /** "Slide 2 of 3: Name", spoken when the slide changes. */
  readonly position: (number: number, count: number, name: string) => string;
}

/** How it was closed: Skip, Finish on the last slide, or dismissed (Esc, the close button). */
export type SlideshowExit = 'skip' | 'finish' | 'dismiss';

/**
 * Keep the app shell exactly over what the person can see, keyboard or not.
 *
 * `interactive-widget=resizes-content` (index.html) makes Chromium shrink the layout viewport when
 * the on-screen keyboard opens. WebKit ignores that key: on iOS the layout viewport keeps its full
 * height, the keyboard covers its bottom, and Safari pans the visual viewport down to the focused
 * field. A shell sized from `100dvh` (or `innerHeight`) then leaves the composer under the keyboard,
 * or slides the top bar off the screen.
 *
 * `visualViewport` is what the person sees. Its height and its offset into the layout viewport are
 * published as `--app-height` and `--app-top`, and the shell is `position: fixed` at that top with
 * that height (AppLayout.tsx), so the composer sits directly on the keyboard, the message list takes
 * the rest, and nothing in the document is left to scroll. When the keyboard closes the viewport
 * returns to its full size and offset 0, and so does the shell.
 *
 * While the person has pinch-zoomed, the visual viewport is a zoomed-in window onto the page, not
 * the room the page has: the variables are cleared so zooming never reflows the shell.
 */

export interface ViewportReading {
  readonly height: number;
  readonly offsetTop: number;
  readonly scale: number;
}

export interface ShellBox {
  /** CSS px. */
  readonly height: number;
  /** CSS px from the top of the layout viewport. */
  readonly top: number;
}

/** Above this the person has zoomed in; below it, a scale of 1 read with float noise. */
const ZOOMED_SCALE: number = 1.01;

/** The shell's box for a visual viewport, or null where the shell keeps its layout size (zoomed in). */
export function shellBoxFor(viewport: ViewportReading): ShellBox | null {
  if (viewport.scale > ZOOMED_SCALE) return null;
  return { height: Math.round(viewport.height), top: Math.max(0, Math.round(viewport.offsetTop)) };
}

/** Where the box is published: the document root's style in the app. */
export interface ShellBoxSink {
  publish(box: ShellBox | null): void;
}

export const rootStyleSink = (root: HTMLElement): ShellBoxSink => ({
  publish(box: ShellBox | null): void {
    if (box === null) {
      root.style.removeProperty('--app-height');
      root.style.removeProperty('--app-top');
      return;
    }
    root.style.setProperty('--app-height', `${box.height}px`);
    root.style.setProperty('--app-top', `${box.top}px`);
  },
});

export function startKeyboardInsetTracking(
  viewport: VisualViewport | null = typeof window === 'undefined' ? null : window.visualViewport,
  sink: ShellBoxSink = rootStyleSink(document.documentElement),
): () => void {
  if (viewport === null) return () => undefined;
  const publish = (): void => sink.publish(shellBoxFor(viewport));
  publish();
  viewport.addEventListener('resize', publish);
  // iOS pans the visual viewport (a scroll, no resize) to bring the focused field into view.
  viewport.addEventListener('scroll', publish);
  return () => {
    viewport.removeEventListener('resize', publish);
    viewport.removeEventListener('scroll', publish);
    sink.publish(null);
  };
}

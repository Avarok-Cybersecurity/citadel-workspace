/**
 * SlideshowModal as a person uses it: the chevrons are drawn only where there is a slide to go to,
 * Next becomes Finish on the last slide, the arrow keys turn the page, a change is announced, focus
 * survives a chevron that vanishes, and Skip, Finish and Esc each close it saying which. The
 * picture holds the app's skeleton until it loads and can be paused. Nothing is doubled.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SlideshowModal } from '../SlideshowModal';
import type { Slide, SlideshowExit, SlideshowLabels } from '../slide';

const LABELS: SlideshowLabels = {
  skip: 'Skip', next: 'Next', finish: 'Finish', previousSlide: 'Previous slide', nextSlide: 'Next slide',
  pauseAnimation: 'Pause animation', playAnimation: 'Play animation',
  position: (n: number, count: number, name: string): string => `Slide ${n} of ${count}: ${name}`,
};
const slide = (id: string, settings: boolean = false): Slide => ({
  id, name: `Name ${id}`, body: <p>Body {id}</p>, settings: settings ? <button type="button">Setting {id}</button> : null,
  image: id === 'a' ? { src: '/a.gif', stillSrc: '/a-still.gif', alt: 'A story about a', width: 560, height: 300 } : null,
});
const THREE: Slide[] = [slide('a'), slide('b', true), slide('c')];

type OnClose = Mock<(exit: SlideshowExit) => void>;

function show(slides: Slide[]): OnClose {
  const onClose: OnClose = vi.fn<(exit: SlideshowExit) => void>();
  render(<SlideshowModal open title="Window name" slides={slides} labels={LABELS} onClose={onClose} testId="show" />);
  return onClose;
}
const chevrons = (): { back: HTMLElement | null; forward: HTMLElement | null } =>
  ({ back: screen.queryByRole('button', { name: 'Previous slide' }), forward: screen.queryByRole('button', { name: 'Next slide' }) });

afterEach(() => { cleanup(); document.documentElement.className = ''; });

describe('a slideshow', () => {
  it('names the window, then the slide, and is described by the slide text', () => {
    show(THREE);
    const dialog: HTMLElement = screen.getByRole('dialog', { name: 'Window name' });
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name a');
    expect(dialog.getAttribute('aria-describedby')).toBe(screen.getByTestId('slideshow-body').id);
    expect(document.activeElement).toBe(dialog);
  });

  it('draws the chevrons only where there is a slide, and Next turns to Finish on the last', () => {
    show(THREE);
    expect(chevrons().back).toBeNull();
    expect(chevrons().forward).not.toBeNull();
    expect(screen.getByTestId('slideshow-primary').textContent).toBe('Next');
    fireEvent.click(chevrons().forward as HTMLElement);
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name b');
    expect(chevrons().back).not.toBeNull();
    expect(chevrons().forward).not.toBeNull();
    expect(screen.getByText('Setting b')).toBeTruthy();
    fireEvent.click(screen.getByTestId('slideshow-primary'));
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name c');
    expect(chevrons().forward).toBeNull();
    expect(screen.getByTestId('slideshow-primary').textContent).toBe('Finish');
  });

  it('announces each change politely', () => {
    show(THREE);
    const live: HTMLElement = screen.getByTestId('slideshow-announcement');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe('');
    fireEvent.click(chevrons().forward as HTMLElement);
    expect(live.textContent).toBe('Slide 2 of 3: Name b');
  });

  it('turns the page with the arrow keys, but not out of a text field', () => {
    show(THREE);
    const dialog: HTMLElement = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name c');
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name b');
    const field: HTMLInputElement = document.createElement('input');
    screen.getByTestId('slideshow-body').appendChild(field);
    fireEvent.keyDown(field, { key: 'ArrowLeft' });
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe('Name b');
  });

  it('hands focus on when the chevron that had it is no longer drawn', () => {
    show(THREE);
    fireEvent.click(chevrons().forward as HTMLElement);
    const forward: HTMLElement = chevrons().forward as HTMLElement;
    forward.focus();
    fireEvent.click(forward);
    expect(document.activeElement).toBe(screen.getByTestId('slideshow-primary'));
    const back: HTMLElement = chevrons().back as HTMLElement;
    back.focus();
    fireEvent.click(back);
    fireEvent.click(chevrons().back as HTMLElement);
    expect(document.activeElement).toBe(chevrons().forward);
  });

  it('closes saying how: Skip, Finish, or Esc', () => {
    const onClose: OnClose = show([slide('a')]);
    expect(screen.queryByTestId('slideshow-chevrons')).toBeNull();
    fireEvent.click(screen.getByTestId('slideshow-skip'));
    fireEvent.click(screen.getByTestId('slideshow-primary'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose.mock.calls.map(([exit]: [SlideshowExit]): SlideshowExit => exit)).toEqual(['skip', 'finish', 'dismiss']);
  });

  it('refuses a slideshow whose slides change under it', () => {
    const onClose: OnClose = vi.fn<(exit: SlideshowExit) => void>();
    const { rerender }: ReturnType<typeof render> = render(<SlideshowModal open title="W" slides={THREE} labels={LABELS} onClose={onClose} testId="show" />);
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    // React rethrows a render error through a window error event, which jsdom would print.
    const quiet = (event: ErrorEvent): void => event.preventDefault();
    window.addEventListener('error', quiet);
    try {
      expect(() => rerender(<SlideshowModal open title="W" slides={THREE.slice(0, 2)} labels={LABELS} onClose={onClose} testId="show" />)).toThrow(/fixed while it is open/);
    } finally {
      window.removeEventListener('error', quiet);
    }
  });
});

describe('a slide picture', () => {
  it('holds the skeleton until it loads, then plays, and can be paused to its still frame', () => {
    show(THREE);
    const img: HTMLImageElement = screen.getByRole('img', { name: 'A story about a' }) as HTMLImageElement;
    expect(screen.getByTestId('slide-media-skeleton')).toBeTruthy();
    expect(img.getAttribute('src')).toBe('/a.gif');
    fireEvent.load(img);
    expect(screen.queryByTestId('slide-media-skeleton')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pause animation' }));
    expect(img.getAttribute('src')).toBe('/a-still.gif');
    expect(screen.getByTestId('slide-media-skeleton')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play animation' })).toBeTruthy();
  });

  it('starts still, and does not play, where motion is off', () => {
    document.documentElement.classList.add('reduce-motion');
    show(THREE);
    expect(screen.getByRole('img', { name: 'A story about a' }).getAttribute('src')).toBe('/a-still.gif');
    expect(screen.getByRole('button', { name: 'Play animation' })).toBeTruthy();
  });

  it('is left out when it cannot load, and the slide goes on', () => {
    vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    show(THREE);
    fireEvent.error(screen.getByRole('img', { name: 'A story about a' }));
    expect(screen.queryByTestId('slide-media')).toBeNull();
    expect(screen.getByText('Body a')).toBeTruthy();
  });
});

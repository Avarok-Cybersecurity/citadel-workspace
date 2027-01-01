/**
 * A loader that is taken away turns round from the opacity it had reached, and a full-screen one
 * that follows goes on from there. jsdom runs no animation, so the opacity is set and `animate`,
 * which it lacks, is recorded; the browser check (scripts/check-loaders.mjs) measures the real one.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { render } from '@testing-library/react';
import { Conduit } from '../Conduit';
import { FIRST_PAINT_ID, firstPaintLeaves } from '../hand-over';

const animate: Mock<(frames: Keyframe[]) => { onfinish: (() => void) | null }> = vi.fn(() => ({ onfinish: null }));
const loader = (place: 'screen' | 'panel'): JSX.Element =>
  <Conduit place={place} says="Loading" words="spoken" detail={null} progress={null} failed={false} actions={null} actionsWhenLong={null} />;
const marks = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.conduit-mark')];
const still = (): HTMLElement | null => document.querySelector<HTMLElement>('.conduit-still');

beforeEach(() => { animate.mockClear(); Object.assign(HTMLElement.prototype, { animate }); });
afterEach(() => { Reflect.deleteProperty(HTMLElement.prototype, 'animate'); document.body.replaceChildren(); });

describe('a loader that goes', () => {
  it('leaves a still that fades from where the mark was, out of everyone\'s way', () => {
    const view: ReturnType<typeof render> = render(loader('panel'));
    marks()[0].style.opacity = '0.4';
    view.unmount();
    expect(still()).not.toBeNull();
    expect(still()).toHaveAttribute('aria-hidden', 'true');
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.4 }, { opacity: 0 }], expect.anything());
  });

  it('leaves nothing when it had not been seen', () => {
    const view: ReturnType<typeof render> = render(loader('panel'));
    marks()[0].style.opacity = '0';
    view.unmount();
    expect(still()).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it('hands over to the full-screen one that follows, which starts from that opacity', () => {
    const first: ReturnType<typeof render> = render(loader('screen'));
    marks()[0].style.opacity = '0.7';
    first.unmount();
    render(loader('screen'));
    expect(still()).toBeNull();
    expect(marks()).toHaveLength(1);
    expect(marks()[0].style.getPropertyValue('--arrive-from')).toBe('0.7');
    expect(marks()[0]).toHaveAttribute('data-goes-on');
  });
});

describe('the mark index.html paints first', () => {
  const paint = (opacity: string): HTMLElement => {
    const el: HTMLElement = document.createElement('div');
    el.id = FIRST_PAINT_ID;
    el.style.opacity = opacity;
    document.body.append(el);
    return el;
  };

  it('is taken over by the app\'s first loader', () => {
    paint('1');
    render(loader('screen'));
    expect(document.getElementById(FIRST_PAINT_ID)).toBeNull();
    expect(marks()[0].style.getPropertyValue('--arrive-from')).toBe('1');
  });

  it('fades when the app has drawn something else, and goes at once if nobody saw it', () => {
    const seen: HTMLElement = paint('0.5');
    firstPaintLeaves();
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.5 }, { opacity: 0 }], expect.anything());
    seen.remove();
    paint('0');
    firstPaintLeaves();
    expect(document.getElementById(FIRST_PAINT_ID)).toBeNull();
  });
});

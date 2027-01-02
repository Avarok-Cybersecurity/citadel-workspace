import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { LEDGE_SPEC } from '@/lib/desktop/looks/builtin/ledge';
import { FILES_ENTRY } from '../../../desk-entries';
import { LookProvider } from '../../../looks/look-context';
import { PictureFace, PicturesProvider } from '../PictureFace';

/**
 * What stands for a window on the Shelf is either the picture held of it or a card with its
 * app's icon, and never anything between. The pictures are real canvases here, as the Shelf
 * holds them: nothing is replaced.
 */
const canvas = (): HTMLCanvasElement => document.createElement('canvas');
/** The look the icons are drawn in: the real one a person has who never chose. */
const inLook = (part: ReactNode): JSX.Element => <LookProvider value={{ spec: LEDGE_SPEC, plain: false }}>{part}</LookProvider>;
const shown = (held: ReadonlyMap<number, HTMLCanvasElement>, ids: readonly number[]): HTMLElement =>
  render(inLook(<PicturesProvider value={(id: number): HTMLCanvasElement | null => held.get(id) ?? null}><PictureFace ids={ids} entry={FILES_ENTRY} plate={18} /></PicturesProvider>)).container;

describe('a window on the Shelf', () => {
  it('is its picture where one is held: the very canvas, with the app\'s plate on its corner', () => {
    const picture: HTMLCanvasElement = canvas();
    const box: HTMLElement = shown(new Map([[1, picture]]), [1]);
    expect(box.querySelector('[data-testid="desk-picture"] canvas')).toBe(picture);
    expect([box.querySelectorAll('[data-testid="desk-picture-card"]').length, box.querySelectorAll('.sb-pic-plate').length]).toEqual([0, 1]);
  });

  it('is a card with the app\'s icon where none is held, and a card holds no canvas and no corner plate', () => {
    const box: HTMLElement = shown(new Map(), [1]);
    expect([box.querySelectorAll('[data-testid="desk-picture-card"]').length, box.querySelectorAll('canvas').length, box.querySelectorAll('.sb-pic-plate').length]).toEqual([1, 0, 0]);
    expect(box.querySelector('[data-testid="desk-picture-card"] svg, [data-testid="desk-picture-card"] img')).not.toBeNull();
  });

  it('an app\'s windows stand as a fan of at most three, each its own picture or card', () => {
    const second: HTMLCanvasElement = canvas();
    const box: HTMLElement = shown(new Map([[2, second]]), [1, 2, 3, 4]);
    const fan: Element[] = [...box.querySelectorAll('.sb-pic')];
    expect(fan.map((one: Element): string | null => one.getAttribute('data-kind'))).toEqual(['card', 'picture', 'card']);
    expect(fan[1].querySelector('canvas')).toBe(second);
  });

  it('a picture that is let go leaves a card, not the old picture', () => {
    const picture: HTMLCanvasElement = canvas();
    const held: Map<number, HTMLCanvasElement> = new Map([[1, picture]]);
    const of = (id: number): HTMLCanvasElement | null => held.get(id) ?? null;
    const { container, rerender } = render(inLook(<PicturesProvider value={of}><PictureFace ids={[1]} entry={FILES_ENTRY} plate={18} /></PicturesProvider>));
    held.clear();
    rerender(inLook(<PicturesProvider value={(id: number): HTMLCanvasElement | null => of(id)}><PictureFace ids={[1]} entry={FILES_ENTRY} plate={18} /></PicturesProvider>));
    expect([container.querySelectorAll('canvas').length, container.querySelectorAll('[data-testid="desk-picture-card"]').length]).toEqual([0, 1]);
  });

  it('is not drawn outside the Shelf, which holds the pictures', () => {
    expect((): void => { render(inLook(<PictureFace ids={[1]} entry={FILES_ENTRY} plate={18} />)); }).toThrow(/outside the Shelf/);
  });
});

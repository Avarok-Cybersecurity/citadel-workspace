/**
 * A drifting network of points behind a screen's content: a drop-in layer that fills its nearest
 * positioned ancestor (pass `className="fixed"` to fill the viewport instead), takes no pointer
 * events and is hidden from assistive technology. It sits at z-index -10, so its parent must be a
 * stacking context (`isolate`) or it falls behind the parent's own background.
 *
 * The simulation, colours and loop rules live in lib/network-background, with no DOM; this file
 * wires them to the browser: the canvas and its size, the theme's tokens, the motion tier, page
 * visibility and whether the layer is on screen. Everything it starts, it stops on unmount.
 */
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { useMotionTier } from '@/hooks/use-motion-tier';
import type { MotionTier } from '@/lib/motion-tier';
import type { HslColor } from '@/lib/theme/theme-types';
import { fromCssValue } from '@/lib/theme/hsl';
import { cappedPixelRatio, createField, seededRandom, stepField, type FieldNode, type FieldSize } from '@/lib/network-background/network-field';
import { networkPalette, type NetworkPalette, type NetworkTokens } from '@/lib/network-background/network-palette';
import { createNetworkLoop, type FrameHost, type NetworkLoop } from '@/lib/network-background/network-loop';
import { drawNetwork } from './network-background-draw';

export interface NetworkBackgroundProps {
  /** Points per area relative to the design's (1 = one per 16 000 px²); the count stays within 14–110. */
  density: number;
  /** Width of the centred column the screen's text occupies; the network is quiet behind it. 0 for none. */
  quietColumnPx: number;
  className?: string;
}

/** The design's seed: the same field on every visit. */
const FIELD_SEED: number = 7;

const BROWSER_FRAMES: FrameHost = {
  requestFrame: (callback: (now: number) => void): number => requestAnimationFrame(callback),
  cancelFrame: (handle: number): void => cancelAnimationFrame(handle),
  now: (): number => performance.now(),
};

function token(style: CSSStyleDeclaration, name: string): HslColor {
  const color: HslColor | null = fromCssValue(style.getPropertyValue(name));
  if (color === null) throw new Error(`network background: theme token ${name} is not an "H S% L%" value`);
  return color;
}

/** The theme's tokens and mode, from the root, where apply-theme and next-themes write them. */
function readPalette(): NetworkPalette {
  const root: HTMLElement = document.documentElement;
  const style: CSSStyleDeclaration = getComputedStyle(root);
  const tokens: NetworkTokens = {
    background: token(style, '--background'),
    foreground: token(style, '--foreground'),
    primaryAccent: token(style, '--primary-accent'),
    link: token(style, '--link'),
  };
  return networkPalette(tokens, root.classList.contains('dark') ? 'dark' : 'light');
}

export function NetworkBackground({ density, quietColumnPx, className }: NetworkBackgroundProps): JSX.Element {
  const canvasRef: React.RefObject<HTMLCanvasElement> = useRef<HTMLCanvasElement>(null);
  const loopRef: React.MutableRefObject<NetworkLoop | null> = useRef<NetworkLoop | null>(null);
  const motion: MotionTier = useMotionTier();
  const motionRef: React.MutableRefObject<MotionTier> = useRef<MotionTier>(motion);
  motionRef.current = motion;

  useEffect((): (() => void) | undefined => {
    const canvas: HTMLCanvasElement | null = canvasRef.current;
    const ctx: CanvasRenderingContext2D | null = canvas?.getContext('2d') ?? null;
    if (canvas === null || ctx === null) return undefined;
    let size: FieldSize = { width: 0, height: 0 };
    let nodes: FieldNode[] = [];
    let palette: NetworkPalette = readPalette();

    const fit = (): void => {
      const box: DOMRect = canvas.getBoundingClientRect();
      const ratio: number = cappedPixelRatio(window.devicePixelRatio);
      canvas.width = Math.max(1, Math.round(box.width * ratio));
      canvas.height = Math.max(1, Math.round(box.height * ratio));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      size = { width: box.width, height: box.height };
      nodes = createField(size, density, seededRandom(FIELD_SEED));
    };
    fit();
    const loop: NetworkLoop = createNetworkLoop(
      BROWSER_FRAMES,
      {
        step: (elapsedMs: number): void => stepField(nodes, size, elapsedMs),
        draw: (): void => drawNetwork(ctx, { nodes, size, palette, quietColumnPx }),
      },
      { motion: motionRef.current, hidden: document.hidden, onScreen: true },
    );
    loopRef.current = loop;

    const resize: ResizeObserver = new ResizeObserver((): void => { fit(); loop.redraw(); });
    resize.observe(canvas);
    const onScreen: IntersectionObserver = new IntersectionObserver((entries: IntersectionObserverEntry[]): void => {
      const last: IntersectionObserverEntry | undefined = entries[entries.length - 1];
      if (last !== undefined) loop.update({ onScreen: last.isIntersecting });
    });
    onScreen.observe(canvas);
    const theme: MutationObserver = new MutationObserver((): void => { palette = readPalette(); loop.redraw(); });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    const onVisibility = (): void => loop.update({ hidden: document.hidden });
    document.addEventListener('visibilitychange', onVisibility);

    return (): void => {
      document.removeEventListener('visibilitychange', onVisibility);
      theme.disconnect();
      onScreen.disconnect();
      resize.disconnect();
      loop.dispose();
      loopRef.current = null;
    };
  }, [density, quietColumnPx]);

  useEffect((): void => { loopRef.current?.update({ motion }); }, [motion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="network-background"
      className={cn('pointer-events-none absolute inset-0 -z-10 block h-full w-full', className)}
    />
  );
}

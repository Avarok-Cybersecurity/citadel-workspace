/**
 * A look in miniature, drawn from its description alone (never from its stylesheet, which is not
 * loaded unless the look is in use): the ground, one window with the look's corner, frame and
 * title bar, an icon plate, and a start bar at its foot, from that bar's sketch (bar-spec.ts):
 * any bar in any look. The colours are the workspace's, so it is live: it follows the theme and the scheme.
 */
import type { CSSProperties } from 'react';
import type { BarId, BarSketch } from '@/lib/desktop/bars/bar-spec';
import { BUILT_IN_BARS } from '@/lib/desktop/bars/builtin';
import type { LookSpec } from '@/lib/desktop/looks/look-spec';

const PRI: string = 'hsl(var(--primary))';
const mix = (a: string, pct: number, b: string): string => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
/** Sizes are a third of the real ones, so three previews fit a phone. */
const third = (px: number): string => `${Math.max(1, Math.round(px / 3))}px`;

function ground(spec: LookSpec): string {
  const base: string = mix(PRI, spec.tokens.ground, 'hsl(var(--background))');
  if (spec.backdrop.art === 'bands') return `linear-gradient(172deg, ${base} 0 46%, ${mix(PRI, spec.tokens.ground + 8, 'hsl(var(--background))')} 46% 66%, ${mix(PRI, spec.tokens.ground + 16, 'hsl(var(--background))')} 66% 100%)`;
  if (spec.backdrop.art === 'contours') return `repeating-radial-gradient(circle at 80% 120%, transparent 0 13px, hsl(var(--border)) 13px 14px), ${base}`;
  return `radial-gradient(120% 85% at 88% 108%, ${mix(PRI, 46, 'transparent')}, transparent 62%), ${base}`;
}

/** The bar's surface in this look: black where the bar is black itself, else the look's plate (its tint of the workspace colour), or glass where it floats. */
function barSkin(spec: LookSpec, sketch: BarSketch): CSSProperties {
  if (sketch.ink === 'black') return { background: '#000', color: '#fff' };
  if (spec.tokens.tint >= 50) return { background: PRI, color: 'hsl(var(--primary-foreground))' };
  if (sketch.floats) return { background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', boxShadow: '0 0 0 1px hsl(var(--border))' };
  return { background: spec.topBar === 'capsules' ? 'transparent' : mix(PRI, 13, 'hsl(var(--surface))'), color: 'hsl(var(--foreground))' };
}
/** One piece of a bar: Start, then what stands in it as short strokes, the first with its light. */
function Piece({ skin, height, radius, marks, start, plate }: { skin: CSSProperties; height: string; radius: string; marks: number; start: boolean; plate: CSSProperties }): JSX.Element {
  return (
    <span className="flex flex-none items-center gap-[3px] px-[4px]" style={{ ...skin, height, borderRadius: radius }}>
      {start && <span className="block h-[7px] w-[7px] flex-none" style={plate} />}
      {Array.from({ length: marks }, (_: unknown, i: number): JSX.Element => <span key={i} className="block h-[5px] w-[11px] flex-none rounded-[2px] bg-current" style={{ opacity: i === 0 && start ? 0.9 : 0.45 }} />)}
    </span>
  );
}
function BarSketchView({ spec, sketch, plate }: { spec: LookSpec; sketch: BarSketch; plate: CSSProperties }): JSX.Element {
  const skin: CSSProperties = barSkin(spec, sketch);
  const height: string = third(sketch.height);
  const round: string = third(spec.tokens.controlRadius * 1.5);
  const lift: string = sketch.floats ? '3px' : '0';
  if (sketch.span === 'full') return <span className="absolute inset-x-0 flex justify-between" style={{ ...skin, bottom: 0, height }}><Piece skin={{}} height={height} radius="0" marks={3} start plate={plate} /><Piece skin={{}} height={height} radius="0" marks={1} start={false} plate={plate} /></span>;
  if (sketch.pieces === 3) return <span className="absolute inset-x-[4px] flex justify-between" style={{ bottom: lift }}><Piece skin={skin} height={height} radius={round} marks={0} start plate={plate} /><Piece skin={skin} height={height} radius={round} marks={3} start={false} plate={plate} /><Piece skin={skin} height={height} radius={round} marks={1} start={false} plate={plate} /></span>;
  return <span className="absolute inset-x-0 flex justify-center" style={{ bottom: lift }}><Piece skin={skin} height={height} radius={sketch.floats ? round : `${round} ${round} 0 0`} marks={4} start plate={plate} /></span>;
}

export function LookPreview({ spec, bar }: { spec: LookSpec; /** The start bar drawn at its foot. */ bar: BarId }): JSX.Element {
  const { sketch } = BUILT_IN_BARS[bar];
  const { tokens, titleBar } = spec;
  const title: CSSProperties = titleBar.fill === 'gradient' ? { background: PRI } : titleBar.fill === 'tinted' ? { background: 'hsl(var(--surface))', boxShadow: `inset 0 2px 0 ${PRI}` } : { background: 'transparent' };
  const win: CSSProperties = { borderRadius: third(tokens.radius * 1.5), border: '1px solid hsl(var(--border))', background: `hsl(var(--card) / ${tokens.glass / 100})`, boxShadow: tokens.lift === 0 ? 'none' : `0 ${tokens.lift * 3}px ${tokens.lift * 6}px -${tokens.lift * 2}px hsl(var(--foreground) / 0.35)` };
  const plate: CSSProperties = spec.iconPlate === 'ring' ? { borderRadius: '50%', boxShadow: `inset 0 0 0 1.5px ${PRI}`, background: 'hsl(var(--card))' } : { borderRadius: `${tokens.plateRadius}%`, background: PRI };
  return (
    <span aria-hidden="true" data-testid={`look-preview-${spec.id}`} data-look={spec.id} data-bar={bar} className="relative block h-[84px] w-full overflow-hidden rounded-[8px] border border-border" style={{ background: ground(spec) }}>
      {spec.backdrop.icons && <span className="absolute left-[6px] top-[6px] block h-[10px] w-[10px]" style={plate} />}
      <span className="absolute left-[26%] top-[14%] flex h-[52%] w-[52%] flex-col overflow-hidden" style={win}>
        <span className="flex flex-none items-center gap-[3px] px-[4px]" style={{ ...title, height: third(tokens.titleHeight) }}>
          <span className="block h-[7px] w-[7px] flex-none" style={plate} />
          <span className="block h-[2px] w-[36%]" style={{ background: titleBar.fill === 'gradient' ? 'hsl(var(--primary-foreground))' : 'hsl(var(--foreground))', boxShadow: titleBar.focus === 'underline' ? `0 3px 0 ${PRI}` : 'none' }} />
          <span className="ml-auto block h-[5px] w-[5px] border border-current" style={{ borderRadius: third(tokens.controlRadius), color: titleBar.fill === 'gradient' ? 'hsl(var(--primary-foreground))' : 'hsl(var(--foreground))' }} />
        </span>
      </span>
      <BarSketchView spec={spec} sketch={sketch} plate={plate} />
    </span>
  );
}

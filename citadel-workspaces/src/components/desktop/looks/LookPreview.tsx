/**
 * A look in miniature, drawn from its description alone (never from its stylesheet, which is not
 * loaded unless the look is in use): the ground, one window with the look's corner, frame and
 * title bar, an icon plate, and the bar or dock its shell stands on. The colours are the
 * workspace's, so it is live: it follows the theme and the scheme.
 */
import type { CSSProperties } from 'react';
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

export function LookPreview({ spec }: { spec: LookSpec }): JSX.Element {
  const { tokens, titleBar, shell } = spec;
  const bar: CSSProperties = titleBar.fill === 'gradient' ? { background: PRI } : titleBar.fill === 'tinted' ? { background: 'hsl(var(--surface))', boxShadow: `inset 0 2px 0 ${PRI}` } : { background: 'transparent' };
  const win: CSSProperties = { borderRadius: third(tokens.radius * 1.5), border: '1px solid hsl(var(--border))', background: `hsl(var(--card) / ${tokens.glass / 100})`, boxShadow: tokens.lift === 0 ? 'none' : `0 ${tokens.lift * 3}px ${tokens.lift * 6}px -${tokens.lift * 2}px hsl(var(--foreground) / 0.35)` };
  const plate: CSSProperties = spec.iconPlate === 'ring' ? { borderRadius: '50%', boxShadow: `inset 0 0 0 1.5px ${PRI}`, background: 'hsl(var(--card))' } : { borderRadius: `${tokens.plateRadius}%`, background: PRI };
  return (
    <span aria-hidden="true" data-testid={`look-preview-${spec.id}`} className="relative block h-[84px] w-full overflow-hidden rounded-[8px] border border-border" style={{ background: ground(spec) }}>
      {spec.backdrop.icons && <span className="absolute left-[6px] top-[6px] block h-[10px] w-[10px]" style={plate} />}
      <span className="absolute left-[26%] top-[14%] flex h-[52%] w-[52%] flex-col overflow-hidden" style={win}>
        <span className="flex flex-none items-center gap-[3px] px-[4px]" style={{ ...bar, height: third(tokens.titleHeight) }}>
          <span className="block h-[7px] w-[7px] flex-none" style={plate} />
          <span className="block h-[2px] w-[36%]" style={{ background: titleBar.fill === 'gradient' ? 'hsl(var(--primary-foreground))' : 'hsl(var(--foreground))', boxShadow: titleBar.focus === 'underline' ? `0 3px 0 ${PRI}` : 'none' }} />
          <span className="ml-auto block h-[5px] w-[5px] border border-current" style={{ borderRadius: third(tokens.controlRadius), color: titleBar.fill === 'gradient' ? 'hsl(var(--primary-foreground))' : 'hsl(var(--foreground))' }} />
        </span>
      </span>
      {shell === 'start' && <span className="absolute inset-x-0 bottom-0 block h-[12px]" style={{ background: PRI }}><span className="block h-full w-[22px] rounded-r-[6px]" style={{ background: 'hsl(var(--success))' }} /></span>}
      {shell === 'ledge' && <span className="absolute inset-x-0 bottom-0 flex h-[14px] items-center gap-[3px] border-t border-border bg-card px-[4px]"><span className="block h-[8px] w-[8px]" style={plate} /><span className="block h-[8px] w-[26px] rounded-[3px]" style={{ background: PRI }} /><span className="block h-[8px] w-[20px] rounded-[3px] border border-border" /></span>}
      {shell === 'altitude' && <span className="absolute bottom-[4px] left-1/2 flex h-[12px] w-[46%] -translate-x-1/2 items-center gap-[3px] rounded-full border border-border bg-card px-[4px]"><span className="block h-[6px] w-[14px] rounded-full" style={{ background: PRI }} /><span className="block h-[6px] w-[14px] rounded-full border border-border" /></span>}
    </span>
  );
}

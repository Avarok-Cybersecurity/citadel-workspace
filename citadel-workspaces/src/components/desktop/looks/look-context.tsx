/**
 * The look in use, for the parts that draw it: the shared shell, the menus (which are drawn
 * outside the desktop's own element and so carry the look's root themselves) and the glyphs.
 */
import { createContext, useContext, type CSSProperties } from 'react';
import { tokenVars, type GlyphName, type GlyphPath, type LookSpec } from '@/lib/desktop/looks/look-spec';

export interface LookInUse { readonly spec: LookSpec; /** See-through taken away by the person. */ readonly plain: boolean }

const LookContext: React.Context<LookInUse | null> = createContext<LookInUse | null>(null);
export const LookProvider: React.Provider<LookInUse | null> = LookContext.Provider;

export function useLook(): LookInUse {
  const look: LookInUse | null = useContext(LookContext);
  if (look === null) throw new Error('a part of the desktop was drawn outside a look');
  return look;
}

export interface LookRoot { readonly 'data-look': string; readonly 'data-plain'?: 'true'; readonly style: CSSProperties }
/** What makes an element a root of the look: its id for the stylesheet, and its tokens. */
export function lookRoot({ spec, plain }: LookInUse): LookRoot {
  return { 'data-look': spec.id, ...(plain ? { 'data-plain': 'true' as const } : {}), style: tokenVars(spec.tokens, plain) as CSSProperties };
}

/** One of the desktop's own glyphs, drawn the way the look's set says. */
export function LookGlyph({ name, size }: { name: GlyphName; size: number }): JSX.Element {
  const { spec } = useLook();
  const { style, paths } = spec.glyphs;
  const path: GlyphPath = paths[name];
  const line: boolean = style !== 'solid';
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} className="flex-none" data-glyphs={style}
      fill={line ? 'none' : 'currentColor'} fillRule="evenodd" stroke={line ? 'currentColor' : 'none'} strokeWidth={style === 'contour' ? 1.9 : 2} strokeLinecap="round" strokeLinejoin="round">
      <path d={path.d} />
      {path.echo !== undefined && <path d={path.echo} opacity={0.6} />}
    </svg>
  );
}

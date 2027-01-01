/** @jsxRuntime automatic */
/* The build draws this too, for index.html (build/first-paint-mark.ts), where no tsconfig sets the JSX runtime. */
import { useId, type CSSProperties } from 'react';
import { ARROW_HEAD, ARROW_SHAFT, BEAD, CURVE, CURVE_BOX, CURVE_WIDTH, PARTS, STEP_OF_CURVE } from './mark-paths';

/** `long`: still going, slowly. `done`: the mark becomes the logo. */
export type ConduitState = 'run' | 'long' | 'fail' | 'done';

export interface ConduitMarkProps {
  readonly state: ConduitState;
  /** How many of the curve's parts are finished: whole numbers, 0 to PARTS. */
  readonly finished: number;
  /** Its width and height in px. */
  readonly size: number;
}

/** Below this the glass and its light are drawn heavier, or they would vanish. */
const SMALL_BELOW_PX: number = 80;
/** The failed state's line, in px on the screen: it has to be seen at every size. */
const BROKEN_LINE_PX: number = 1.9;
const CURVE_BOX_SIDE: number = 168;
const INDEXES: readonly number[] = Array.from({ length: PARTS }, (_: unknown, k: number): number => k);

interface LayerProps { readonly name: string; readonly part?: number; readonly children: React.ReactNode }

function Layer({ name, part, children }: LayerProps): JSX.Element {
  const style: CSSProperties | undefined = part === undefined ? undefined : ({ '--k': part } as CSSProperties);
  return <svg className={name} viewBox={CURVE_BOX} style={style}>{children}</svg>;
}

/**
 * The logo's C as a glass tube: light enters at the tail and stays wherever a part is finished.
 * Each moving piece is an <svg> of its own and only its transform and opacity change, so the
 * compositor runs it and no script does. Decorative: what it stands for is said beside it (Conduit).
 */
export function ConduitMark({ state, finished, size }: ConduitMarkProps): JSX.Element {
  const glass: string = `glass-${useId().replace(/:/g, '')}`;
  const small: boolean = size < SMALL_BELOW_PX;
  const inner: number = small ? 9.6 : 11.6;
  const core: number = small ? 7 : 6.2;
  const lit = (name: string, k: number): string => (k < finished ? `${name} lit` : name);
  return (
    <div className="conduit-mark" data-loader="conduit" data-state={state} aria-hidden="true" style={{ '--sz': `${size}px`, '--n': finished } as CSSProperties}>
      <div className="conduit-glass">
        <Layer name="rim">
          <mask id={glass} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
            <path d={CURVE} stroke="#fff" strokeWidth={CURVE_WIDTH} /><path d={CURVE} stroke="#000" strokeWidth={inner} />
          </mask>
          <rect width="200" height="200" mask={`url(#${glass})`} />
        </Layer>
        <Layer name="tint"><path d={CURVE} strokeWidth={inner} /></Layer>
        {INDEXES.map((k: number): JSX.Element => <Layer key={`glow-${k}`} name={lit('glow', k)} part={k}><path d={STEP_OF_CURVE} strokeWidth="13" strokeLinecap="butt" /></Layer>)}
        {INDEXES.map((k: number): JSX.Element => <Layer key={`core-${k}`} name={lit('core', k)} part={k}><path d={STEP_OF_CURVE} strokeWidth={core} /><path d={STEP_OF_CURVE} className="spec" strokeWidth="1.1" /></Layer>)}
        <div className="in-hand">
          <Layer name="bead halo"><path d={BEAD} strokeWidth="11" /></Layer>
          <Layer name="bead"><path d={BEAD} strokeWidth={core} /></Layer>
        </div>
      </div>
      {state === 'fail' && <Layer name="broken"><path d={CURVE} strokeWidth={(BROKEN_LINE_PX * CURVE_BOX_SIDE) / size} strokeDasharray="2 5.5" /></Layer>}
      {state === 'done' && (
        <>
          <Layer name="whole"><path d={CURVE} strokeWidth={CURVE_WIDTH} /></Layer>
          <Layer name="shaft"><path d={ARROW_SHAFT} strokeWidth={CURVE_WIDTH} /></Layer>
          <Layer name="head"><path d={ARROW_HEAD} strokeWidth={CURVE_WIDTH} strokeLinejoin="round" /></Layer>
        </>
      )}
    </div>
  );
}

import '@/styles/loading.css';
import { SMALL_ARROW, SMALL_BOX, SMALL_CURVE } from './mark-paths';

interface TraceProps {
  /** Its size and place among its neighbours, in Tailwind's words. */
  readonly className: string;
  /** What is happening, for a screen reader; null where words beside it already say so. */
  readonly label: string | null;
}

/**
 * The loader for short tasks: in a button, a row or a small field. A hairline of the logo's C that
 * is drawn over at full weight, and sends its arrow off. It takes the colour of the text it is in.
 */
export function Trace({ className, label }: TraceProps): JSX.Element {
  return (
    <span className={`trace ${className}`} data-loader="trace">
      <svg viewBox={SMALL_BOX} aria-hidden="true" focusable="false"><path d={SMALL_CURVE} className="trace-hair" /></svg>
      <svg viewBox={SMALL_BOX} aria-hidden="true" focusable="false" className="trace-stroke"><path d={SMALL_CURVE} /></svg>
      <svg viewBox={SMALL_BOX} aria-hidden="true" focusable="false" className="trace-arrow"><path d={SMALL_ARROW} /></svg>
      {label !== null && <span className="sr-only" role="status">{label}</span>}
    </span>
  );
}

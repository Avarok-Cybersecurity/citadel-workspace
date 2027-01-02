/** Altitude's chrome: contour lines behind everything. */
const RINGS: readonly number[] = [14, 26, 38, 50, 62, 74, 86, 98];
export function Contours(): JSX.Element {
  return (
    <svg aria-hidden="true" className="desk-contours" viewBox="0 0 100 100" preserveAspectRatio="none">
      {RINGS.map((r: number): JSX.Element => <ellipse key={r} cx="78" cy="112" rx={r} ry={r * 0.86} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

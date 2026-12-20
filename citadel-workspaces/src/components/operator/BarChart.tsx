/**
 * A day-by-day bar chart, hand-drawn in SVG as the project draws its charts (no chart library):
 * theme colours through hsl(var(--...)), one bar per point, the newest value labelled. It scales
 * to its container's width, so it reads the same on a phone and a desktop.
 */
export interface BarPoint { readonly label: string; readonly value: number }

const WIDTH: number = 320;
const HEIGHT: number = 96;
const GAP: number = 2;

export function BarChart({ points, title, unit }: { points: readonly BarPoint[]; title: string; unit: string }): JSX.Element {
  if (points.length === 0) return <p className="text-sm text-muted-foreground">No days recorded yet.</p>;
  const max: number = Math.max(1, ...points.map((p: BarPoint): number => p.value));
  const bar: number = WIDTH / points.length;
  const first: BarPoint = points[0];
  const last: BarPoint = points[points.length - 1];
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-24 w-full" role="img" aria-label={`${title}: ${last.value} ${unit} on ${last.label}`} preserveAspectRatio="none">
        <line x1={0} x2={WIDTH} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} stroke="hsl(var(--border))" strokeWidth={1} />
        {points.map((p: BarPoint, i: number): JSX.Element => {
          const h: number = Math.max(p.value > 0 ? 1 : 0, (p.value / max) * (HEIGHT - 4));
          return (
            <rect key={p.label} x={i * bar + GAP / 2} y={HEIGHT - h} width={Math.max(1, bar - GAP)} height={h} rx={1}
              fill={i === points.length - 1 ? 'hsl(var(--primary))' : 'hsl(var(--primary) / 0.45)'}>
              <title>{`${p.label}: ${p.value} ${unit}`}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{first.label}</span>
        <span className="font-medium text-foreground">{`${last.value} ${unit}`}</span>
        <span>{last.label}</span>
      </figcaption>
    </figure>
  );
}

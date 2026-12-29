/**
 * Which of a path's figures broke its class's quality floor, in words: "round trip 420 ms". The
 * verdict is the agent's; where the figure is not known, the limit it passed is said instead.
 */
import { ms, percent } from './copy';
import type { FloorBreachReport, FloorReport } from './model';
import type { PathMetrics } from './paths';

const said = (name: string, figure: string | null, limit: string | null): string =>
  figure !== null ? `${name} ${figure}` : limit !== null ? `${name} over ${limit}` : name;

/** Null when nothing is below the floor. */
export function breachLine(breaches: FloorBreachReport | null, metrics: Pick<PathMetrics, 'rttMs' | 'lossPct' | 'jitterMs'>, floor: FloorReport | null): string | null {
  const broken: string[] = [];
  if (breaches?.rtt === true) broken.push(said('round trip', ms(metrics.rttMs), ms(floor?.max_rtt_ms ?? null)));
  if (breaches?.loss === true) broken.push(said('loss', percent(metrics.lossPct), floor === null ? null : `${floor.max_loss_pct}%`));
  if (breaches?.jitter === true) broken.push(said('jitter', ms(metrics.jitterMs), ms(floor?.max_jitter_ms ?? null)));
  return broken.length === 0 ? null : broken.join(', ');
}

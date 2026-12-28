import type { KeptSessionsBack, SessionsSettled } from './kept-sessions-back';

/** What two copies given at once came to: a session either brought back is back. */
export function together(one: KeptSessionsBack, other: KeptSessionsBack): KeptSessionsBack {
  if (one.kind === 'no-browser-copy') return other;
  if (other.kind === 'no-browser-copy') return one;
  if (one.kind !== 'given-back') return one;
  if (other.kind !== 'given-back') return other;
  const of = (list: (s: SessionsSettled) => readonly bigint[]): bigint[] => [...new Set<bigint>([...list(one.settled), ...list(other.settled)])];
  const held: bigint[] = of((s) => s.held);
  const late: bigint[] = of((s) => s.late).filter((cid: bigint): boolean => !held.includes(cid));
  const signedOut: bigint[] = of((s) => s.signedOut).filter((cid: bigint): boolean => !held.includes(cid) && !late.includes(cid));
  return { kind: 'given-back', given: [...new Set<bigint>([...one.given, ...other.given])], settled: { held, signedOut, late } };
}

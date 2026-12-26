/**
 * A pin the agent refused: no path of that kind can carry this class (media on the server relay,
 * any volunteer path). Nothing changed, since the class stays in Auto, so the way on is to
 * acknowledge it and choose another path, which the panel already offers on every other row.
 */
import type { DeclaredPlan } from '../route';

export const NETWORK_PATH_SURFACES = {
  'network-path.pin-refused': { cause: 'user', presentation: 'inline', primary: { kind: 'acknowledge', why: 'final-outcome' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;

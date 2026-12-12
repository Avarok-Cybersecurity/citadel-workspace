/**
 * default-snapshots.ts is the default look, derived ahead of time so that painting it needs no
 * rules. It is a copy, so this is what stops it drifting: it must equal what the rules derive now.
 * After a deliberate change to the default or to the rules, regenerate it:
 *   UPDATE_DEFAULT_LOOK=1 npx vitest run src/lib/theme/material/__tests__/the-default-look-is-compiled-in.test.ts
 */
import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultTheme } from '../../presets';
import { snapshotsOf } from '../apply-material';
import { DEFAULT_SNAPSHOTS } from '../default-snapshots';
import type { LookSnapshots } from '../look-snapshot';
import { DEFAULT_APPEARANCE } from '../material-types';

const derived: LookSnapshots = snapshotsOf(defaultTheme(), DEFAULT_APPEARANCE);
const HEADER: string = `/**
 * The default look (the default palette, textured glass, Celestial) in both modes, derived ahead of time
 * so that painting it loads no rules. GENERATED from the rules; do not edit. The test beside the
 * rules (the-default-look-is-compiled-in.test.ts) fails if it drifts and says how to regenerate it.
 */
import type { LookSnapshots } from './look-snapshot';

export const DEFAULT_SNAPSHOTS: LookSnapshots = `;

describe('the default look, compiled in', () => {
  it('is exactly what the rules derive for the default palette, material and strength', () => {
    if (process.env.UPDATE_DEFAULT_LOOK === '1') {
      writeFileSync(join(process.cwd(), 'src/lib/theme/material/default-snapshots.ts'), `${HEADER}${JSON.stringify(derived, null, 2)};\n`);
      return;
    }
    expect(DEFAULT_SNAPSHOTS).toEqual(derived);
  });

  it('is the approved default: glass, Celestial (owner, 2026-12-11)', () => {
    expect(derived.dark.material).toBe('glass');
    expect(derived.dark.glass).toBe('celestial');
    expect(derived.light.glass).toBe('celestial');
  });
});

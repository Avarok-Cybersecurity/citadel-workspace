/**
 * The silent-microphone notice and its microphone list fit, are opaque and move nothing, on a
 * desktop and on a 390x844 phone, light and dark (checks-silent-mic).
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { SILENT_MIC_CHECKS } from './lib/polish-harness/checks-silent-mic.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const REDUCED = { name: 'reduced', reducedMotion: 'reduce', tier: 'full' };

process.exit(await runMatrix(SILENT_MIC_CHECKS, { viewports: VIEWPORTS, motions: [REDUCED] }));

/**
 * The removed-contacts dialog at 390px and 375px as well as desktop, light and dark: it fits with long
 * names and many rows, 44px "Send request again" and OK, focus trapped and handed back, axe clean.
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { REMOVED_CONTACTS_CHECKS } from './lib/polish-harness/checks-removed-contacts.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 375, height: 667 }];
const REDUCED = { name: 'reduced', reducedMotion: 'reduce', tier: 'full' };

process.exit(await runMatrix(REMOVED_CONTACTS_CHECKS, { viewports: VIEWPORTS, motions: [REDUCED] }));

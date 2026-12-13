/**
 * The agent-connection dialog in each state and the pill under the header in each word (owner-approved
 * redesign, 2026-12-13), in a real browser engine at 1280 and 390, light and dark: exact copy, one primary
 * action, collapsed sections, no counting, nothing red, no clipped text, the dialog on top and a bottom sheet
 * on a phone, the pill clear of the header, the banner strip and the composer. Serves the real components
 * through lib/polish-harness; CONNECTION_SHOTS=<dir> keeps a photograph of each.
 */
import { runChecks } from './lib/polish-harness/run-checks.mjs';
import { CONNECTION_CHECKS } from './lib/polish-harness/checks-connection.mjs';

process.exit(await runChecks(CONNECTION_CHECKS));

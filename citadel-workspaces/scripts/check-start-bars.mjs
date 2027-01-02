#!/usr/bin/env node
/**
 * The desktop's start bars: every bar in every look, in Chromium and in WebKit, light and dark, at desktop and
 * phone widths (lib/polish-harness/checks-start-bars.mjs and the files it gathers).
 *
 * A gate of its own, beside the UI sweep, for two reasons. The sweep runs in Chromium alone in CI, and a bar is
 * drawn with what WebKit does differently (backdrop filters, colour mixing, how Tab walks): this one asks for
 * both engines wherever it runs. And it grows by a bar times a look, not by a check: its time is measured and
 * split apart from the sweep's.
 *
 * Every combination is here by construction: each check is made once per bar and look of
 * lib/polish-harness/start-bar-styles.mjs, and `theseAreAllTheStyles` fails when the dialog offers a bar or a
 * look that list does not have.
 *
 * UI_SWEEP_SHARD=sweep-2/5 runs one of five parts, split by measured time (lib/polish-harness/sweep-shards.mjs);
 * unset runs it all. UI_SWEEP_RECORDS=<dir> leaves what ran there, for scripts/ui-sweep-shards.mjs to join: a
 * combination that ran in no shard fails there.
 */
import { labelsOf, runChecks } from './lib/polish-harness/run-checks.mjs';
import { gateShard } from './lib/polish-harness/gate-shard.mjs';
import { START_BAR_CHECKS } from './lib/polish-harness/checks-start-bars.mjs';

const shard = gateShard({ gate: 'start-bars', names: Object.keys(START_BAR_CHECKS), labels: labelsOf(START_BAR_CHECKS) });
const status = await runChecks(Object.fromEntries(Object.entries(START_BAR_CHECKS).filter(([name]) => shard.mine.has(name))), shard.ran);
shard.record();
process.exit(status);

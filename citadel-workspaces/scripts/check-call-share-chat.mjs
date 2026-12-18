/**
 * The conversation stays readable and writable beside a peer's shared screen, on a desktop and on a
 * 390x844 phone (checks-call-share-chat).
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { CALL_SHARE_CHAT_CHECKS } from './lib/polish-harness/checks-call-share-chat.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const REDUCED = { name: 'reduced', reducedMotion: 'reduce', tier: 'full' };

process.exit(await runMatrix(CALL_SHARE_CHAT_CHECKS, { viewports: VIEWPORTS, motions: [REDUCED] }));

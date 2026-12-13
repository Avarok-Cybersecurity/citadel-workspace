/**
 * A peer's identity in the chat (the header's security chip, the safety number, the changed-key screen)
 * at 390px and 375px as well as desktop, light and dark: fits the viewport, touch-sized answers,
 * and no serious or critical axe finding. Then the header's status line in every state of its design
 * (checks-chat-header), and the typing pill's dots under Full, Lite and reduced motion.
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { PEER_IDENTITY_CHECKS } from './lib/polish-harness/checks-peer-identity.mjs';
import { CHAT_HEADER_CHECKS } from './lib/polish-harness/checks-chat-header.mjs';
import { TYPING_PILL_CHECKS } from './lib/polish-harness/checks-typing-pill.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 375, height: 667 }];
const REDUCED = { name: 'reduced', reducedMotion: 'reduce', tier: 'full' };
const MOTIONS = [REDUCED, { name: 'full', reducedMotion: 'no-preference', tier: 'full' }, { name: 'lite', reducedMotion: 'no-preference', tier: 'lite' }];
const HEADER_VIEWPORTS = VIEWPORTS.slice(0, 2);

const identity = await runMatrix(PEER_IDENTITY_CHECKS, { viewports: VIEWPORTS, motions: [REDUCED] });
const header = await runMatrix(CHAT_HEADER_CHECKS, { viewports: HEADER_VIEWPORTS, motions: [REDUCED] });
const typing = await runMatrix(TYPING_PILL_CHECKS, { viewports: HEADER_VIEWPORTS, motions: MOTIONS });
process.exit(identity || header || typing);

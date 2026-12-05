/**
 * Where a chat opens and what a message's context menu does, in Chromium and WebKit, at desktop
 * and 390x844, light and dark, with reduced motion: the open position with unread and with none,
 * the new-messages chip coming and going, a late picture moving nothing, the menu by right-click,
 * long press and keyboard, reactions and their chips, the most-used order, and Copy.
 */
import { runChecks } from './lib/polish-harness/run-checks.mjs';
import { CHAT_UX_OPEN_CHECKS } from './lib/polish-harness/checks-chat-ux-open.mjs';
import { CHAT_UX_MENU_CHECKS } from './lib/polish-harness/checks-chat-ux-menu.mjs';

process.exit(await runChecks({ ...CHAT_UX_OPEN_CHECKS, ...CHAT_UX_MENU_CHECKS }));

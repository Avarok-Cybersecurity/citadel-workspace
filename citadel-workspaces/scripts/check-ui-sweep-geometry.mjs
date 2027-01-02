/**
 * Measured layout for the quality sweep: people, overlays, spacing, touch reach, in a real browser engine.
 * The focused sidebar's rows, ARIA and motion (a selection must glide, not jump) are measured here too,
 * and every permission editor's ticks sit in the middle of their boxes. The file manager is measured in
 * each state it draws: list, grid, inspector, bulk bar, transfers, empty, a deep path and its context menu The header's breadcrumbs fit their bar. The share dialog fits a 375px phone, its link and Copy both visible.
 * The Citadel Docs ribbon passes axe on every tab and collapsed group, keeps 44px targets, and never widens the page.
 * A moved chat document's loss banner, opened all the way, fits a phone, wraps its original's text and passes axe.
 * A member's P2P consent panel fits a 375px phone: every control inside it, 44px targets, long blocked names wrapped.
 * An app's toolbar fits a 375px phone: host buttons with plain-text labels, 44px targets, above the zone.
 * Every enabled button in every dialog a scenario opens sits inside its dialog and takes a click at its centre.
 * A node channel's shared-file cards (file, picture, downloading, refused), its upload strip (storing, shared,
 * refused) and the composer's destination line fit 375px and desktop, under Full and Lite motion, with 44px targets.
 * A node's tab row at its fullest fits a phone: 44px tabs that scroll, "+" and the tab menu always in reach.
 * An uninstalled app's tab leaves the row; the Calendar's settings say why it does not reach you, with 44px actions and axe clean.
 * Account recovery's phrase, its check, the recover form and the recovery console fit a phone with 44px actions and pass axe.
 * Dev mode (Settings -> Advanced) hides the Leader/Follower badge until switched on, then shows it live.
 * A document's encryption lock says what the device stores, takes focus with its tooltip, and opens Settings at Security.
 * A file's open entries (file manager menu and inspector, a chat file's keyboard-reached menu) name the app with its icon, 44px.
 * The outage notice is the whole page, opaque, its icon, sentence, code and Try again centred, at desktop and 390px;
 * each cause says its own sentence. A way out drawn inline and the bug reporter fit a phone, 44px, axe clean.
 * "Notifications on this device" fits a phone and a desktop in every state, off to on, blocked, unavailable, failed, axe clean.
 * The upload toast that says a push waits for the earlier transfer fits the screen and wraps a long file name.
 * An app tab's tall views (the Calendar's notification settings, its event form) scroll to their last element and clip nothing,
 * and nothing any scenario draws clips content it cannot show.
 * Recently opened (first in the file manager's switch) and a peer view's live documents: 44px rows that open
 * their chat, asking it to open that document, axe clean.
 * Every avatar colour's initials read at AA in both themes; the node top bar's member group opens its list from the keyboard.
 * In a stack of avatars no initial and no "+N" is covered by the circle before it or cut by its own ring.
 * Home's catch-up strip stands above the workspace's page, 44px items on a phone, 4.5:1 as painted, and is gone on a quiet day;
 * a new workspace's setup list shows real progress and opens the sidebar's own dialog, through the drawer on a phone.
 * A direct chat's header holds call, video call and one menu at a desktop and a phone, says it is end-to-end encrypted
 * beside the name on a desktop; its not-connected notice is one row and who can read it is under the message box.
 * Nothing stands to the right of the page in the signed-in shell, at any width, and nothing in the top bar opens one.
 * A HEIC and a TIFF in the picture viewer are decoded and drawn at their size inside the stage; a damaged one says why.
 * In every look (the default, classic, solid, glass Prism) a space's page is exactly as tall as its panel, its
 * composer's last row inside it, and the workspace switcher's chevron sits beside the name.
 * A floating layer (a dialog, a card over a white picture) is measured translucent, with the motion preference that
 * makes it opaque taken away, and its text clears AA against the pixels actually painted under it.
 * A space's page is one reading column of at most 680px in the middle of the sheet; the selected tab is a pill.
 * The recent files hang under Files, the sidebar's last row; each names and pictures whose file it is, 44px on a phone.
 * A message's name and time stand above its bubble, your own time and ticks below it, at one distance from the next.
 * Settings is a page: its list beside the open section with every name whole, the list then the section on a
 * phone with a 44px way back, 44px targets in every section, no sideways scroll, and a list a keyboard walks.
 * About: this computer's CPU and memory, live only while on screen and never announced, on a page, in Settings and in a
 * desktop window of every look; what it copies is what it shows, 44px, axe clean.
 * The Task Manager: what runs and what it takes, in its window and on a phone, from 320 to 2576 px; what is not
 * measured says so, rows go by keys, and the agent is asked only while it is on screen. 44px on a phone, axe clean.
 * Members and roles: people in a table whose cells sit under their headings, a list on a phone with no sideways
 * scroll, a role changed in its row from the keyboard, and Roles and Invitations opening in place.
 * The first screen: "Welcome back" and one 64px card per account on a device that has any, a headline and two
 * buttons on one that has none; the statement and the legal links on both, axe clean, no sideways scroll.
 * The seen-by faces under a space chat's messages: 44px targets touching no bubble, time, tick or composer, four faces and a "+N".
 * The published page beside Home's own: every state fits its cards, saving and publishing are two steps, 44px on a phone, axe clean.
 * Serves the real components (see lib/polish-harness) and asserts bounding boxes, in Chromium and WebKit,
 * light and dark, at desktop and phone widths.
 *
 * UI_SWEEP_SHARD=sweep-2/4 runs one of four parts, split by measured time (lib/polish-harness/sweep-shards.mjs);
 * unset runs it all. UI_SWEEP_RECORDS=<dir> leaves what ran there, for scripts/ui-sweep-shards.mjs to join.
 */
import { labelsOf, runChecks } from './lib/polish-harness/run-checks.mjs';
import { gateShard } from './lib/polish-harness/gate-shard.mjs';
import { PEOPLE_CHECKS } from './lib/polish-harness/checks-people.mjs';
import { OVERLAY_CHECKS } from './lib/polish-harness/checks-overlays.mjs';
import { SPACING_CHECKS } from './lib/polish-harness/checks-spacing.mjs';
import { CONTROL_CHECKS } from './lib/polish-harness/checks-controls.mjs';
import { SIDEBAR_CHECKS } from './lib/polish-harness/checks-sidebar.mjs';
import { SIDEBAR_PEOPLE_CHECKS } from './lib/polish-harness/checks-sidebar-people.mjs';
import { REFRESH_CHECKS } from './lib/polish-harness/checks-refresh.mjs';
import { SIDEBAR_MENU_LAYER_CHECKS } from './lib/polish-harness/checks-sidebar-menu-layers.mjs';
import { PERMISSION_CHECKS } from './lib/polish-harness/checks-permissions.mjs';
import { FILE_MANAGER_CHECKS } from './lib/polish-harness/checks-file-manager.mjs';
import { BREADCRUMB_CHECKS } from './lib/polish-harness/checks-breadcrumbs.mjs';
import { AVATAR_COLOUR_CHECKS } from './lib/polish-harness/checks-avatar-group.mjs';
import { AVATAR_LABEL_CHECKS } from './lib/polish-harness/checks-avatar-labels.mjs';
import { SHARE_CHECKS } from './lib/polish-harness/checks-share.mjs';
import { RIBBON_CHECKS } from './lib/polish-harness/checks-ribbons.mjs';
import { APP_TOOLBAR_CHECKS } from './lib/polish-harness/checks-app-toolbar.mjs';
import { PEER_CONSENT_CHECKS } from './lib/polish-harness/checks-peer-consent.mjs';
import { DIALOG_FOOTER_CHECKS } from './lib/polish-harness/checks-dialog-footers.mjs';
import { SIGN_IN_CHECKS } from './lib/polish-harness/checks-sign-in.mjs';
import { RECOVERY_CHECKS } from './lib/polish-harness/checks-recovery.mjs';
import { RECOVERY_RELOAD_CHECKS } from './lib/polish-harness/checks-recovery-reload.mjs';
import { SERVER_FILE_CHECKS } from './lib/polish-harness/checks-server-files.mjs';
import { NODE_TAB_CHECKS } from './lib/polish-harness/checks-node-tabs.mjs';
import { BILLING_CHECKS } from './lib/polish-harness/checks-billing.mjs';
import { UPGRADE_PLAN_CHECKS } from './lib/polish-harness/checks-upgrade-plan.mjs';
import { APP_SETTINGS_CHECKS } from './lib/polish-harness/checks-app-settings.mjs';
import { DEV_MODE_CHECKS } from './lib/polish-harness/checks-dev-mode.mjs';
import { AT_REST_CHECKS } from './lib/polish-harness/checks-at-rest.mjs';
import { FILE_OPENER_CHECKS } from './lib/polish-harness/checks-file-openers.mjs';
import { SAVED_FILE_CHECKS } from './lib/polish-harness/checks-saved-file.mjs';
import { RECENTLY_OPENED_CHECKS } from './lib/polish-harness/checks-recently-opened.mjs';
import { OUTAGE_CHECKS } from './lib/polish-harness/checks-outage.mjs';
import { RECOVERY_ROUTE_CHECKS } from './lib/polish-harness/checks-recovery-route.mjs';
import { UPLOAD_TOAST_CHECKS } from './lib/polish-harness/checks-upload-toast.mjs';
import { WAKE_LINK_CHECKS } from './lib/polish-harness/checks-wake-link.mjs';
import { APP_OVERFLOW_CHECKS } from './lib/polish-harness/checks-app-overflow.mjs';
import { CLIPPING_CHECKS } from './lib/polish-harness/checks-clipping.mjs';
import { PHOTO_CHECKS } from './lib/polish-harness/checks-photos.mjs';
import { CLAIM_CODE_CHECKS } from './lib/polish-harness/checks-claim-code.mjs';
import { INSTALL_REFUSED_CHECKS } from './lib/polish-harness/checks-install-refused.mjs';
import { APP_STORE_CHECKS } from './lib/polish-harness/checks-app-store.mjs';
import { CHAT_APP_TAB_CHECKS } from './lib/polish-harness/checks-chat-app-tab.mjs';
import { APP_REVIEW_CHECKS } from './lib/polish-harness/checks-app-reviews.mjs';
import { APP_REQUEST_CHECKS } from './lib/polish-harness/checks-app-requests.mjs';
import { SIDE_PANEL_CHECKS } from './lib/polish-harness/checks-side-panel.mjs';
import { TOP_BAR_APP_CHECKS } from './lib/polish-harness/checks-top-bar-apps.mjs';
import { PUSH_CHECKS } from './lib/polish-harness/checks-push.mjs';
import { WAKE_DISPLAY_CHECKS } from './lib/polish-harness/checks-wake-display.mjs';
import { REPORT_A_BUG_CHECKS } from './lib/polish-harness/checks-report-a-bug.mjs';
import { AGENT_CHIP_CHECKS } from './lib/polish-harness/checks-agent-chip.mjs';
import { SHELL_EDGE_CHECKS } from './lib/polish-harness/checks-shell-edge.mjs';
import { LOOK_CHECKS } from './lib/polish-harness/checks-look.mjs';
import { SPACE_CHAT_CHECKS } from './lib/polish-harness/checks-space-chat.mjs';
import { SIDEBAR_RECENT_FILES_CHECKS } from './lib/polish-harness/checks-sidebar-recent-files.mjs';
import { HOME_CHECKS } from './lib/polish-harness/checks-home.mjs';
import { PAGE_NOTICE_CHECKS } from './lib/polish-harness/checks-page-notices.mjs';
import { TOP_BAR_CHECKS } from './lib/polish-harness/checks-top-bar.mjs';
import { TOP_BAR_FIT_CHECKS } from './lib/polish-harness/checks-top-bar-fit.mjs';
import { CALL_HEADER_FIT_CHECKS } from './lib/polish-harness/checks-call-header-fit.mjs';
import { SIDEBAR_EDGE_CHECKS } from './lib/polish-harness/checks-sidebar-edge.mjs';
import { BUBBLE_LINE_CHECKS } from './lib/polish-harness/checks-bubble-lines.mjs';
import { PAGE_AND_TAB_CHECKS } from './lib/polish-harness/checks-page-and-tabs.mjs';
import { DESKTOP_CHECKS } from './lib/polish-harness/checks-desktop.mjs';
import { DIRECT_CHAT_CHECKS } from './lib/polish-harness/checks-direct-chat.mjs';
import { SETTINGS_CHECKS } from './lib/polish-harness/checks-settings.mjs';
import { ABOUT_CHECKS } from './lib/polish-harness/checks-about.mjs';
import { TASK_HOSTS_CHECKS } from './lib/polish-harness/checks-task-hosts.mjs';
import { TASK_MANAGER_CHECKS } from './lib/polish-harness/checks-task-manager.mjs';
import { SETTINGS_TABLET_CHECKS } from './lib/polish-harness/checks-settings-tablet.mjs';
import { PUBLISHING_CHECKS } from './lib/polish-harness/checks-publishing.mjs';
import { NETWORK_SETTINGS_CHECKS } from './lib/polish-harness/checks-network-settings.mjs';
import { NETWORK_MAP_CHECKS } from './lib/polish-harness/checks-network-map.mjs';
import { NETWORK_PATH_CHECKS } from './lib/polish-harness/checks-network-path.mjs';
import { CHOSEN_ROUTE_CHECKS } from './lib/polish-harness/checks-chosen-route.mjs';
import { NETWORK_PATH_LABEL_CHECKS } from './lib/polish-harness/checks-network-path-labels.mjs';
import { NETWORK_PATH_RELAY_IP_CHECKS } from './lib/polish-harness/checks-network-path-relay-ips.mjs';
import { MEMBERS_CHECKS } from './lib/polish-harness/checks-members.mjs';
import { FIRST_SCREEN_CHECKS } from './lib/polish-harness/checks-first-screen.mjs';
import { FIRST_SCREEN_NOTICE_CHECKS } from './lib/polish-harness/checks-first-screen-notices.mjs';
import { FIRST_SCREEN_ARRIVAL_CHECKS } from './lib/polish-harness/checks-first-screen-arrival.mjs';
import { REMOVE_ACCOUNT_CHECKS } from './lib/polish-harness/checks-remove-account.mjs';
import { SEEN_BY_CHECKS } from './lib/polish-harness/checks-seen-by.mjs';
import { DIAGNOSTICS_CHECKS } from './lib/polish-harness/checks-diagnostics.mjs';
import { VOLUNTEER_CHECKS } from './lib/polish-harness/checks-volunteer.mjs';
import { VOLUNTEER_PAGE_CHECKS } from './lib/polish-harness/checks-volunteer-page.mjs';
import { NEW_FEATURES_CHECKS } from './lib/polish-harness/checks-new-features.mjs';

const CHECKS = { ...PEOPLE_CHECKS, ...OVERLAY_CHECKS, ...CONTROL_CHECKS, ...SPACING_CHECKS, ...SIDEBAR_CHECKS, ...SIDEBAR_PEOPLE_CHECKS, ...SIDEBAR_MENU_LAYER_CHECKS, ...PERMISSION_CHECKS, ...FILE_MANAGER_CHECKS, ...BREADCRUMB_CHECKS, ...AVATAR_COLOUR_CHECKS, ...AVATAR_LABEL_CHECKS, ...SHARE_CHECKS, ...RIBBON_CHECKS, ...APP_TOOLBAR_CHECKS, ...PEER_CONSENT_CHECKS, ...NODE_TAB_CHECKS, ...SERVER_FILE_CHECKS, ...DIALOG_FOOTER_CHECKS, ...SIGN_IN_CHECKS, ...RECOVERY_CHECKS, ...RECOVERY_RELOAD_CHECKS, ...OUTAGE_CHECKS, ...RECOVERY_ROUTE_CHECKS, ...UPLOAD_TOAST_CHECKS, ...WAKE_LINK_CHECKS, ...APP_SETTINGS_CHECKS, ...BILLING_CHECKS, ...UPGRADE_PLAN_CHECKS, ...FILE_OPENER_CHECKS, ...DEV_MODE_CHECKS, ...AT_REST_CHECKS, ...APP_OVERFLOW_CHECKS, ...REFRESH_CHECKS, ...INSTALL_REFUSED_CHECKS, ...CLAIM_CODE_CHECKS, ...APP_STORE_CHECKS, ...CHAT_APP_TAB_CHECKS, ...APP_REVIEW_CHECKS, ...APP_REQUEST_CHECKS, ...SIDE_PANEL_CHECKS, ...TOP_BAR_APP_CHECKS, ...PUSH_CHECKS, ...WAKE_DISPLAY_CHECKS, ...CLIPPING_CHECKS, ...PHOTO_CHECKS, ...AGENT_CHIP_CHECKS, ...REPORT_A_BUG_CHECKS, ...RECENTLY_OPENED_CHECKS, ...SAVED_FILE_CHECKS, ...SHELL_EDGE_CHECKS, ...LOOK_CHECKS, ...SPACE_CHAT_CHECKS, ...SIDEBAR_RECENT_FILES_CHECKS, ...HOME_CHECKS, ...PAGE_AND_TAB_CHECKS, ...DESKTOP_CHECKS, ...TOP_BAR_CHECKS, ...TOP_BAR_FIT_CHECKS, ...CALL_HEADER_FIT_CHECKS, ...PAGE_NOTICE_CHECKS, ...SIDEBAR_EDGE_CHECKS, ...BUBBLE_LINE_CHECKS, ...DIRECT_CHAT_CHECKS, ...SETTINGS_CHECKS, ...SETTINGS_TABLET_CHECKS, ...ABOUT_CHECKS, ...TASK_MANAGER_CHECKS, ...TASK_HOSTS_CHECKS, ...PUBLISHING_CHECKS, ...NETWORK_SETTINGS_CHECKS, ...NETWORK_MAP_CHECKS, ...NETWORK_PATH_CHECKS, ...NETWORK_PATH_LABEL_CHECKS, ...CHOSEN_ROUTE_CHECKS, ...NETWORK_PATH_RELAY_IP_CHECKS, ...MEMBERS_CHECKS, ...FIRST_SCREEN_CHECKS, ...FIRST_SCREEN_NOTICE_CHECKS, ...FIRST_SCREEN_ARRIVAL_CHECKS, ...REMOVE_ACCOUNT_CHECKS, ...SEEN_BY_CHECKS, ...DIAGNOSTICS_CHECKS, ...VOLUNTEER_CHECKS, ...VOLUNTEER_PAGE_CHECKS, ...NEW_FEATURES_CHECKS };

const shard = gateShard({ gate: 'ui-sweep', names: Object.keys(CHECKS), labels: labelsOf(CHECKS) });
const status = await runChecks(Object.fromEntries(Object.entries(CHECKS).filter(([name]) => shard.mine.has(name))), shard.ran);
shard.record();
process.exit(status);

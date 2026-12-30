/**
 * Fails the build if the landing route's critical path grows past its budget.
 *
 * "Lightning fast" is easy to achieve once and lose gradually: one eager import
 * in a shared provider pulls a chunk onto the first paint and nobody notices,
 * because nothing was measuring. This measures.
 *
 * The critical path is taken from dist/index.html rather than guessed — the
 * entry script, everything Vite modulepreloads alongside it, and the stylesheet.
 * That is exactly the set a first-time visitor must download before the landing
 * page can render, which is the number worth defending.
 *
 * Note what is NOT in it, and should stay out: the Office route (~128 KB gzip)
 * and the collaborative-editor vendor chunk (~128 KB) are lazy, and the WASM
 * client is fetched after auth. If either shows up here, something started
 * importing them eagerly.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleBudget } from './lib/bundle-budget.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

/** The landing path's budget in gzipped KB, from one file per change (scripts/lib/bundle-budget.mjs has the rule). */
const budgetDir = join(root, 'bundle-budget');
const { budgetKb: BUDGET_KB, entries } = bundleBudget(
  readdirSync(budgetDir).map((name) => ({ name, text: readFileSync(join(budgetDir, name), 'utf8') })),
);

/**
 * Assets that must stay OFF the critical path, by the file name the build gives them: what a
 * surface loads with itself rather than with its modules. Each must also be in dist/, so a rename
 * or a merge back into a landing asset (an eager import of the stylesheet makes it part of
 * index.css) fails here instead of passing by finding nothing.
 */
const DEFERRED_ASSETS = [
  // The Calendar's classes and colour tokens (components/calendar/calendar.css).
  { name: /^calendar-[\w-]+\.css$/, what: "the Calendar's stylesheet (components/calendar/calendar.css)" },
  // The icons only the Calendar draws (components/calendar/calendar-icons.ts, src/build/lazy-icons.ts).
  { name: /^calendar-icons-[\w-]+\.js$/, what: "the Calendar's icons (components/calendar/calendar-icons.ts)" },
  // The icons only the network path dialog and Network settings draw (components/network-path/network-path-icons.ts).
  { name: /^network-path-icons-[\w-]+\.js$/, what: "the network path's icons (components/network-path/network-path-icons.ts)" },
  // The icons only the slideshow draws (components/slideshow/slideshow-icons.ts).
  { name: /^slideshow-icons-[\w-]+\.js$/, what: "the slideshow's icons (components/slideshow/slideshow-icons.ts)" },
  // The icons only the Desktop and a pane's full screen control draw (components/desktop/desktop-icons.ts).
  { name: /^desktop-icons-[\w-]+\.js$/, what: "the Desktop's icons (components/desktop/desktop-icons.ts)" },
];

/**
 * Modules that must stay OFF the critical path, checked against the source
 * maps of the assets index.html loads. Each must also appear in SOME map, so a
 * rename cannot turn this into a check of nothing.
 */
const DEFERRED_MODULES = [
  // The landing page has no chat: what one holds unsent registers itself with the reload (chat-carry.ts).
  'src/lib/chat/chat-carry.ts',
  'src/lib/chat/kept-text/kept-text-page.ts',
  'src/lib/chat/unsent-messages.ts',
  'src/lib/p2p/p2p-messenger-manager.ts',
  'src/lib/agent-supervisor/interest.ts',
  'src/lib/agent-supervisor/status.ts',
  'src/lib/agent-supervisor/wire-up.ts',
  'src/lib/notification-service/interrupt-os.ts',
  // The new-features modal: its registry, slides and slideshow load after first paint of a signed-in
  // layout (components/new-features/NewFeaturesInBackground.tsx); its pictures are public/ files.
  'src/components/new-features/AppNewFeatures.tsx',
  'src/components/slideshow/SlideshowModal.tsx',
  // Citadel Docs: the page view, the worker and the decoder load when a document opens.
  'src/components/documents/DocsCanvas.tsx',
  'src/lib/cdoc/worker/cdoc.worker.ts',
  'src/lib/cdoc/display-list/decoder.ts',
  // Secure links: resolving one, its target rules and the client load only when a visitor
  // arrived with a link (lib/share/resolve-here.ts); boot keeps just the capture.
  'src/lib/share/resolve-pending-redirect.ts',
  'src/lib/share/target-rules.ts',
  'src/lib/workspace-service/secure-links-operations.ts',
  // The kept workspace tree: its rules load with its first save or read (hooks/use-kept-tree.ts).
  'src/lib/offline-tree.ts',
  // Encryption at rest: sealing, sweeps and the agent's root load with the first sealed record
  // read or the setting turned on (lib/document-replica-cache.ts).
  'src/lib/at-rest/at-rest-records.ts',
  'src/lib/at-rest/record-crypto.ts',
  'src/lib/at-rest/agent-root-store.ts',
  // Its shapes and errors too: the kept-tree hook reads the lock lazily (hooks/use-kept-tree.ts).
  'src/lib/at-rest/at-rest-shape.ts',
  // A failed call's copy loads with the call stage; the landing page's media lifecycle needs only
  // the takeover reason (lib/call/lost-on-takeover.ts).
  'src/lib/call/call-failure-detail.ts',
  // The call protocol itself: the manager, its signal handling and the media-session lifecycle
  // load when a call is placed or arrives (components/call/use-call-runtime.ts). CallProvider is
  // mounted for the whole app, and a static import of the manager there put all of this before
  // first paint (4.2 KB of the landing path). The transport stays: the leader tab builds one, in
  // the same turn, to end the call of a tab that is closing (use-call-departure.ts).
  'src/lib/call/call-manager.ts',
  'src/lib/call/call-signal-handling.ts',
  'src/lib/call/media-session-lifecycle.ts',
  // The kill switch loads only when /version.json pulls it (lib/pwa/watch-deployed-version.ts).
  'src/lib/pwa/kill-switch.ts',
  // Console capture for opt-in diagnostic logs: it runs while a workspace is open (TermsGate),
  // and does nothing until a consent answer allows uploads (lib/telemetry/console-capture).
  'src/lib/telemetry/console-capture/capture.ts',
  // Citadel Apps: the App Store, its consent screen and the manifest rules load when the store page
  // first opens (Office.tsx's lazy AppStorePage) or a page with an app zone renders; boot keeps
  // just the app-link capture and the sidebar's open request.
  'src/components/citadel-apps/store/AppStore.tsx',
  'src/components/citadel-apps/marketplace/ConsentPanel.tsx',
  'src/lib/citadel-apps/manifest/manifest-rules.ts',
  // The required-apps header is read when a document opens (Office), and an app link is judged
  // once the workspace has the apps client (apps-api); boot only keeps the link (app-link-capture).
  'src/lib/citadel-apps/md-header.ts',
  'src/lib/citadel-apps/app-link.ts',
  // The sandbox host: the zone runtime, the instance handle and the worker's host load with the
  // first app zone that has an app to run (components/office/app-zone/lazy-runtime.ts).
  'src/lib/citadel-apps/runtime/page-runtime.ts',
  'src/lib/citadel-apps/host/instance.ts',
  'src/lib/citadel-apps/host/worker-host.ts',
  // Coupons: the plan step's code field, its quote and the re-check load with the create-workspace
  // page (pages/CreateWorkspace), never on the landing page.
  'src/components/create-workspace/CouponField.tsx',
  'src/lib/onboarding/coupon-quote.ts',
  'src/lib/onboarding/coupon-recheck.ts',
  // Chat documents kept in step peer to peer: what records a closed one's incoming edits loads
  // with the first CdocChatSync command (lib/p2p/chat-document-inbox.ts, in the messenger's
  // chunk); the message handler only recognises the envelope (types/cdoc-chat-sync.ts).
  'src/lib/cdoc/chat/chat-inbox.ts',
  'src/lib/cdoc/chat/chat-local-db.ts',
  'src/lib/cdoc/chat/chat-wire.ts',
  // A chat document's canvas, its keeper and its sync load when its tab opens
  // (components/p2p/chat-document/use-chat-documents.ts, by dynamic import), never before.
  'src/components/documents/chat-replica.ts',
  'src/lib/cdoc/chat/chat-replica-keeper.ts',
  'src/lib/cdoc/chat/chat-sync.ts',
  // RecoveryRoute: the plan registry, its renderer and controls load with the first notice or
  // recovery toast (components/recovery-route/recovery-toast.ts by dynamic import, RecoveryNotice
  // inside lazy pages); the ports and the bug reporter mount lazily (App.tsx), and asking an admin
  // or a browser permission loads with its press. Boot keeps the console ring and the self-contained
  // boot failure page (lib/recovery-route/dom-fallback.ts), which must work when chunks do not load.
  'src/lib/recovery-route/surfaces/index.ts',
  'src/lib/recovery-route/controls.ts',
  'src/lib/recovery-route/labels.ts',
  'src/components/recovery-route/RecoveryNotice.tsx',
  'src/components/recovery-route/recovery-toast-view.ts',
  'src/components/recovery-route/use-recovery-ports.ts',
  'src/components/recovery-route/recovery-ports-ask.ts',
  'src/lib/recovery-route/permission-how.ts',
  'src/components/bug-report/BugReportHost.tsx',
  'src/components/bug-report/BugReportDialog.tsx',
  // The reaction picker's emoji list and chips: read only where a chat is open. The fold that
  // group events need on the landing path checks an emoji's shape instead (reaction-state.ts).
  'src/lib/reactions/reaction-emojis.ts',
  // The in-page agent is made, and a held lease read, only once the worker is chosen; the update
  // prompt and the follow-another-tab notice draw nothing until there is something to say.
  'src/lib/mobile-onboarding/make-in-page-agent.ts',
  'src/lib/mobile-onboarding/installed-lease.ts',
  'src/components/pwa/PwaUpdatePrompt.tsx',
  'src/components/agent-setup/AgentInAnotherTabNotice.tsx',
  // What the connection dialog says of an old copy of the accounts loads with it (old-copy-words.ts has the notice's words).
  'src/lib/mobile-onboarding/claim-guard-words.ts',
  // The recovery form's and console's sentences load with them; the sign-in's silhouette needs one line (recover-link.ts).
  'src/lib/recovery/copy.ts',
  // The full download instructions load with the pages that show them; the connection dialog has its own pieces.
  'src/components/agent-setup/AgentSetup.tsx',
  // Draw nothing until this tab follows another, or a mirror into this browser fails.
  'src/components/agent-setup/AgentNotices.tsx',
  'src/components/agent-setup/MirrorStatusNotice.tsx',
  'src/lib/mobile-onboarding/mirror-status.ts',
  // The in-page agent's transport and WebRTC host: loaded when the page runs the in-page agent.
  'typescript-client/dist/transport/worker-agent.js',
  'typescript-client/dist/transport/rtc-page-host.js',
];

/**
 * The Citadel Docs binaries (public/cdoc, vendored by the parent's scripts/build-cdoc-engine.mjs), in bytes:
 * the editor artefact, which the worker fetches when a document opens, and the PDF artefact,
 * fetched on the first PDF export. Never on the critical path, but each is precached with its
 * glue, so it is part of every install and must stay under workbox's per-file cap
 * (vite.config.ts, maximumFileSizeToCacheInBytes), above which workbox drops it from the
 * precache SILENTLY.
 *
 * 3,000,000 (2026-10-17): introduced at 2,679,138 bytes (1.0 MB gzipped; wasm-opt -Oz over
 * citadel-docs 84182f3: model, ProseMirror mapping, layout, shaping, display list, DOCX, MD,
 * TXT and PDF).
 * 4,400,000 (2026-10-18): the editor arrived. citadel-docs aff63f9 (cdoc-edit, cdoc-crdt with
 * its codec, the faster DOCX reader) is 4,222,829 bytes (1.5 MB gzipped); measured plus ~4%,
 * with the precache cap raised to 4,500,000 beside it. It comes back down with the per-app
 * wasm split (formats, editing and PDF loaded lazily); raise it on purpose, with the reason here.
 *   Re-measured at citadel-docs 59d18eb (EditorHandle gc and addImage, result v2 with caret
 *   formatting): 4,323,294 bytes, 1.8% under; held, not raised.
 * 4,600,000 (2026-10-18): citadel-docs b5cd990 adds file open and export on the live replica
 * (cdoc-edit-io with the DOCX, ODT, MD, TXT and PDF writers reachable from EditorHandle), the
 * chunked diff, styles and the clipboard text: 4,429,022 bytes; measured plus ~4%, the cap
 * raised to 4,700,000 beside it. Still down with the per-app wasm split.
 * 5,300,000 (2026-10-18): citadel-docs f8656c6 shapes every run (cdoc-shape, Knuth-Plass line
 *   breaking, display list v2): 5,086,603 bytes; measured plus ~4%, the cap raised to 5,400,000
 *   beside it. The editor/pdf split (citadel-docs #39) is what brings it back under 4 MiB.
 * Split (2026-10-18, citadel-docs 791ffeb, #39 and #43 with the patterns out of the binary):
 *   the editor artefact is 3,731,952 bytes, budget 3,900,000 (measured plus ~4.5%), under the
 *   restored 4 MiB cap; the PDF artefact is 2,248,236, budget 2,350,000 (plus ~4.5%).
 * Editor 4,130,000 (2026-12-05): citadel-docs e6e1cfd adds the document's context menu, tables
 *   resized by their borders with per-column widths, and format 3 runs: 3,950,967 bytes; measured
 *   plus ~4.5%, still under the 4 MiB precache cap (4,194,304), which it must not pass.
 *   Headroom under that cap is now 243,337 bytes (~240 KB): the next engine growth of that size
 *   needs the per-app wasm split, or the cap raised beside the budget, not just a budget bump.
 */
const CDOC_ARTEFACTS = [
  { name: 'editor', budget: 4_130_000, loaded: 'loaded on document open' },
  { name: 'pdf', budget: 2_350_000, loaded: 'loaded on the first PDF export' },
];

/**
 * This measures dist/ and does not build it, so a dist/ older than the source
 * measures some other commit. That happened on the first merge of the
 * deferred-messenger change: a build from before the merge, checked by the
 * script from after it, reported the pre-fix 322.6 KB and the messenger "on
 * the critical path again" for a tree where neither was true.
 */
const newestSource = (path) => {
  const info = statSync(path);
  if (!info.isDirectory()) return /[\\/]__tests__[\\/]|\.test\.tsx?$/.test(path) ? 0 : info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newestSource(join(path, name))));
};
const builtAt = statSync(join(dist, 'index.html')).mtimeMs;
const sourceAt = Math.max(...['src', 'index.html', 'vite.config.ts', 'scripts/lib'].map((p) => newestSource(join(root, p))));
if (sourceAt > builtAt) {
  console.error(
    `dist/ was built ${((sourceAt - builtAt) / 1000).toFixed(0)}s before the newest source change, so it measures\n` +
    'a different tree. Run `npx vite build` first; nothing below would be about this checkout.'
  );
  process.exit(1);
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');

const assets = [
  ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g),
].map((m) => m[1]);

if (assets.length === 0) {
  console.error('No critical-path assets found in dist/index.html — has the build output changed shape?');
  process.exit(1);
}

let total = 0;
const rows = assets.map((href) => {
  const bytes = gzipSync(readFileSync(join(dist, href.replace(/^\//, '')))).length;
  total += bytes;
  return { href, kb: bytes / 1024 };
});

rows.sort((a, b) => b.kb - a.kb);
for (const r of rows) {
  console.log(`  ${r.kb.toFixed(1).padStart(7)} KB  ${r.href}`);
}

const totalKb = total / 1024;
console.log(`  ${'-'.repeat(50)}`);
console.log(`  ${totalKb.toFixed(2).padStart(7)} KB  landing critical path (budget ${BUDGET_KB.toFixed(2)} KB: bundle-budget/baseline.md and ${entries.length} entries)`);

// Report the lazy chunks too, so their absence above is visibly intentional.
const lazy = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js') && !assets.some((a) => a.endsWith(f)))
  .map((f) => ({ f, kb: gzipSync(readFileSync(join(dist, 'assets', f))).length / 1024 }))
  .sort((a, b) => b.kb - a.kb)
  .slice(0, 3);
if (lazy.length) {
  console.log('\n  Largest chunks kept OFF the critical path:');
  for (const l of lazy) console.log(`  ${l.kb.toFixed(1).padStart(7)} KB  ${l.f}`);
}

const sourcesOf = (file) => {
  const map = join(dist, 'assets', `${file}.map`);
  return existsSync(map) ? JSON.parse(readFileSync(map, 'utf8')).sources : [];
};
const holds = (sources, mod) => sources.some((src) => src.replace(/\\/g, '/').endsWith(mod));
const critical = assets.map((href) => href.split('/').pop()).filter((f) => f.endsWith('.js'));
const everywhere = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
let deferralBroken = false;
for (const mod of DEFERRED_MODULES) {
  const eagerIn = critical.filter((f) => holds(sourcesOf(f), mod));
  if (eagerIn.length > 0) {
    console.error(`\n${mod} is on the landing critical path again (in ${eagerIn.join(', ')}).`);
    deferralBroken = true;
  } else if (!everywhere.some((f) => holds(sourcesOf(f), mod))) {
    console.error(`\n${mod} is in no chunk's source map, so this check examined nothing. Update DEFERRED_MODULES.`);
    deferralBroken = true;
  } else {
    console.log(`\n  off the critical path, as intended: ${mod}`);
  }
}
const landingFiles = assets.map((href) => href.split('/').pop());
const builtFiles = readdirSync(join(dist, 'assets'));
for (const { name, what } of DEFERRED_ASSETS) {
  const eager = landingFiles.filter((f) => name.test(f));
  if (eager.length > 0) {
    console.error(`\n${what} is on the landing critical path (${eager.join(', ')}).`);
    deferralBroken = true;
  } else if (!builtFiles.some((f) => name.test(f))) {
    console.error(`\n${what} is not a file of its own in dist/assets (${name}): it was merged into another asset or renamed. Update DEFERRED_ASSETS if renamed.`);
    deferralBroken = true;
  } else {
    console.log(`\n  off the critical path, as intended: ${what}`);
  }
}
if (deferralBroken) {
  console.error(
    'Something the landing page imports statically reaches it. Trace the import chain from\n' +
    'src/main.tsx -- a barrel re-export is the usual cause -- and cut it; do not raise the budget.'
  );
  process.exit(1);
}

const serviceWorker = readFileSync(join(dist, 'sw.js'), 'utf8');
for (const { name, budget, loaded } of CDOC_ARTEFACTS) {
  const file = `cdoc/cdoc_wasm_${name}_bg.wasm`;
  if (!existsSync(join(dist, file))) {
    console.error(`\n${file} is not in dist/: the Citadel Docs ${name} binary was not served at all.`);
    process.exit(1);
  }
  const bytes = statSync(join(dist, file)).size;
  console.log(`${name === CDOC_ARTEFACTS[0].name ? '\n' : ''}  ${(bytes / 1e6).toFixed(2).padStart(7)} MB  Citadel Docs ${name} binary, precached, ${loaded} (budget ${(budget / 1e6).toFixed(2)} MB)`);
  if (bytes > budget) {
    console.error(`The Citadel Docs ${name} binary is ${bytes} bytes, over its ${budget}-byte budget. Find what grew, or raise the budget on purpose.`);
    process.exit(1);
  }
  if (!serviceWorker.includes(`"${file}"`)) {
    console.error(`The Citadel Docs ${name} binary is not in the service worker precache: its glue would be served without it.`);
    process.exit(1);
  }
}
// The hyphenation patterns are pinned by a manifest in the precached JS: from the network, a
// deploy that changed one would fail every document open from the old generation.
const patternFiles = existsSync(join(dist, 'cdoc', 'patterns')) ? readdirSync(join(dist, 'cdoc', 'patterns')) : [];
if (patternFiles.length === 0) {
  console.error('\ndist/cdoc/patterns holds no hyphenation patterns: the Citadel Docs patterns were not served at all.');
  process.exit(1);
}
const unprecached = patternFiles.filter((file) => !serviceWorker.includes(`"cdoc/patterns/${file}"`));
if (unprecached.length > 0) {
  console.error(`Hyphenation patterns missing from the service worker precache: ${unprecached.join(', ')}. vite.config.ts globPatterns must include tex.`);
  process.exit(1);
}
console.log(`  ${String(patternFiles.length).padStart(7)} hyphenation pattern files, precached with the manifest that pins them`);

if (totalKb > BUDGET_KB) {
  console.error(
    `\nOver budget by ${(totalKb - BUDGET_KB).toFixed(2)} KB.\n` +
    'Something is being downloaded before the landing page can render. Check whether a\n' +
    'newly-imported module pulled a chunk onto the critical path — an eager import in a\n' +
    'shared provider is the usual cause — and lazy-load it, or add an entry to\n' +
    'citadel-workspaces/bundle-budget/ on purpose (scripts/lib/bundle-budget.mjs has its format).'
  );
  process.exit(1);
}

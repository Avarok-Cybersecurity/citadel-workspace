import './lib/loopback-wt/bootstrap-wt-fragment' // FIRST: takes the menu-bar `#wt=` link out of the address before anything reads it
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
// Logo colours, apart from the design tokens on purpose: the mark must not inherit a workspace's palette.
import './styles/brand-tokens.css'
import './styles/touch-controls.css'

// Initialize WASM peer bridge (provides peer connection state to WASM ILM via JS callback)
import { initWasmPeerBridge } from './lib/wasm-peer-bridge'
initWasmPeerBridge();

// The agent a phone runs inside the page (computers use the installed one): registered before
// anything builds a transport.
import { provideInPageAgent } from './lib/mobile-onboarding/provide-in-page-agent'
provideInPageAgent();

// Expose singleton services on window for dev tools and integration testing.
//
// These are imported DYNAMICALLY inside the DEV branch, not at module scope. A
// static import runs regardless of the `if`, so the production bundle carried
// four service modules whose only purpose was to be assigned to window in
// development — and, because they sit on the entry chunk's import graph, they
// were fetched and evaluated before React could paint anything. Rollup drops
// this branch entirely from a production build.
if (import.meta.env.DEV) {
  void Promise.all([
    import('./lib/p2p-registration-service'),
    import('./lib/p2p-auto-connect-service'),
    import('./lib/websocket-service'),
    import('./lib/connection/service'),
  ]).then(([reg, auto, ws, conn]) => {
    window.__p2pRegistrationService = reg.p2pRegistrationService;
    window.__p2pAutoConnectService = auto.p2pAutoConnectService;
    window.__websocketService = ws.websocketService;
    window.__connectionManager = conn.connectionManager;
  });
}

// Initialize instance inbound router (routes WebSocket responses to correct instance)
// Must be imported early to set up event listeners before any messages are processed
import { startInstanceCoordination } from './lib/multi-instance';
import { broadcastChannelService } from './lib/broadcast-channel-service';
startInstanceCoordination();
broadcastChannelService.start();
import { startInstallPromptCapture } from '@/components/pwa/install-prompt-store';
import { showStorageVersionRecovery } from './storage-version-recovery';
import { REJECTION_TAG, WINDOW_ERROR_TAG } from './lib/telemetry/window-error-tags';
import { startKeyboardInsetTracking } from '@/lib/pwa/keyboard-inset';
import { watchThisBuild } from '@/lib/pwa/watch-deployed-version';
import { browserSessionStorage, reloadKeepingDrafts, restoreHandedOffDrafts } from '@/lib/chat/draft-handoff';
import { captureBootLinks } from '@/lib/boot-links';
import { lazySessionPort, startPageWake } from '@/lib/push/page-wake';
import { subscribeToPushFromGesture } from '@/lib/push/onboarding-seam';
import { provideMobileSeam } from '@/lib/mobile-onboarding/lane-seams';
import { applyAppearanceSettings, loadAppearanceSettings } from './lib/appearance-settings';
import { lookFontsDecided } from './lib/theme/material/boot-device-look'; // paints the look this device last showed, before render
import { initPrivacySettingsSync } from './lib/privacy-settings';
import { provideAtRestRootStore, type AtRestRootStore } from './lib/at-rest/root-store-port';
import { consoleRingSnapshot, installConsoleRing } from './lib/bug-report/ring';
import { redactText } from './lib/bug-report/redact';
import { domFallback } from './lib/recovery-route/dom-fallback';
import { describeFailure } from './lib/failure-message';
import { persistentStorageSeam } from './lib/mobile-persist/persistent-storage';

// First, so a report can hold what went wrong while the app was still starting.
installConsoleRing(console, Date.now);

// Before render, so the user's font size, sidebar width, avatar and motion
// choices are in place for the first paint rather than snapping into effect
// later -- or, as was the case, only while the Settings tab happened to be open.
applyAppearanceSettings(loadAppearanceSettings());

// Arm the cross-tab invalidation the privacy cache's own comment promises.
//
// `getPrivacySettings` memoises, and the comment above the cache says it is
// "Invalidated by every write, including writes from another tab". Only half of
// that was true: the writing tab clears its own cache, and the `storage`
// listener that clears everyone else's was never installed, because
// initPrivacySettingsSync had no caller. In an explicitly multi-tab app that
// means turning off "Send read receipts" in one tab left every other tab
// sending them until it was reloaded -- the switch reads off, and the promise
// it makes is broken in the tab the user is not looking at.
initPrivacySettingsSync();
// Encryption at rest keeps its root in the agent; the store loads with the first root needed.
provideAtRestRootStore(async (): Promise<AtRestRootStore> => (await import('./lib/at-rest/agent-root-store')).agentRootStore);
// "Turn on notifications" (lib/notification-ask/turn-on.ts) subscribes through the push lane (lib/push/onboarding-seam.ts).
provideMobileSeam('subscribeToPush', subscribeToPushFromGesture);
// Onboarding's "keep my data" step asks through this; only on a person's tap (MobilePostSignInSteps).
provideMobileSeam('requestPersistentStorage', persistentStorageSeam(navigator.storage));

// Construct the P2P messenger during boot so its 'websocket-message'
// subscription — the gate the inbound router acks forwarded messages on —
// attaches without waiting for someone to open chat.
//
// It is a LAZY singleton behind a Proxy, so a tab that never touches chat UI
// never constructed it, never marked itself ready, and every forward to that
// tab therefore waited out the full retention timeout before the leader fell
// back. Correct, but two seconds slower than it needs to be, on every message.
//
// Imported dynamically, exactly like the dev services above: a static import
// would put the whole P2P graph on the entry chunk and onto the landing
// critical path, which has ~11KB of headroom against its budget. This keeps
// the eager construction without paying for it before first paint.
void import('./lib/p2p').then((m) => {
  // Touching the singleton constructs it; the agent sweeps retention itself.
  void m.p2pMessengerManager.waitForReady();
});

// Global error handlers; their lines reach opt-in diagnostic logs (lib/telemetry/console-capture).
window.addEventListener('error', (e) => {
  console.error(WINDOW_ERROR_TAG, {
    message: e.error?.message || e.message,
    filename: e.filename,
    lineno: e.lineno,
    colno: e.colno,
    stack: e.error?.stack
  });
});

window.addEventListener('unhandledrejection', (e) => {
  console.error(REJECTION_TAG, {
    reason: e.reason,
    promise: e.promise
  });

  // A VersionError means the on-disk IndexedDB is NEWER than this build expects
  // — the normal, expected state during a ROLLBACK, and for anyone running a
  // stale cached bundle. IndexedDB has no downgrade path.
  //
  // storage-utils diagnoses this precisely, but only through `errorLog`, which
  // is gated behind the diagnostics flag, and then rethrows into an async
  // effect where React error boundaries cannot reach it. The result was a
  // permanently spinning loader with no error, no toast and no recovery action
  // — on the one operation you reach for during an incident. Support sees "the
  // app just spins".
  const reason: unknown = e.reason;
  if (reason instanceof DOMException && reason.name === 'VersionError') {
    e.preventDefault();
    showStorageVersionRecovery();
  }
});

try {
  const rootElement: HTMLElement | null = document.getElementById("root");

  if (!rootElement) {
    throw new Error("Root element not found");
  }

  // Register the service worker OUTSIDE React, before rendering.
  //
  // The only registration used to be `useRegisterSW` inside PwaUpdatePrompt,
  // which mounts inside AppErrorBoundary. A build that threw during render
  // therefore took the update path down with it: the boundary replaced the
  // tree, `registration.update()` never ran, and the reload button re-served
  // the same precached shell. Users were stuck on the broken build with no way
  // to receive the fix — the one failure a prompt-mode PWA must not have,
  // because shipping a correction is the whole recovery plan.
  //
  // Registration is idempotent per scope, so PwaUpdatePrompt's hook attaches to
  // this same registration and keeps owning the toast and the reload action.
  // Loaded rather than imported: the registration code stays off the landing path, and it still
  // runs outside React, so a crashed render cannot stop it.
  void import('virtual:pwa-register').then(({ registerSW }): void => {
  const updateSW: (reloadPage?: boolean) => Promise<void> = registerSW({
    immediate: true,
    // onNeedReload is what suppresses the library's automatic reload.
    //
    // vite-plugin-pwa arms `controlling → window.location.reload()` unless this
    // is supplied, and it arms it in EVERY window that sees the waiting worker.
    // skipWaiting takes over all clients at once, so accepting the update in
    // one window hard-reloaded every other one — dropping their WebSocket, P2P
    // channels and in-flight document state mid-sentence. That is the exact
    // guarantee registerType:'prompt' was chosen to provide, and this
    // registration was quietly voiding it.
    //
    // PwaUpdatePrompt owns the reload for the window whose user clicked.
    onNeedReload: () => {},
    onRegisterError: (error: unknown) => console.error('Service worker registration failed:', error),
  });
  void updateSW;
  }, (error: unknown): void => console.error('Service worker registration could not load:', error));

  // Recover a window whose chunks were replaced underneath it.
  //
  // `skipWaiting` takes over EVERY client at once, so the moment one window
  // accepts an update the new precache is active everywhere — and the old
  // hashed chunks are gone from it and 404 from nginx, which serves only the
  // current build. Every route in this app is lazy, so any other open window
  // that then navigates somewhere it had not already visited fails its dynamic
  // import.
  //
  // With nothing listening, that rejection reaches the top-level error boundary
  // and replaces the whole app — for a user who did nothing but have a second
  // tab open. Vite fires `vite:preloadError` for exactly this, and a reload is
  // the correct answer: the new build is already the one installed.
  //
  // `preventDefault` stops the unhandled rejection so the boundary does not
  // also fire while the reload is in flight.
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    console.warn('A chunk went missing, which means this window is running a superseded build. Reloading.');
    reloadKeepingDrafts(browserSessionStorage(), () => window.location.reload());
  });

  // And keep checking, whatever the app is doing. PwaUpdatePrompt polls hourly
  // while it is mounted; this interval survives a crashed render, which is
  // exactly the case where a new build matters most.
  const UPDATE_CHECK_MS: number = 60 * 60 * 1000;
  window.setInterval(() => {
    navigator.serviceWorker?.getRegistration()
      .then((registration) => registration?.update())
      .catch(() => undefined);
  }, UPDATE_CHECK_MS);

  // Before React mounts. `beforeinstallprompt` fires once, early, and cannot
  // be requested later — so capturing it must not depend on which component
  // happens to be mounted at that moment. Same reasoning as the service-worker
  // registration above.
  startInstallPromptCapture();
  startKeyboardInsetTracking();
  // Drafts carried across a reload the app asked for, back before any composer
  // mounts; and the SW-independent deploy and stale-tab checks. `import.meta.url` here is
  // the entry chunk's URL, which is what /version.json names (deployed-version.ts).
  restoreHandedOffDrafts(browserSessionStorage());
  watchThisBuild(import.meta.url);
  // A secure link and an app link, kept for after sign-in before any page reads the address.
  captureBootLinks(window.location, browserSessionStorage(), (url: string): void => {
    window.history.replaceState(window.history.state, '', url);
  });
  // Opened or focused from a push notification (public/push-sw.js): fetch what is waiting.
  startPageWake(lazySessionPort);

  void lookFontsDecided.then((): void => { const root: ReturnType<typeof createRoot> = createRoot(rootElement); root.render(<App />); }).catch(bootFailed);
} catch (error) {
  bootFailed(error);
}

/** React never started, so the way out is drawn from DOM APIs (dom-fallback.ts, no innerHTML). */
function bootFailed(error: unknown): void {
  console.error("main.tsx: Error during initialization:", error);
  const rootElement: HTMLElement | null = document.getElementById("root");
  if (rootElement === null) return;
  domFallback(rootElement, 'app.boot-failed', describeFailure(error, 'Something went wrong while the app was starting.'), {
    reload: (): void => reloadKeepingDrafts(browserSessionStorage(), (): void => window.location.reload()),
    reportText: (): string => JSON.stringify({ surface: 'app.boot-failed', build: __BUILD_SEQ__, error: redactText(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)), console: consoleRingSnapshot() }, null, 2),
    copy: (text: string): Promise<void> => navigator.clipboard.writeText(text),
  });
}

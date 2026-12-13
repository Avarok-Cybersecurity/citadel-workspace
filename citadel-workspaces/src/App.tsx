import { lazy, Suspense, useSyncExternalStore, type LazyExoticComponent } from "react";
import { ThemeProvider } from "next-themes";
import { DEFAULT_COLOR_MODE } from "@/lib/first-paint-defaults";
import { ConfirmDialogProvider } from "@/components/shared/confirm-dialog";
import { PromptDialogProvider } from "@/components/shared/prompt-dialog";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { AppRoutes } from "./app-routes";
import { FileOpenersProvider } from "@/components/file-openers/FileOpenersProvider";
import WorkspaceApp from "./components/WorkspaceApp";
import { DocumentTitle } from './components/DocumentTitle';
import { useSendFailureToasts } from '@/hooks/use-send-failure-toasts';
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { ThemeColorSync } from "./components/theme/ThemeColorSync";
import { LookSync } from "./components/theme/LookSync";
import { OfflineBanner } from "./components/pwa/OfflineBanner";
import { AgentConnectionPill } from "./components/connection/AgentConnectionPill";
import { transportReadiness } from "./lib/mobile-onboarding/transport-readiness";
import { PersistFailureNotice } from "./components/PersistFailureNotice";
import { PeerRefusalNotice } from "./components/PeerRefusalNotice";
import { SecurityKeyPromptHost } from "./components/sign-in/SecurityKeyPromptHost";
import { CallLayer } from "./components/call/CallLayer";
import { OngoingCallBar } from "./components/call/OngoingCallBar";
import { agentMode, type AgentMode } from './lib/mobile-onboarding/agent-mode';

// Off the landing critical path (check-bundle-budget): both leave a workspace whose session ended,
// asking about unsaved editor text first, which only an open workspace can have.
// Off the landing path: neither draws anything until an update waits or this tab follows another.
const PwaUpdatePrompt: LazyExoticComponent<() => null> = lazy(() => import("./components/pwa/PwaUpdatePrompt").then((m) => ({ default: m.PwaUpdatePrompt })));
const AgentNotices: LazyExoticComponent<typeof import("./components/agent-setup/AgentNotices").AgentNotices> = lazy(() => import("./components/agent-setup/AgentNotices").then((m) => ({ default: m.AgentNotices })));
const SessionEndedWatcher: LazyExoticComponent<() => null> = lazy(() => import("./components/SessionEndedWatcher").then((m) => ({ default: m.SessionEndedWatcher })));
const ServerReconnectWatcher: LazyExoticComponent<() => null> = lazy(() => import("./components/ServerReconnectWatcher").then((m) => ({ default: m.ServerReconnectWatcher })));
const SignInNeededWatcher: LazyExoticComponent<() => JSX.Element | null> = lazy(() => import("./components/SignInNeededWatcher").then((m) => ({ default: m.SignInNeededWatcher })));
const AgentUpdateWatcher: LazyExoticComponent<() => JSX.Element | null> = lazy(() => import("./components/agent-update/AgentUpdateWatcher").then((m) => ({ default: m.AgentUpdateWatcher })));
/** The in-page agent ships with the page: only an installed agent has updates to offer. */
function InstalledAgentUpdates(): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  return mode === 'worker' ? null : <AgentUpdateWatcher />;
}
// The ways out's ports and the bug reporter: needed once a notice offers a control, never for first paint.
const RecoveryPortsProvider: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./components/recovery-route/RecoveryPortsProvider").then((m) => ({ default: m.RecoveryPortsProvider })));

const queryClient: QueryClient = new QueryClient();

const App: () => JSX.Element = (): JSX.Element => {
  // A message that did not go out has to reach the person who sent it.
  // `lib/p2p/send-failure.ts` has always detected, explained and throttled
  // these; nothing rendered them, so the message just sat in the thread
  // looking sent.
  useSendFailureToasts();

  return (
    <AppErrorBoundary>
      {/*
        next-themes was already a dependency and ui/sonner.tsx already called
        useTheme() — with no provider mounted, so it always read "system" and
        toasts could render light inside a permanently-dark app.

        defaultTheme="dark" keeps the product looking exactly as it does today;
        the difference is that light is now reachable rather than theoretical.
        `attribute="class"` matches tailwind.config's darkMode: ["class"], and
        disableTransitionOnChange stops every transition on the page firing at
        once when the class flips.
      */}
      <ThemeProvider
        attribute="class"
        defaultTheme={DEFAULT_COLOR_MODE}
        enableSystem
        disableTransitionOnChange
        storageKey="citadel:theme"
      >
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
        {/* Inside TooltipProvider so the dialog it renders sits in the same
            overlay context as everything else, and above WorkspaceApp so any
            hook beneath can await a styled confirmation instead of reaching
            for window.confirm. */}
        <ConfirmDialogProvider>
        <PromptDialogProvider>
          <WorkspaceApp>
            {/*
              One toast system. The app used to mount shadcn's <Toaster /> AND
              <Sonner /> simultaneously, so a notification's appearance depended
              on which feature raised it. useToast() now renders through Sonner.
            */}
            <Sonner />
            <Suspense fallback={null}><PwaUpdatePrompt /></Suspense>
            <LookSync />
            <ThemeColorSync />
            <OfflineBanner />
            <AgentConnectionPill navigatorRef={navigator} pageHost={location.host} />
            <Suspense fallback={null}><AgentNotices readiness={transportReadiness} /></Suspense>
            <PersistFailureNotice />
            <PeerRefusalNotice />
            <SecurityKeyPromptHost />
            {/* Wraps the router, not a route: a ringing call has to be
                answerable from wherever the user happens to be, and a call must
                survive navigating between rooms rather than dying with the
                page that started it. */}
            <CallLayer>
            <BrowserRouter>
              <DocumentTitle />
              <Suspense fallback={null}><ServerReconnectWatcher /><SessionEndedWatcher /><SignInNeededWatcher /><InstalledAgentUpdates /></Suspense>
              {/* Inside the router because its Return button navigates, above
                  the routes because a running call has to stay visible on all
                  of them. It lived in CallLayer, which is above the router --
                  so its useNavigate() threw on every render and took the whole
                  app down to the error boundary. */}
              <OngoingCallBar />
              <Suspense fallback={null}><RecoveryPortsProvider /></Suspense>
              <FileOpenersProvider><AppRoutes /></FileOpenersProvider>
            </BrowserRouter>
            </CallLayer>
          </WorkspaceApp>
        </PromptDialogProvider>
        </ConfirmDialogProvider>
        </TooltipProvider>
      </QueryClientProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  );
};

export default App;

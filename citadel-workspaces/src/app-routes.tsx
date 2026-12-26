import { lazy, Suspense, type LazyExoticComponent } from "react";
import { Routes, Route } from "react-router-dom";
import { RouteFallback } from "./components/RouteFallback";
import ROUTE_PATHS from "./app-route-paths.json";

// Landing is the route almost every session starts on, so it is imported eagerly:
// code-splitting it would only add a network round trip before first paint.
import Landing from "./pages/Landing";

/**
 * Every other route is split out. Nothing here was split before, so a visitor to
 * the landing page downloaded the workspace shell, the group chat page, the file
 * manager and the collaborative editor (TipTap + Yjs + ProseMirror) before it
 * could render — none of which that page uses.
 */
const Office: LazyExoticComponent<() => JSX.Element> = lazy((): Promise<{ default: never; } | { default: () => JSX.Element; }> =>
  import("@/components/Office").then(m => ({ default: m.Office }))
);
const Messages: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/Messages"));
const Connect: LazyExoticComponent<() => JSX.Element> = lazy((): Promise<{ default: never; } | { default: () => JSX.Element; }> =>
  import("./pages/Connect").then(m => ({ default: m.Connect }))
);
const UserDirectory: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/UserDirectory"));
const GroupChatPage: LazyExoticComponent<() => JSX.Element> = lazy((): Promise<{ default: never; } | { default: () => JSX.Element; }> =>
  import("./pages/GroupChatPage").then(m => ({ default: m.GroupChatPage }))
);
const Agent: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/Agent"));
const Operator: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/Operator"));
const NotFound: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/NotFound"));
// Lazy too: only the protected routes mount it, and its start-up claim path
// (retry, takeover offer) has no business on the landing page's critical path.
const WorkspaceLoader: LazyExoticComponent<React.FC<{ children: React.ReactNode }>> = lazy((): Promise<{ default: React.FC<{ children: React.ReactNode }> }> =>
  import("./components/ui/workspace-loader").then(m => ({ default: m.WorkspaceLoader }))
);
const WorkspaceShell: LazyExoticComponent<() => JSX.Element> = lazy((): Promise<{ default: () => JSX.Element }> =>
  import("./components/layout/WorkspaceShell").then(m => ({ default: m.WorkspaceShell }))
);
// Split like the rest: the landing page must not pay for the create-workspace
// flow, and nothing on it is needed until someone chooses to set one up.
const CreateWorkspace: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/CreateWorkspace"));
const Legal: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/Legal"));
// "Sign in with Citadel" (an app's link lands here): its flow, the match-phrase hash and the word
// list load only for that link.
const SignIn: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/SignIn"));
// Settings is a page, loaded when opened: every section's controls come with it, and none of them
// belongs on the landing page's critical path. One page inside the shell, one for a signed-out device.
const Settings: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/Settings"));
const DeviceSettings: LazyExoticComponent<() => JSX.Element> = lazy(() => import("./pages/DeviceSettings"));

/** The route table. react-router 7 makes every navigation a transition, so the outgoing route stays
 * on screen until the incoming one has rendered (what the v6 `v7_startTransition` opt-in did). */
export function AppRoutes(): JSX.Element {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* Public routes that don't require workspace data */}
        <Route path={ROUTE_PATHS.landing} element={<Landing />} />
        <Route path={ROUTE_PATHS.connect} element={<Connect />} />
        <Route path={ROUTE_PATHS.create} element={<CreateWorkspace />} />
        <Route path={ROUTE_PATHS.createDone} element={<CreateWorkspace />} />
        <Route path={ROUTE_PATHS.legal} element={<Legal />} />
        <Route path={ROUTE_PATHS.agent} element={<Agent />} />
        <Route path={ROUTE_PATHS.operator} element={<Operator />} />
        <Route path={ROUTE_PATHS.signIn} element={<SignIn />} />
        <Route path={ROUTE_PATHS.signInShort} element={<SignIn />} />
        <Route path={ROUTE_PATHS.deviceSettings} element={<DeviceSettings />} />
        <Route path={ROUTE_PATHS.deviceSettingsSection} element={<DeviceSettings />} />

        {/* Protected routes that require workspace data to be loaded. One
            loader and one shell for all of them: a page changes inside <main>,
            and the skip link, top bar and sidebar stay the same elements. */}
        <Route
          element={
            <WorkspaceLoader>
              <WorkspaceShell />
            </WorkspaceLoader>
          }
        >
          <Route path={ROUTE_PATHS.workspace} element={<Office />} />
          <Route path={ROUTE_PATHS.messages} element={<Messages />} />
          <Route path={ROUTE_PATHS.directory} element={<UserDirectory />} />
          <Route path={ROUTE_PATHS.group} element={<GroupChatPage />} />
          <Route path={ROUTE_PATHS.settings} element={<Settings />} />
          <Route path={ROUTE_PATHS.settingsSection} element={<Settings />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}

import { useContext, useEffect, type ReactNode } from 'react';
// What gives way while someone types on a phone. Here, with the shell it restyles: every page that has the shell has the rule.
import '@/styles/keyboard.css';
import { useRememberLocation } from './use-remember-location';
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { TopBar } from "./sidebar/TopBar";
import { HierarchySidebar } from "./sidebar/HierarchySidebar";
import { MembersSection } from "./sidebar/MembersSection";
import { FilesSection } from "./sidebar/FilesSection";
import { TermsGate } from "@/components/terms/TermsGate";
import { CalendarInBackground } from "@/components/calendar/background/CalendarInBackground";
import { CloseMobileSidebarOnPageChange } from "./close-mobile-sidebar-on-page-change";
import { OpenMobileSidebarForSetup } from "./open-mobile-sidebar-for-setup";
import { PageChangeFocusTarget } from "./page-change-focus-target";
import { followPageGroupChatMembership } from "@/lib/citadel-apps/page-group-chat-membership";
import { MobileDrawerHeader } from "./MobileDrawerHeader";
import { NoticeShelf } from './notice-shelf/NoticeShelf';
import { DrawerWorkspaceName } from './DrawerWorkspaceName';
import { WorkspaceNoticeContext } from './workspace-notice';

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout = ({ children }: AppLayoutProps): JSX.Element => {
  // Records where this session is, so claiming it tomorrow returns here rather
  // than to the default office. Inside AppLayout because that is exactly the
  // set of routes worth returning to -- the pre-auth screens do not mount it.
  useRememberLocation();
  // A peer group's app installs follow who is in the group (group-chat-membership.ts). Here, not
  // in WorkspaceApp: this layout is off the landing page's critical path, and is mounted for exactly
  // the signed-in pages whose sessions hear about group members.
  const notice: ReactNode = useContext(WorkspaceNoticeContext);
  useEffect(() => followPageGroupChatMembership(), []);

  return (
    <SidebarProvider>
      {/* Fixed over the visual viewport: keyboard-inset.ts publishes its height
          and offset as `--app-height` / `--app-top`, so on iOS (which ignores
          `interactive-widget=resizes-content`) the composer sits on the keyboard
          and the document has nothing to scroll. Absent (zoomed in, or no
          visualViewport) it is the full dynamic viewport, as before.
          `pb-[env(safe-area-inset-bottom)]` keeps the composer's bottom edge out
          of the iPhone home-indicator gesture zone in standalone; iOS reserves
          the status bar for us but not the bottom inset, and the value is 0
          everywhere else. */}
      <AppHeaderHeightVar />
      <CloseMobileSidebarOnPageChange />
      <OpenMobileSidebarForSetup />
      {/* The shell states that it mounted. scripts/lib/app-mounted.mjs asks for
          `sign-in-button`, `create-account-button` or this -- the first two exist
          only on the landing page, so before this testid existed the third arm of
          that union could never match and the helper could not recognise a mounted
          app anywhere past login. The two live arms hid it: the union kept working
          on the one page it was used on. */}
      <div data-testid="app-shell" data-surface="ground" className="fixed inset-x-0 top-[var(--app-top,0px)] h-[var(--app-height,100dvh)] pb-[env(safe-area-inset-bottom)] flex w-full bg-background text-foreground overflow-hidden">
        {/* Before the skip link: a page change that took focus with it restarts here. */}
        <PageChangeFocusTarget />
        {/*
          First tab stop, visible only once focused. The workspace renders 43
          tabbable controls and had NO landmarks at all, so reaching the content
          by keyboard meant tabbing through the entire sidebar every time, and a
          screen reader had no structure to jump by. axe does not report it:
          its `region` rule is moderate impact, under the serious/critical gate
          this suite fails on.
        */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-foreground focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-ring"
        >
          Skip to main content
        </a>

        <TopBar />

        {/* The sidebar IS the app's navigation; naming it lets a screen reader
            skip past it or jump straight to it. */}
        <Sidebar className="pt-[calc(3.5rem+var(--offline-banner-height,0px)+var(--agent-strip-height,0px))] bg-input border-r border-border transition-transform duration-300 ease-in-out">
          <MobileDrawerHeader><DrawerWorkspaceName /></MobileDrawerHeader>
          <SidebarContent>
            <nav aria-label="Workspace navigation" className="flex flex-col gap-[14px] px-[8px] py-[12px]">
              {/* Home and Files, then the spaces, then people. The admin rows are in the workspace menu (TopBar)
                  and lead to the Settings page. */}
              <FilesSection />
              <HierarchySidebar />
              <MembersSection />
            </nav>
          </SidebarContent>
        </Sidebar>

        <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* What needs an answer, above the page and taking its own room. While it is there the
            header's height is its padding, not <main>'s. */}
        <NoticeShelf />
        {/* tabIndex={-1} so the skip link can move focus here; without it the
            anchor scrolls the page and leaves focus back up in the sidebar. */}
        <main
          id="main-content"
          tabIndex={-1}
          // The offline banner is `fixed`, so it takes no space and would cover
          // the first ~36px of this pane — it publishes its measured height and
          // both panes make room. Measured, not hardcoded: the copy wraps to two
          // lines at 375px. A workspace notice is a row above the page, which takes what is left.
          className="min-h-0 has-[>[data-notice]]:flex has-[>[data-notice]]:flex-col [&:has(>[data-notice])>:not([data-notice])]:min-h-0 [&:has(>[data-notice])>:not([data-notice])]:flex-1 flex-1 pt-[calc(3.5rem+var(--offline-banner-height,0px)+var(--agent-strip-height,0px))] peer-data-[shown=true]:pt-0 pl-0 overflow-x-hidden overflow-y-auto h-full focus:outline-none"
        >
          {notice}
          {children}
        </main>
        </div>
      </div>
      <TermsGate />
      <CalendarInBackground />
    </SidebarProvider>
  );
};

/**
 * Publishes the app header's height while this layout is mounted.
 *
 * The offline banner is fixed and mounted globally, above the router, and sat
 * at a hardcoded `top-14` on every route — including the landing page, which has
 * no header at all. There it floated in mid-air over the hero, which is exactly
 * the offline cold-start screen. Driving the offset from a variable the header's
 * owner publishes means it is below the header where there is one and at the top
 * where there is not, without the banner having to know about routes.
 */
function AppHeaderHeightVar(): null {
  useEffect(() => {
    const root: HTMLElement = document.documentElement;
    root.style.setProperty('--app-header-height', '3.5rem');
    return (): void => {
      root.style.removeProperty('--app-header-height');
    };
  }, []);
  return null;
}

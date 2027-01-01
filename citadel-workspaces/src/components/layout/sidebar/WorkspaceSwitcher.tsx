import { useRef, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AccountManagementDialog } from "@/components/AccountManagementDialog";
import { LazyTakeoverSignIn as TakeoverSignIn } from "@/components/LazyTakeoverSignIn";
import { useSelfName } from "@/hooks/use-self-name";
import { ServerConnect } from "@/components/ServerConnect";
import { SecurityAndProfileSteps } from "@/components/SecurityAndProfileSteps";
import { useRegistrationChoices, type RegistrationChoices } from "@/components/registration-choices";
import { WorkspaceLogoMark } from "@/components/shared/WorkspaceLogoMark";
import { useWorkspaceSwitcher } from "./useWorkspaceSwitcher";
import { WorkspaceSwitcherDropdown } from "./WorkspaceSwitcherDropdown";
import type { SignInRequest } from "@/lib/sessions/sign-in-request";

interface WorkspaceSwitcherProps {
  workspaceName?: string;
  /** Rows of the workspace's own, drawn first in its menu; the signed-in shell passes the admin rows. */
  adminRows?: React.ReactNode;
}

export const WorkspaceSwitcher = ({ workspaceName, adminRows = null }: WorkspaceSwitcherProps): JSX.Element => {
  // Set when the user chose to move a session another browser window holds, or to sign in to one the agent does not hold.
  const [signInRequest, setSignInRequest] = useState<SignInRequest | null>(null);
  // This tab's person, named as the top bar names them (the current workspace is this tab's).
  const selfName: string | undefined = useSelfName().name;
  const {
    availableWorkspaces,
    currentWorkspace,
    isOpen,
    setIsOpen,
    isAddingWorkspace,
    setIsAddingWorkspace,
    isManagingAccounts,
    setIsManagingAccounts,
    currentStep,
    workspaceLogo,
    isSwitching,
    targetWorkspaceForNewAccount,
    setTargetWorkspaceForNewAccount,
    serverAddress,
    serverPassword,
    handleWorkspaceChange,
    handleFirstScreen,
    handleAddWorkspace,
    handleAddAccountToWorkspace,
    handleManageAccounts,
    handleNext,
    handleAddressStep,
    handleJoinBack,
  } = useWorkspaceSwitcher(workspaceName, setSignInRequest);

  /**
   * The switcher button, so closing the account manager can put focus back on
   * it. Radix hands the dropdown's focus back to this button when the menu
   * closes, but the dialog opens after that and has no trigger of its own to
   * return to -- the same gap ManageAccountsButton documents on the Landing
   * page, where closing with Escape otherwise dropped focus onto `<body>`.
   */
  const triggerRef: React.RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const choices: RegistrationChoices = useRegistrationChoices();

  /**
   * One place to end the join flow.
   *
   * Dismissing at any step must also forget which workspace "Add another
   * account" was aimed at, or the next "Join New Workspace" would silently
   * pre-fill that server. This lived in the removed <Dialog>'s onOpenChange.
   */
  const closeAddWorkspace = (): void => {
    setIsAddingWorkspace(false);
    setTargetWorkspaceForNewAccount(null);
    choices.clearProfileDraft();
  };

  return (
    <>
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <DropdownMenuTrigger asChild>
          <button
            ref={triggerRef}
            // flex-1 min-w-0, not w-full. This button has a sibling — the sidebar
            // toggle — so `w-full` resolved to 100% of the WHOLE header group
            // while the button still started after that toggle, overhanging its
            // container by exactly the toggle's width. At 375px that pushed the
            // chevron 56px into the controls on the right, painting it over
            // them. flex-1 asks for the space that is actually left.
            className="group flex min-h-[44px] min-w-0 flex-1 items-center gap-[8px] rounded-[10px] bg-transparent py-[4px] pl-[4px] pr-[2px] md:gap-[10px] md:pr-[8px] transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-[38px] md:flex-initial"
            // Addressable by name. Two specs looked for `workspace-switcher`
            // and `workspace-name`; neither existed, so their preferred lookup
            // spent three seconds matching nothing on every run before falling
            // back to `button:has(svg.lucide-chevron-right)` -- a shape, which
            // is what `check-controls-are-addressed-by-testid` exists to
            // discourage.
            data-testid="workspace-switcher"
            disabled={isSwitching}
          >
            <WorkspaceLogoMark logo={workspaceLogo} name={workspaceName || currentWorkspace?.workspaceName || "Workspace"} />
            {/* Not flex-1: the button already takes the row, and a name that also grew pushed the
                chevron to the far end of it, hundreds of pixels from the name it belongs to. */}
            <div className="min-w-0 text-left" data-testid="workspace-switcher-name">
              <span className="block truncate text-base font-semibold text-foreground">
                {workspaceName || currentWorkspace?.workspaceName || "Select workspace"}
              </span>
              {(selfName ?? currentWorkspace?.username) && (
                // Said, not drawn: your picture at the other end of the bar is who you are, and its menu has the name.
                <span className="sr-only" data-testid="workspace-switcher-user">
                  {selfName ?? currentWorkspace?.username}
                </span>
              )}
            </div>
            {isSwitching ? (
              /* Loader2 like the other 33 spinners, and a token colour: this
                 was the app's only hand-rolled border spinner, and `border-white`
                 on the sidebar's 97%-lightness light surface was invisible. */
              <Loader2 className="h-[15px] w-[15px] shrink-0 animate-spin text-foreground" aria-hidden="true" />
            ) : (
              // Down: it opens a menu under the name. It pointed sideways, as a way into a page would.
              <ChevronDown
                className={cn(
                  // shrink-0 so a long workspace name squeezes the name, which
                  // truncates, rather than this arrow, which cannot. (It is not
                  // what fixed the 375px spill — see the button's own comment.)
                  "-ml-[4px] h-[15px] w-[15px] shrink-0 text-muted-foreground group-hover:text-foreground transition-transform duration-300",
                  isOpen && "rotate-180"
                )}
              />
            )}
          </button>
        </DropdownMenuTrigger>
        <WorkspaceSwitcherDropdown
          availableWorkspaces={availableWorkspaces}
          currentWorkspace={currentWorkspace}
          isSwitching={isSwitching}
          onWorkspaceChange={handleWorkspaceChange}
          onAddAccountToWorkspace={handleAddAccountToWorkspace}
          onAddWorkspace={handleAddWorkspace}
          onManageAccounts={handleManageAccounts}
          onFirstScreen={() => { void handleFirstScreen(); }}
          adminRows={adminRows}
        />
      </DropdownMenu>

      {/* Rendered directly, NOT inside a Radix <Dialog>. LandingSteps.tsx
          renders the same three components the same way, and that is the
          version that works.

          Each step is already a full-screen `fixed inset-0` overlay carrying
          its own scrim, role="dialog", focus trap and Escape handling (see
          use-dialog-overlay), so the wrapper was a second modal around a modal.
          It did not merely duplicate — it erased them. A transformed ancestor
          becomes the containing block for a `position: fixed` descendant, and
          DialogContent is `translate-x-[-50%] translate-y-[-50%]`, so `inset-0`
          resolved to that panel rather than the viewport. The panel is a grid
          whose only children are out of flow, so it measured 0px tall, and its
          `overflow-y-auto` clipped what remained.

          Measured in Chromium on the exact class-derived CSS: DialogContent
          576x0, the step's own scrim 576x32, the card 448x420 with ZERO visible
          pixels, and elementFromPoint at the screen centre returning the
          black/80 backdrop. A dimmed screen and nothing on it. */}
      {isAddingWorkspace && currentStep === "connect" && (
        <ServerConnect
          onNext={handleNext}
          onCancel={closeAddWorkspace}
          defaultServer={targetWorkspaceForNewAccount?.serverAddress}
          title={targetWorkspaceForNewAccount ?
            `Connect to ${targetWorkspaceForNewAccount.workspaceName}` :
            undefined
          }
        />
      )}
      {isAddingWorkspace && (currentStep === "security" || currentStep === "join") && (
        <SecurityAndProfileSteps
          step={currentStep}
          choices={choices}
          serverAddress={targetWorkspaceForNewAccount?.serverAddress ?? serverAddress}
          serverPassword={serverPassword}
          defaultWorkspace={targetWorkspaceForNewAccount?.workspaceName}
          onAddressStep={handleAddressStep}
          onSecurityChosen={() => handleNext()}
          onJoinBack={handleJoinBack}
          onJoined={() => handleNext()}
        />
      )}

      <TakeoverSignIn request={signInRequest} onClose={() => setSignInRequest(null)} />

      <AccountManagementDialog
        isOpen={isManagingAccounts}
        onClose={() => setIsManagingAccounts(false)}
        onRestoreFocus={() => triggerRef.current?.focus()}
      />
    </>
  );
};

export default WorkspaceSwitcher;

import { PlacesSection } from "./PlacesSection";
import { HierarchySidebar } from "./HierarchySidebar";
import { MembersSection } from "./MembersSection";
import { FilesSection } from "./FilesSection";

/**
 * The sidebar, top to bottom: Home and Apps, the spaces, the members and their conversations, then Files with
 * what was downloaded to this device under it (owner, 2026-12-14: Files moved from under Apps to the bottom).
 * The admin rows are in the workspace menu (TopBar) and lead to the Settings page.
 */
export function WorkspaceNav(): JSX.Element {
  return (
    <nav aria-label="Workspace navigation" className="flex flex-col gap-[14px] px-[8px] py-[12px]">
      <PlacesSection />
      <HierarchySidebar />
      <MembersSection />
      <FilesSection />
    </nav>
  );
}

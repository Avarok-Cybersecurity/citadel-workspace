/**
 * Settings, as a page: the list of sections beside the one that is open. On a phone the list comes
 * first, then the section with a way back. It replaces a 720px pop-up with eight tabs, two of them
 * abbreviated and one cut off.
 *
 * Which sections there are is lib/settings/sections.ts; what each shows is section-panels.tsx.
 */
import { Suspense, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { ChevronLeft, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import '@/styles/settings-page.css';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { SECTIONS, settingsPath, shownSections, type SectionInfo, type SettingsSection, type SettingsStanding } from '@/lib/settings/sections';
import { SettingsNav } from './SettingsNav';
import { BLOCKED_COPY } from '@/lib/vpn/copy';
import { SectionPanel, sectionSummary } from './section-panels';

interface SettingsPageProps {
  /** The section the address names; null is the address of the list. */
  section: SettingsSection | null;
  standing: SettingsStanding;
  workspaceName: string;
}

const PHONE: string = '(max-width: 767px)';

/**
 * On a phone the list and the section take turns, so the one that left took the focus with it:
 * it goes to the section's heading on the way in, and back to that section's row on the way out.
 */
function useFocusFollowsThePane(section: SettingsSection | null, heading: RefObject<HTMLHeadingElement>): void {
  const before: MutableRefObject<SettingsSection | null> = useRef<SettingsSection | null>(section);
  useLayoutEffect((): void => {
    const left: SettingsSection | null = before.current;
    before.current = section;
    if (left === section || !window.matchMedia(PHONE).matches) return;
    if (section !== null) heading.current?.focus({ preventScroll: true });
    else if (left !== null) document.querySelector<HTMLElement>(`[data-testid="settings-nav-${left}"]`)?.focus({ preventScroll: true });
  }, [section, heading]);
}

export function SettingsPage({ section, standing, workspaceName }: SettingsPageProps): JSX.Element {
  const sections: SectionInfo[] = shownSections(standing);
  // A wide screen always shows a section: the first, when the address names none.
  const open: SectionInfo | undefined = section === null ? sections[0] : sections.find((s: SectionInfo): boolean => s.id === section);
  const asked: SectionInfo | undefined = section === null ? undefined : SECTIONS.find((s: SectionInfo): boolean => s.id === section);
  const heading: RefObject<HTMLHeadingElement> = useRef<HTMLHeadingElement>(null);
  useFocusFollowsThePane(section, heading);
  const title: string = open?.label ?? asked?.label ?? 'Settings';
  // A phone's list is on its own until a row is chosen: none of them is where you are yet.
  const listAlone: boolean = useIsMobile() && section === null;

  return (
    <div data-testid="settings-page" data-pane={section === null ? 'list' : 'section'} className="grid h-full min-h-0 grid-cols-1 md:grid-cols-[232px_minmax(0,1fr)]">
      <SettingsNav sections={sections} current={listAlone ? null : open?.id ?? null} signedIn={standing.signedIn} workspaceName={workspaceName} className={cn(section !== null && 'max-md:hidden')} />
      <section aria-labelledby="settings-section-title" data-testid="settings-section" data-section={open?.id} className={cn('min-h-0 min-w-0 overflow-y-auto px-[16px] pb-[28px] pt-[14px] md:px-[28px] md:pb-[32px] md:pt-[22px]', section === null && 'max-md:hidden')}>
        <div className={cn('flex flex-col', open?.id === 'members' || open?.id === 'network' ? 'max-w-[860px]' : 'max-w-[640px]')}>
          <Link to={settingsPath(null, standing.signedIn)} data-testid="settings-back" className="mb-[10px] inline-flex min-h-[44px] items-center gap-[6px] self-start rounded-[10px] bg-primary-accent/10 pl-[8px] pr-[14px] text-[14px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden">
            <ChevronLeft className="h-[18px] w-[18px]" aria-hidden="true" />Settings
          </Link>
          <h1 id="settings-section-title" ref={heading} tabIndex={-1} className="text-[20px] font-bold leading-tight tracking-tight text-foreground focus:outline-none">{title}</h1>
          {open !== undefined ? (
            <>
              <p className="mb-[10px] mt-[4px] text-[14px] text-muted-foreground">{sectionSummary(open.id, workspaceName)}</p>
              <Suspense fallback={<p role="status" className="flex items-center gap-2 py-[14px] text-[14px] text-muted-foreground"><Loader2 className="h-[16px] w-[16px] animate-spin" aria-hidden="true" />Loading…</p>}>
                <SectionPanel section={open.id} signedIn={standing.signedIn} />
              </Suspense>
            </>
          ) : (
            <p className="mt-[4px] text-[14px] text-muted-foreground" data-testid="settings-section-unavailable">
              {asked === undefined ? 'There is no such section. Choose one from the list.' : __VPN__ && asked.id === 'vpn' && standing.signedIn ? BLOCKED_COPY.notBuilt : standing.signedIn
                ? `${asked.label} is for people who administer ${workspaceName}. If that is you, it appears once your permissions have loaded.`
                : `Sign in to a workspace to change ${asked.label.toLowerCase()}.`}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

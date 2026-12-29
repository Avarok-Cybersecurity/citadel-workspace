import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { SettingsPage } from '@/components/settings/page/SettingsPage';
import { sectionFromParam, type SettingsStanding } from '@/lib/settings/sections';
import ROUTE_PATHS from '@/app-route-paths.json';

const NOBODY: SettingsStanding = { signedIn: false, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: false, adminAnswered: false, agentHasVpn: false };

/**
 * Settings before anyone has signed in: what this device keeps (how it looks, what it may tell
 * you, how long it stays signed in). The first screen's "Settings for this device" comes here;
 * it has no workspace shell to sit in, so it draws a bar of its own with the way back.
 */
export default function DeviceSettings(): JSX.Element {
  const { section } = useParams<{ section: string }>();
  return (
    <div data-surface="ground" data-testid="device-settings" className="fixed inset-x-0 top-[var(--app-top,0px)] flex h-[var(--app-height,100dvh)] flex-col bg-background pb-[env(safe-area-inset-bottom)] pt-[var(--page-top-room)] text-foreground">
      <header data-surface="topbar" className="flex h-14 shrink-0 items-center gap-[12px] border-b border-border bg-background px-[8px] md:px-[16px]">
        <Link to={ROUTE_PATHS.landing} data-testid="device-settings-back" className="inline-flex min-h-[44px] items-center gap-[6px] rounded-[10px] px-[10px] text-[14px] font-semibold text-foreground hover:bg-primary-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />Back
        </Link>
        <CitadelLogo variant="mark" height={26} className="hidden shrink-0 sm:inline-flex" />
        <span className="min-w-0 truncate text-[16px] font-semibold">Settings for this device</span>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden bg-background md:m-[8px] md:rounded-[16px] md:border md:border-border">
        <SettingsPage section={sectionFromParam(section)} standing={NOBODY} workspaceName="" />
      </main>
    </div>
  );
}

/**
 * The list of Settings' sections: "You", then the workspace under its own name. Each row is a
 * link with the section's whole name, at every width; the one on screen is filled.
 */
import { Bell, Building2, CreditCard, Eye, HeartHandshake, Info, KeyRound, LayoutGrid, Network, Palette, Shield, SlidersHorizontal, User, Users, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { rowClass } from '@/components/layout/sidebar/selected-row';
import { settingsPath, type SectionInfo, type SettingsGroup, type SettingsSection } from '@/lib/settings/sections';

const ICONS: Record<SettingsSection, LucideIcon> = {
  profile: User, appearance: Palette, notifications: Bell, privacy: Eye, vpn: Shield, volunteer: HeartHandshake, security: KeyRound, advanced: SlidersHorizontal, about: Info,
  general: Building2, members: Users, network: Network, apps: LayoutGrid, billing: CreditCard,
};

interface SettingsNavProps {
  sections: readonly SectionInfo[];
  /** The section on screen; null when only this list is. */
  current: SettingsSection | null;
  signedIn: boolean;
  workspaceName: string;
  className?: string;
}

/** 38px where there is a mouse, 44px where there is a finger; in px, because the root font is 14px. */
const ROW: string = 'flex min-h-[38px] items-center gap-[10px] rounded-[10px] px-[10px] text-[14px] max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function SettingsNav({ sections, current, signedIn, workspaceName, className }: SettingsNavProps): JSX.Element {
  const group = (which: SettingsGroup, heading: string): JSX.Element | null => {
    const rows: SectionInfo[] = sections.filter((section: SectionInfo): boolean => section.group === which);
    if (rows.length === 0) return null;
    const headingId: string = `settings-group-${which}`;
    return (
      <div role="group" aria-labelledby={headingId} className="flex flex-col gap-[2px] [&+&]:mt-[14px]">
        <h2 id={headingId} className="truncate px-[10px] pb-[4px] text-[12px] font-semibold text-muted-foreground" title={heading}>{heading}</h2>
        {rows.map((section: SectionInfo): JSX.Element => {
          const Icon: LucideIcon = ICONS[section.id];
          const selected: boolean = section.id === current;
          return (
            <Link
              key={section.id}
              to={settingsPath(section.id, signedIn)}
              aria-current={selected ? 'page' : undefined}
              data-testid={`settings-nav-${section.id}`}
              className={cn(ROW, rowClass(selected))}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{section.label}</span>
            </Link>
          );
        })}
      </div>
    );
  };
  return (
    <nav aria-label="Settings" data-testid="settings-nav" className={cn('flex min-h-0 flex-col gap-[2px] overflow-y-auto px-[8px] py-[10px] md:border-r md:border-border md:px-[10px] md:py-[18px]', className)}>
      {group('you', 'You')}
      {group('workspace', workspaceName)}
    </nav>
  );
}

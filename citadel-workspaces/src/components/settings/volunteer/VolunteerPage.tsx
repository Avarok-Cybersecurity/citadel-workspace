/**
 * Settings → Volunteer: helping peers who cannot reach each other directly, in one place.
 * General holds Volunteer Mode (off until turned on, with the green heart), who it helps, and what
 * it is doing now; Network holds the limits on what it may use; Compute is a resource still to
 * come. The consent to be carried by a volunteer stays in Privacy, which links here. In a build
 * with VPN and an agent that has it, General adds "VPN relay" and Network its own pair of limits.
 */
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { VOLUNTEER_PAGE_COPY } from '@/lib/volunteer/copy';
import { SETTING_BLOCK } from '../setting-row';
import { VolunteerModeRow } from '../VolunteerModeRow';
import { VolunteerSettingsGate, type HeldVolunteerState } from '../VolunteerSettingsGate';
import { limitsKey, VolunteerNetworkTab } from './VolunteerNetworkTab';
import { lazy, Suspense, type ComponentType } from 'react';
import { useAgentVpn } from '@/lib/vpn/use-agent-vpn';
import type { VolunteerVpnRelayRowProps } from './VolunteerVpnRelayRow';
import type { VolunteerVpnLimitsProps } from './VolunteerVpnLimits';

// The VPN parts load by import(), and only in a build with VPN: a build without it holds none of their words.
const VpnRelayRow: ComponentType<VolunteerVpnRelayRowProps> | null = __VPN__
  ? lazy(() => import('./VolunteerVpnRelayRow').then((m) => ({ default: m.VolunteerVpnRelayRow }))) : null;
const VpnLimits: ComponentType<VolunteerVpnLimitsProps> | null = __VPN__
  ? lazy(() => import('./VolunteerVpnLimits').then((m) => ({ default: m.VolunteerVpnLimitsHeld }))) : null;

type SubTab = 'general' | 'network' | 'compute';
const SUB_TABS: readonly SubTab[] = ['general', 'network', 'compute'];

/**
 * 44px tabs, in px because the root font is 14px. A height, not a min-height: the trigger's
 * `tap-target` sets min-height outside Tailwind's layers and wins over `min-h-*`.
 */
const TAB: string = 'h-[44px] flex-1 px-[12px] text-[14px] sm:flex-none';

function General({ held, vpn }: { held: HeldVolunteerState; vpn: boolean }): JSX.Element {
  const { mode } = held.settings;
  return (
    <>
      <VolunteerModeRow settings={held.settings} canVolunteer={held.canVolunteer} pausesInBackground={held.pausesInBackground} activity={held.activity} saving={held.saving} onChange={held.update} />
      {vpn && VpnRelayRow !== null && (
        <Suspense fallback={null}>
          <VpnRelayRow on={mode.vpn_relay} volunteering={held.canVolunteer && mode.enabled} saving={held.saving}
            onChange={(vpn_relay: boolean): void => held.update({ ...held.settings, mode: { ...mode, vpn_relay } })} />
        </Suspense>
      )}
      <div className={SETTING_BLOCK}>
        <p className="text-sm font-medium">{VOLUNTEER_PAGE_COPY.scopeTitle}</p>
        <p className="text-sm text-muted-foreground" data-testid="volunteer-scope">{VOLUNTEER_PAGE_COPY.scope}</p>
      </div>
    </>
  );
}

function Compute(): JSX.Element {
  return (
    <div className="flex min-h-[200px] items-center justify-center px-[16px] text-center" data-testid="volunteer-compute">
      <p className="text-base font-medium text-muted-foreground">{VOLUNTEER_PAGE_COPY.compute_soon}</p>
    </div>
  );
}

/** The three sub-tabs, drawn from settings the agent has answered with. */
export function VolunteerTabs({ held }: { held: HeldVolunteerState }): JSX.Element {
  const vpn: boolean = useAgentVpn() !== null;
  return (
    <Tabs defaultValue="general" className="min-w-0 space-y-[12px]" data-testid="volunteer-page">
      <TabsList className="flex h-auto w-full p-[4px] sm:inline-flex sm:w-auto">
        {SUB_TABS.map((t: SubTab): JSX.Element => <TabsTrigger key={t} value={t} className={TAB} data-testid={`volunteer-tab-${t}`}>{VOLUNTEER_PAGE_COPY[t]}</TabsTrigger>)}
      </TabsList>
      <TabsContent value="general" className="mt-0 space-y-[12px]"><General held={held} vpn={vpn} /></TabsContent>
      <TabsContent value="network" className="mt-0 space-y-[12px]">
        <VolunteerNetworkTab key={limitsKey(held.settings.mode.limits)} settings={held.settings} bounds={held.bounds}
          canVolunteer={held.canVolunteer} saving={held.saving} onChange={held.update} />
        {vpn && VpnLimits !== null && (
          <Suspense fallback={null}>
            <VpnLimits settings={held.settings} canVolunteer={held.canVolunteer} saving={held.saving} onChange={held.update} />
          </Suspense>
        )}
      </TabsContent>
      <TabsContent value="compute" className="mt-0"><Compute /></TabsContent>
    </Tabs>
  );
}

export function VolunteerPage({ resolveCid }: { resolveCid: () => Promise<bigint | null> }): JSX.Element {
  return (
    <VolunteerSettingsGate resolveCid={resolveCid}>
      {(held: HeldVolunteerState): JSX.Element => <VolunteerTabs held={held} />}
    </VolunteerSettingsGate>
  );
}

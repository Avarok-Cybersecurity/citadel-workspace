/**
 * A component nobody renders, kept alive by its own test.
 *
 * `PeerRefusalNotice` and `PersistFailureNotice` render nothing and exist only
 * to be mounted: each subscribes to an event and raises a notice. Delete the
 * one line in App.tsx that mounts one and everything still passes — the
 * component's tests render it directly and go green, and
 * `check-modules-are-imported` sees it imported, because the TEST file imports
 * it. Removing `PeerRefusalNotice` from App.tsx entirely left that gate
 * reporting "1266 file(s), all imported ok".
 *
 * That is the exact shape this campaign keeps finding: a feature built from one
 * end, where the half that is missing is the half nothing asserts. A notice
 * that is never mounted is a control that operates on nothing, and it looks
 * like working, tested code.
 *
 * So: every exported component must be RENDERED somewhere in production code —
 * as `<Name`, as `component={Name}`, or as `element={<Name`. Rendering inside
 * its own module counts: a helper used by the exported parent beside it is
 * mounted through that parent.
 *
 * Test files count on neither side. A component rendered only by its own test
 * is precisely the defect.
 *
 * There is no baseline. The tree passes this outright, and a gate that starts
 * at zero should stay at zero.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Components reached in a way no textual scan can see. An entry must say how
 * the component is actually mounted, so the claim can be checked.
 */
const RENDERED_INDIRECTLY = new Map([
  // React Flow custom types: TopologyCanvas.tsx registers them as nodeTypes/edgeTypes `topology`, and React Flow renders one per graph node and edge.
  // A desktop look's chrome: looks/classic/index.tsx names it as the look's `Below`, and looks/shell/DeskSurface.tsx renders that as <look.Below.
  ['Taskbar', 'desktop/looks/classic/index.tsx CLASSIC_LOOK.Below, rendered by looks/shell/DeskSurface.tsx as <look.Below'],
  ['LedgeBar', 'desktop/looks/ledge/index.tsx LEDGE_LOOK.Below, rendered by looks/shell/DeskSurface.tsx as <look.Below'],
  ['LedgePath', 'desktop/looks/ledge/index.tsx LEDGE_LOOK.Above, rendered by looks/shell/DeskSurface.tsx as <look.Above'],
  ['MapView', 'desktop/looks/altitude/index.tsx ALTITUDE_LOOK.Beyond, rendered by looks/shell/DeskSurface.tsx as <look.Beyond'],
  ['Contours', 'desktop/looks/altitude/index.tsx ALTITUDE_LOOK.Backdrop, rendered by looks/shell/DeskSurface.tsx as <look.Backdrop'],
  ['TopologyNodeCard', 'TopologyCanvas.tsx NODE_TYPES, rendered by React Flow for each node of type topology'],
  ['NetworkSection', 'settings/page/section-panels.tsx lazy(() => import(...NetworkSection)), rendered as the Network section panel'],
  ['TopologyEdgeLine', 'TopologyCanvas.tsx EDGE_TYPES, rendered by React Flow for each edge of type topology'],
  // A first-party glue app's tab: src/lib/citadel-apps/first-party/registry.ts GLUE_TABS loads it
  // by import() under its app id, and AppTabPane.tsx's GlueTabHost renders it as `<loaded.Tab`.
  ['CalendarMount', 'first-party/registry.ts GLUE_TABS, rendered by AppTabPane.tsx as <loaded.Tab'],
  // A frame handed to the sign-in form as a prop: TakeoverSignIn.tsx passes Frame={SignInDialog}, Login.tsx renders <Frame>.
  ['SignInDialog', 'TakeoverSignIn.tsx passes it to Login as Frame, rendered by Login.tsx as <Frame>'],
  // Loaded by import() after first paint so neither is on a critical path, and rendered from state.
  ['PageCalendarBackground', 'calendar/background/CalendarInBackground.tsx imports it, rendered as <Background /> in AppLayout'],
  ['CalendarNotificationsHere', 'settings/NotificationsSettingsTab.tsx loadCalendar imports it, rendered as <Calendar />'],
  ['DevicePushSettings', 'settings/NotificationsSettingsTab.tsx loadDevicePush imports it, rendered as <DevicePush />'],
  ['WakeDisplaySettings', 'settings/NotificationsSettingsTab.tsx loadWakeDisplay imports it, rendered as <WakeDisplay />'],
  // The workspace's sections of the Settings page load when opened, by import(), and are rendered from the address.
  ['WorkspaceGeneralSettings', 'settings/page/section-panels.tsx lazy-imports it as General, rendered as <General /> by SectionPanel'],
  ['MembersAndRoles', 'settings/page/section-panels.tsx lazy-imports it as Members, rendered as <Members /> by SectionPanel'],
  ['AppsSection', 'settings/page/section-panels.tsx lazy-imports it as Apps, rendered as <Apps /> by SectionPanel'],
  ['BillingSection', 'settings/page/section-panels.tsx lazy-imports it as Billing, rendered as <Billing /> by SectionPanel'],
  ['VolunteerVpnRelayRow', 'settings/volunteer/VolunteerPage.tsx lazy-imports it as VpnRelayRow in a build with __VPN__, rendered in General'],
  ['VolunteerVpnLimitsHeld', 'settings/volunteer/VolunteerPage.tsx lazy-imports it as VpnLimits in a build with __VPN__, rendered on the Network tab'],
  ['VpnServersCard', 'admin/workspace-settings/network/NetworkSection.tsx lazy-imports it as VpnServers in a build with __VPN__'],
  ['VpnDeskTool', 'desktop/desk-ports-page.tsx lazy-imports it as Vpn in a build with __VPN__, rendered as <Vpn /> among the desktop\'s tools'],
  ['VpnSection', 'settings/page/section-panels.tsx lazy-imports it as Vpn in a build with __VPN__, rendered as <Vpn /> by SectionPanel'],
  ['VpnBlockNotice', 'first-screen/FirstScreen.tsx lazy-imports it in a build with __VPN__, rendered as <VpnBlockNotice />'],
  // Phone onboarding loads only on phones, by import(), so a computer never downloads it.
  ['MobileOnboardingHost', 'mobile-onboarding/MobileOnboardingGate.tsx lazy-imports it as Host, rendered as <Host> in Landing'],
  ['MobilePostSignInSteps', 'mobile-onboarding/MobileOnboardingGate.tsx lazy-imports it as PostSignIn, rendered in WorkspaceShell'],
  ['SignInAgain', 'LazyTakeoverSignIn.ts lazy-imports it, rendered as <LazyTakeoverSignIn>'],
  ['RemovedContactsDialog', 'contacts/lazy-removed-contacts.ts lazy-imports it, rendered in WorkspaceApp as <LazyRemovedContactsDialog>'],
  // Loaded by import() after first paint, so the announcements are on no page's critical path.
  ['AppNewFeatures', 'new-features/NewFeaturesInBackground.tsx imports it, rendered as <Features /> in AppLayout'],
  // A feature's Source: new-features/registry.ts lists it, and NewFeaturesHost.tsx's Collect renders it as <first.Source.
  ['VolunteerInviteSource', 'new-features/registry.ts FEATURE_ANNOUNCEMENTS, rendered by NewFeaturesHost.tsx as <first.Source'],
  ['VpnAnnounceSource', 'new-features/registry.ts FEATURE_ANNOUNCEMENTS in a build with __VPN__, rendered by NewFeaturesHost.tsx as <first.Source'],
]);

const isTest = (file) => file.includes('__tests__') || /\.test\.tsx?$/.test(file);

const production = execFileSync('git', ['ls-files', 'src'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((file) => /\.tsx?$/.test(file) && !isTest(file));

const sources = new Map(production.map((file) => [file, readFileSync(`${root}/${file}`, 'utf8')]));

// `export function Name`, `export default function Name`, and the arrow forms
// `export const Name = (` / `export const Name: Type = (`.
const DECLARATIONS = [
  /export (?:default )?function ([A-Z]\w*)/g,
  /export const ([A-Z]\w*)(?::[^=]+)? = (?:\(|React\.memo|memo|forwardRef)/g,
];

const unmounted = [];
for (const [file, text] of sources) {
  if (!file.endsWith('.tsx')) continue;
  const declared = new Set();
  for (const pattern of DECLARATIONS) {
    for (const match of text.matchAll(pattern)) declared.add(match[1]);
  }

  for (const name of declared) {
    if (RENDERED_INDIRECTLY.has(name)) continue;
    let rendered = false;
    for (const other of sources.values()) {
      if (other.includes(`<${name}`) || other.includes(`component={${name}}`) || other.includes(`element={<${name}`)) {
        rendered = true;
        break;
      }
    }
    if (!rendered) unmounted.push(`${file}::${name}`);
  }
}

if (unmounted.length > 0) {
  console.error(`  Components mounted: ${unmounted.length} exported component(s) nothing renders  FAIL`);
  for (const entry of unmounted) console.error(`    ${entry}`);
  console.error('');
  console.error('  Nothing in production renders this. If it is a notice or a listener, it does');
  console.error('  nothing at all -- its tests render it directly and pass either way. Mount it,');
  console.error('  delete it, or add it to RENDERED_INDIRECTLY saying how it IS reached.');
  process.exit(1);
}

console.log(`  Components mounted: every exported component is rendered somewhere  ok`);

/**
 * What an app zone on a page is given: the page and the person, the apps data it reads, and the
 * seam the runtime stream mounts its canvas through. One per rendered page (AppZonePage.tsx), so
 * the page's zones share their requests and the page can refuse a zone name used twice.
 */
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import { createContext } from 'react';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import type { PeopleStore } from '@/lib/desktop/people/window-people';
import type { AppInstall, AppManifest, PeerConsent } from 'citadel-workspace-client-ts';
import type { ConsentChoice } from '@/lib/citadel-apps/member-consent-types';
import type { AppLink } from '@/lib/citadel-apps/app-link';
import type { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { TextStore } from '@/lib/citadel-apps/text/text-store';
import type { MountedFile } from '@/lib/citadel-apps/runtime/mounted-file';
import type { GlueInstance } from '@/lib/citadel-apps/host/glue-instance';
import type { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import type { PanePlacement } from '@/lib/citadel-apps/runtime/placement';
import type { RosterRead } from '@/lib/citadel-apps/runtime/first-party-ports';
import type { TreeRead } from '@/lib/citadel-apps/runtime/nodes-port';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { Tri } from '@/lib/citadel-apps/scope-options';
import type { AppsResult, InstallChoice } from '@/lib/workspace-service/apps-operations';

/** One zone the runtime is asked to run. */
export interface AppZoneMount {
  install: AppInstall;
  manifest: AppManifest;
  zoneId: string;
  nodeId: string;
  /** Who the app acts for on this page (`acting_username`). */
  me: string;
  /** The author's height in px, at most 2000; the app may ask to change it (`ui.request_height`). */
  height: number;
}

/** One app tab, or an app in a window of a desktop, the runtime is asked to run: it fills its panel and is resized in both dimensions. */
export interface AppTabMount {
  install: AppInstall;
  manifest: AppManifest;
  /** The tab's name among the node's tabs (`Surface::NodeTab.tab_id`), or the window's. */
  tabId: string;
  /** Which of the two it is: what its manifest must declare to run there. */
  placed: PanePlacement;
  nodeId: string;
  me: string;
}
/** An app mounted in a tab or a window. */
export interface PaneMount extends AppTabMount {
  /** The file it is opened on; null for an app opened by itself. */
  file: MountedFile | null;
  /** Who else is in the desktop's window it is in; null in a tab or a card. */
  people: PeopleStore | null;
  /** The window itself, with its menus and what it leaves there; null in a tab or a card. */
  window: AppWindow | null;
}

/** A node's own page the runtime is asked to run (node-page-abi.md §3): it fills the pane, resized in both dimensions. */
export interface AppPageMount {
  install: AppInstall;
  manifest: AppManifest;
  nodeId: string;
  me: string;
}

/** What a first-party glue app's own ports read in the page (nodes-port.ts, first-party-ports.ts); its notifications land where every app's do (host-ports.ts). */
export interface FirstPartyWorld {
  readonly tree: TreeRead;
  readonly roster: RosterRead;
}

/** A glue app's tab to bind ports for: no canvas, and the page's reads for its first-party ports. */
export interface GlueTabMount extends AppTabMount {
  readonly firstParty: FirstPartyWorld;
}

export type GlueBound = { readonly kind: 'bound'; readonly instance: GlueInstance } | { readonly kind: 'stopped'; readonly why: string };

/** A glue tab's binding: `ready` never rejects; `close` lets its ports and its instance slot go, once. */
export interface GlueHandle {
  readonly ready: Promise<GlueBound>;
  readonly close: () => Promise<void>;
}

/** A mounted zone or tab: `close` ends it gracefully (zone-close.ts), once; it never rejects. */
export interface AppZoneHandle {
  close: (reason: CloseReason) => Promise<void>;
}

/** The host-owned elements a zone is mounted into: `canvas`, of the zone's height, and `toolbar` above it. */
export interface ZoneHost {
  readonly canvas: HTMLElement;
  /** Where the host draws the app's toolbar buttons (`ui.set_toolbar`); empty until the app sets one. */
  readonly toolbar: HTMLElement;
  /** Where the app's conversation is shown (`ui.conversation`), over the canvas. */
  readonly conversation: ConversationStore;
  /** Where the app's field of text is (`ui.text`), over the canvas. */
  readonly text: TextStore;
  /** Where the app's session waits while this person's Citadel identity is locked; the place draws the way to unlock it. */
  readonly identity: IdentityGate;
}

/**
 * The runtime's seam (design 2.3, 2.4): mount the app for `zone` (`mount`), for an app tab
 * (`mountPane`) or as a node's page (`mountPage`) into `host` and return its handle.
 * The app paints only its own canvas: never page DOM, never HTML from the app; its toolbar is
 * the host's buttons with the app's plain-text labels. A page passes lazy-runtime.ts; null
 * (tests) shows the placeholder and executes nothing.
 */
export interface AppZoneRuntime {
  mount: (host: ZoneHost, zone: AppZoneMount) => AppZoneHandle;
  mountPane: (host: ZoneHost, tab: PaneMount) => AppZoneHandle;
  mountPage: (host: ZoneHost, page: AppPageMount) => AppZoneHandle;
  /** Binds a first-party glue app's ports for a tab (runtime/glue-steps.ts); nothing is drawn. */
  bindGlue: (tab: GlueTabMount) => GlueHandle;
}

/** The apps data a page's zones read, each request made once per page. */
export interface ZoneDataPort {
  listing: (appId: string) => Promise<AppsResult<ListedApp>>;
  installs: () => Promise<AppsResult<AppInstall[]>>;
  setDisabledForMe: (installId: string, disabled: boolean) => Promise<AppsResult<boolean>>;
  /** The surfaces installers turned off, by install (`ListSurfaceChoices`). */
  surfaceChoices: () => Promise<AppsResult<SurfaceChoices>>;
  /** This person's answer to an install's P2P and topic questions (`SetPeerConsentForMe`). */
  setPeerConsentForMe: (installId: string, answer: ConsentChoice) => Promise<AppsResult<PeerConsent>>;
  /** Install as this person (`Install`): what a chat member does adding a first-party app to the chat. */
  install: (choice: InstallChoice) => Promise<AppsResult<AppInstall>>;
  /** Removes an install (`Uninstall`); whether its stored data goes too is the member's choice. */
  uninstall: (installId: string, purgeStorage: boolean) => Promise<AppsResult<string>>;
}

export interface AppZoneEnvironment {
  nodeId: string;
  /** Null until this tab knows who is signed in; the zone waits for it. */
  me: string | null;
  ancestors: readonly string[];
  /** Whether this person may install apps for themselves (`AppInstall`). */
  mayInstall: Tri;
  /** Whether this person manages the workspace's apps (`AppManage`): they may uninstall anyone's install. */
  managesApps: Tri;
  data: ZoneDataPort;
  /** Ask for the page's apps data again (a placeholder's "Try again"), as an install change does. */
  reload: () => void;
  runtime: AppZoneRuntime | null;
  /** Open the marketplace on an app, as its link would. */
  openLink: (link: AppLink) => void;
  /** The shareable link for an app, to copy for an admin. */
  linkUrl: (link: AppLink) => string;
  copyText: (text: string) => Promise<void>;
  /** Claim a zone name on this page for one zone; false when another zone holds it. */
  claim: (zoneName: string, token: string) => boolean;
  release: (zoneName: string, token: string) => void;
}

export const AppZoneContext: React.Context<AppZoneEnvironment | null> = createContext<AppZoneEnvironment | null>(null);

/** One page's zone names: a name is held by the first zone to claim it until that zone lets go. */
export function zoneClaims(): Pick<AppZoneEnvironment, 'claim' | 'release'> {
  const holders: Map<string, string> = new Map();
  return {
    claim: (name: string, token: string): boolean => {
      const holder: string | undefined = holders.get(name);
      if (holder !== undefined && holder !== token) return false;
      holders.set(name, token);
      return true;
    },
    release: (name: string, token: string): void => { if (holders.get(name) === token) holders.delete(name); },
  };
}

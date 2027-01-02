/** What mounting an app takes (mount-steps.ts): the page's side of it, and the one instance. */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import type { PeopleStore } from '@/lib/desktop/people/window-people';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import type { AppMeters } from '../host/app-meters';
import type { DispatchClock } from '../host/dispatch';
import type { InstanceSlots } from '../host/instance-slots';
import type { HostPolicy } from '../host/limits';
import type { ArtifactVerifierPort } from '../host/verify-artifact';
import type { HostChannel } from '../host/worker-protocol';
import type { TextDrafts } from '../text/text-drafts';
import type { PortWorld } from './host-ports';
import type { InputHold } from './input-hold';
import type { MountedFile } from './mounted-file';
import type { OpenedFiles } from './opened-files';
import type { Placement } from './placement';
import type { ZoneCloseDeps } from './zone-close';
import type { FrameLoop } from './zone-input';
import type { ZoneWatchers } from './zone-watchers';

export interface ZoneRuntimeDeps extends ZoneCloseDeps {
  readonly transport: AppsTransport;
  readonly verifier: ArtifactVerifierPort;
  readonly policy: HostPolicy;
  readonly slots: InstanceSlots;
  readonly clock: DispatchClock;
  readonly spawn: () => HostChannel;
  /** What each running app takes, for whoever asks; every worker started here is put in it. */
  readonly meters: AppMeters;
  readonly frames: FrameLoop;
  readonly watch: ZoneWatchers;
  /** A fresh name for one running instance: 1 to 64 of `[A-Za-z0-9_-]` (its advertisement's key). */
  readonly newInstanceId: () => string;
  /** The canvas's bitmap for the worker (`transferControlToOffscreen` on a page). */
  readonly offscreen: (canvas: HTMLCanvasElement) => OffscreenCanvas;
  /** The world the ports are bound in, read once per mount (the session may change between). */
  readonly portWorld: () => Promise<Omit<PortWorld, 'policy'>>;
  readonly pageUrl: () => string;
  readonly locale: () => string;
  readonly dpr: () => number;
  readonly theme: () => Readonly<Record<string, string>>;
  /** Files the member chose to open in an app; its running instance takes them (opened-files.ts). */
  readonly opened: OpenedFiles;
  /** Where what is typed in the app's field and not saved is kept on this device; null with nobody signed in. */
  readonly textDrafts: (appId: string) => Promise<TextDrafts | null>;
  /** Set while the workspace asks for a secret: apps get none of the person's input then. */
  readonly inputHold: InputHold;
}

/** One instance to mount: its install, where it is placed, and who it acts for. */
export interface PlacedMount {
  readonly install: AppInstall;
  readonly name: string;
  readonly nodeId: string;
  readonly me: string;
  readonly placement: Placement;
  /** The file it is opened on; null for an app opened by itself. */
  readonly file: MountedFile | null;
  /** Who else is in the window it is in; null in no window. */
  readonly people: PeopleStore | null;
  /** The window it is in, with its menus and what it leaves there; null in no window. */
  readonly window: AppWindow | null;
}

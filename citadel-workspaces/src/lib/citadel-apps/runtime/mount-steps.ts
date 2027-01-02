/**
 * Mounting one instance in a host-owned element, wherever it is placed (placement.ts): fetch and
 * verify the release, refuse one whose manifest does not run on this surface, start the instance
 * in its own worker with the ports bound to its install, hand it the canvas, forward input while
 * it runs, suspend it while it or the page is out of sight (zone-presence.ts), tell it its new
 * size, and close it gracefully when it goes or the page does (zone-close.ts). The app's toolbar is
 * host buttons above the canvas (ui-port.ts); a press reaches the app as `ui_action` only while it
 * runs, and a file a member opens in the install reaches it as `open_file` (opened-files.ts).
 * Every dependency is passed in (SBIO); page-runtime.ts composes the page's.
 */
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { AppZoneHandle, ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import { launchAppInstance, type AppInstance, type InstanceState, type Launch } from '../host/instance';
import { instanceLimits } from '../host/limits';
import { mayHandOut, WorkLedger } from '../host/work-ledger';
import type { CloseReason } from '../sdk/generated/CloseReason';
import type { SuspendReason } from '../sdk/generated/SuspendReason';
import type { AppEvent } from '../sdk/generated/AppEvent';
import { feedApp } from './feed-app';
import { hostPortsFor, sessionBindingOf, type BoundPorts, type PortWorld } from './host-ports';
import type { InstallPlaneRegistry } from './install-plane-registry';
import type { TextDrafts } from '../text/text-drafts';
import type { PlacedMount, ZoneRuntimeDeps } from './mount-types';
import { OpenedFileSeat, type Seated } from './opened-file-seat';
import { takeDeclared, type OpenedFile } from './opened-files';
import { placementId, placementPhrase, runsOn, sizeIn, surfacesOf, surfaceOf, type PlacedSize } from './placement';
import { loadRelease, type LoadedRelease } from './release-loader';
import type { ZoneParts } from './zone-close';
import { stoppedCopy, failureCopy } from './zone-copy';
import { scopeKeyOf, zoneContext } from './zone-context';
import { zoneInput, type ZoneInput } from './zone-input';
import { ZonePresence } from './zone-presence';
import { zoneSurface, type ZoneSurface } from './zone-surface';
import { zoneToolbar, type ZoneToolbar } from './zone-toolbar';
import { reportingVia } from './via-badge';
import { zoneUiPort } from './ui-port';
import { closeIn, NO_WINDOW_UI, WindowSeat, type Seating } from './window-seat';
import type { PageLife } from './zone-watchers';

export type { PlacedMount, ZoneRuntimeDeps } from './mount-types';

const measure = (host: HTMLElement): PlacedSize => {
  const rect: DOMRect = host.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
};

export function mountPlaced(slots: ZoneHost, placed: PlacedMount, deps: ZoneRuntimeDeps, planes: InstallPlaneRegistry): AppZoneHandle {
  const host: HTMLElement = slots.canvas;
  const { install, name, placement } = placed;
  let dpr: number = deps.dpr();
  let size: PlacedSize = sizeIn(placement, measure(host));
  const surface: ZoneSurface = zoneSurface(host, name, { ...size, dpr }, placement.kind !== 'zone', (id: string): void => given({ activate: { id } }));
  const input: ZoneInput = zoneInput(deps.frames);
  const work: WorkLedger = new WorkLedger(deps.clock.now);
  const presence: ZonePresence = new ZonePresence();
  const inWindow: WindowSeat | null = placed.window === null ? null : new WindowSeat(placed.window, { id: install.app_id, name }, { nowMs: deps.clock.now, report: deps.report });
  const seat: OpenedFileSeat = new OpenedFileSeat(placed.file, inWindow === null ? null : inWindow.saveNew, deps.report);
  let closing: Promise<void> | null = null;
  let leaving: boolean = false;
  let instance: AppInstance | null = null;
  let bound: BoundPorts | null = null;
  let detach: (() => void) | null = null;
  /** What came from the page: the running app gets it, unless it is the person's input and that is held. */
  const given = (event: AppEvent): void => {
    if (closing === null && instance?.state === 'running' && deps.inputHold.allows(event)) instance.postEvent(event);
  };
  const toolbar: ZoneToolbar = zoneToolbar(host.ownerDocument, name, (id: string): void => given({ ui_action: { id } }));
  slots.toolbar.append(toolbar.element);

  const stopInput = (): void => {
    detach?.();
    detach = null;
  };
  /** Runs or suspends the started instance as its presence says; input flows only while it runs. */
  const sync = (): void => {
    const running: AppInstance | null = instance;
    if (closing !== null || running === null || running.state !== 'running') return;
    const want: SuspendReason | null = presence.reason;
    if (want !== null) {
      stopInput();
      if (running.lifecycle === 'running' && !running.suspend(want)) deps.report(`[apps] ${name} could not be suspended`, running.lifecycle);
      return;
    }
    if (running.lifecycle === 'suspended' && !running.resume()) deps.report(`[apps] ${name} could not be resumed`, running.lifecycle);
    if (running.lifecycle === 'running' && detach === null) {
      detach = input.attach(surface.canvas, given, (dt: number) => running.frame(dt));
    }
  };

  const watching: (() => void)[] = [];
  const close = (reason: CloseReason): Promise<void> => {
    if (closing !== null) return closing;
    // The app is asked what it holds: it hears of the last change first.
    if (reason !== 'host_shutdown') inWindow?.hear(slots.text);
    const parts: ZoneParts = {
      ids: { appId: install.app_id, installId: install.id, zoneId: placementId(placement) },
      instance, bound, disposeSurface: (): void => { slots.text.end(); surface.dispose(); }, leaving: (): boolean => leaving,
      quiesce: (): void => {
        for (const stop of watching.splice(0)) stop();
        stopInput();
        toolbar.dispose();
        slots.conversation.end();
        // The closing app still reads and saves its text: the field ends after it, above.
        slots.text.keepNow();
        seat.end();
      },
    };
    closing = closeIn(inWindow, parts, reason, deps).catch((error: unknown): void => {
      if (!leaving) deps.report(`[apps] closing ${name} failed`, error);
    });
    inWindow?.closing(closing);
    return closing;
  };

  watching.push(
    deps.watch.inView(host, (inView: boolean): void => { presence.inView = inView; sync(); }),
    deps.watch.pageVisible((visible: boolean): void => { presence.pageVisible = visible; sync(); }),
    deps.watch.size(host, (measured: PlacedSize): void => {
      const next: PlacedSize = sizeIn(placement, measured);
      if (next.width === size.width && next.height === size.height && deps.dpr() === dpr) return;
      [size, dpr] = [next, deps.dpr()];
      instance?.resize(size.width, size.height, dpr);
    }),
    deps.watch.pageLife((life: PageLife): void => {
      if (life === 'leaving') {
        leaving = true;
        void close('host_shutdown');
        return;
      }
      presence.kept = life === 'kept';
      sync();
    }),
  );

  /** The app runs from here on: with its file, when it was opened on one. */
  const begin = (running: AppInstance, manifest: AppManifest, seated: Seated | null): void => {
    if (seated?.ok === false) { surface.show({ kind: 'stopped', why: seated.why }); return; }
    surface.show({ kind: 'running' });
    if (!running.start()) {
      deps.report(`[apps] ${name} could not be started`, running.lifecycle);
      return;
    }
    if (seated !== null) running.postEvent(seated.event);
    seat.follow((event: AppEvent): void => running.postEvent(event));
    sync();
    seat.takes(manifest.opens, bound?.held.has('files.opened') === true);
    // A file offered to the app is for whichever of its places has none.
    if (closing === null && placed.file === null) {
      watching.push(takeDeclared(deps.opened, install.app_id, manifest.opens, surfacesOf(placement.kind),
        (file: OpenedFile): void => running.postEvent({ open_file: { ...file } }),
        (file: OpenedFile, why: string): void => deps.report(`[apps] ${name} was not handed ${file.name}: ${why}`, file.name)));
    }
  };

  const start = async (): Promise<void> => {
    const loaded: LoadedRelease = await loadRelease(deps.transport, install, deps.verifier, deps.policy);
    if (closing !== null) return;
    if (!loaded.ok) {
      surface.show({ kind: 'stopped', why: failureCopy(name, loaded.failure) });
      return;
    }
    // The verified release's own manifest decides, not the listing the page was shown.
    if (!runsOn(loaded.manifest, placement.kind)) {
      surface.show({ kind: 'stopped', why: `${name} cannot run ${placementPhrase(placement.kind)}, so it was not started.` });
      return;
    }
    const world: PortWorld = { ...(await deps.portWorld()), policy: deps.policy };
    const scopeKey: string = await scopeKeyOf(install.scope, world.sha256Hex);
    const seating: Seating = await inWindow?.take(loaded.manifest.version, loaded.module) ?? { kind: 'start', suspension: null };
    const kept: TextDrafts | null = await deps.textDrafts(install.app_id);
    const drafts: TextDrafts | null = inWindow === null ? kept : inWindow.drafts(kept);
    if (closing !== null || seating.kind === 'unreadable') return;
    bound = hostPortsFor(install, loaded.manifest.limits, deps.newInstanceId(), scopeKey, { events: input.port, ui: zoneUiPort(toolbar, inWindow?.ui ?? NO_WINDOW_UI, work), conversation: slots.conversation.port, text: slots.text.port, openedFiles: seat.port, people: placed.people }, planes.attach(install.id, install.app_id), world, sessionBindingOf(loaded.manifest, placed.me, slots.identity), {
      id: loaded.manifest.id, name: loaded.manifest.name, nodeId: placed.nodeId,
    });
    const opening: Promise<Seated> | null = placed.file === null ? null : seat.open(placed.file, loaded.manifest.opens, surfacesOf(placement.kind), bound.held.has('files.opened'));
    const closeGraceMs: number = loaded.manifest.limits.close_grace_ms;
    const launch: Launch = launchAppInstance({
      appId: install.app_id, module: loaded.module, granted: bound.held, memory: loaded.memory, closeGraceMs,
      context: zoneContext({ install, surface: surfaceOf(placement), nodeId: placed.nodeId, actingUsername: placed.me, ...size, dpr, closeGraceMs, locale: deps.locale(), theme: deps.theme(), suspension: seating.suspension }),
      pageUrl: deps.pageUrl(), policy: deps.policy, limits: instanceLimits(loaded.manifest.limits), clock: deps.clock, slots: deps.slots, spawn: () => deps.meters.of({ key: placementId(placement), installId: install.id, work, handsOut: mayHandOut(bound?.held ?? new Set()), takeBack: (units: number[]): void => { if (closing === null && instance?.state === 'running') instance.postEvent({ work_stop: { units } }); } }, deps.spawn()),
      ports: bound.ports.ihttp === undefined ? bound.ports : { ...bound.ports, ihttp: reportingVia(bound.ports.ihttp, toolbar.via) },
    });
    if (!launch.ok) {
      surface.show({ kind: 'stopped', why: `This page is already running as many apps as it can, so ${name} was not started.` });
      return;
    }
    const running: AppInstance = launch.instance;
    instance = running;
    watching.push(feedApp(running, (): boolean => closing === null, bound.ports, slots, drafts, deps.report));
    watching.push(running.onRegions(surface.regions));
    running.attachCanvas(deps.offscreen(surface.canvas), dpr);
    running.onState((state: InstanceState): void => {
      if (state === 'running') {
        inWindow?.window.enter((menu: string, row: string): void => given({ menu_chosen: { menu, row } }));
        if (opening === null) begin(running, loaded.manifest, null);
        else void opening.then((seated: Seated): void => { if (closing === null && running.state === 'running') begin(running, loaded.manifest, seated); });
        return;
      }
      if (closing === null) inWindow?.ended(running.initStatus, state);
      stopInput();
      toolbar.dispose();
      slots.conversation.end();
      slots.text.end();
      const why: string | null = stoppedCopy(name, state);
      if (why !== null) surface.show({ kind: 'stopped', why });
    });
  };
  start().catch((error: unknown): void => {
    if (closing === null) surface.show({ kind: 'stopped', why: `${name} could not be started.` });
    if (!leaving) deps.report('[apps] starting an app failed', error);
  });

  return { close };
}

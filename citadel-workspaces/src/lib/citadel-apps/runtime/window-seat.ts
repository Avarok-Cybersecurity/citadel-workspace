/**
 * The window one mounted app is in, as the app has it: its title and menus (`ui.SetMenus`), what
 * it keeps in case it ends (`ui.KeepState`), and what becomes of it when its window closes. An app
 * that cannot stop cleanly is closed as suspended and what it handed over stays on this device
 * (lib/desktop/suspended); one that ends without an answer leaves what it kept last, and the
 * desktop says so. An app in no window has none of this and closes as it always did.
 */
import type { AppWindow, NewFile, SavedFile } from '@/lib/desktop/app-window/app-window';
import { readMenus, type MenusRead } from '@/lib/desktop/bar/app-menus';
import { draftScopeOf, type HeldEntry } from '@/lib/desktop/suspended/suspended-apps';
import type { AppInstance } from '../host/instance';
import type { StopRead } from '../host/instance-stop';
import type { PortAnswer } from '../host/ports';
import type { InstanceState } from '../host/instance';
import { TokenBucket } from '../host/token-bucket';
import { EXPORT_STOP, INIT_RESULT, KEPT_MAX_BYTES, LIMIT_KEPT, LIMIT_MENUS_RATE, MENUS_MAX_PER_S, TOOLTIP_MAX_CHARS } from '../sdk/generated/AbiConstants';
import type { CloseReason } from '../sdk/generated/CloseReason';
import type { Kept } from '../sdk/generated/Kept';
import type { Suspension } from '../sdk/generated/Suspension';
import { scopedDrafts, type TextDrafts } from '../text/text-drafts';
import type { TextStore } from '../text/text-store';
import type { WindowUi } from './ui-port';
import { closeZone, type ZoneCloseDeps, type ZoneParts } from './zone-close';

export interface SeatDeps { readonly nowMs: () => number; readonly report: (what: string, detail: unknown) => void }
/** What the instance starts from, or that the module cannot. */
export type Seating = { readonly kind: 'start'; readonly suspension: Suspension | null } | { readonly kind: 'unreadable' };

/** One line with nothing in it that cannot be seen, cut where it is too long. */
export function oneLine(text: string, most: number): string {
  const plain: readonly string[] = [...text.replace(/[\s\u2028\u2029]+/g, ' ').replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Cs}]/gu, '').trim()];
  return plain.length <= most ? plain.join('') : `${plain.slice(0, most - 1).join('').trimEnd()}…`;
}

/** The ops of an app that is in no window. */
export const NO_WINDOW_UI: WindowUi = { SetMenus: () => ({ refused: { unavailable: 'ui_menus' } }), KeepState: () => ({ refused: { unavailable: 'suspension' } }) };

export class WindowSeat {
  private held: HeldEntry | null = null;
  private stops: boolean = false;
  private over: boolean = false;
  private readonly rate: TokenBucket;
  private becomes: (as: string) => void = (): void => undefined;

  constructor(readonly window: AppWindow, private readonly app: { readonly id: string; readonly name: string }, private readonly deps: SeatDeps) {
    this.rate = new TokenBucket(MENUS_MAX_PER_S, deps.nowMs());
  }

  readonly ui: WindowUi = {
    SetMenus: (asked): PortAnswer<null> => {
      if (!this.rate.take(this.deps.nowMs())) return { refused: { limit: LIMIT_MENUS_RATE } };
      const read: MenusRead = readMenus(asked, this.app.name);
      if (!read.ok) return { refused: read.refused };
      this.window.show(read.is.title, read.is.menus);
      return { ok: null };
    },
    KeepState: async ({ kept }): Promise<PortAnswer<null>> => {
      if (this.held === null) return { refused: { unavailable: 'suspension' } };
      if (kept.bytes.byteLength > KEPT_MAX_BYTES) return { refused: { limit: LIMIT_KEPT } };
      try {
        await this.held.keep(kept, '', null);
        return { ok: null };
      } catch (error) {
        this.deps.report(`[apps] what ${this.app.name} keeps could not be written on this device`, error);
        return { refused: { policy: 'It could not be kept on this device.' } };
      }
    },
  };

  /** Takes what was left in this window, for a module of `version`. */
  async take(version: string, module: WebAssembly.Module): Promise<Seating> {
    this.stops = WebAssembly.Module.exports(module).some((e: WebAssembly.ModuleExportDescriptor): boolean => e.name === EXPORT_STOP);
    const held: HeldEntry | null = await this.window.door.suspended?.claim({ appId: this.app.id, appName: this.app.name, appVersion: version }, this.window.where) ?? null;
    if (this.over) { held?.release(); return { kind: 'start', suspension: null }; }
    this.held = held;
    if (held !== null && this.stops) this.window.canSuspend();
    if (held?.found == null) return { kind: 'start', suspension: null };
    if (held.found.kept === null) { await held.clear(); return { kind: 'start', suspension: null }; }
    if (!this.stops) { await this.cannotRead(); return { kind: 'unreadable' }; }
    return { kind: 'start', suspension: { kept: { version: held.found.kept.version, bytes: held.found.kept.bytes }, app_version: held.found.appVersion } };
  }

  /** What its text fields keep is this window's own; a file it made has its own name for it. */
  drafts(of: TextDrafts | null): TextDrafts | null {
    if (of === null || this.held === null || this.window.at.file !== null) return of;
    const mine: ReturnType<typeof scopedDrafts> = scopedDrafts(of, draftScopeOf(this.held.id));
    this.becomes = mine.become;
    return mine;
  }

  /** Asks the person where a new file goes; what its field keeps is that file's from then on. */
  readonly saveNew = async (asked: NewFile): Promise<SavedFile | null> => {
    const made: SavedFile | null = await this.window.ask(asked);
    if (made !== null) this.becomes(made.keptAs);
    return made;
  };

  /** The text typed a moment ago, told to the app before it is asked. */
  hear(text: TextStore): void { if (this.stops) text.flush(); }
  /** What it leaves is waited for by whatever starts in this window next. A name still asked for is no longer. */
  closing(until: Promise<void>): void {
    this.window.saved(null);
    this.window.door.suspended?.expect(until, this.window.where);
  }

  /** It ended by itself, or never started. */
  ended(initStatus: number | null, state: InstanceState): void {
    const crashed: boolean = state === 'stopped-trapped' || state === 'stopped-unresponsive';
    if (this.held === null) return;
    if (initStatus === INIT_RESULT.CANNOT_READ) void this.cannotRead();
    else if (crashed) this.said(this.held.trouble('crashed'));
  }

  /** Asks the app, and keeps what it leaves. The reason to close it with; null while nothing is asked of it. */
  async stop(running: AppInstance | null, reason: CloseReason): Promise<CloseReason> {
    const { held } = this;
    if (running === null || held === null || !this.stops) return reason;
    const read: StopRead = await running.askStop();
    try {
      return await this.settle(held, read, reason);
    } catch (error) {
      // What was kept before still stands, and the app is closed all the same.
      this.deps.report(`[apps] what ${this.app.name} left could not be changed`, error);
      return read.kind === 'clean' ? reason : 'suspended';
    }
  }

  private async settle(held: HeldEntry, read: StopRead, reason: CloseReason): Promise<CloseReason> {
    switch (read.kind) {
      case 'absent': case 'not-running': return reason;
      case 'clean': if (this.window.isAside) { await held.keep(null, '', null); return 'suspended'; } await held.clear(); return reason;
      case 'late': await this.lost(held, 'late', 'did not answer in time'); return 'suspended';
      case 'crashed': await this.lost(held, 'crashed', 'stopped by itself'); return 'suspended';
      case 'left':
        if (read.failed !== null) this.deps.report(`[apps] ${this.app.name} could not say that it can stop: ${oneLine(read.failed, 200)}`, null);
        if (read.kept === null || !await this.left(held, read.kept, read.tooltip, read.failed !== null)) await this.lost(held, 'failed', 'reported an error');
        return 'suspended';
    }
  }

  end(): void {
    this.over = true;
    this.window.leave();
    this.held?.release();
  }

  private async left(held: HeldEntry, kept: Kept, tooltip: string, failed: boolean): Promise<boolean> {
    if (kept.bytes.byteLength > KEPT_MAX_BYTES) return false;
    try {
      await held.keep(kept, oneLine(tooltip, TOOLTIP_MAX_CHARS), failed ? 'failed' : null);
      return true;
    } catch (error) {
      this.deps.report(`[apps] what ${this.app.name} left could not be written on this device`, error);
      return false;
    }
  }

  /** What was kept last stands; where nothing was, the person is told that nothing is left. */
  private async lost(held: HeldEntry, what: 'late' | 'failed' | 'crashed', said: string): Promise<void> {
    if (!await held.trouble(what)) this.window.door.say(`${this.app.name} ${said} when its window closed, and had kept nothing.`);
  }

  private async cannotRead(): Promise<void> {
    await this.held?.trouble('unreadable');
    this.window.close();
  }

  private said(change: Promise<unknown>): void {
    change.catch((error: unknown): void => this.deps.report(`[apps] what ${this.app.name} left could not be changed`, error));
  }
}

/** Closes an app: in a window, once it was asked what it leaves there. */
export async function closeIn(seat: WindowSeat | null, parts: ZoneParts, reason: CloseReason, deps: ZoneCloseDeps): Promise<void> {
  // A page that goes waits for nothing: what the app kept last stands.
  if (seat === null || reason === 'host_shutdown') { await closeZone(parts, reason, deps); seat?.end(); return; }
  parts.quiesce();
  try {
    await closeZone({ ...parts, quiesce: (): void => undefined }, await seat.stop(parts.instance, reason), deps);
  } finally {
    seat.end();
  }
}

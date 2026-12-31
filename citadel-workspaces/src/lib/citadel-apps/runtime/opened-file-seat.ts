/**
 * The file one mounted app was opened on, as the app has it: `open_file` with a way to save it back
 * (`files.opened`), and `opened_file_changed` when it becomes another version elsewhere. The app
 * names the file by the number it was given, so it reaches no other. While a save is on its way a
 * change is not told: the save's own answer says what the file is by then.
 */
import type { FileOpens } from 'citadel-workspace-client-ts';
import type { AppSurface } from 'citadel-workspace-client-ts';
import type { AppEvent } from '../sdk/generated/AppEvent';
import type { OpenedFileSaved } from '../sdk/generated/OpenedFileSaved';
import type { OpenedFilesPort, PortAnswer } from '../host/ports';
import type { FileAt, FileSaved, MountedFile } from './mounted-file';
import { openedFileProblem, type OpenedFile } from './opened-files';

/** The one file's number: an instance is opened on one. */
const FILE: number = 1;
const UNKNOWN: PortAnswer<never> = { refused: { policy: 'That is not a file this app was opened on.' } };
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export type Seated = { readonly ok: true; readonly event: AppEvent } | { readonly ok: false; readonly why: string };

export class OpenedFileSeat {
  /** The version the app last heard of; null until it was read. */
  private rev: string | null = null;
  private saving: number = 0;
  private stop: (() => void) | null = null;
  private post: ((event: AppEvent) => void) | null = null;

  constructor(private readonly source: MountedFile, private readonly report: (what: string, detail: unknown) => void) {}

  readonly port: OpenedFilesPort = {
    OpenedFileSave: async ({ file, base, bytes }): Promise<PortAnswer<OpenedFileSaved>> => {
      if (file !== FILE || this.rev === null) return UNKNOWN;
      this.saving += 1;
      try {
        const saved: FileSaved = await this.source.save(base, bytes);
        this.rev = saved.rev;
        return { ok: saved.kind === 'saved' ? { saved: { rev: saved.rev } } : { changed: { rev: saved.rev, bytes: saved.bytes } } };
      } catch (error) {
        return { refused: { policy: words(error) } };
      } finally {
        this.saving -= 1;
      }
    },
  };

  /** Reads the file for the app; `mayWrite` is whether it holds `files.opened`. */
  async open(opens: FileOpens | undefined, on: readonly AppSurface[], mayWrite: boolean): Promise<Seated> {
    const name: string = this.source.name();
    try {
      const { rev, bytes }: FileAt = await this.source.read();
      const file: OpenedFile = { name, mime: '', bytes, ...(mayWrite ? { saves: { file: FILE, name: this.source.keptAs, rev } } : {}) };
      const why: string | null = openedFileProblem(opens, on, file);
      if (why !== null) return { ok: false, why: `“${name}” was not opened: ${why}.` };
      this.rev = rev;
      return { ok: true, event: { open_file: file } };
    } catch (error) {
      return { ok: false, why: `“${name}” could not be opened: ${words(error)}` };
    }
  }

  /** Tells the app of every version the file becomes elsewhere, until `end`. */
  follow(post: (event: AppEvent) => void): void {
    this.post = post;
    this.stop = this.source.onChanged((rev: string): void => {
      if (this.saving > 0 || rev === this.rev) return;
      this.source.read().then((now: FileAt): void => {
        if (this.saving > 0 || now.rev === this.rev) return;
        this.rev = now.rev;
        this.post?.({ opened_file_changed: { file: FILE, rev: now.rev, bytes: now.bytes } });
      }).catch((error: unknown): void => this.report(`[apps] a change of ${this.source.name()} could not be read`, error));
    });
  }

  end(): void {
    this.stop?.();
    this.stop = null;
    this.post = null;
  }
}

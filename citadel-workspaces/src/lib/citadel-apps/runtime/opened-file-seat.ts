/**
 * The file one mounted app is on, as the app has it: the one it was opened on, as `open_file` with a
 * way to save it back (`files.opened`), or the one it makes, once the person has named it. Either
 * way `opened_file_changed` says when it becomes another version elsewhere. The app names the file
 * by the number it was given, so it reaches no other. While a save is on its way a change is not
 * told: the save's own answer says what the file is by then.
 */
import type { FileOpens } from 'citadel-workspace-client-ts';
import type { AppSurface } from 'citadel-workspace-client-ts';
import type { AppEvent } from '../sdk/generated/AppEvent';
import type { NewFileSaved } from '../sdk/generated/NewFileSaved';
import type { OpenedFileSaved } from '../sdk/generated/OpenedFileSaved';
import type { OpenedFilesPort, PortAnswer } from '../host/ports';
import type { FileAt, FileSaved, MountedFile } from './mounted-file';
import { openedFileProblem, type OpenedFile } from './opened-files';

/** The one file's number: an instance is on one. */
const FILE: number = 1;
const UNKNOWN: PortAnswer<never> = { refused: { policy: 'That is not a file this app was opened on.' } };
const NO_NEW_FILE: PortAnswer<never> = { refused: { unavailable: 'new_file' } };
/** What a name the app suggests is at most; the person's own may be longer. */
const NAME_CHARS: number = 40;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export type Seated = { readonly ok: true; readonly event: AppEvent } | { readonly ok: false; readonly why: string };
/** Asks the person for a name and makes the file; null when they said no. */
export type NewFileAsked = (file: { readonly name: string; readonly extension: string; readonly bytes: Uint8Array }) => Promise<MountedFile | null>;

export class OpenedFileSeat {
  /** The version the app last heard of; null until it was read. */
  private rev: string | null = null;
  private saving: number = 0;
  private stop: (() => void) | null = null;
  private post: ((event: AppEvent) => void) | null = null;
  private opens: FileOpens | undefined = undefined;
  private mayWrite: boolean = false;

  /** `source`: the file it was opened on; `asks` is null where it can make none. */
  constructor(private source: MountedFile | null, private readonly asks: NewFileAsked | null, private readonly report: (what: string, detail: unknown) => void) {}

  readonly port: OpenedFilesPort = {
    OpenedFileSave: async ({ file, base, bytes }): Promise<PortAnswer<OpenedFileSaved>> => {
      if (file !== FILE || this.rev === null || this.source === null) return UNKNOWN;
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
    NewFileSave: async ({ name, extension, bytes }): Promise<PortAnswer<NewFileSaved>> => {
      const { opens, asks } = this;
      if (this.source !== null) return { refused: { policy: 'This window is on a file already.' } };
      if (asks === null || !this.mayWrite || opens === undefined) return NO_NEW_FILE;
      if (!opens.extensions.includes(extension) || BigInt(bytes.byteLength) > opens.max_bytes) return { refused: { policy: 'That is not a file this app opens.' } };
      const plain: string = [...name.replace(/[/\\\p{Cc}\p{Default_Ignorable_Code_Point}]+/gu, ' ').trim()].slice(0, NAME_CHARS).join('').trim();
      try {
        const made: MountedFile | null = await asks({ name: plain, extension, bytes });
        if (made === null) return { ok: 'cancelled' };
        const { rev }: FileAt = await made.read();
        this.source = made;
        this.rev = rev;
        this.listen();
        return { ok: { saved: { name: made.name(), saves: { file: FILE, name: made.keptAs, rev } } } };
      } catch (error) {
        return { refused: { policy: words(error) } };
      }
    },
  };

  /** What the app declared of files, and whether it holds `files.opened`. */
  takes(opens: FileOpens | undefined, mayWrite: boolean): void {
    this.opens = opens;
    this.mayWrite = mayWrite;
  }

  /** Reads the file for the app; `mayWrite` is whether it holds `files.opened`. */
  async open(source: MountedFile, opens: FileOpens | undefined, on: readonly AppSurface[], mayWrite: boolean): Promise<Seated> {
    const name: string = source.name();
    try {
      const { rev, bytes }: FileAt = await source.read();
      const file: OpenedFile = { name, mime: '', bytes, ...(mayWrite ? { saves: { file: FILE, name: source.keptAs, rev } } : {}) };
      const why: string | null = openedFileProblem(opens, on, file);
      if (why !== null) return { ok: false, why: `“${name}” was not opened: ${why}.` };
      this.rev = rev;
      return { ok: true, event: { open_file: file } };
    } catch (error) {
      return { ok: false, why: `“${name}” could not be opened: ${words(error)}` };
    }
  }

  /** Tells the app of every version its file becomes elsewhere, until `end`. */
  follow(post: (event: AppEvent) => void): void {
    this.post = post;
    this.listen();
  }

  private listen(): void {
    const { source } = this;
    if (source === null || this.post === null) return;
    this.stop?.();
    this.stop = source.onChanged((rev: string): void => {
      if (this.saving > 0 || rev === this.rev) return;
      source.read().then((now: FileAt): void => {
        if (this.saving > 0 || now.rev === this.rev) return;
        this.rev = now.rev;
        this.post?.({ opened_file_changed: { file: FILE, rev: now.rev, bytes: now.bytes } });
      }).catch((error: unknown): void => this.report(`[apps] a change of ${source.name()} could not be read`, error));
    });
  }

  end(): void {
    this.stop?.();
    this.stop = null;
    this.post = null;
  }
}

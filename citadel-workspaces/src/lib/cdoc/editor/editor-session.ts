/**
 * The EditorController the page view and ribbons hold: commands become request records for
 * the worker's EditorHandle, results are decoded here, and only the pages a result names are
 * invalidated and repainted. Requests run one at a time in call order (a keystroke never
 * overtakes the one before it), and a failed command leaves the state as it was.
 */
import {
  SET_VIEWPORT_OPCODE, type AddedImage, type EditorCommand, type EditorCommands, type EditorContext, type EditorController, type EditorEvents,
  type EditorOrigin, type EditorPosition, type EditorState, type PeerView, type RemoteApplied, type SelectAt, type StateOrigin, type TableFrame, type ImageFrame, type Landing,
} from './controller';
import { decodeContext } from './wire/decode-context';
import { imageFramesOn, landingOn, pictureOn, tableFramesOn } from './frame-queries';
import { Emitter } from './emitter';
import { encodeCommand } from './wire/encode-command';
import { decodeAddedImage, decodeAwareness, decodeCollected, decodePeerView, type Awareness, type Collected } from './wire/decode-records';
import { decodeResult, type EditorResult } from './wire/decode-result';
import { decodeChunks, decodeStyles, type DocumentStyle, type HeldImage } from './wire/decode-v4-records';
import { readExportReport, readImportReport } from './file-reports';
import { RecordWriter } from './wire/record-writer';
import type { ExportedFile, ExportTarget, ImportReport } from './file-formats';
import type { EditorResults } from '../worker/editor-protocol';
import { PeerSet } from './peer-set';
import { sameValue } from '@/lib/same-value';
import { SessionPictures } from '../pictures/session-pictures';
import { embedsPictures, picturesAbsent } from '../pictures/picture-export';
import { hitTestOn, peerViewOn, ScrollAnchor, type AnchorPoint } from './scroll-anchor';
import { commandMethods, composingAfter, LOCAL } from './command-methods';
import type { EditorSessionDeps, EditorView } from './editor-view';

export type { EditorSessionDeps, EditorView };

export class EditorSession implements EditorController, EditorView {
  private current: EditorState;
  private sizes: Int32Array;
  private queue: Promise<unknown> = Promise.resolve();
  private focusTarget: (() => void) | null = null;
  private disposed: boolean = false;
  private readonly events: Emitter<EditorEvents> = new Emitter<EditorEvents>();
  readonly peers: PeerSet = new PeerSet();
  readonly commands: EditorCommands;
  private readonly pictures: SessionPictures;
  private readonly anchor: ScrollAnchor;

  private constructor(private readonly deps: EditorSessionDeps, initial: EditorState, sizes: Int32Array, readonly importReport: ImportReport | null) {
    this.current = initial;
    this.sizes = sizes;
    this.anchor = ScrollAnchor.over(deps.client);
    this.pictures = new SessionPictures({
      access: deps.pictures, client: deps.client, renderer: deps.renderer, hold: (bytes: Uint8Array, maxBytes: number): Promise<AddedImage> => this.hold(bytes, maxBytes),
      repaint: (dirtyPages: readonly number[]): void => this.events.emit('pages', { pageCount: this.current.pageCount, dirtyPages }),
    });
    this.commands = commandMethods((command: EditorCommand): Promise<EditorState> => this.execute(command));
  }

  static async open(deps: EditorSessionDeps, client: bigint, from: EditorOrigin): Promise<EditorSession> {
    deps.renderer.reset();
    const opened: EditorResults['editorOpen'] = await deps.client.request({ kind: 'editorOpen', client, from });
    const own: Awareness = decodeAwareness(opened.awareness);
    const view: PeerView = decodePeerView(opened.view);
    const pageCount: number = opened.pageSizes.length / 2;
    const session: EditorSession = new EditorSession(deps, {
      anchor: own.anchor, head: own.head, caret: view.caret, selectionRects: view.selectionRects,
      caretPage: view.caret?.page ?? null, pageCount, composing: false, caretFormatting: { known: false },
      created: [], selectionText: { complete: true, text: '' }, story: { kind: 'body' }, origin: LOCAL,
    }, opened.pageSizes, from.kind === 'bytes' && opened.importReportJson !== null ? readImportReport(opened.importReportJson, from.format) : null);
    await session.pictures.keepImported(from).catch((error: unknown): never => { session.dispose(); throw error; });
    return session;
  }

  get state(): EditorState {
    return this.current;
  }

  get pageSizes(): Int32Array {
    return this.sizes;
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('the editor was disposed'));
    const next: Promise<T> = this.queue.then(task, task);
    this.queue = next.catch((): void => undefined);
    return next;
  }

  execute(command: EditorCommand): Promise<EditorState> {
    return this.serial((): Promise<EditorState> => this.apply(command));
  }

  /** Runs `command` now: only ever inside a serial task. */
  private async apply(command: EditorCommand): Promise<EditorState> {
    const { result } = await this.deps.client.request({ kind: 'apply', record: encodeCommand(command) });
    return this.adopt(decodeResult(result), LOCAL, composingAfter(command, this.current.composing));
  }

  selectAt(page: number, x: number, y: number, how: SelectAt): Promise<EditorState> {
    return this.serial(async (): Promise<EditorState> => {
      const at: EditorPosition = await hitTestOn(this.deps.client, page, x, y);
      switch (how.kind) {
        case 'caret': return this.apply({ name: 'setSelection', anchor: at, head: at });
        case 'extend': return this.apply({ name: 'setSelection', anchor: this.current.anchor, head: at });
        case 'drag': return this.apply({ name: 'setSelection', anchor: how.anchor, head: at });
        case 'word': return this.apply({ name: 'selectWord', at });
        case 'paragraph': return this.apply({ name: 'selectParagraph', at });
      }
    });
  }

  setViewport(pages: readonly number[]): Promise<EditorState> {
    const w: RecordWriter = new RecordWriter().u8(SET_VIEWPORT_OPCODE).uv(pages.length, 'viewport pages');
    for (const page of pages) w.uv(page, 'viewport page');
    const record: Uint8Array = w.finish();
    return this.serial(async (): Promise<EditorState> => {
      const { result } = await this.deps.client.request({ kind: 'apply', record });
      return this.adopt(decodeResult(result), LOCAL, this.current.composing);
    });
  }

  applyRemote(update: Uint8Array): Promise<RemoteApplied> {
    return this.serial(async (): Promise<RemoteApplied> => {
      const { value, anchor } = await this.anchor.around(async () => (await this.deps.client.request({ kind: 'applyRemote', update: update.slice() })).result);
      const decoded: EditorResult = decodeResult(value);
      if (decoded.remote === null) throw new Error('editor record: an applyRemote result has no remote section');
      return { state: await this.adopt(decoded, { kind: 'remote', anchor }, this.current.composing), remote: decoded.remote };
    });
  }

  /** The content at these page points is what the view keeps still under peers' updates (scroll-anchor.ts). */
  anchorScrollAt(points: readonly AnchorPoint[]): Promise<void> {
    return this.serial((): Promise<void> => this.anchor.at(points));
  }

  private async adopt(r: EditorResult, origin: StateOrigin, composing: boolean): Promise<EditorState> {
    const local: boolean = origin.kind === 'local';
    if (r.dirtyPages.length > 0) await this.deps.renderer.invalidate(r.dirtyPages);
    const countChanged: boolean = r.pageCount !== this.current.pageCount;
    if (countChanged) this.sizes = (await this.deps.client.request({ kind: 'pageSizes' })).pageSizes;
    const next: EditorState = {
      anchor: r.anchor, head: r.head, caret: r.caret, selectionRects: r.selectionRects, caretPage: r.caret?.page ?? null,
      pageCount: r.pageCount, composing, caretFormatting: r.formatting, created: r.created, selectionText: r.selectionText, story: r.story, origin,
    };
    // A result that changes nothing (most viewport reports while scrolling) keeps the state and
    // tells no one: every listener (the ribbon, the overlays, presence) would redo its work for
    // the same values, once per scrolled frame.
    const moved: boolean = !sameValue(next, this.current);
    if (moved) this.current = next;
    if (local && r.update.length > 0) this.events.emit('change', { update: r.update, dirtyPages: r.dirtyPages });
    if (countChanged || r.dirtyPages.length > 0) this.events.emit('pages', { pageCount: r.pageCount, dirtyPages: r.dirtyPages });
    if (moved) this.events.emit('selection', this.current);
    return this.current;
  }

  hitTest(page: number, x: number, y: number): Promise<EditorPosition> {
    return this.serial((): Promise<EditorPosition> => hitTestOn(this.deps.client, page, x, y));
  }

  snapshot(): Promise<Uint8Array> {
    return this.serial(async () => (await this.deps.client.request({ kind: 'snapshot' })).snapshot);
  }

  awareness(): Promise<Uint8Array> {
    return this.serial(async () => (await this.deps.client.request({ kind: 'awareness' })).record);
  }

  peerView(record: Uint8Array): Promise<PeerView> {
    return this.serial((): Promise<PeerView> => peerViewOn(this.deps.client, record.slice()));
  }

  stateVector(): Promise<Uint8Array> {
    return this.serial(async (): Promise<Uint8Array> => (await this.deps.client.request({ kind: 'stateVector' })).stateVector);
  }

  encodeDiff(sv: Uint8Array): Promise<Uint8Array> {
    return this.serial(async (): Promise<Uint8Array> => (await this.deps.client.request({ kind: 'encodeDiff', sv: sv.slice() })).update);
  }

  encodeDiffChunked(remoteStateVector: Uint8Array | null, maxBytes: number): Promise<Uint8Array[]> {
    const sv: Uint8Array | null = remoteStateVector === null ? null : remoteStateVector.slice();
    return this.serial(async (): Promise<Uint8Array[]> => decodeChunks((await this.deps.client.request({ kind: 'encodeDiffChunked', sv, maxBytes })).record));
  }

  collectGarbage(known: readonly Uint8Array[]): Promise<Collected> {
    const w: RecordWriter = new RecordWriter().uv(known.length);
    for (const sv of known) w.bytes(sv);
    return this.serial(async () => decodeCollected((await this.deps.client.request({ kind: 'gc', known: w.finish() })).record));
  }

  selectionText(): Promise<string> {
    return this.serial(async (): Promise<string> => (await this.deps.client.request({ kind: 'selectionText' })).text);
  }

  context(): Promise<EditorContext> {
    return this.serial(async (): Promise<EditorContext> => decodeContext((await this.deps.client.request({ kind: 'context' })).record));
  }

  tableFrames(page: number): Promise<readonly TableFrame[]> { return this.serial((): Promise<readonly TableFrame[]> => tableFramesOn(this.deps.client, page)); }
  imageFrames(page: number): Promise<readonly ImageFrame[]> { return this.serial((): Promise<readonly ImageFrame[]> => imageFramesOn(this.deps.client, page)); }
  landing(page: number, x: number, y: number): Promise<Landing> { return this.serial((): Promise<Landing> => landingOn(this.deps.client, page, x, y)); }
  picture(contentId: string): Promise<HeldImage | null> { return this.serial((): Promise<HeldImage | null> => pictureOn(this.deps.client, contentId)); }

  async exportAs(target: ExportTarget): Promise<ExportedFile> {
    const absent: string[] = await this.pictures.bringAll();
    if (absent.length > 0 && embedsPictures(target.format)) throw new Error(picturesAbsent(absent));
    return this.serial(async (): Promise<ExportedFile> => {
      const { bytes, reportJson } = await this.deps.client.request({ kind: 'exportAs', target });
      return { bytes, report: reportJson === null ? null : readExportReport(reportJson) };
    });
  }

  missingPatterns(): Promise<readonly string[]> {
    return this.serial(async (): Promise<readonly string[]> => (await this.deps.client.request({ kind: 'missingPatterns' })).tags);
  }

  styles(): Promise<DocumentStyle[]> {
    return this.serial(async (): Promise<DocumentStyle[]> => decodeStyles((await this.deps.client.request({ kind: 'styles' })).record));
  }

  /** Holds the picture, within its store's limit, then stores it (outside the command queue: typing goes on meanwhile). */
  addImage(bytes: Uint8Array): Promise<AddedImage> {
    return this.pictures.add(bytes);
  }

  pictureLimit(): Promise<number> {
    return this.pictures.limit();
  }

  private hold(bytes: Uint8Array, maxBytes: number): Promise<AddedImage> {
    return this.serial(async (): Promise<AddedImage> => decodeAddedImage((await this.deps.client.request({ kind: 'addImage', bytes: bytes.slice(), maxBytes })).record));
  }

  attachFocus(target: (() => void) | null): void {
    this.focusTarget = target;
  }

  focus(): void {
    if (this.focusTarget === null) throw new Error('the editor is not mounted, so it cannot take focus');
    this.focusTarget();
  }

  on<E extends keyof EditorEvents>(event: E, listener: (payload: EditorEvents[E]) => void): () => void {
    return this.events.on(event, listener);
  }

  dispose(): void {
    this.disposed = true;
    this.pictures.dispose();
    this.events.clear();
    this.peers.clear();
  }
}

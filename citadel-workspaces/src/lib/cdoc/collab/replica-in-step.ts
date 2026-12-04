/**
 * The replica a DocumentSync keeps in step, and where in the log it stands: opened (and
 * re-opened over a newer snapshot), each log update applied once in order, edits kept on this
 * device applied over it, every payload's format checked. Split from document-sync.ts, which
 * decides what to pull and send.
 */
import type { DocumentSnapshot } from 'citadel-workspace-client-ts';
import type { EditorController, EditorOpener, EditorOrigin, RemoteApplied } from '../editor/controller';
import { LogCursor } from './log-cursor';
import type { SnapshotDiff } from './ports';
import { readsDocVersion } from './relay-limits';
import type { DocumentSessionProblem } from './session-errors';
import { fromWire } from './wire-bytes';

export interface ReplicaHost {
  report(problem: DocumentSessionProblem): void;
  /** A replica was opened; `previous` (null on the first) is disposed after this returns. */
  adopt(editor: EditorController, previous: EditorController | null): void;
}

export class ReplicaInStep {
  private editorNow: EditorController | null = null;
  private cursorNow: LogCursor = new LogCursor(0n);

  constructor(
    private readonly docVersion: number,
    private readonly openEditor: EditorOpener,
    private readonly snapshotDiff: SnapshotDiff,
    private readonly host: ReplicaHost,
  ) {}

  get editor(): EditorController | null {
    return this.editorNow;
  }

  get cursor(): LogCursor {
    return this.cursorNow;
  }

  async applyNext(seq: bigint, update: Uint8Array): Promise<void> {
    const editor: EditorController | null = this.editorNow;
    if (!editor) return;
    try {
      this.checkWaiting(await editor.applyRemote(fromWire(update)), `apply update ${seq}`);
    } catch (cause: unknown) {
      // Reported, then stepped over: holding the cursor here would stall this replica on one
      // peer's unreadable update for good, and pulling again would fetch the same bytes.
      this.host.report({ kind: 'editorFailed', operation: `apply update ${seq}`, cause });
    }
    this.cursorNow.advance(seq);
  }

  /**
   * An edit kept on this device, applied to the replica it was not made on: it may wait for
   * updates the Pull that follows brings, so waiting is not reported, only a failure.
   */
  async applyHeld(update: Uint8Array): Promise<void> {
    if (!this.editorNow) return;
    try {
      await this.editorNow.applyRemote(update.slice());
    } catch (cause: unknown) {
      this.host.report({ kind: 'editorFailed', operation: 'apply edits kept on this device', cause });
    }
  }

  /** Reports an applied update that left operations waiting or dropped (nothing applied in log order should). */
  private checkWaiting(applied: RemoteApplied, operation: string): void {
    if (applied.remote.missing !== null || applied.remote.dropped > 0n) this.host.report({ kind: 'updatesWaiting', operation, ...applied.remote });
  }

  /**
   * Takes a snapshot newer than this replica's place in the log (a peer compacted past it).
   * The first replica opens from it; a replica already open merges it, as a peer's update,
   * and stays the one on screen. Re-opening there once replaced the replica under the person
   * typing: the caret went to the top of the document and the undo history went with the old
   * replica. Our unacknowledged edits are in the live replica already. False when it cannot be
   * read or merged.
   */
  async adoptSnapshot(snapshot: DocumentSnapshot): Promise<boolean> {
    if (!this.versionOk(snapshot.doc_version, `the snapshot to ${snapshot.upto_seq}`)) return false;
    const live: EditorController | null = this.editorNow;
    if (!live) {
      await this.open({ kind: 'snapshot', snapshot: fromWire(snapshot.bytes) }, snapshot.upto_seq);
      return true;
    }
    const operation: string = `merge the snapshot to ${snapshot.upto_seq}`;
    try {
      this.checkWaiting(await live.applyRemote(await this.snapshotDiff(fromWire(snapshot.bytes), await live.stateVector())), operation);
    } catch (cause: unknown) {
      this.host.report({ kind: 'editorFailed', operation, cause });
      return false;
    }
    this.cursorNow.rebase(snapshot.upto_seq);
    return true;
  }

  async open(from: EditorOrigin, seq: bigint): Promise<void> {
    const previous: EditorController | null = this.editorNow;
    const editor: EditorController = await this.openEditor(from);
    this.editorNow = editor;
    this.cursorNow = new LogCursor(seq);
    this.host.adopt(editor, previous);
    if (previous) previous.dispose();
  }

  versionOk(received: number, where: string): boolean {
    if (readsDocVersion(received, this.docVersion)) return true;
    this.host.report({ kind: 'docVersionMismatch', expected: this.docVersion, received, where });
    return false;
  }
}

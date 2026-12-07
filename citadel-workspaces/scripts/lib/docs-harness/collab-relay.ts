/**
 * `?collab=<room>`: a blank document kept in step with every other harness page of the same
 * room, each page's CRDT updates relayed to the others over a BroadcastChannel as the kernel's
 * relay would. Two pages of one browser context are two people editing one live document, with
 * the shipped editor, page view and engine and no server (check-docs-stable-caret.mjs).
 * Open every page before anyone types: a page that joins late gets only what is typed after.
 *
 * `window.docsHarnessCollab` reports how many updates this page sent and applied, inserts text
 * as a paste would (one update, for a long document fast) and a table at the caret, reads the
 * whole text, the first page's tables and the pictures on every page, and holds this page's updates back until released (two
 * people typing before either sees the other).
 */
import type { EditorSession } from '@/lib/cdoc/editor/editor-session';
import type { EditorOrigin, ImageCrop, ImageFrame, RowHeightRule, TableFrame } from '@/lib/cdoc/editor/controller';
import type { ReplicaKeeper } from '@/components/documents/use-docs-document';

export interface HarnessCollab {
  readonly sent: () => number;
  readonly applied: () => number;
  readonly insert: (text: string) => Promise<void>;
  readonly insertTable: (rows: number, cols: number) => Promise<void>;
  /** The first page's body tables, as this page's replica has them (check-docs-context-menu.mjs). */
  readonly tables: () => Promise<readonly TableShape[]>;
  /** The pictures on every page, in page order, as this page's replica has them (check-docs-images.mjs). */
  readonly images: () => Promise<readonly ImageShape[]>;
  /** Resolves once every request the page made so far (a scroll anchor's included) is answered. */
  readonly settled: () => Promise<void>;
  /** Selects everything and reads it: the caret is lost, so a check reads it last. */
  readonly allText: () => Promise<string>;
  /** From now on this page's updates wait here (still counted as sent) until `release`. */
  readonly hold: () => void;
  /** Sends what waited, in order, and stops holding. */
  readonly release: () => void;
}

export interface TableShape {
  readonly rows: number;
  readonly cols: number;
  readonly widths: readonly number[];
  readonly heights: readonly RowHeightRule[];
}

export interface ImageShape {
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly crop: ImageCrop | null;
  readonly selected: boolean;
  /** Its box on its page, Pt100. */
  readonly y: number;
}

declare global {
  interface Window {
    docsHarnessCollab?: HarnessCollab;
  }
}

export function relayKeeper(room: string): ReplicaKeeper {
  return (open: (from: EditorOrigin) => Promise<EditorSession>, show: (editor: EditorSession) => void, fail: (error: unknown) => void): (() => Promise<void>) => {
    const channel: BroadcastChannel = new BroadcastChannel(`docs-harness:${room}`);
    let editor: EditorSession | null = null;
    let off: (() => void) | null = null;
    let sent: number = 0;
    let applied: number = 0;
    let held: Uint8Array[] | null = null;
    // Applied one at a time, in arrival order, as the session's queue does.
    let inbox: Promise<void> = Promise.resolve();
    channel.onmessage = (event: MessageEvent<Uint8Array>): void => {
      const update: Uint8Array = new Uint8Array(event.data);
      inbox = inbox.then(async (): Promise<void> => {
        if (editor === null) throw new Error('an update arrived before the replica opened');
        await editor.applyRemote(update);
        applied += 1;
      }).catch(fail);
    };
    open({ kind: 'blank' }).then((opened: EditorSession): void => {
      editor = opened;
      off = opened.on('change', ({ update }: { readonly update: Uint8Array }): void => {
        sent += 1;
        if (held === null) channel.postMessage(update);
        else held.push(update);
      });
      window.docsHarnessCollab = {
        sent: (): number => sent,
        applied: (): number => applied,
        insert: async (text: string): Promise<void> => { await opened.execute({ name: 'insertText', text }); },
        insertTable: async (rows: number, cols: number): Promise<void> => { await opened.execute({ name: 'insertTable', rows, cols }); },
        tables: async (): Promise<readonly TableShape[]> => (await opened.tableFrames(0)).map((f: TableFrame): TableShape => ({
          rows: f.sizes.rowHeights.length, cols: f.sizes.columnWidths.length, widths: f.sizes.columnWidths, heights: f.sizes.rowHeights,
        })),
        images: async (): Promise<readonly ImageShape[]> => {
          const pages: number[] = Array.from({ length: opened.pageSizes.length / 2 }, (_: unknown, i: number): number => i);
          const frames: (readonly ImageFrame[])[] = await Promise.all(pages.map((p: number) => opened.imageFrames(p)));
          return frames.flatMap((on: readonly ImageFrame[], page: number) => on.map((f: ImageFrame): ImageShape => ({
            page, width: f.width, height: f.height, crop: f.crop, selected: f.selected, y: f.rect.y,
          })));
        },
        settled: async (): Promise<void> => { await opened.awareness(); },
        allText: async (): Promise<string> => {
          await opened.execute({ name: 'selectAll' });
          return opened.selectionText();
        },
        hold: (): void => { held ??= []; },
        release: (): void => {
          for (const update of held ?? []) channel.postMessage(update);
          held = null;
        },
      };
      show(opened);
    }, fail);
    return async (): Promise<void> => {
      off?.();
      channel.close();
      editor?.dispose();
    };
  };
}

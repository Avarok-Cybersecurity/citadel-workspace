/**
 * The "CDX" context record and the "CDF" table frames record (docs/edit-commands.md, Tables),
 * read to their ends; every count is checked against the bytes left before anything is sized.
 */
import type { EditorPosition, PtRect } from '../editor-commands';
import type { EditorContext, GridCell, ImageAtSelection, ImageCrop, RowHeightRule, TableAtSelection, TableFrame, TableSizes } from '../context-values';
import { RecordReader } from './decode-records';
import { RecordError } from './record-writer';

export function optional<T>(r: RecordReader, read: () => T): T | null {
  const tag: number = r.u8();
  if (tag === 0) return null;
  if (tag === 1) return read();
  throw new RecordError(`option tag ${tag}`);
}

export function flag(r: RecordReader): boolean {
  const b: number = r.u8();
  if (b > 1) throw new RecordError(`flag ${b}`);
  return b === 1;
}

function gridCell(r: RecordReader): GridCell {
  return { row: r.uv(), col: r.uv(), rowSpan: r.uv(), colSpan: r.uv() };
}

function rowHeight(r: RecordReader): RowHeightRule {
  const rule: number = r.u8();
  if (rule === 0) return { kind: 'auto' };
  if (rule === 1) return { kind: 'atLeast', height: r.zz() };
  if (rule === 2) return { kind: 'exact', height: r.zz() };
  throw new RecordError(`row height rule ${rule}`);
}

function sizes(r: RecordReader): TableSizes {
  const at: EditorPosition = r.position();
  const columnWidths: number[] = Array.from({ length: r.count(1, 'the column widths') }, (): number => r.zz());
  const rowHeights: RowHeightRule[] = Array.from({ length: r.count(1, 'the row heights') }, (): RowHeightRule => rowHeight(r));
  return { at, columnWidths, rowHeights };
}

export function rect(r: RecordReader): PtRect {
  return { x: r.zz(), y: r.zz(), width: r.zz(), height: r.zz() };
}

export function crop(r: RecordReader): ImageCrop | null {
  return optional(r, (): ImageCrop => ({ left: r.uv(), top: r.uv(), right: r.uv(), bottom: r.uv() }));
}

export function decodeContext(bytes: Uint8Array): EditorContext {
  const r: RecordReader = new RecordReader(bytes);
  r.magic('CDX', 2);
  const link: string | null = optional(r, (): string => r.str());
  const image: ImageAtSelection | null = optional(r, (): ImageAtSelection => ({
    from: r.position(), to: r.position(), contentId: r.str(), alt: optional(r, (): string => r.str()),
    width: r.zz(), height: r.zz(), crop: crop(r), selected: flag(r),
  }));
  const table: TableAtSelection | null = optional(r, (): TableAtSelection => ({
    cell: gridCell(r), rows: r.uv(), cols: r.uv(), canMerge: flag(r), sizes: sizes(r),
  }));
  r.end();
  return { link, image, table };
}

export function decodeFrames(bytes: Uint8Array): TableFrame[] {
  const r: RecordReader = new RecordReader(bytes);
  r.magic('CDF', 1);
  const frames: TableFrame[] = Array.from({ length: r.count(4, 'the table frames') }, (): TableFrame => {
    const s: TableSizes = sizes(r);
    const cells: TableFrame['cells'] = Array.from({ length: r.count(8, 'the frame cells') }, (): TableFrame['cells'][number] => ({ cell: gridCell(r), rect: rect(r) }));
    return { sizes: s, cells };
  });
  r.end();
  return frames;
}

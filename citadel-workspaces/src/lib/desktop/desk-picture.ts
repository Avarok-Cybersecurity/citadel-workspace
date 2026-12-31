/**
 * The picture a person puts behind a desktop: theirs, kept beside their desktop on this device and
 * sent nowhere. The file they choose is never kept: it is decoded here, by the browser, and drawn
 * into a new picture no larger than a screen, which is what is kept. So what comes back is pixels
 * and nothing else: no place it was taken, no markup, and never a format that can hold a script.
 */
import { documentCacheKey, localRecordGet, localRecordPut } from '@/lib/document-replica-cache';
import { MAX_PREVIEW_BYTES, pictureOf, type Picture } from '@/lib/received-files/image-preview';

export interface DeskPictures {
  /** null when this person has put none behind this desktop. */
  load(account: bigint, nodeId: string): Promise<Blob | null>;
  save(account: bigint, nodeId: string, picture: Blob): Promise<void>;
  /** `file` as a picture for a desktop; a reason, in words, when it is not one. */
  read(file: Blob): Promise<Blob | string>;
}

/** Larger than most screens and small enough to keep one per desktop. */
const LONGEST_EDGE: number = 2560;
const KEPT_TYPE: string = 'image/jpeg';
const QUALITY: number = 0.86;
const NOT_A_PICTURE: string = 'This file is not a picture this browser can show.';

/** How much smaller a picture is drawn, so its longer side fits. */
export const shrunk = (w: number, h: number): { readonly w: number; readonly h: number } => {
  const by: number = Math.min(1, LONGEST_EDGE / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * by)), h: Math.max(1, Math.round(h * by)) };
};

async function redrawn(file: Blob): Promise<Blob | string> {
  if (BigInt(file.size) > MAX_PREVIEW_BYTES) return `This picture is larger than ${MAX_PREVIEW_BYTES / (1024n * 1024n)} MB.`;
  // What it is comes from its first bytes, and how many pixels it has from its header: not from its name.
  const bytes: ArrayBuffer = await file.arrayBuffer();
  const picture: Picture | string = pictureOf(new Uint8Array(bytes));
  if (typeof picture === 'string') return NOT_A_PICTURE;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: picture.mime }));
  } catch {
    // The bytes start like a picture and are not one.
    return NOT_A_PICTURE;
  }
  const size: { readonly w: number; readonly h: number } = shrunk(bitmap.width, bitmap.height);
  const canvas: HTMLCanvasElement = document.createElement('canvas');
  [canvas.width, canvas.height] = [size.w, size.h];
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.w, size.h);
  bitmap.close();
  return new Promise<Blob | string>((done: (made: Blob | string) => void): void => canvas.toBlob((made: Blob | null): void => done(made ?? NOT_A_PICTURE), KEPT_TYPE, QUALITY));
}

/** Under the space's own records, so it goes with the space, and with the account when it signs out. */
const deskPictureKey = (account: bigint, nodeId: string): string => `${documentCacheKey(account, nodeId)}#desk-picture`;

/** Where a picture's bytes are kept. */
export interface PictureRecords { readonly get: (key: string) => Promise<unknown>; readonly put: (key: string, value: unknown) => Promise<void> }

/** Kept as bytes: a sealed record holds no Blob. */
export const deskPictures = (records: PictureRecords): DeskPictures => ({
  load: async (account: bigint, nodeId: string): Promise<Blob | null> => {
    const kept: unknown = await records.get(deskPictureKey(account, nodeId));
    return ArrayBuffer.isView(kept) ? new Blob([new Uint8Array(kept.buffer, kept.byteOffset, kept.byteLength).slice()], { type: KEPT_TYPE }) : null;
  },
  save: async (account: bigint, nodeId: string, picture: Blob): Promise<void> => records.put(deskPictureKey(account, nodeId), new Uint8Array(await picture.arrayBuffer())),
  read: redrawn,
});
export const deviceDeskPictures: DeskPictures = deskPictures({ get: localRecordGet, put: localRecordPut });

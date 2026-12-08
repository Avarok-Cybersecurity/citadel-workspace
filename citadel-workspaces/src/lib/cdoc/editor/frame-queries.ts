/**
 * The pointer's queries of the laid-out pages, each one request to the worker and its record
 * decoded: the table frames, the image frames, where a point lands the caret, and the bytes of
 * a picture the editor holds (for a dragged picture's preview).
 */
import type { ImageFrame, Landing, TableFrame } from './context-values';
import type { CdocClient } from '../worker/cdoc-client';
import { decodeFrames } from './wire/decode-context';
import { decodeImage, type HeldImage } from './wire/decode-v4-records';
import type { ImageLookup } from '../paint/image-resolve';
import { decodeImageFrames, decodeLanding } from './wire/decode-images';

export async function tableFramesOn(client: CdocClient, page: number): Promise<readonly TableFrame[]> {
  return decodeFrames((await client.request({ kind: 'tableFrames', page })).record);
}

export async function imageFramesOn(client: CdocClient, page: number): Promise<readonly ImageFrame[]> {
  return decodeImageFrames((await client.request({ kind: 'imageFrames', page })).record);
}

export async function landingOn(client: CdocClient, page: number, x: number, y: number): Promise<Landing> {
  return decodeLanding((await client.request({ kind: 'landing', page, x, y })).record);
}

/** The picture under `contentId` if the editor holds it; null while it is on its way or missing. */
export async function pictureOn(client: CdocClient, contentId: string): Promise<HeldImage | null> {
  const lookup: ImageLookup = (await client.request({ kind: 'image', contentId })).lookup;
  return lookup.kind === 'held' ? decodeImage(lookup.record) : null;
}

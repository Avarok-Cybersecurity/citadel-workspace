/**
 * The "CDM" image frames record and the "CDN" landing record (docs/edit-commands.md, Images:
 * Resizing, cropping and moving), read to their ends; the count is checked against the bytes
 * left before anything is sized.
 */
import type { ImageFrame, Landing } from '../context-values';
import { RecordReader } from './decode-records';
import { crop, flag, rect } from './decode-context';

export function decodeImageFrames(bytes: Uint8Array): ImageFrame[] {
  const r: RecordReader = new RecordReader(bytes);
  r.magic('CDM', 1);
  const frames: ImageFrame[] = Array.from({ length: r.count(12, 'the image frames') }, (): ImageFrame => ({
    from: r.position(), to: r.position(), rect: rect(r), contentId: r.str(),
    width: r.zz(), height: r.zz(), crop: crop(r), selected: flag(r),
  }));
  r.end();
  return frames;
}

export function decodeLanding(bytes: Uint8Array): Landing {
  const r: RecordReader = new RecordReader(bytes);
  r.magic('CDN', 1);
  const landing: Landing = { at: r.position(), page: r.uv(), caret: rect(r) };
  r.end();
  return landing;
}

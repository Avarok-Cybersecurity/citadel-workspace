/**
 * The image controls through the real engine: a picture's frame on its page, then its size,
 * crop and place changed by command, each read back from the frames the handles draw from, each
 * one undo step, and a cropped picture painted inside a clip at its whole size.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AddedImage, EditorPosition, ImageFrame, Landing } from '../../editor/controller';
import { memoryPictures, PNG_4X3 } from './doubles/memory-pictures';
import { close, openWith, paintSettled, storedAccess, type Opened } from './picture-rig';
import type { Call } from '../../paint/__tests__/recording-canvas';

const opened: Opened[] = [];
afterEach((): void => {
  for (const o of opened.splice(0)) close(o);
});

/** "ab", a 4×3 picture, then "cd" in a new paragraph; the picture selected. */
async function withPicture(): Promise<{ readonly o: Opened; readonly frame: ImageFrame }> {
  const o: Opened = await openWith(storedAccess(memoryPictures(), { kind: 'page', nodeId: 'n' }), { kind: 'blank' });
  opened.push(o);
  await o.editor.execute({ name: 'insertText', text: 'ab' });
  const added: AddedImage = await o.editor.addImage(PNG_4X3);
  await o.editor.execute({ name: 'insertImageFitted', contentId: added.contentId });
  await o.editor.execute({ name: 'splitParagraph' });
  await o.editor.execute({ name: 'insertText', text: 'cd' });
  const [frame] = await o.editor.imageFrames(0);
  await o.editor.execute({ name: 'setSelection', anchor: frame.from, head: frame.to });
  return { o, frame: (await o.editor.imageFrames(0))[0] };
}

const only = async (o: Opened): Promise<ImageFrame> => {
  const frames: readonly ImageFrame[] = await o.editor.imageFrames(0);
  expect(frames).toHaveLength(1);
  return frames[0];
};

describe('a picture in a document', () => {
  it('has a frame at its own size that says it is selected', async () => {
    const { o, frame } = await withPicture();
    expect(frame).toMatchObject({ width: 300, height: 225, crop: null, selected: true });
    expect(frame.rect).toMatchObject({ width: 300, height: 225 });
    expect((await o.editor.context()).image).toMatchObject({ selected: true, crop: null });
  });

  it('takes a new size as one undo step', async () => {
    const { o } = await withPicture();
    await o.editor.execute({ name: 'setImageSize', width: 1200, height: 900 });
    expect(await only(o)).toMatchObject({ width: 1200, height: 900, selected: true });
    await o.editor.execute({ name: 'undo' });
    expect(await only(o)).toMatchObject({ width: 300, height: 225 });
  });

  it('is cropped at its scale and painted whole inside a clip', async () => {
    const { o } = await withPicture();
    await o.editor.execute({ name: 'setImageSize', width: 1200, height: 900 });
    await o.editor.execute({ name: 'setImageCrop', crop: { left: 25_000, top: 0, right: 0, bottom: 50_000 } });
    expect(await only(o)).toMatchObject({ width: 900, height: 450, crop: { left: 25_000, bottom: 50_000 } });
    const calls: Call[] = await paintSettled(o);
    // The picture's drawImage takes a box (5 arguments); the glyph atlas's blits take 9.
    const drawn: number = calls.findIndex((c: Call): boolean => c.name === 'drawImage' && c.args.length === 5);
    expect(calls.slice(drawn - 4, drawn + 2).map((c: Call): string => c.name)).toEqual(['save', 'beginPath', 'rect', 'clip', 'drawImage', 'restore']);
    const [, , , w, h] = calls[drawn].args as number[];
    expect(w / h).toBeCloseTo(4 / 3, 1);
    await o.editor.execute({ name: 'setImageCrop', crop: null });
    expect(await only(o)).toMatchObject({ width: 1200, height: 900, crop: null });
  });

  it('moves to where a point lands, as one undo step', async () => {
    const { o, frame } = await withPicture();
    const end: Landing = await o.editor.landing(0, o.editor.pageSizes[0] - 100, frame.rect.y + frame.rect.height + 1500);
    await o.editor.execute({ name: 'moveImage', from: frame.from, to: end.at });
    const moved: ImageFrame = await only(o);
    expect(moved.selected).toBe(true);
    expect(moved.rect.y).toBeGreaterThan(frame.rect.y);
    await o.editor.execute({ name: 'undo' });
    expect((await only(o)).rect).toEqual(frame.rect);
    const self: EditorPosition = frame.to;
    await expect(o.editor.execute({ name: 'moveImage', from: frame.to, to: self })).rejects.toThrow();
  });
});

/**
 * Files waiting in the composer: added by a drop or the picker, taken out by their x, and sent
 * with the message. The list is plain data with plain functions over it; the send itself is
 * passed in, so the rules (order, a failure stays, a second Send does not resend) need no mocks.
 */
import { describe, it, expect } from 'vitest';
import { NO_STAGED_FILES, sendStaged, stage, unstage, type StagedFiles } from '../staged-files';

const A: File = new File(['a'], 'a.pdf');
const B: File = new File(['b'], 'b.txt');
const C: File = new File(['c'], 'c.zip');

describe('staged files', () => {
  it('stages every file of every drop, in order, each with its own id', () => {
    const staged: StagedFiles = stage(stage(NO_STAGED_FILES, [A, B]), [C]);
    expect(staged.files.map((s) => s.file)).toEqual([A, B, C]);
    expect(new Set(staged.files.map((s) => s.id)).size).toBe(3);
  });

  it('the same file dropped twice is two items: each x clears one', () => {
    const twice: StagedFiles = stage(stage(NO_STAGED_FILES, [A]), [A]);
    expect(twice.files).toHaveLength(2);
    expect(unstage(twice, twice.files[0].id).files.map((s) => s.id)).toEqual([twice.files[1].id]);
  });

  it('unstaging takes out only that item, and an id it does not hold changes nothing', () => {
    const staged: StagedFiles = stage(NO_STAGED_FILES, [A, B, C]);
    expect(unstage(staged, staged.files[1].id).files.map((s) => s.file)).toEqual([A, C]);
    expect(unstage(staged, 999).files).toEqual(staged.files);
  });

  it('an id is never reused after its item goes, so a stale x cannot clear a newer item', () => {
    const one: StagedFiles = stage(NO_STAGED_FILES, [A]);
    const cleared: StagedFiles = unstage(one, one.files[0].id);
    const again: StagedFiles = stage(cleared, [B]);
    expect(again.files[0].id).not.toBe(one.files[0].id);
  });
});

describe('sending what is staged', () => {
  it('sends each file once, in order, and reports which were sent', async () => {
    const order: string[] = [];
    const staged: StagedFiles = stage(NO_STAGED_FILES, [A, B]);
    const sent: readonly number[] = await sendStaged(staged.files, async (f: File): Promise<void> => { order.push(f.name); });
    expect(order).toEqual(['a.pdf', 'b.txt']);
    expect(sent).toEqual(staged.files.map((s) => s.id));
  });

  it('a file that fails is not reported sent, so it stays to retry; the rest still go', async () => {
    const staged: StagedFiles = stage(NO_STAGED_FILES, [A, B, C]);
    const sent: readonly number[] = await sendStaged(staged.files, async (f: File): Promise<void> => {
      if (f === B) throw new Error('refused');
    });
    expect(sent).toEqual([staged.files[0].id, staged.files[2].id]);
  });
});

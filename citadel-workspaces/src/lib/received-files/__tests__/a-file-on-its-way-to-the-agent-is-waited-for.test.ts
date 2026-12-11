/** A file opened while it moves to the installed agent opens when it gets there. */
import { describe, expect, it } from 'vitest';
import { never, readThroughAMove } from '../files-on-the-move';

const STILL: Error = new Error('This file is still in the browser it was received in.');

function agent(arrivesAfter: number): { read: () => Promise<string>; asked: () => number } {
  let asked: number = 0;
  return { read: async (): Promise<string> => { asked += 1; if (asked <= arrivesAfter) throw STILL; return 'the file'; }, asked: (): number => asked };
}
const noWait = async (): Promise<void> => undefined;

describe('a file on its way to the agent', () => {
  it('is asked for again until it is there', async () => {
    expect(await readThroughAMove(agent(3).read, never, () => true, noWait)).toBe('the file');
  });

  it('is asked for once more after the move ends, and then refused in the agent’s words', async () => {
    let left: number = 2;
    const { read, asked } = agent(Infinity);
    await expect(readThroughAMove(read, never, () => (left -= 1) >= 0, noWait)).rejects.toBe(STILL);
    expect(asked()).toBe(3);
  });

  it('is asked for again when the answer itself says it is elsewhere', async () => {
    const answers: string[] = ['elsewhere', 'elsewhere', 'opened', 'asked too often'];
    const read = async (): Promise<string> => answers.shift() ?? '';
    expect(await readThroughAMove(read, (a: string): boolean => a === 'elsewhere', () => true, noWait)).toBe('opened');
  });

  it('is not waited for when nothing moves', async () => {
    const { read, asked } = agent(1);
    await expect(readThroughAMove(read, never, () => false, noWait)).rejects.toBe(STILL);
    expect(asked()).toBe(1);
  });

  it('is not waited for without end', async () => {
    let waited: number = 0;
    await expect(readThroughAMove(agent(Infinity).read, never, () => true, async (ms: number) => { waited += ms; })).rejects.toBe(STILL);
    expect(waited).toBe(20_000);
  });
});

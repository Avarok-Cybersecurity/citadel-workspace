/** A new file in a folder that may not be there yet. The storage is a port held here; the rule is the code's own. */
import { expect, it, vi } from 'vitest';
import type { RevfsNode } from '@/types/revfs-types';
import { namesIn, newServerFile, type FileMaker } from '../new-server-file';

const dir = (path: string, children: RevfsNode[] = []): RevfsNode => ({ name: path.split('/').pop() ?? '', path, type: 'directory', children } as unknown as RevfsNode);
const file = (path: string): RevfsNode => ({ name: path.split('/').pop() ?? '', path, type: 'file' } as unknown as RevfsNode);
const storage = (root: RevfsNode): FileMaker => ({ getServerTree: async () => root, serverMkdir: vi.fn(async () => undefined), uploadFileToServer: vi.fn(async () => undefined) } as unknown as FileMaker);

it('makes the folders on the way, then the file', async () => {
  const s: FileMaker = storage(dir('/', [dir('/Desktop')]));
  expect(await newServerFile(s, 7n, '/Desktop/Room/Documents', 'a.txt', new Uint8Array([1]))).toBe('/Desktop/Room/Documents/a.txt');
  expect(vi.mocked(s.serverMkdir).mock.calls.map((c) => c[1])).toEqual(['/Desktop/Room', '/Desktop/Room/Documents']);
});
it('refuses a name that is there, and says so', async () => {
  const s: FileMaker = storage(dir('/', [dir('/D', [file('/D/a.txt')])]));
  await expect(newServerFile(s, 7n, '/D', 'a.txt', new Uint8Array())).rejects.toThrow('already there');
  expect(s.uploadFileToServer).not.toHaveBeenCalled();
  expect([...await namesIn(s, 7n, '/D')]).toEqual(['a.txt']);
});

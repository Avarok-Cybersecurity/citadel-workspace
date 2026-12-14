/**
 * The recent files under Files: one row per file, and each row knows whose file it is.
 *
 * Live, "Untitled (11).png" was listed twice. A file in a peer's shared storage that the peer uploaded
 * is opened by asking them to send it (request-share.ts): that lands as a completed incoming transfer
 * AND as a RE-VFS download record, both naming the same peer and the same saved path. Each source had
 * its own id, so both rows stayed. A file is now keyed by (target user, path).
 */
import { describe, it, expect } from 'vitest';
import type { FileTransfer } from '@/lib/file-transfer';
import type { RevfsDownloadRecord } from '@/lib/revfs/download-history';
import { newestFirst, revfsDownloadDetails, transferDetails, withKnownNames, type FileDetails, type KnownPeer } from '../file-details';

const SAVED: string = '/data/transfers/2/Untitled (11).png';
const transfer = (over: Partial<FileTransfer>): FileTransfer => ({
  id: 't1', fileName: 'Untitled (11).png', fileSize: 10, fileType: 'image/png', state: 'complete', progress: 100,
  sender_cid: '2', recipient_cid: '7', downloadPath: SAVED, createdAt: 1, updatedAt: 5, isIncoming: true, ...over,
});
const pull = (over: Partial<RevfsDownloadRecord>): RevfsDownloadRecord => ({
  id: 'revfs:f1', fileName: 'Untitled (11).png', fileSize: 10, fileType: 'image/png', savedTo: SAVED,
  sourceCid: 2n, sourceLabel: 'Dana E', downloadedAt: 6, ...over,
});
const noPeers = (): undefined => undefined;
const names = (rows: FileDetails[]): string[] => rows.map((r: FileDetails): string => r.name);

describe('a recent file is one row per target and path', () => {
  it('a shared file that was asked for and sent shows once, the newer of the two', () => {
    const rows: FileDetails[] = newestFirst([transferDetails(transfer({}), noPeers), revfsDownloadDetails(pull({}), 7n)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('revfs:f1');
  });

  it('the same name in two people\'s storage is two rows (control for the merge above)', () => {
    const other: RevfsDownloadRecord = pull({ id: 'revfs:f2', sourceCid: 3n, sourceLabel: 'Sam O', savedTo: '/data/transfers/3/Untitled (11).png' });
    expect(names(newestFirst([revfsDownloadDetails(pull({}), 7n), revfsDownloadDetails(other, 7n)]))).toEqual(['Untitled (11).png', 'Untitled (11).png']);
  });

  it('the same peer and the same path from the server and from a peer are two rows: the target differs', () => {
    const fromServer: RevfsDownloadRecord = pull({ id: 'revfs:f3', sourceCid: null, sourceLabel: 'Server' });
    expect(newestFirst([revfsDownloadDetails(pull({}), 7n), revfsDownloadDetails(fromServer, 7n)])).toHaveLength(2);
  });

  it('two files nothing says where they were saved are never merged', () => {
    const a: RevfsDownloadRecord = pull({ id: 'revfs:a', savedTo: '' });
    const b: RevfsDownloadRecord = pull({ id: 'revfs:b', savedTo: '' });
    expect(newestFirst([revfsDownloadDetails(a, 7n), revfsDownloadDetails(b, 7n)])).toHaveLength(2);
  });

  it('says whose file it is: the sender of a transfer, the peer of a pull, you for the server', () => {
    expect(transferDetails(transfer({}), noPeers).details.target).toEqual({ kind: 'peer', cid: 2n, name: expect.any(String), username: undefined });
    expect(revfsDownloadDetails(pull({}), 7n).details.target).toEqual({ kind: 'peer', cid: 2n, name: 'Dana E', username: undefined });
    expect(revfsDownloadDetails(pull({ sourceCid: null, sourceLabel: 'Server' }), 7n).details.target).toEqual({ kind: 'self' });
  });

  it('a peer the roster knows is named as the roster names them, with their username for the picture', () => {
    const dana: KnownPeer = { username: 'dana', displayName: 'Dana Ellis' };
    const rows: FileDetails[] = withKnownNames([revfsDownloadDetails(pull({}), 7n).details], (cid: bigint) => (cid === 2n ? dana : undefined));
    expect(rows[0].target).toEqual({ kind: 'peer', cid: 2n, name: 'Dana Ellis', username: 'dana' });
  });
});

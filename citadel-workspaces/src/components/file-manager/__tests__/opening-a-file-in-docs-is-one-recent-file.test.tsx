/**
 * A file the file manager opens in Citadel Docs is reported once, by Docs, when it has opened it:
 * a StrictMode double render, a re-render and a remount on the same open (what a reconnect does)
 * add nothing; a new open of the same file counts again; a file Docs refuses, or whose bytes could
 * not be read, is not reported.
 *
 * The real Docs file view, the real grants and the real hook. Doubles, and why: the agent's side of
 * the file reader (bytes in memory, as a-docs-file-opens-in-citadel-docs.test.tsx serves them); the
 * record sink, an array where the page's IndexedDB store is; and Docs' engine, a runtime that never
 * loads. The report is the view's, made once the bytes are read, so the engine is not needed, and
 * this file stays outside Docs' boundary (scripts/check-docs-boundary.mjs).
 */
import { StrictMode, type ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { recordingDocumentFiles } from '@/test-utils/recording-document-files';
import { RevfsFileState, type RevfsNode } from '@/types/revfs-types';
import type { PulledChunk } from '@/types/revfs-intents';
import type { StorageRef } from '@/lib/file-manager-location';
import { openGrants, type OpenGrants, type OpenReport } from '@/lib/recent-files/app-open-reports';
import type { OpenedFile } from '@/lib/recent-files/recent-files-store';
import { DocsFileScreen, type DocsFileScreenProps } from '../DocsFileScreen';
import { agentFileReader, type WorkspaceFileReader } from '../docs-file-open';
import { useOpenReport } from '../use-open-report';

const ME: bigint = 7n;
/** Any bytes: the engine that would read them never loads here. */
const BYTES: Uint8Array = new Uint8Array([80, 75, 3, 4]);
const NEVER_LOADS: DocsFileScreenProps['loadCdocRuntime'] = (): ReturnType<DocsFileScreenProps['loadCdocRuntime']> => new Promise((): void => undefined);
const DANA: StorageRef = { kind: 'peer', cid: 4n };
const file = (name: string): RevfsNode => ({ name, path: `/Reports/${name}`, type: 'file', fileState: RevfsFileState.Remote, createdAt: 0, updatedAt: 0 });

function reading(bytes: Uint8Array): WorkspaceFileReader {
  return agentFileReader({
    pull: async (): Promise<void> => undefined,
    readChunk: async (_node: RevfsNode, offset: bigint, maxLen: number): Promise<PulledChunk> =>
      ({ totalSize: BigInt(bytes.length), offset, data: bytes.slice(Number(offset), Number(offset) + maxLen) }),
  });
}

let recorded: OpenedFile[];
let grants: OpenGrants;

function Opened({ node, openId, reader }: { node: RevfsNode; openId: string; reader: WorkspaceFileReader }): JSX.Element {
  const opened: OpenReport | null = useOpenReport(grants, 'docs', { account: ME, storage: DANA, path: node.path, name: node.name, peerName: 'Dana E', openId });
  return (
    <DocsFileScreen
      node={node} folderName="Reports" onBack={() => undefined} onDownload={() => undefined} reader={reader}
      // Any fixed instant: nothing is downloaded here.
      files={recordingDocumentFiles('2026-12-14T00:00:00Z')}
      loadCdocRuntime={NEVER_LOADS}
      opened={opened}
    />
  );
}

const strict = (children: ReactNode): JSX.Element => <StrictMode>{children}</StrictMode>;

/** Docs has the bytes: it no longer says it is reading them. */
async function bytesRead(): Promise<void> {
  await waitFor((): void => { expect(screen.queryByText(/^Reading /)).toBeNull(); });
}

beforeEach(() => {
  recorded = [];
  let n: number = 0;
  grants = openGrants({ record: (_account: bigint, opened: OpenedFile): void => { recorded.push(opened); }, newId: (): string => `g${(n += 1)}` });
});

describe('opening a file in Docs from the file manager', () => {
  it('is reported once, with where it is, after Docs opened it, through StrictMode and re-renders', async () => {
    const reader: WorkspaceFileReader = reading(BYTES);
    const { rerender } = render(strict(<Opened node={file('textutil.docx')} openId="entry-1" reader={reader} />));
    await bytesRead();
    rerender(strict(<Opened node={file('textutil.docx')} openId="entry-1" reader={reader} />));
    expect(recorded).toEqual([{ target: { kind: 'peer', cid: 4n }, path: '/Reports/textutil.docx', name: 'textutil.docx', peerName: 'Dana E', app: 'docs' }]);
  });

  it('adds nothing when the same open is mounted again, as after a reconnect', async () => {
    const reader: WorkspaceFileReader = reading(BYTES);
    const first: RenderResult = render(<Opened node={file('textutil.docx')} openId="entry-1" reader={reader} />);
    await bytesRead();
    first.unmount();
    render(<Opened node={file('textutil.docx')} openId="entry-1" reader={reader} />);
    await bytesRead();
    expect(recorded).toHaveLength(1);
  });

  it('counts a new open of the same file', async () => {
    const reader: WorkspaceFileReader = reading(BYTES);
    const first: RenderResult = render(<Opened node={file('textutil.docx')} openId="entry-1" reader={reader} />);
    await bytesRead();
    first.unmount();
    render(<Opened node={file('textutil.docx')} openId="entry-2" reader={reader} />);
    await bytesRead();
    expect(recorded).toHaveLength(2);
  });

  it('reports nothing for a file whose bytes could not be read (gone, or its storage unreachable)', async () => {
    const gone: WorkspaceFileReader = { read: (): Promise<Uint8Array> => Promise.reject(new Error('no such file')) };
    render(strict(<Opened node={file('textutil.docx')} openId="entry-1" reader={gone} />));
    expect(await screen.findByTestId('docs-file-unreadable')).toBeInTheDocument();
    expect(recorded).toEqual([]);
  });

  it('reports nothing for a file Docs refuses', () => {
    render(<Opened node={file('budget.docm')} openId="entry-1" reader={reading(BYTES)} />);
    expect(screen.getByTestId('docs-file-refused')).toBeInTheDocument();
    expect(recorded).toEqual([]);
  });
});

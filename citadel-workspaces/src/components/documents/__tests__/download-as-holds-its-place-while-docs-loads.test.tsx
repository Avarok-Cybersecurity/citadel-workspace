/**
 * "Download as…" holds its place in the host's title bar from the first render: the save controls
 * sit beside it, so a button that arrived only once the runtime's code had loaded moved them by its
 * width (44px) on a slow machine, after the person might already have reached for them. The real
 * runtime (InProcessCdocClient over the production host and wasm), delivered when the test says.
 */
import { describe, expect, it } from 'vitest';
import { act, render, within, type RenderResult } from '@testing-library/react';
import type { EditorSession } from '@/lib/cdoc/editor/editor-session';
import type { EditorOrigin } from '@/lib/cdoc/editor/controller';
import { inProcessRuntime, type TestRuntime } from '@/lib/cdoc/__tests__/wasm-rig';
import type { CdocRuntime } from '@/lib/cdoc/runtime';
import DocsCanvas from '../DocsCanvas';
import type { DocumentEditing, ReplicaKeeper } from '../use-docs-document';
import { recordingDocumentFiles, type RecordingDocumentFiles } from '@/test-utils/recording-document-files';
import { memoryPicturePlan, memoryPictures } from '@/lib/cdoc/pictures/__tests__/doubles/memory-pictures';
import { fixture } from '@/lib/cdoc/__tests__/files-rig';

// Any fixed instant: this test downloads nothing.
const FILES: RecordingDocumentFiles = recordingDocumentFiles('2026-10-18T00:00:00Z');

describe('"Download as…" while Docs loads', () => {
  it('stands in the title bar from the first render, through the runtime loading and the document opening', async () => {
    const slot: HTMLDivElement = document.createElement('div');
    document.body.appendChild(slot);
    const runtime: TestRuntime = inProcessRuntime('main-thread');
    runtime.engineLoad.set({ kind: 'waiting' });
    let deliver: ((r: CdocRuntime) => void) | null = null;
    const loadRuntime = (): Promise<CdocRuntime> => new Promise<CdocRuntime>((resolve: (r: CdocRuntime) => void): void => { deliver = resolve; });
    // The keeper never shows a replica: what is tested is the place held before there is one.
    const keeper: ReplicaKeeper = (_open: (from: EditorOrigin) => Promise<EditorSession>): (() => Promise<void>) => (): Promise<void> => Promise.resolve();
    const editing: DocumentEditing = { kind: 'replica', keep: keeper, save: null, pictures: memoryPicturePlan(memoryPictures(), { kind: 'page', nodeId: 'test-node' }) };
    const view: RenderResult = render(<DocsCanvas documentSource={{ kind: 'blank' }} loadRuntime={loadRuntime} editing={editing} statusBar={null} actionBar={slot} edit={{ enabled: true, reason: null }} commentAuthor="Ada" title="Untitled" files={FILES} original={null} />);

    expect(within(slot).getByTestId('docs-download-as-pending')).toBeInTheDocument();

    await act(async (): Promise<void> => { deliver?.(runtime); });
    expect(within(slot).getByTestId('docs-download-as-pending')).toBeInTheDocument();
    view.unmount();
    slot.remove();
  });

  it('says nothing of opening a file while the loading pane speaks for it, and still holds the place', () => {
    const slot: HTMLDivElement = document.createElement('div');
    document.body.appendChild(slot);
    // The runtime never arrives: the document stays `loading`.
    const loadRuntime = (): Promise<CdocRuntime> => new Promise<CdocRuntime>((): void => undefined);
    const editing: DocumentEditing = { kind: 'readOnly', reason: 'Read only here.' };
    const view: RenderResult = render(<DocsCanvas documentSource={{ kind: 'file', format: 'docx', bytes: fixture('textutil.docx') }} loadRuntime={loadRuntime} editing={editing} statusBar={null} actionBar={slot} edit={{ enabled: false, reason: 'Read only here.' }} commentAuthor="Ada" title="Report" files={FILES} original={null} />);

    expect(view.getByTestId('app-loading-pane')).toBeInTheDocument();
    expect(view.queryByText(/Opening Report/)).toBeNull();
    expect(within(slot).getByTestId('docs-download-as-pending')).toBeInTheDocument();
    view.unmount();
    slot.remove();
  });
});

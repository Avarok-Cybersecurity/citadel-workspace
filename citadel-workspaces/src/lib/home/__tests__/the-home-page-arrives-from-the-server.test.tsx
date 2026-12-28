/**
 * The server's own answers reach the home's store and never the sidebar's tree. Real wire handlers,
 * event emitter and store; the one double is the read, at the workspace service.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';
import type { WorkspaceEventState } from '@/components/WorkspaceEventHandler';
import { useNodeEventSetup } from '@/components/hooks/useNodeEventSetup';
import { handleGeneratedVariants } from '@/lib/workspace-response-handler/generated-variant-handlers';
import { handleNodeVariants } from '@/lib/workspace-response-handler/node-handlers';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import WorkspaceService from '@/lib/workspace-service';
import { storedHome } from '../stored-home-device';

const FROM: { cid: number; request_id: string } = { cid: 0, request_id: 'r' };
let cid: bigint = 500n;
let read: MockInstance<typeof WorkspaceService.getNode>;

function capabilities(more: Record<string, unknown>): void {
  handleGeneratedVariants({ ServerCapabilities: {
    allow_server_file_transfer: false, allow_server_revfs_storage: false, max_file_transfer_size_mb: 1n, revfs_storage_quota_mb: 1n, ...more,
  } } as WorkspaceProtocolResponse, FROM);
}
const node = (id: string): WorkspaceProtocolResponse => ({ Node: { id, name: id, mdx_content: 'words', mdx_content_hash: 'h' } }) as unknown as WorkspaceProtocolResponse;

beforeEach(() => {
  read = vi.spyOn(WorkspaceService, 'getNode').mockResolvedValue(undefined);
  cid += 1n;
  storedHome.begin(cid);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the home page as the server sends it', () => {
  it('is asked for only from a server that says it stores one', () => {
    capabilities({});
    expect(storedHome.get().kind).toBe('unsupported');
    expect(read).not.toHaveBeenCalled();
    cid += 1n;
    storedHome.begin(cid);
    capabilities({ stores_home_page: true });
    expect(read).toHaveBeenCalledExactlyOnceWith(WORKSPACE_ROOT_ID);
  });

  it('is kept as the home, and is no row of the tree', () => {
    let state: Partial<WorkspaceEventState> = { nodes: {} };
    const setState = (update: (now: Partial<WorkspaceEventState>) => Partial<WorkspaceEventState>): void => { state = update(state); };
    renderHook(() => useNodeEventSetup({ setState: setState as never }));
    capabilities({ stores_home_page: true });
    act((): void => { handleNodeVariants(node(WORKSPACE_ROOT_ID), FROM); handleNodeVariants(node('office-1'), FROM); });
    expect(Object.keys(state.nodes ?? {})).toEqual(['office-1']);
    expect(storedHome.get()).toMatchObject({ kind: 'read', node: { id: WORKSPACE_ROOT_ID, mdx_content: 'words' } });
  });
});

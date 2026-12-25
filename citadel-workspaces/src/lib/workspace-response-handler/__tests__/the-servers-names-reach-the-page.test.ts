/**
 * `Workspace.accepted_domains`, the names the server answers to with its canonical one first,
 * reaches the page with the workspace: a wake notice names its server by that canonical name,
 * so the notification designer keeps its rules under it. Real handler and event bus.
 */
import { describe, it, expect } from 'vitest';
import type { WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';
import { handleGeneratedVariants } from '../generated-variant-handlers';
import { eventEmitter } from '@/lib/event-emitter';
import type { WorkspacePayload } from '@/lib/workspace-events';

function loaded(acceptedDomains: string[]): WorkspacePayload['workspace'] | null {
  let heard: WorkspacePayload['workspace'] | null = null;
  const off: () => void = eventEmitter.on('workspace:loaded', (p: WorkspacePayload): void => { heard = p.workspace; });
  handleGeneratedVariants({
    Workspace: { id: 'w-names', name: 'Acme', description: '', owner_id: '', members: [], offices: [], metadata: new Uint8Array(), accepted_domains: acceptedDomains },
  } as WorkspaceProtocolResponse, { request_id: 'r' } as never);
  off();
  return heard;
}

describe('the server\'s names', () => {
  it('arrive with the workspace, canonical first', () => {
    expect(loaded(['acme.example', 'old.example'])?.acceptedDomains).toEqual(['acme.example', 'old.example']);
  });

  it('arrive as none from a server with no identity', () => {
    expect(loaded([])?.acceptedDomains).toEqual([]);
  });
});

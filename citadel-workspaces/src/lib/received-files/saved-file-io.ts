/**
 * The browser's I/O for a saved file's dialog: the agent's ReceivedFileAction, its chunk reads and
 * the share sheet or download for a phone, and whether this device is one the agent runs on.
 */
import { useMemo } from 'react';
import { websocketService } from '@/lib/websocket-service';
import { browserDocumentFiles, type SavedFile } from '@/lib/document-files';
import { backendReadPulledChunk } from '@/lib/revfs/revfs-io-read-chunk';
import { agentPlatformCandidates } from '@/lib/agent-download';
import type { PulledChunk, RevfsIntentResult } from '@/types/revfs-intents';
import { askAgentFileAction, type AgentFileAction } from './agent-file-action-io';
import type { AgentFileKey } from './agent-file-action';
import type { HandoffIO } from './browser-handoff';

export interface SavedFileIO {
  readonly action: AgentFileAction;
  readonly handoff: HandoffIO;
  /** A computer runs the agent; a phone or tablet does not (agent-download.ts). */
  readonly agentHere: boolean;
}

async function readChunk(key: AgentFileKey, offset: bigint, maxLen: number): Promise<PulledChunk> {
  const result: RevfsIntentResult = await backendReadPulledChunk(
    { sendInternalServiceRequest: (request: unknown): Promise<void> => websocketService.sendMessage(request as Record<string, unknown>) },
    { cid: key.cid, peerCid: key.peerCid, virtualDir: key.savedPath, offset, maxLen },
  );
  if (result.type !== 'backend-read-pulled-chunk') throw new Error(`the agent gave a ${result.type} answer`);
  if (result.answer.kind === 'failed') throw new Error(result.answer.message);
  return result.answer.chunk;
}

const asFile = (file: SavedFile): File => new File([new Uint8Array(file.bytes)], file.name, { type: file.mime });

export function browserSavedFileIO(): SavedFileIO {
  return {
    action: askAgentFileAction,
    handoff: {
      readChunk,
      canShare: (file: SavedFile): boolean => typeof navigator.canShare === 'function' && navigator.canShare({ files: [asFile(file)] }),
      share: (file: SavedFile): Promise<void> => navigator.share({ files: [asFile(file)], title: file.name }),
      save: (file: SavedFile): void => browserDocumentFiles.save(file),
    },
    agentHere: agentPlatformCandidates(navigator).length > 0,
  };
}

/** One per mounted dialog host: the device does not change under it. */
export function useBrowserSavedFileIO(): SavedFileIO {
  return useMemo(browserSavedFileIO, []);
}

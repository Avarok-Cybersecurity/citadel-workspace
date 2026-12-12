/**
 * The browser's I/O for a saved file's dialog: the agent's ReceivedFileAction, its chunk reads and
 * the share sheet or download where there is no app to open it with, and which of the two applies.
 */
import { useMemo } from 'react';
import { websocketService } from '@/lib/websocket-service';
import { browserDocumentFiles, type SavedFile } from '@/lib/document-files';
import { backendReadPulledChunk } from '@/lib/revfs/revfs-io-read-chunk';
import type { PulledChunk, RevfsIntentResult } from '@/types/revfs-intents';
import { askAgentFileAction, type AgentFileAction } from './agent-file-action-io';
import type { ReceivedFileActionKind } from 'citadel-internal-service-wasm-client';
import type { AgentFileAnswer, AgentFileKey } from './agent-file-action';
import { never, whileFilesMove } from './files-on-the-move';
import { browserLargeFileIO } from './browser-save-target';
import type { HandoffIO } from './browser-handoff';
import { useFileAccess, type FileAccess } from './file-access';

export interface SavedFileIO {
  readonly action: AgentFileAction;
  readonly handoff: HandoffIO;
  readonly access: FileAccess;
}

async function readChunk(key: AgentFileKey, offset: bigint, maxLen: number): Promise<PulledChunk> {
  const result: RevfsIntentResult = await backendReadPulledChunk(
    { sendInternalServiceRequest: (request: unknown): Promise<void> => websocketService.sendMessage(request as Record<string, unknown>) },
    { cid: key.cid, peerCid: key.peerCid, virtualDir: key.savedPath, offset, maxLen, transfer: key.transfer },
  );
  if (result.type !== 'backend-read-pulled-chunk') throw new Error(`the agent gave a ${result.type} answer`);
  if (result.answer.kind === 'failed') throw new Error(result.answer.message);
  return result.answer.chunk;
}

const asFile = (file: SavedFile): File => new File([new Uint8Array(file.bytes)], file.name, { type: file.mime });

export function browserSavedFileIO(access: FileAccess): SavedFileIO {
  return {
    action: (key: AgentFileKey, what: ReceivedFileActionKind): Promise<AgentFileAnswer> => whileFilesMove(
      (): Promise<AgentFileAnswer> => askAgentFileAction(key, what),
      (answer: AgentFileAnswer): boolean => answer.kind === 'refused' && answer.refusal === 'HeldElsewhere',
    ),
    handoff: {
      readChunk: (key: AgentFileKey, offset: bigint, maxLen: number): Promise<PulledChunk> =>
        whileFilesMove((): Promise<PulledChunk> => readChunk(key, offset, maxLen), never),
      canShare: (file: SavedFile): boolean => typeof navigator.canShare === 'function' && navigator.canShare({ files: [asFile(file)] }),
      share: (file: SavedFile): Promise<void> => navigator.share({ files: [asFile(file)], title: file.name }),
      save: (file: SavedFile): void => browserDocumentFiles.save(file),
      large: browserLargeFileIO(window),
    },
    access,
  };
}

/** One per mounted dialog host, until the agent it asks changes. */
export function useBrowserSavedFileIO(): SavedFileIO {
  const access: FileAccess = useFileAccess();
  return useMemo((): SavedFileIO => browserSavedFileIO(access), [access]);
}

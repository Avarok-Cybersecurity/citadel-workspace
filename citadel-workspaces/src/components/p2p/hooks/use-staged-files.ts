import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { NO_STAGED_FILES, sendStaged, stage, unstage, unstageSent, type StagedFile, type StagedFiles } from '@/lib/chat/staged-files';
import { chooseAgainAnswered, chooseAgainIn, fileChosenIn } from '@/lib/chat/chosen-files';
import { scopedDraftKey } from '@/lib/chat/draft-store';

export interface StagedFilesView {
  files: readonly StagedFile[];
  add: (files: readonly File[]) => void;
  remove: (id: number) => void;
  /** Sends what is staged through `send`; each file that went leaves the composer, one that failed stays. */
  sendAll: () => Promise<void>;
  /** A reload dropped the file chosen here. */
  chooseAgain: boolean;
  dismissChooseAgain: () => void;
}

/** The composer's waiting files (lib/chat/staged-files), held for the pane, sent through the one send entry. */
export function useStagedFiles(conversationKey: string, send: (file: File) => Promise<void>): StagedFilesView {
  const [staged, setStaged] = useState<StagedFiles>(NO_STAGED_FILES);
  const current: MutableRefObject<StagedFiles> = useRef<StagedFiles>(staged);
  current.current = staged;
  const waiting: boolean = staged.files.length > 0;
  useEffect((): (() => void) | undefined => (waiting ? fileChosenIn(scopedDraftKey(conversationKey)) : undefined), [waiting, conversationKey]);
  const dropped: ReadonlySet<string> = useSyncExternalStore(chooseAgainIn.subscribe, chooseAgainIn.get);
  // A second Send while the first is still sending must not send the same files again.
  const sending: MutableRefObject<boolean> = useRef<boolean>(false);

  const add: (files: readonly File[]) => void = useCallback((files: readonly File[]): void => {
    if (files.length > 0) setStaged((prev: StagedFiles): StagedFiles => stage(prev, files));
  }, []);
  const remove: (id: number) => void = useCallback((id: number): void => setStaged((prev: StagedFiles): StagedFiles => unstage(prev, id)), []);
  const sendAll: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (sending.current || current.current.files.length === 0) return;
    sending.current = true;
    try {
      const sent: readonly number[] = await sendStaged(current.current.files, send);
      setStaged((prev: StagedFiles): StagedFiles => unstageSent(prev, sent));
    } finally {
      sending.current = false;
    }
  }, [send]);

  const dismissChooseAgain: () => void = useCallback((): void => chooseAgainAnswered(scopedDraftKey(conversationKey)), [conversationKey]);

  return { files: staged.files, add, remove, sendAll, chooseAgain: dropped.has(scopedDraftKey(conversationKey)), dismissChooseAgain };
}

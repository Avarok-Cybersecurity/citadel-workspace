/**
 * The Open / Reveal in folder actions of a saved file's dialog. On a computer the agent is first
 * asked (Inspect) whether the file may be opened with the computer's app: a program or script
 * may not, and the dialog offers Reveal in folder instead. Where the agent is in the page, Open
 * hands the file to the browser. Every refusal is a sentence (agent-file-action.ts refusalSentence), never a raw value,
 * with the way out its kind declares (recovery-route surfaces/saved-file.ts).
 */
import { useCallback, useEffect, useState } from 'react';
import { refusalSentence, type AgentFileAnswer, type AgentFileKey } from '@/lib/received-files/agent-file-action';
import { handToBrowser, type Handoff } from '@/lib/received-files/browser-handoff';
import type { SavedFileOffer } from '@/lib/received-files/saved-file-offer';
import type { SavedFileIO } from '@/lib/received-files/saved-file-io';

export type SavedFilePhase = 'app' | 'none' | 'checking' | 'open' | 'reveal' | 'handoff' | 'unavailable';

/** Why the last action did not happen: `program` (reveal it instead), `unavailable` (nothing to retry), `failed` (try again). */
export interface SavedFileProblem {
  readonly kind: 'program' | 'unavailable' | 'failed';
  readonly sentence: string;
}

export interface SavedFileActions {
  readonly phase: SavedFilePhase;
  readonly busy: boolean;
  readonly problem: SavedFileProblem | null;
  /** What the last action did, for a polite announcement. */
  readonly done: string | null;
  readonly open: () => Promise<void>;
  readonly reveal: () => Promise<void>;
  readonly dismiss: () => void;
}

const initial = (offer: SavedFileOffer): SavedFilePhase => (offer.kind === 'agent' ? 'checking' : offer.kind === 'browser' ? 'handoff' : offer.kind);
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const HANDED: Record<Handoff, string | null> = { shared: 'Handed to the app you chose.', downloaded: 'Downloaded. Open it from your downloads.', cancelled: null };

function problemOf(answer: Extract<AgentFileAnswer, { kind: 'refused' }>): SavedFileProblem {
  const kind: SavedFileProblem['kind'] = answer.refusal === 'Executable' ? 'program' : answer.refusal === 'LaunchFailed' ? 'failed' : 'unavailable';
  return { kind, sentence: refusalSentence(answer) };
}

export function useSavedFileActions(name: string, size: number, offer: SavedFileOffer, io: SavedFileIO): SavedFileActions {
  const [phase, setPhase] = useState<SavedFilePhase>(initial(offer));
  const [busy, setBusy] = useState<boolean>(false);
  const [problem, setProblem] = useState<SavedFileProblem | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const key: AgentFileKey | null = offer.kind === 'agent' || offer.kind === 'browser' ? offer.key : null;

  useEffect((): (() => void) => {
    let live: boolean = true;
    setPhase(initial(offer));
    setProblem(null);
    setDone(null);
    if (offer.kind === 'agent') {
      void io.action(offer.key, 'Inspect').then((answer: AgentFileAnswer): void => {
        if (!live) return;
        if (answer.kind === 'done') setPhase(answer.openable ? 'open' : 'reveal');
        else { setPhase('unavailable'); setProblem(problemOf(answer)); }
      });
    }
    return (): void => { live = false; };
  }, [offer, io]);

  const settle: (answer: AgentFileAnswer, success: string) => void = useCallback((answer: AgentFileAnswer, success: string): void => {
    setBusy(false);
    if (answer.kind === 'done') { setProblem(null); setDone(success); return; }
    if (answer.refusal === 'Executable') setPhase('reveal');
    setDone(null);
    setProblem(problemOf(answer));
  }, []);

  const open: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (key === null || busy) return;
    setBusy(true);
    if (phase === 'handoff') {
      try {
        const handed: Handoff = await handToBrowser(name, BigInt(size), key, io.handoff);
        setProblem(null);
        setDone(HANDED[handed]);
      } catch (error: unknown) {
        setDone(null);
        setProblem({ kind: 'failed', sentence: `This file could not be handed to your browser: ${reason(error)}` });
      } finally {
        setBusy(false);
      }
      return;
    }
    settle(await io.action(key, 'Open'), "Opened with your computer's app.");
  }, [key, busy, phase, name, size, io, settle]);

  const reveal: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (key === null || busy) return;
    setBusy(true);
    settle(await io.action(key, 'Reveal'), 'Shown in its folder.');
  }, [key, busy, io, settle]);

  return { phase, busy, problem, done, open, reveal, dismiss: (): void => setProblem(null) };
}

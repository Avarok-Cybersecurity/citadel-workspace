/**
 * The workspace's TURN servers and what can be done to each: one state for the card that lists them
 * and the network map's details of one, so a switch moved in either is moved in both. A refused
 * change is kept under its server, with the same change as its retry, until the next one.
 */
import { useState } from 'react';
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { useToast } from '@/hooks/use-toast';
import { toastSuccess } from '@/lib/toast-helpers';
import { turnFailureOf, type TurnFailure } from '@/lib/turn-servers/refusal';
import type { TurnServersApi } from '@/lib/turn-servers/types';
import { useTurnServers, type TurnServersState } from './use-turn-servers';
import { useTurnTests, type TurnTests } from './use-turn-tests';

/** A refused or unanswered change to one server, said under it until the next change. */
export interface RowFailure {
  id: string;
  title: string;
  failure: TurnFailure;
  retry: () => Promise<void>;
}

export interface TurnRows {
  state: TurnServersState;
  testing: TurnTests;
  failure: RowFailure | null;
  toggle: (server: WorkspaceTurnServer, enabled: boolean) => void;
  /** `onRemoved` runs once the server says it is gone. */
  remove: (server: WorkspaceTurnServer, onRemoved: () => void) => void;
  /** Rejects when the server refused them, for the form to say. */
  saveCredentials: (server: WorkspaceTurnServer, draft: WorkspaceTurnServerDraft) => Promise<void>;
}

export const SAVED_NOTE: string = "Credentials are stored encrypted and won't be shown again.";

export function useTurnRows(api: TurnServersApi): TurnRows {
  const state: TurnServersState = useTurnServers(api);
  const testing: TurnTests = useTurnTests(api);
  const { toast } = useToast();
  const [failure, setFailure] = useState<RowFailure | null>(null);

  const change = (id: string, title: string, run: () => Promise<void>): Promise<void> => {
    setFailure(null);
    return run().catch((error: unknown): void => { setFailure({ id, title, failure: turnFailureOf(error), retry: (): Promise<void> => change(id, title, run) }); });
  };
  return {
    state, testing, failure,
    toggle: (server: WorkspaceTurnServer, enabled: boolean): void => {
      void change(server.id, `${server.label} was not ${enabled ? 'enabled' : 'disabled'}`, (): Promise<void> => state.setEnabled(server, enabled));
    },
    remove: (server: WorkspaceTurnServer, onRemoved: () => void): void => {
      void change(server.id, `${server.label} was not deleted`, async (): Promise<void> => {
        await state.remove(server.id);
        onRemoved();
        toastSuccess(toast, `Deleted ${server.label}`);
      });
    },
    saveCredentials: async (server: WorkspaceTurnServer, draft: WorkspaceTurnServerDraft): Promise<void> => {
      await state.replaceCredentials(server.id, draft);
      toastSuccess(toast, `New credentials saved for ${server.label}`, SAVED_NOTE);
    },
  };
}

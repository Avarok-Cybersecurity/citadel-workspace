/**
 * The identity screens a peer's security chip opens: the safety number, or the changed-key screen.
 * A changed key raises its screen on its own the first time it is seen; after Cancel the chip
 * reopens it. The chip itself (status-line/SecurityChip) and a phone's details sheet both call
 * `open`, so there is one copy of this state however many ways in there are.
 *
 * `kind` is null while the agent has not answered, or could not: a verification is a claim.
 */
import { useEffect, useState } from 'react';
import { IDENTITY_COPY, identityMarkOf, type IdentityMarkKind } from '@/lib/peer-identity/identity-copy';
import type { PeerIdentityView } from '@/lib/peer-identity/wire';
import { SafetyNumberDialog } from './SafetyNumberDialog';
import { PeerKeyChangedDialog } from './PeerKeyChangedDialog';

/** What the header needs to show and check a peer's identity. */
export interface PeerIdentityInput {
  view: PeerIdentityView | null;
  /** Pins the shown key, then redials; rejects with the agent's reason. */
  onAccept: (fingerprint: string) => Promise<void>;
}

export interface IdentityScreens {
  kind: IdentityMarkKind | null;
  /** What opening the screen shows, for a hover hint; null when there is nothing to open. */
  hint: string | null;
  /** Opens the screen for `kind`; null when there is nothing to open. */
  open: (() => void) | null;
  /** The dialogs, to render once. */
  screens: JSX.Element | null;
}

export function useIdentityScreens(peerName: string, identity: PeerIdentityInput | null): IdentityScreens {
  const view: PeerIdentityView | null = identity?.view ?? null;
  const [safetyOpen, setSafetyOpen] = useState<boolean>(false);
  // The waiting key whose screen the person closed: a different key raises it again.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [changedOpen, setChangedOpen] = useState<boolean>(false);
  const pending: string | null = view?.pending ?? null;
  useEffect(() => { setChangedOpen(pending !== null && pending !== dismissed); }, [pending, dismissed]);

  if (identity === null || view === null) return { kind: null, hint: null, open: null, screens: null };
  const kind: IdentityMarkKind = identityMarkOf(view);
  const open = (): void => { if (kind === 'changed') setChangedOpen(true); else setSafetyOpen(true); };
  const screens: JSX.Element = (
    <>
      <SafetyNumberDialog open={safetyOpen} onOpenChange={setSafetyOpen} peerName={peerName} view={view} />
      {pending !== null && view.pinned !== null && (
        <PeerKeyChangedDialog
          open={changedOpen}
          peerName={peerName}
          previous={view.pinned}
          presented={pending}
          onAccept={async (fingerprint: string): Promise<void> => { await identity.onAccept(fingerprint); setChangedOpen(false); }}
          onCancel={(): void => { setDismissed(pending); setChangedOpen(false); }}
        />
      )}
    </>
  );
  return { kind, hint: IDENTITY_COPY.markHint[kind], open, screens };
}

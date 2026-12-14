/**
 * Removing an account from this device: the server is asked to delete it first, and then, whatever
 * the server said, it is deleted here. The owner's rule (2026-12-13): "Attempt a deregistration with
 * the server; regardless of outcome, then delete from the local filesystem."
 *
 *  1. A signed-in account is claimed for this window (the agent acts only for a session's holder)
 *     and Deregistered, within `deregisterTimeoutMs`. A deregistration that did not happen leaves
 *     the session live, so it is signed out, because the agent refuses to remove a signed-in account.
 *  2. A signed-out account cannot be Deregistered: the SDK deletes an account only through a live
 *     session, and the agent keeps no credential for a signed-out one to sign in with silently.
 *     The server is not asked.
 *  3. Then always: the agent removes the account from its store (RemoveLocalAccount) and the page
 *     drops its saved record.
 *
 * Pure over its IO (SBIO); the real one is remove-account-io.ts.
 */

/** What the server said, as the toast must say it. */
export type ServerOutcome = 'deregistered' | 'refused' | 'unreachable' | 'timed-out' | 'not-asked';

export interface RemovalTarget {
  readonly username: string;
  /** The server as the saved record or the agent names it. */
  readonly server: string;
  /** The account's CID in the agent's store; null when the agent holds none for it. */
  readonly cid: bigint | null;
  /** True when the agent holds a session for it now. */
  readonly signedIn: boolean;
}

export interface RemoveAccountIO {
  /** Null when this window may act for the session; otherwise why it may not. */
  claim(cid: bigint): Promise<string | null>;
  /** Deregister within `timeoutMs`, answering how it went; never throws. */
  deregister(cid: bigint, timeoutMs: number): Promise<Exclude<ServerOutcome, 'not-asked'>>;
  disconnect(cid: bigint): Promise<void>;
  /** RemoveLocalAccount; throws with the agent's reason when it refuses. */
  removeFromAgent(cid: bigint): Promise<void>;
  removeSavedRecord(username: string, server: string): Promise<void>;
  /** The account is gone: lists drop it now rather than at their next answer. */
  removed(cid: bigint | null, username: string, server: string): void;
  log(message: string, error: unknown): void;
}

export type LocalOutcome = { readonly removed: true } | { readonly removed: false; readonly reason: string };

export interface RemovalResult {
  readonly server: ServerOutcome;
  readonly local: LocalOutcome;
}

async function askTheServer(io: RemoveAccountIO, target: RemovalTarget, timeoutMs: number): Promise<ServerOutcome> {
  if (target.cid === null || !target.signedIn) return 'not-asked';
  const cid: bigint = target.cid;
  const refusal: string | null = await io.claim(cid);
  if (refusal !== null) {
    io.log(`${target.username} is held by another window; the server was not asked`, refusal);
    return 'not-asked';
  }
  const outcome: ServerOutcome = await io.deregister(cid, timeoutMs);
  if (outcome !== 'deregistered') {
    try {
      await io.disconnect(cid);
    } catch (error: unknown) {
      io.log(`${target.username} could not be signed out after the server did not delete it`, error);
    }
  }
  return outcome;
}

export async function removeAccount(io: RemoveAccountIO, target: RemovalTarget, deregisterTimeoutMs: number): Promise<RemovalResult> {
  const server: ServerOutcome = await askTheServer(io, target, deregisterTimeoutMs);
  let local: LocalOutcome = { removed: true };
  if (target.cid !== null) {
    try {
      await io.removeFromAgent(target.cid);
    } catch (error: unknown) {
      local = { removed: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  if (local.removed) {
    try {
      await io.removeSavedRecord(target.username, target.server);
    } catch (error: unknown) {
      // The agent no longer holds it; a saved record left behind lists it as signed out until read again.
      io.log(`${target.username}'s saved record could not be dropped`, error);
    }
    io.removed(target.cid, target.username, target.server);
  }
  return { server, local };
}

export interface RemovalToast {
  readonly title: string;
  readonly description?: string;
  /** The account is still on this device: the toast offers to try again. */
  readonly failed: boolean;
}

/** What the toast says: only what happened. */
export function removalToast(result: RemovalResult): RemovalToast {
  if (!result.local.removed) {
    return { title: "Couldn't remove the account from this device", description: result.local.reason, failed: true };
  }
  switch (result.server) {
    case 'deregistered':
      return { title: 'Account removed', failed: false };
    case 'refused':
      return { title: 'Removed from this device; the server refused to delete the account, so it still exists there', failed: false };
    case 'unreachable':
    case 'timed-out':
      return { title: "Removed from this device; the server couldn't be reached, so the account may still exist there", failed: false };
    case 'not-asked':
      return { title: "Removed from this device; it wasn't signed in here, so the server wasn't asked to delete it and the account may still exist there", failed: false };
  }
}

/**
 * How a DeregisterFailure's message reads (citadel-internal-service requests/deregister.rs): the agent
 * says "refused" only for the server's refusal, and "No answer to the deregistration" past its bound.
 */
export function deregisterFailureOutcome(message: string): Exclude<ServerOutcome, 'not-asked' | 'deregistered'> {
  if (/refused/i.test(message)) return 'refused';
  if (/^No answer to the deregistration|timed out/i.test(message)) return 'timed-out';
  return 'unreachable';
}

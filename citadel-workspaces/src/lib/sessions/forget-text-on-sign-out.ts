/**
 * What an account typed and did not send leaves this device when it is signed out or removed
 * (chat/kept-text). The leading tab decides, for it alone hears everything the agent says: an agent
 * that gave up on a workspace's server says so (ServerReconnectFailed) before it says that the
 * session ended. Nobody signed out then, and the text waits for the account.
 */
import { sessionEnded, type SessionEnded } from './session-ended';

export interface ForgetTextDeps {
  /** Everything the agent says, in the leading tab. */
  onWire(heard: (message: unknown) => void): void;
  forget(cid: bigint): Promise<void>;
  failed(error: unknown): void;
}

const cidIn = (message: unknown, variant: string): bigint | null => {
  const cid: unknown = (message as Record<string, { cid?: unknown } | undefined> | null)?.[variant]?.cid;
  return typeof cid === 'bigint' ? cid : null;
};

export function installTextForgetting({ onWire, forget, failed }: ForgetTextDeps): void {
  const givenUp: Set<bigint> = new Set<bigint>();
  onWire((message: unknown): void => {
    const lost: bigint | null = cidIn(message, 'ServerReconnectFailed');
    if (lost !== null) { givenUp.add(lost); return; }
    const ended: SessionEnded | null = sessionEnded(message);
    const gone: bigint | null = ended?.cid ?? cidIn(message, 'RemoveLocalAccountSuccess');
    if (gone === null) return;
    if (givenUp.delete(gone) && ended?.reason === 'signed-out') return;
    forget(gone).catch(failed);
  });
}

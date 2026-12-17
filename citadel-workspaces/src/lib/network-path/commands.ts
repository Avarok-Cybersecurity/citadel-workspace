/**
 * What the network path dialog needs from the agent: to follow a session's network while it is
 * open, and to pin a kind of path for one peer and class, or return it to Auto. The agent answers a
 * pin with a PathSelection, which is what the panel then shows; nothing here changes what is on
 * screen by itself. wiring.ts is the one implementation.
 */
import type { PathCommand } from './selection';

export interface NetworkPathAgent {
  /** Feeds the store with this session's network until the returned function is called. */
  follow(sessionCid: bigint): () => void;
  /** Resolves when the agent has accepted the request; rejects when it could not be sent or was refused. */
  send(sessionCid: bigint, command: PathCommand): Promise<void>;
}

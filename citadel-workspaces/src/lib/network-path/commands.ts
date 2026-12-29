/**
 * What the network path dialog needs from the agent: to follow a session's network while it is
 * open, and to pin a kind of path for one peer and class, or return it to Auto. The agent answers a
 * pin with a PathSelection, which is what the panel then shows; nothing here changes what is on
 * screen by itself. wiring.ts is the one implementation. While the agent lists no relay, the dialog
 * asks the workspace for this session's relays itself, so the notice says what the workspace
 * answered instead of that nobody asked.
 */
import type { PathCommand } from './selection';

export interface NetworkPathAgent {
  /** Feeds the store with this session's network until the returned function is called. */
  follow(sessionCid: bigint): () => void;
  /** Asks for the session's network again, for a page that shows figures as they move; rejects when it was not answered. */
  refresh(sessionCid: bigint): Promise<void>;
  /** Resolves when the agent has accepted the request; rejects when it could not be sent or was refused. */
  send(sessionCid: bigint, command: PathCommand): Promise<void>;
  /** Asks the workspace for this session's relays; the answer is recorded in the relay lookup log. */
  askRelays(sessionCid: bigint): Promise<void>;
}

/** What the chat header and the call window need: whether the route was chosen, and the way back to Auto. */
export interface RouteChoiceAgent extends Pick<NetworkPathAgent, 'send'> {
  /** Feeds the store with the session's path choices alone until the returned function is called. */
  followChoices(sessionCid: bigint): () => void;
}

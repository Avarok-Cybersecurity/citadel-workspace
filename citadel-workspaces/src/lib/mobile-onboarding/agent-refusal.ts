/**
 * An agent on this computer that turned this page away: it completes the handshake and closes with
 * `NOT_YOUR_AGENT` before a word (citadel-internal-service-connector io_interface/local_owner). It
 * could not confirm that the page is run by the person who runs it: another user of this computer
 * started it, or it could not tell whose the connection is.
 *
 * Known limit: the code reaches the page only over the WebSocket. Where that is off, or the agent has
 * more to turn away at once than it answers, the refusal reads as silence and is treated as a
 * silent agent is (agent-presence.ts).
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** The agent's close code; the agent's own constant is checked against it (a-page-the-agent-refuses.test.ts). */
export const NOT_YOUR_AGENT: number = 4410;

/** The last dial of the installed agent was turned away. A follower hears it with the agent's mode (agent-mode-relay.ts). */
export const agentRefusesThisPage: ValueStore<boolean> = createValueStore<boolean>('agent-refuses-this-page', false);

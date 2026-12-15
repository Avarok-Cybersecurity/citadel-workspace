/**
 * Whether the first screen's card is the page's voice about the agent (components/first-screen):
 * `waiting` while it shows the silhouette or its quiet line, inside the agent grace; `down` once
 * it says the agent cannot be reached; `none` otherwise, and whenever the first screen is not shown.
 *
 * Read by the two other voices so there is one at a time: the agent pill (AgentConnectionPill) is
 * hidden while the card speaks, and the connection dialog (WorkspaceApp) is held back while the card
 * is waiting, as it is in a lost agent's grace.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export type FirstScreenVoice = 'none' | 'waiting' | 'down';

export const firstScreenVoice: ValueStore<FirstScreenVoice> = createValueStore<FirstScreenVoice>('first-screen-voice', 'none');

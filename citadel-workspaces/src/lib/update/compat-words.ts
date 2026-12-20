/**
 * What is said when this page and the agent were built from different wire types and no newer
 * page is there to load (update-surface.ts). Plain words, and one thing to do. Pure.
 *
 * Which side is behind is read from versions, never from the two hashes: the site names the agent
 * it ships with (`/version.json`), and the agent names its own.
 */
import { isNewer } from '@/lib/agent-update/agent-version';
import type { AgentOffer, Compat } from './update-surface';

export type IncompatibleAction =
  /** Load the newest page: its worker first (pwa/watch-tab-staleness.ts). */
  | { readonly kind: 'reload' }
  | { readonly kind: 'download'; readonly version: string; readonly url: string }
  /** Nothing to press: the page takes the matching build by itself when the site has it. */
  | { readonly kind: 'wait' };

export interface Incompatible {
  readonly text: string;
  readonly action: IncompatibleAction;
}

export interface IncompatibleFacts {
  readonly compat: Compat;
  readonly version: string | null;
  readonly released: string | null;
  readonly offer: AgentOffer | null;
}

function named(version: string | null): string {
  return version === null ? 'The Citadel Agent on this computer' : `Citadel Agent ${version}`;
}

export function incompatibleWords({ compat, version, released, offer }: IncompatibleFacts): Incompatible {
  const agent: string = named(version);
  const download: IncompatibleAction | null = offer === null ? null : { kind: 'download', version: offer.version, url: offer.downloadUrl };
  if (compat === 'agent-too-old') {
    return {
      text: `${agent} is too old for this page, so some things will not work. Install the current agent.`,
      action: download ?? { kind: 'reload' },
    };
  }
  if (version !== null && released !== null && isNewer(version, released)) {
    return {
      text: `${agent} is newer than this site. The site is being updated, and this page reloads by itself when it is ready.`,
      action: { kind: 'wait' },
    };
  }
  if (offer !== null && download !== null) {
    return { text: `${agent} is older than this page, so some things may not work. Install Citadel Agent ${offer.version}.`, action: download };
  }
  return {
    text: `${agent} and this page do not match, so some things may not work. Reload this page.`,
    action: { kind: 'reload' },
  };
}

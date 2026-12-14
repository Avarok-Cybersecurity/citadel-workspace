/**
 * Whether the agent answering this page is too old for it, or the page too old for the agent: the
 * "Outdated" state of the connection dialog. Pure.
 *
 * Sources (all already read elsewhere): the types-hash comparison (types-step.ts: `agent-too-old`,
 * `out-of-step`), the server's protocol-version refusal (version-refusal-copy.ts), the site's
 * released agent (released-agent.ts) and the agent's own version. Which side is behind needs both
 * versions; where either is unknown there is no Outdated state, and the dialog says what it can.
 */
import { isAtLeast, isNewer } from '@/lib/agent-update/agent-version';
import type { TypesStep } from '@/lib/agent-update/types-step';

export type AgentOutdated =
  | {
    readonly kind: 'agent-behind';
    readonly installed: string;
    readonly required: string;
    /** The two types hashes, shortened, when both are known and differ. */
    readonly types: { readonly agent: string; readonly page: string } | null;
    /** The agent has `required` downloaded and can install it itself (banner-model.ts `restart`). */
    readonly selfUpdate: boolean;
    /** `required` for this computer, when it cannot. */
    readonly downloadUrl: string;
  }
  | { readonly kind: 'page-behind' };

export interface OutdatedInputs {
  /** The site's latest agent release. */
  released: string | null;
  /** The running agent's version. */
  installed: string | null;
  types: TypesStep | null;
  /** The two hashes, when both have been said. */
  hashes: { agent: string | null | undefined; page: string | null };
  /** The last refusal was the server's protocol-version refusal. */
  refusedForVersion: boolean;
  selfUpdate: boolean;
  downloadUrl: string;
}

const SHORT_HASH: number = 8;

function shortTypes(hashes: OutdatedInputs['hashes']): { agent: string; page: string } | null {
  const { agent, page } = hashes;
  if (typeof agent !== 'string' || page === null || agent === page) return null;
  return { agent: agent.slice(0, SHORT_HASH), page: page.slice(0, SHORT_HASH) };
}

export function agentOutdated(input: OutdatedInputs): AgentOutdated | null {
  const mismatch: boolean = input.refusedForVersion || (input.types !== null && input.types.kind !== 'in-step');
  if (!mismatch || input.released === null || input.installed === null) return null;
  if (isNewer(input.released, input.installed)) {
    return {
      kind: 'agent-behind',
      installed: input.installed,
      required: input.released,
      types: shortTypes(input.hashes),
      selfUpdate: input.selfUpdate,
      downloadUrl: input.downloadUrl,
    };
  }
  // Only the types can say the page is behind: a version refusal is between agent and server.
  return input.types?.kind === 'out-of-step' && isAtLeast(input.installed, input.released) ? { kind: 'page-behind' } : null;
}

/**
 * Composition root: discovery wired to this page's control plane and fetch. The agent's account
 * list is imported where it is asked for: it brings the app's socket with it, and the consent
 * pop-up, which asks discovery only, runs none of that.
 */
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';
import { hostedWorkspaceSlug } from '@/lib/onboarding/billing-portal';
import { isTenantHost } from '@/lib/workspace-address';
import { answerForServer, discoverAdmission, type Admission } from './discovery';
import { readAccountHosts, readAccountServers, type AccountHost } from './account-servers';
import { debugLog } from '@/lib/debug-config';

/**
 * `serverAddress` is the workspace the form is for, when the form knows it (registration does).
 * A hosted workspace is asked by its slug; any other is asked of this page's host, which on a
 * custom domain answers for its own workspace and names it (answerForServer).
 */
export async function browserDiscoverAdmission(serverAddress: string | undefined): Promise<Admission | null> {
  const fetchFn = (input: string, init?: RequestInit): Promise<Response> => window.fetch(input, init);
  const slug: string | undefined = hostedWorkspaceSlug(serverAddress);
  const found: Admission | null = await discoverAdmission(fetchFn, readControlPlaneBase(document), slug);
  return slug === undefined ? answerForServer(found, serverAddress, window.location.host) : found;
}

/** The workspace this page is served from (`acme.work.avarok.net`); undefined on work.avarok.net itself. */
export function browserPageWorkspace(): string | undefined {
  const host: string = window.location.hostname.toLowerCase();
  return isTenantHost(host) ? host : undefined;
}

/**
 * The agent's accounts and the workspace each is on (account-servers.ts). An agent that cannot
 * be asked yields none: the sign-in check then renders unbound, which the server refuses.
 */
export async function browserAccountServers(): Promise<ReadonlyMap<string, string>> {
  try {
    const { askStoredAccounts } = await import('@/lib/stored-accounts');
    return await askStoredAccounts(readAccountServers);
  } catch (error: unknown) {
    debugLog('Admission', 'the agent could not say which workspace its accounts are on', error);
    return new Map<string, string>();
  }
}

/** The agent's accounts with their hosts; none when it cannot be asked (nothing is then scoped out). */
export async function browserAccountHosts(): Promise<AccountHost[]> {
  try {
    const { askStoredAccounts } = await import('@/lib/stored-accounts');
    return await askStoredAccounts(readAccountHosts);
  } catch (error: unknown) {
    debugLog('Admission', 'the agent could not list its accounts', error);
    return [];
  }
}

export type { AccountHost } from './account-servers';
export type { Admission } from './discovery';
export {
  AdmissionRefusal, admissionChallengeOf, admissionReasonOf, isAdmissionRefusal, type AdmissionChallenge, type AdmissionReason,
} from './refusal';

/**
 * Whether a hosted workspace's address leads nowhere, asked of the control plane before anything
 * is filled in for it. Only its own "not-found" says so: a page on a workspace's own host answers
 * for no other workspace, with a 404 that says nothing, and no answer is not an answer. So an
 * address that could not be asked about is used as it is, and the server it names has the word.
 */
import type { FetchLike } from '@/lib/onboarding/control-plane-client';
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';
import { hostedWorkspaceSlug } from '@/lib/onboarding/billing-portal';
import { dialledHost } from '@/lib/sessions/same-server';
import { admissionUrl } from './discovery';

/** The form waits for the answer, so not for long. */
const ASK_MS: number = 5_000;

export async function workspaceIsMissing(fetchFn: FetchLike, base: string, slug: string): Promise<boolean> {
  try {
    const response: Response = await fetchFn(admissionUrl(base, slug), { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ASK_MS) });
    if (response.status !== 404) return false;
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && (body as Record<string, unknown>).error === 'not-found';
  } catch {
    return false;
  }
}

/** The question for this page, or null where there is none to ask: the address is no hosted workspace's, or the page has no control plane. */
export function browserAsksIfMissing(serverAddress: string): (() => Promise<boolean>) | null {
  const base: string | undefined = readControlPlaneBase(document);
  const slug: string | undefined = hostedWorkspaceSlug(serverAddress);
  if (base === undefined || slug === undefined) return null;
  return (): Promise<boolean> => workspaceIsMissing((input: string, init?: RequestInit): Promise<Response> => window.fetch(input, init), base, slug);
}

export const noWorkspaceAt = (serverAddress: string): string =>
  `There is no workspace at ${dialledHost(serverAddress)}. Check the spelling, or ask the person who sent you the address.`;

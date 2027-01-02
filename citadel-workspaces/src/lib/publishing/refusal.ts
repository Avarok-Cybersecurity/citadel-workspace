/**
 * Why a published page's request did nothing, what is said about it, and the way out. Keyed by the
 * whole PublishRefusal union, so a new kind does not compile until it has words. Pure.
 */
import type { PublishRefusal } from 'citadel-workspace-client-ts';
import { PublishRefusedError } from './types';

/** `reload` shows the page as the server holds it now; `retry` sends the same request again. */
export type PublishWay = 'retry' | 'reload' | 'fix' | 'permission' | 'known';

export interface PublishFailure {
  way: PublishWay;
  text: string;
}

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

const COPY: { readonly [K in PublishRefusal]: { way: PublishWay; text: (reason: string) => string } } = {
  Permission: { way: 'permission', text: (): string => "Your role in this workspace doesn't include this. Ask an admin for the permission." },
  NotThisNode: { way: 'known', text: sentence },
  Invalid: { way: 'fix', text: sentence },
  Changed: { way: 'reload', text: (): string => 'Someone saved another version of this draft after you opened it. Yours is still in the fields: copy what you need, then load theirs.' },
  NotFound: { way: 'reload', text: sentence },
  NotSetUp: { way: 'known', text: sentence },
  Unavailable: { way: 'retry', text: sentence },
  Internal: { way: 'retry', text: (): string => 'The workspace server failed while answering and logged why. Try again, and report it if it keeps happening.' },
};

/** No answer at all is not a refusal: whether the request took effect is not known, so the page is read again. */
export function publishFailureOf(error: unknown): PublishFailure {
  if (error instanceof PublishRefusedError) {
    const { way, text } = COPY[error.refusal];
    return { way, text: text(error.message) };
  }
  return { way: 'reload', text: sentence(error instanceof Error ? error.message : String(error)) };
}

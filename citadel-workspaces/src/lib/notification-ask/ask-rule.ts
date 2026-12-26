/**
 * When the workspace asks to turn notifications on, and what it shows where asking cannot work.
 *
 * The browser's own prompt needs a click (Firefox and Safari ignore a request without one, Chrome
 * quiets it), so the app asks first, in the page, and the click on its button raises the prompt.
 * It asks once, as soon as the workspace is ready. "Not now" is kept; one smaller reminder follows,
 * at least three days later and only once a notification was really missed. The bell and the
 * settings always offer it.
 *
 * Where the browser blocks this site, or an iPhone needs the installed app, there is nothing to
 * click: the step names the instructions instead, and no button. Where nothing can be done at all
 * nobody is interrupted; the bell says so.
 *
 * Pure: use-notification-ask.ts gathers the facts.
 */
import type { OsPermission } from '@/lib/notification-service/os-decision';
import type { PushSupport } from '@/lib/push/support';
import type { AskRecord } from './ask-record';

export const REMIND_AFTER_MS: number = 3 * 24 * 60 * 60 * 1000;

export interface AskFacts {
  /** The workspace is open and no other first-run step (terms, keeping the phone's data, new features) is up. */
  readonly ready: boolean;
  readonly permission: OsPermission;
  readonly support: PushSupport['kind'];
  /** Whether an installed agent shows notifications itself (`noticesHeard`); in-page agents never do. */
  readonly agent: 'unknown' | 'notifies' | 'silent';
  /** Null until it has been read. */
  readonly record: AskRecord | null;
  /** A notification was held this session for want of permission (os-permission.ts). */
  readonly held: boolean;
  readonly now: number;
}

export type AskSize = 'full' | 'reminder';

export type AskStep =
  | { readonly show: 'nothing' }
  | { readonly show: 'ask' | 'blocked' | 'home-screen'; readonly size: AskSize };

const NOTHING: AskStep = { show: 'nothing' };

/** What can be offered here at all, whoever is asking (the bell uses it too). */
export function askOffer(permission: OsPermission, support: PushSupport['kind']): 'allowed' | 'ask' | 'blocked' | 'home-screen' | 'ios-too-old' | 'unsupported' {
  if (support === 'ios-needs-home-screen' || support === 'ios-too-old') return support === 'ios-too-old' ? support : 'home-screen';
  if (permission === 'granted') return 'allowed';
  if (permission === 'denied') return 'blocked';
  return permission === 'default' ? 'ask' : 'unsupported';
}

function sizeFor(record: AskRecord, held: boolean, now: number): AskSize | null {
  if (record.state === 'not-asked') return 'full';
  if (record.state === 'later' && held && now - record.at >= REMIND_AFTER_MS) return 'reminder';
  return null;
}

export function askStep(f: AskFacts): AskStep {
  if (!f.ready || f.record === null || f.agent !== 'silent') return NOTHING;
  const size: AskSize | null = sizeFor(f.record, f.held, f.now);
  if (size === null) return NOTHING;
  const offer: ReturnType<typeof askOffer> = askOffer(f.permission, f.support);
  return offer === 'ask' || offer === 'blocked' || offer === 'home-screen' ? { show: offer, size } : NOTHING;
}

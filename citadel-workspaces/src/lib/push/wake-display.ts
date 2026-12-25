/**
 * The page's typed view of the one display core, public/wake-seal/wake-display.js: the file the
 * service worker shows a wake with, so the designer's preview cannot disagree with what a phone
 * or a browser shows. The core is a classic script in public/ (the worker imports it), so the
 * page loads the same file with a script element rather than bundling a second copy.
 */

import type { WakeKind } from 'citadel-workspace-client-ts';

export type { WakeKind };
export type SenderMode = 'default' | 'mute' | 'allow';

/** What a wake's notification may name: its sender, its kind, and the account it is for. */
export interface WakeShow { sender: boolean; type: boolean; header: boolean }
export interface KindRule { details: boolean; show: WakeShow }
/** `show` null: the kind's choice. */
export interface SenderRule { mode: SenderMode; show: WakeShow | null }
export interface WakeRules { version: 1; kinds: Record<WakeKind, KindRule>; senders: Record<string, SenderRule> }

/** The parts of a verified notice the core reads. */
export interface WakePreviewNotice { kind: WakeKind; sender: string; senderName: string; account: string; server: string }

export interface RenderedWake { title: string; body: string; tag: string; renotify: boolean; requireInteraction: boolean; badge: boolean }

/** Rules kept per server and account on this browser. `get` gives what is kept, which may not be a rule set. */
export interface WakeRulesStore {
  get: (server: string, account: string) => Promise<unknown>;
  put: (server: string, account: string, rules: WakeRules) => Promise<unknown>;
}

export interface WakeDisplayCore {
  /** `rules` null: none kept, the default. Anything that is not a rule set renders the generic text, as the worker shows it. */
  render: (notice: WakePreviewNotice | null, rules: unknown) => RenderedWake;
  isRules: (rules: unknown) => rules is WakeRules;
  indexedDbStore: (indexedDB: IDBFactory) => WakeRulesStore;
  DEFAULT_RULES: WakeRules;
  KINDS: readonly WakeKind[];
  KIND_TEXT: Readonly<Record<WakeKind, string>>;
  MAX_SENDERS: number;
}

/** Where the core is served, as the worker imports it. */
export const WAKE_DISPLAY_SRC: string = '/wake-seal/wake-display.js';

/** Where the core script defines itself: the page's global scope. */
const CORE_NAME: string = 'CitadelWakeDisplay';

const CORE_PARTS: readonly string[] = ['render', 'isRules', 'indexedDbStore', 'DEFAULT_RULES', 'KINDS', 'KIND_TEXT', 'MAX_SENDERS'];

/** The core defined on `scope`, or an error naming what is missing: a stale or foreign file is not read as one. */
export function coreOf(scope: object): WakeDisplayCore {
  const found: unknown = Reflect.get(scope, CORE_NAME);
  if (found === null || typeof found !== 'object') throw new Error('the notification display rules did not load');
  const missing: string | undefined = CORE_PARTS.find((part: string) => !(part in found));
  if (missing !== undefined) throw new Error(`the notification display rules are missing ${missing}`);
  return found as WakeDisplayCore;
}

let loading: Promise<WakeDisplayCore> | null = null;

/** Loads the core once into this page; a failed load is tried again on the next call. */
export function loadWakeDisplay(doc: Document, scope: object): Promise<WakeDisplayCore> {
  if (Reflect.get(scope, CORE_NAME) !== undefined) return Promise.resolve(coreOf(scope));
  if (loading !== null) return loading;
  loading = new Promise<WakeDisplayCore>((resolve, reject) => {
    const script: HTMLScriptElement = doc.createElement('script');
    script.src = WAKE_DISPLAY_SRC;
    script.async = true;
    script.onload = (): void => {
      try { resolve(coreOf(scope)); } catch (error: unknown) { reject(error); }
    };
    script.onerror = (): void => reject(new Error('the notification display rules could not be loaded'));
    doc.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

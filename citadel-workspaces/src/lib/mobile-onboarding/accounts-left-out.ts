/**
 * Accounts the installed agent could not read when its records were copied into this browser: said
 * once a page for each, and never as a removal, since the browser keeps what it had of them.
 *
 * Accounts it kept back because this browser has not shown it has them (`notProved`) are said
 * nothing of: another browser's accounts are always among them.
 */
import type { Mirrored } from 'citadel-internal-service-wasm-client';

export function leftOutText(account: string | null, hasEarlierCopy: boolean): string {
  const text: string = `${account ?? 'An account'} could not be copied to this browser, because the Citadel Agent can't read its data.`;
  return hasEarlierCopy ? `${text} This browser keeps the older copy it already had.` : text;
}

export function leftOutSayer(nameOf: (cid: bigint) => string | null, say: (text: string) => void): (mirrored: Mirrored) => void {
  const said: Set<bigint> = new Set<bigint>();
  return ({ leftOut, holds }: Mirrored): void => {
    for (const cid of leftOut) {
      if (said.has(cid)) continue;
      said.add(cid);
      say(leftOutText(nameOf(cid), holds?.includes(cid) ?? false));
    }
  };
}

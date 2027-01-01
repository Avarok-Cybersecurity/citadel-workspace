/** The claim code the control plane issues, as it is shown and as it is handed back. Pure. */

const ISSUED: RegExp = /^[0-9a-z]{64}$/i;

/** In groups of eight, to be read back and checked by eye; anything that is not such a code stays whole. */
export function claimCodeGroups(code: string): readonly string[] {
  return ISSUED.test(code) ? code.match(/.{8}/g) ?? [code] : [code];
}

/**
 * What was typed or pasted, as the server holds it. A code copied out of a page or a message can
 * carry spaces and line ends. Anything else is left exactly as it is: a self-hosted server's master
 * password is asked for in the same field, and may contain spaces.
 */
export function presentedClaimCode(typed: string): string {
  const joined: string = typed.replace(/\s+/g, '');
  return ISSUED.test(joined) ? joined : typed;
}

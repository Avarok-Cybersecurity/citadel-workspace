/** A uniform index in `[0, bound)` from the CSPRNG (rejection sampling, so no index is likelier than another). */
export function randomIndex(bound: number): number {
  const limit: number = Math.floor(0x1_0000_0000 / bound) * bound;
  const word: Uint32Array = new Uint32Array(1);
  do crypto.getRandomValues(word); while (word[0] >= limit);
  return word[0] % bound;
}

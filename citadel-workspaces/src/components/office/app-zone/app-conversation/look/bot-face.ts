/**
 * Which of the page's own bot pictures a bot gets: the same one for the same key, wherever it is
 * shown. Pure. An app names the bot; it never sends a picture.
 */
export type BotEyes = 'round' | 'bars' | 'arcs';
export type BotTop = 'dome' | 'flat' | 'ears';
export interface BotFace { readonly from: string; readonly to: string; readonly eyes: BotEyes; readonly top: BotTop }

/** Eight steady colours, light corner to dark corner. */
const COLOURS: readonly (readonly [string, string])[] = [
  ['#ffb27a', '#e8643c'], ['#7fe0c6', '#1f9a8a'], ['#9fb6ff', '#3d57c9'], ['#f3d36b', '#c58a12'],
  ['#e7a6ff', '#9a3fc4'], ['#b9c2cf', '#56627a'], ['#ff9fb8', '#c43a66'], ['#a8e08a', '#3f8f3a'],
];
const EYES: readonly BotEyes[] = ['round', 'bars', 'arcs'];
const TOPS: readonly BotTop[] = ['dome', 'flat', 'ears'];

/** FNV-1a over the key's UTF-16 units: small, steady, and the same in every browser. */
function hash(key: string): number {
  let h: number = 0x811c9dc5;
  for (let i: number = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  // Mixed once more: names that differ in a few letters must not land on one picture.
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return h >>> 0;
}

export function botFace(key: string): BotFace {
  const h: number = hash(key);
  const [from, to] = COLOURS[h % COLOURS.length];
  return { from, to, eyes: EYES[(h >>> 8) % EYES.length], top: TOPS[(h >>> 16) % TOPS.length] };
}

export type ClaimShape = 'diamond' | 'ring' | 'triangle' | 'square';
const SHAPES: readonly ClaimShape[] = ['diamond', 'ring', 'triangle', 'square'];

/** A neutral shape per provider name, steady by the name: nobody's logo. */
export const claimShape = (provider: string): ClaimShape => SHAPES[hash(provider.trim().toLowerCase()) % SHAPES.length];

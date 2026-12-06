/**
 * The picker offers exactly what the workspace server and the agent accept.
 *
 * A node channel's reactions are refused server-side outside `REACTION_EMOJIS` in
 * citadel-workspace-types, and the agent drops a direct chat's outside its own list
 * (conversations/reactions.rs). An emoji the picker offered and either refused would fail only
 * in that kind of chat, and silently. Read from the Rust sources, so the three lists are one.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REACTION_EMOJIS } from '../reaction-emojis';

const ROOT: string = resolve(__dirname, '../../../../..');
const SERVER: string = resolve(ROOT, 'citadel-workspace-types/src/group_chat.rs');
const AGENT: string = resolve(ROOT, 'citadel-internal-service/citadel-internal-service/src/kernel/conversations/reactions.rs');

function rustList(file: string): string[] {
  const source: string = readFileSync(file, 'utf8');
  const body: RegExpMatchArray | null = source.match(/REACTION_EMOJIS: [^=]*= &?\[([^\]]*)\];/);
  if (body === null) throw new Error(`no REACTION_EMOJIS in ${file}`);
  return Array.from(body[1].matchAll(/"([^"]+)"/g), (m: RegExpMatchArray): string => m[1]);
}

describe('the reaction emojis', () => {
  it("are the workspace server's list, in the same order", () => {
    expect([...REACTION_EMOJIS]).toEqual(rustList(SERVER));
  });

  it("are the agent's list, in the same order", () => {
    expect([...REACTION_EMOJIS]).toEqual(rustList(AGENT));
  });

  it('start with the six every earlier client offered, so their reactions still render first', () => {
    expect(REACTION_EMOJIS.slice(0, 6)).toEqual(['👍', '❤️', '😂', '😮', '😢', '🎉']);
  });

  it('hold no emoji twice', () => {
    expect(new Set(REACTION_EMOJIS).size).toBe(REACTION_EMOJIS.length);
  });
});

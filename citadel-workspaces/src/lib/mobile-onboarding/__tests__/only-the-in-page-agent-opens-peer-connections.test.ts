/**
 * A browser asks STUN servers for an RTCPeerConnection alone. The page makes one for the in-page
 * agent only, which runs while no installed agent answers. With a VPN on, the installed agent
 * answers, and asks no listed STUN server itself (citadel_wire/tests/stun_behind_a_tunnel.rs).
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC: string = resolve(__dirname, '../../..');

function madeIn(): string[] {
  return readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry): boolean => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry): string => join(entry.parentPath, entry.name))
    .filter((file: string): boolean => /new\s+(?:\w+\.)*(?:webkit)?RTCPeerConnection\b/.test(readFileSync(file, 'utf8')))
    .map((file: string): string => relative(SRC, file));
}

describe('peer connections of the page', () => {
  it('are made for the in-page agent and for nothing else', () => {
    expect(madeIn()).toEqual(['lib/mobile-onboarding/make-in-page-agent.ts']);
  });
});

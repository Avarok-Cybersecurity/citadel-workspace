/**
 * "Seen" is told apart from "delivered": the two ticks turn the accent colour and the word stands
 * beside them, since a colour alone says nothing to someone who cannot see it.
 *
 * The line is under your bubble, on the page. The tick was once the bubble's own purple on purple, so a
 * seen message looked like a delivered one; the contrast is computed from the shipped tokens, since a
 * graphic that carries state needs 3:1 against what it sits on.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BubbleFooter } from '../BubbleFooter';
import type { P2PMessage } from '@/lib/p2p';

const CSS: string = readFileSync(resolve(__dirname, '../../../../index.css'), 'utf8');

function token(block: ':root' | '.dark', name: string): [number, number, number] {
  const start: number = CSS.indexOf(`  ${block} {`);
  const body: string = CSS.slice(start, CSS.indexOf('\n  }', start));
  const m: RegExpMatchArray | null = body.match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  if (!m) throw new Error(`--${name} not defined in ${block}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function luminance([h, s, l]: [number, number, number]): number {
  const a: number = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number): number => {
    const k: number = (n + h / 30) % 12;
    const c: number = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(0) + 0.7152 * f(8) + 0.0722 * f(4);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const footer = (status: P2PMessage['status']): void => {
  render(<BubbleFooter message={{ id: 'm', content: 'hi', timestamp: 1, status } as P2PMessage} />);
};

describe('the seen tick', () => {
  it('is the link colour (glacier in Celestial, the accent elsewhere), with the word beside it', () => {
    footer('read');
    expect(screen.getByTestId('message-status-read').getAttribute('class')).toMatch(/\btext-link\b/);
    expect(screen.getByTestId('message-seen').textContent).toBe('Seen');
  });

  it('is neither the colour nor the words of a delivered one', () => {
    footer('delivered');
    expect(screen.getByTestId('message-status-delivered').getAttribute('class')).toMatch(/\btext-muted-foreground\b/);
    expect(screen.queryByTestId('message-seen')).toBeNull();
  });

  for (const block of [':root', '.dark'] as const) {
    it.each(['background', 'card'])(`clears 3:1 on the page (${block}, %s)`, (ground: string) => {
      expect(contrast(token(block, 'link'), token(block, ground))).toBeGreaterThanOrEqual(3);
    });
  }
});

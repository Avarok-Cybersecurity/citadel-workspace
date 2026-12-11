/**
 * A message's text, drawn by the one component every chat surface uses.
 *
 * Reported by the owner: "**url**=…", "**user**=…", "**password**=…" on three lines were drawn on
 * one, and the address was not a link. Markdown joins single newlines and, without GFM, leaves
 * a bare address as text. `REPORTED` is that message.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ChatText } from '../ChatText';
import { MARKDOWN_MAX_CHARS, formatOf, type ChatTextFormat } from '../chat-format';

const REPORTED: string = '# Heading\n\n## Details\n**url**=https://example.com/\n**user**=abc\n**password**=xyz';

function draw(content: string, format: ChatTextFormat = 'markdown'): HTMLElement {
  const { container } = render(<MemoryRouter><ChatText content={content} format={format} tone="peer" /></MemoryRouter>);
  return container;
}

/** The text as a reader sees its lines: `<br>` ends one. */
function lines(element: Element): string[] {
  const copy: Element = element.cloneNode(true) as Element;
  copy.querySelectorAll('br').forEach((br: Element): void => { br.replaceWith('⏎'); });
  return (copy.textContent ?? '').split('⏎').map((line: string): string => line.trim());
}

describe('the reported message', () => {
  it('keeps its three lines on three lines', () => {
    const paragraph: Element | null = draw(REPORTED).querySelector('p');
    if (paragraph === null) throw new Error('no paragraph');
    expect(lines(paragraph)).toEqual(['url=https://example.com/', 'user=abc', 'password=xyz']);
  });

  it('keeps its headings and its bold', () => {
    const drawn: HTMLElement = draw(REPORTED);
    expect(drawn.querySelector('h1')?.textContent).toBe('Heading');
    expect(drawn.querySelector('h2')?.textContent).toBe('Details');
    expect([...drawn.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['url', 'user', 'password']);
  });

  it('makes the address a link that opens safely in a new tab', () => {
    draw(REPORTED);
    const link: HTMLElement = screen.getByRole('link', { name: 'https://example.com/' });
    expect(link).toHaveAttribute('href', 'https://example.com/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('a single newline', () => {
  it('breaks a line inside bold, a quote and a list item too', () => {
    const drawn: HTMLElement = draw('**one\ntwo**\n\n> three\n> four\n\n- five\n  six\n- seven');
    const at = (selector: string): string[] => {
      const found: Element | null = drawn.querySelector(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return lines(found);
    };
    expect(at('strong')).toEqual(['one', 'two']);
    expect(at('blockquote')).toEqual(['three', 'four']);
    expect(at('li')).toEqual(['five', 'six']);
    expect(drawn.querySelectorAll('li')).toHaveLength(2);
  });

  it('is left alone in a code block, which keeps its own', () => {
    const drawn: HTMLElement = draw('```\nnpm ci\nnpm test\n```');
    expect(drawn.querySelector('pre')?.textContent).toBe('npm ci\nnpm test\n');
    expect(drawn.querySelector('br')).toBeNull();
  });

  it('is not doubled by a hard break', () => {
    expect(draw('one  \ntwo').querySelectorAll('br')).toHaveLength(1);
  });
});

describe('what GFM adds', () => {
  it('draws a table, a struck word and a task list', () => {
    const drawn: HTMLElement = draw('| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~\n\n- [x] shipped\n- [ ] next');
    expect(drawn.querySelectorAll('td')).toHaveLength(2);
    expect(drawn.querySelector('del')?.textContent).toBe('gone');
    expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Not done' })).toBeInTheDocument();
  });

  it('leaves a single tilde as typed', () => {
    expect(draw('about ~5~ minutes').textContent).toBe('about ~5~ minutes');
  });
});

describe.each<ChatTextFormat>(['markdown', 'plain'])('what a message must never do (%s)', (format) => {
  it('runs or draws HTML: the tags are shown as the text they are', () => {
    const typed: string = '<img src=x onerror=alert(1)><script>alert(1)</script>\nafter';
    const drawn: HTMLElement = draw(typed, format);
    expect(drawn.querySelector('img, script')).toBeNull();
    expect(drawn.textContent).toContain('<img src=x onerror=alert(1)><script>alert(1)</script>');
    expect(drawn.textContent).toContain('after');
  });
});

describe('a link in markdown', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'tel:+15550100', 'sms:+15550100'])(
    'is not made for %s', (href) => {
      draw(`[press me](${href})`);
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getByText('press me')).toBeInTheDocument();
    },
  );

  it('is made for an email address', () => {
    draw('write to ada@example.com');
    expect(screen.getByRole('link', { name: 'ada@example.com' })).toHaveAttribute('href', 'mailto:ada@example.com');
  });
});

describe('a picture in markdown', () => {
  it('is a link when it is on another site: drawing it would tell that site who opened the chat', () => {
    const drawn: HTMLElement = draw('![Run chart](https://example.com/chart.png)');
    expect(drawn.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'Run chart' })).toHaveAttribute('href', 'https://example.com/chart.png');
  });

  it('is drawn when it is this app’s own', () => {
    expect(draw('![Run chart](/late-chart.png)').querySelector('img')?.getAttribute('src')).toBe('/late-chart.png');
  });
});

describe('plain text', () => {
  it('is shown as typed, markup and all, with its addresses as links', () => {
    const typed: string = '# not a heading\n  **stars** at https://example.com/a.';
    const drawn: HTMLElement = draw(typed, 'plain');
    expect(drawn.textContent).toBe(typed);
    expect(drawn.querySelector('h1, strong')).toBeNull();
    const link: HTMLElement = screen.getByRole('link', { name: 'https://example.com/a' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('markdown written to hold or crash the page', () => {
  const format = (content: string): ChatTextFormat => formatOf({ message_type: 'markdown', content });

  it.each(['>', '> ', '- ', '1. ', '*_', '![', '[^', '~~*', '[a](', '`a', '|', 'a.', 'https://a.b/ '])('%j, over and over, is still drawn at once', (unit) => {
    const typed: string = unit.repeat(Math.floor(MARKDOWN_MAX_CHARS / unit.length));
    const started: number = performance.now();
    expect(draw(typed, format(typed)).textContent).not.toBe('');
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it('is shown as typed when it is longer than the bound', () => {
    expect(format('a'.repeat(MARKDOWN_MAX_CHARS))).toBe('markdown');
    expect(format('a'.repeat(MARKDOWN_MAX_CHARS + 1))).toBe('plain');
  });

  it('is not mistaken for a rule, or for quotes and lists as deep as people write them', () => {
    for (const typed of ['-'.repeat(60), '*'.repeat(60), '> > > > three replies deep', '- a\n  - b\n    - c']) expect(format(typed)).toBe('markdown');
  });
});

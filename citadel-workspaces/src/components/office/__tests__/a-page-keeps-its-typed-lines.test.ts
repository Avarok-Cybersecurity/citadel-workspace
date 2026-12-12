/**
 * A page draws each typed line on its own line.
 *
 * Reported by the owner: "Playground: …", "Book: …", "Docs: …" on three lines rendered as one line,
 * because CommonMark turns a single newline into a space. No mocks: the real MDX renderer and the
 * real component registry, rendered to markup (inside a router, as document links need one).
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { renderMdx } from '../render-mdx';
import { components } from '../mdxComponents';

const REPORTED: string = 'Playground: https://play.example.com\nBook: https://book.example.com\nDocs: https://docs.example.com';

async function draw(content: string): Promise<HTMLElement> {
  const host: HTMLElement = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(createElement(MemoryRouter, null, createElement('div', null, await renderMdx(content, components, 'http://localhost/'))));
  return host;
}

/** The text of `element` as a reader sees its lines: `<br>` ends one. */
function lines(element: Element): string[] {
  const copy: Element = element.cloneNode(true) as Element;
  copy.querySelectorAll('br').forEach((br: Element): void => { br.replaceWith('⏎'); });
  return (copy.textContent ?? '').split('⏎').map((line: string): string => line.trim());
}

describe('a page keeps its typed lines', () => {
  it('draws the reported three lines on three lines, in one paragraph', async () => {
    const drawn: HTMLElement = await draw(REPORTED);
    const paragraphs: NodeListOf<HTMLParagraphElement> = drawn.querySelectorAll('p');
    expect(paragraphs).toHaveLength(1);
    expect(lines(paragraphs[0])).toEqual([
      'Playground: https://play.example.com',
      'Book: https://book.example.com',
      'Docs: https://docs.example.com',
    ]);
  });

  it('keeps the links of each line', async () => {
    const drawn: HTMLElement = await draw(REPORTED);
    expect([...drawn.querySelectorAll('a')].map((a: HTMLAnchorElement) => a.textContent)).toEqual([
      'https://play.example.com', 'https://book.example.com', 'https://docs.example.com',
    ]);
  });

  it('keeps the newlines inside a code block as newlines, not line-break elements', async () => {
    const drawn: HTMLElement = await draw('```yaml\na: 1\nb: 2\n```');
    expect(drawn.querySelector('pre')?.textContent).toContain('a: 1');
    expect(drawn.querySelector('pre br')).toBeNull();
    expect(drawn.querySelector('pre')?.textContent).toContain('b: 2');
  });

  it('still separates paragraphs at a blank line', async () => {
    const drawn: HTMLElement = await draw('One\n\nTwo');
    expect([...drawn.querySelectorAll('p')].map((p: HTMLParagraphElement) => p.textContent)).toEqual(['One', 'Two']);
    expect(drawn.querySelector('br')).toBeNull();
  });

  it('breaks lines inside emphasis and inside a list item', async () => {
    const drawn: HTMLElement = await draw('**first\nsecond**\n\n- one\n  two');
    expect(drawn.querySelector('strong br')).not.toBeNull();
    expect(lines(drawn.querySelector('li') as HTMLLIElement)).toEqual(['one', 'two']);
  });
});

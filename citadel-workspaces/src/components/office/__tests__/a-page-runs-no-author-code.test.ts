/**
 * A page runs none of its author's code: every way of writing script into one is drawn as text.
 *
 * Before page-sanitize.ts, any member who could edit a page could run script in every reader's
 * browser. No mocks: the real MDX renderer and component registry, rendered to markup. Each attack
 * that would RUN sets a global; it must stay unset, and the attack's text must be what is shown.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { renderMdx } from '../render-mdx';
import { components } from '../mdxComponents';
import { PAGE_ELEMENT_ATTRIBUTES, isComponentName } from '../page-elements';

declare global {
  interface Window { pwned?: number }
}

async function draw(content: string): Promise<HTMLElement> {
  const host: HTMLElement = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(createElement(MemoryRouter, null, await renderMdx(content, components, 'http://localhost/')));
  return host;
}

afterEach((): void => { delete window.pwned; });

const PNG_1PX: string = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('code an author writes is shown, not run', () => {
  it.each([
    ['an event handler', '<img src="x" onError={() => { window.pwned = 1 }} />', 'img'],
    ['an expression in text', 'Hello {window.pwned = 1} world', null],
    ['dangerouslySetInnerHTML', '<div dangerouslySetInnerHTML={{ __html: "<b id=\'inj\'>x</b>" }} />', '#inj'],
    ['a script element', '<script>window.pwned = 1</script>', 'script'],
    ['an iframe', '<iframe src="https://evil.example/" />', 'iframe'],
    ['an inline style on raw HTML', '<div style={{ position: "fixed", inset: 0 }}>cover</div>', 'div[style]'],
    ['a style on a registered component', '<Card title="t" style={{ position: "fixed" }}>cover</Card>', '[style]'],
    ['an expression attribute on a registered component', '<Card title={(window.pwned = 1, "t")}>x</Card>', null],
    ['a spread attribute', '<Badge {...{ onClick: () => { window.pwned = 1 } }}>x</Badge>', null],
    ['an export', 'export const x = (window.pwned = 1)\n\n# Title', null],
    ['an import', 'import x from "https://evil.example/x.js"\n\n# Title', null],
  ])('%s', async (_name: string, attack: string, absent: string | null) => {
    const drawn: HTMLElement = await draw(attack);
    expect(window.pwned, 'the attack ran').toBeUndefined();
    if (absent !== null) expect(drawn.querySelector(absent), `${absent} reached the page`).toBeNull();
    const shown: string = (drawn.textContent ?? '').replace(/\s+/g, ' ');
    const firstLine: string = attack.split('\n')[0].replace(/\s+/g, ' ');
    expect(shown, 'the attack is not shown as text').toContain(firstLine);
  });

  it('an unregistered component still fails to render, and its attributes never run', async () => {
    await expect(draw('<SprintBoard onClick={(window.pwned = 1)} />')).rejects.toThrow(/SprintBoard/);
    expect(window.pwned).toBeUndefined();
  });
});

describe('addresses a page may not use are not drawn', () => {
  it.each([
    ['javascript:', '[go](javascript:window.pwned=1)'],
    ['data:text/html', '[go](data:text/html,<script>window.pwned=1</script>)'],
  ])('a %s link is shown as inert text', async (_scheme: string, link: string) => {
    const drawn: HTMLElement = await draw(link);
    expect(drawn.querySelector('a')).toBeNull();
    expect(drawn.querySelector('[data-inert-link]')?.textContent).toBe('go');
  });

  it.each([
    ['a javascript:', '![alt text](javascript:window.pwned=1)'],
    ['an SVG data:', '![alt text](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)'],
  ])('%s picture is replaced by its description', async (_scheme: string, picture: string) => {
    const drawn: HTMLElement = await draw(picture);
    expect(drawn.querySelector('img')).toBeNull();
    expect(drawn.querySelector('[data-inert-picture]')?.textContent).toBe('alt text');
  });
});

describe('what pages legitimately use keeps working', () => {
  it('registered components with literal attributes render as components', async () => {
    const drawn: HTMLElement = await draw('<Card title="Plan" description="Q1">Body</Card>\n\n<Badge variant="secondary">New</Badge>');
    expect(drawn.textContent).toContain('Plan');
    expect(drawn.textContent).not.toContain('<Card');
    expect(drawn.textContent).not.toContain('<Badge');
  });

  it('an app zone with a literal height is kept as a zone, not shown as text', async () => {
    const drawn: HTMLElement = await draw('<AppZone app="com.acme.kanban" zone="board" height={360} />');
    expect(drawn.textContent).not.toContain('<AppZone');
  });

  it('a picture written into an old page as a raster data address is still drawn', async () => {
    const drawn: HTMLElement = await draw(`![dot](${PNG_1PX})`);
    expect(drawn.querySelector('img')?.getAttribute('src')).toBe(PNG_1PX);
  });

  it('strikethrough, written by the pre-pass as <del>, still strikes', async () => {
    const drawn: HTMLElement = await draw('~~value < 5~~');
    expect(drawn.querySelector('del')?.textContent).toBe('value < 5');
  });

  it('every capitalised component in the registry is allowed, and nothing else is', () => {
    const registered: string[] = Object.keys(components).filter(isComponentName).sort();
    const allowed: string[] = Object.keys(PAGE_ELEMENT_ATTRIBUTES).filter(isComponentName).sort();
    expect(allowed).toEqual(registered);
  });
});

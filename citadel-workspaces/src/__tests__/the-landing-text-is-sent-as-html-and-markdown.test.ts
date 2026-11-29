/**
 * work.avarok.net is a single-page app, so a reader that runs no script used to get an empty
 * <div id="root"> and nothing else. index.html now carries the landing text itself, and
 * public/index.md is the same text as Markdown (the hosted Worker answers "/" with it when Accept
 * asks for text/markdown). Two copies of one text drift, and a drifted Markdown version is a page
 * that says something the site does not, so the copies are held to each other here. The route
 * table the router mounts is held to app-routes.tsx too: the Worker 404s every path not in it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ROUTE_PATHS from '../app-route-paths.json';

const ROOT: string = process.cwd();
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

/** The static landing block of index.html, as plain text, one entry per heading, paragraph or item. */
function htmlBlocks(html: string): string[] {
  const landing: string | undefined = /<main id="static-landing" data-route="\/">([\s\S]*?)<\/main>/.exec(html)?.[1];
  expect(landing, 'index.html has no <main id="static-landing" data-route="/"> inside #root').toBeDefined();
  return [...(landing ?? '').matchAll(/<(h1|p|li)>([\s\S]*?)<\/\1>/g)].map((m: RegExpMatchArray) =>
    (m[2] ?? '').replace(/<a href="([^"]+)">([^<]+)<\/a>/g, '[$2]($1)').replace(/\s+/g, ' ').trim());
}

/** The Markdown version's body, one entry per heading, paragraph or item, front matter left out. */
function markdownBlocks(md: string): string[] {
  const body: string = md.replace(/^---\n[\s\S]*?\n---\n/, '');
  return body.split('\n').map((line: string) => line.replace(/^(# |- )/, '').trim()).filter((line: string) => line !== '');
}

describe('the landing text', () => {
  it('is in the HTML every visitor is sent, inside #root, where the first render replaces it', () => {
    const html: string = read('index.html');
    expect(html).toMatch(/<div id="root"><main id="static-landing" data-route="\/">/);
    expect(htmlBlocks(html).length).toBeGreaterThanOrEqual(4);
  });

  it('says the same thing in its Markdown version, block for block', () => {
    expect(markdownBlocks(read('public/index.md'))).toEqual(htmlBlocks(read('index.html')));
  });

  it('makes the claim the structured data makes', () => {
    const html: string = read('index.html');
    const description: string | undefined = /"description": "Citadel Workspace is an open-source \(AGPL-3\.0\) team workspace\. ([^"]+)"/.exec(html)?.[1];
    expect(description, 'the JSON-LD description changed shape').toBeDefined();
    expect(htmlBlocks(html)[1]).toContain(description ?? '');
  });
});

describe('the route table', () => {
  it('is what app-routes.tsx mounts: every route but the catch-all comes from it', () => {
    const source: string = read('src/app-routes.tsx');
    const literal: string[] = [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map((m: RegExpMatchArray) => m[1] ?? '');
    expect(literal).toEqual(['*']);
    const named: string[] = [...source.matchAll(/path=\{ROUTE_PATHS\.(\w+)\}/g)].map((m: RegExpMatchArray) => m[1] ?? '');
    const table: string[] = Object.keys(ROUTE_PATHS).filter((k: string) => k !== '$comment');
    expect([...named].sort()).toEqual([...table].sort());
  });
});

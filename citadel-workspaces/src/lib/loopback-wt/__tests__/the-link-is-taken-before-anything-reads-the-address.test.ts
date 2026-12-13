// @vitest-environment node
/**
 * The `#wt=` link must leave the address before any other module could read it: ES modules run in
 * import order, so the bootstrap must be main.tsx's FIRST import. A static check, since the order
 * is a property of the entry file's text, not of any one module's behaviour.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MAIN: string = readFileSync(resolve(__dirname, '../../../main.tsx'), 'utf8');

describe('the entry module', () => {
  it('imports the #wt= bootstrap before anything else', () => {
    const first: string | undefined = MAIN.split('\n').find((line: string): boolean => /^\s*import\s/.test(line));
    expect(first?.replace(/\s*\/\/.*$/, '').trim()).toBe("import './lib/loopback-wt/bootstrap-wt-fragment'");
  });
});

/**
 * The Calendar's stylesheet only adds to the landing one (scripts/lib/lazy-stylesheet.mjs): a rule
 * the landing sheet holds verbatim, in the same context, is dropped from the lazy one; anything
 * else, a different value or a different media query, stays.
 */
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { dropRules, overrides, ruleKey, utilities, type Utility } from '../lib/lazy-stylesheet.mjs';

const LANDING: string = '.p-4{padding:1rem}@media (min-width:768px){.md\\:p-6{padding:1.5rem}}:root{--a:1}';

describe('the lazy stylesheet', () => {
  it('drops the rules the landing sheet already has, and keeps everything else', () => {
    const lazy: postcss.Root = postcss.parse('.p-4{padding:1rem}.w-14{width:3.5rem}@media (min-width:768px){.md\\:p-6{padding:1.5rem}.md\\:w-14{width:3.5rem}}:root{--calendar:2}');
    dropRules(lazy, postcss.parse(LANDING));
    expect(lazy.toString()).toBe('.w-14{width:3.5rem}@media (min-width:768px){.md\\:w-14{width:3.5rem}}:root{--calendar:2}');
  });

  it('keeps a rule whose context or declarations differ from the landing copy', () => {
    const lazy: postcss.Root = postcss.parse('@media (min-width:1024px){.p-4{padding:1rem}}.md\\:p-6{padding:1.5rem}.p-4{padding:2rem}');
    dropRules(lazy, postcss.parse(LANDING));
    expect(lazy.nodes).toHaveLength(3);
  });

  it('removes an at-rule it empties', () => {
    const lazy: postcss.Root = postcss.parse('@supports (display:grid){@media (min-width:768px){.md\\:p-6{padding:1.5rem}}}');
    dropRules(lazy, postcss.parse('@supports (display:grid){@media (min-width:768px){.md\\:p-6{padding:1.5rem}}}'));
    expect(lazy.toString()).toBe('');
  });

  it('names a rule by its context, selector and declarations', () => {
    const media: postcss.AtRule = postcss.parse('@media (min-width:768px){.a{b:c}}').first as postcss.AtRule;
    expect(ruleKey(media.first as postcss.Rule)).toBe('@media (min-width:768px){.a{b:c}}');
  });

  it('keeps on the landing page a class a later one of equal specificity may need to override', () => {
    // Tailwind's order: base utilities, then the transition's duration, then variants.
    const sheet: Map<string, Utility> = utilities(postcss.parse(
      '.w-14{width:3.5rem}.p-4{padding:1rem}.transition-x{transition-duration:150ms}.duration-200{transition-duration:200ms}'
      + '.hover\\:w-full:hover{width:100%}@media (min-width:768px){.md\\:w-full{width:100%}}'));
    const at = (name: string): Utility => sheet.get(name) as Utility;
    expect(overrides(at('w-14'), at('md:w-full'))).toBe(true);
    expect(overrides(at('transition-x'), at('duration-200'))).toBe(true);
    expect(overrides(at('w-14'), at('p-4'))).toBe(false);
    expect(overrides(at('md:w-full'), at('w-14'))).toBe(false);
    expect(overrides(at('w-14'), at('hover:w-full'))).toBe(false);
  });
});

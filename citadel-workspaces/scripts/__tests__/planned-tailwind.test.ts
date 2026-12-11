/**
 * The Calendar's stylesheet split plans on the first stylesheet, not when the PostCSS config
 * loads (scripts/lib/lazy-stylesheet.mjs): Vite loads that config for `vite preview` too, and
 * planning there stalled the preview server for seconds after it started answering. Planned,
 * Tailwind must behave exactly as if it had been configured directly, file dependencies included,
 * or the dev server would stop rebuilding when a source changes.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { afterEach, describe, expect, it } from 'vitest';
import { deferredPlan, dropLandingRules, plannedTailwind, type Plan } from '../lib/lazy-stylesheet.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A config whose content is one real file, so Tailwind reports a dependency on it. */
const configOver = (html: string): { config: Config; from: string } => {
  const dir: string = mkdtempSync(join(tmpdir(), 'planned-tailwind-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'page.html'), html);
  return { config: { content: [join(dir, '*.html')], theme: {}, plugins: [] }, from: join(dir, 'sheet.css') };
};

const messageKinds = (messages: postcss.Message[]): string[] => messages.map((m: postcss.Message): string => `${m.type}:${String(m.file ?? m.dir ?? '')}`).sort();

describe('the deferred Tailwind plan', () => {
  it('does nothing until a stylesheet asks for it, then plans once', async () => {
    const dir: string = mkdtempSync(join(tmpdir(), 'planned-tailwind-'));
    dirs.push(dir);
    const marker: string = join(dir, 'loaded');
    const configPath: string = join(dir, 'tailwind.config.cjs');
    writeFileSync(configPath, `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'x');\nmodule.exports = { content: [], theme: {}, plugins: [] };\n`);
    const plan: Plan = deferredPlan({ landingConfigPath: configPath, lazyConfigPath: configPath });
    expect(existsSync(marker)).toBe(false);
    const first: ReturnType<Plan> = plan();
    expect(plan()).toBe(first);
    expect((await first).kept).toEqual([]);
    expect(existsSync(marker)).toBe(true);
  });

  it('builds what Tailwind configured directly builds, and reports the same file dependencies', async () => {
    const { config, from }: { config: Config; from: string } = configOver('<div class="p-4 md:p-6 text-sm"></div>');
    const plan: Plan = (): ReturnType<Plan> => Promise.resolve({ landingConfig: config, kept: [] });
    const direct: postcss.Result = await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from });
    const planned: postcss.Result = await postcss([plannedTailwind(plan)]).process('@tailwind utilities;', { from });
    expect(planned.css).toContain('.md\\:p-6');
    expect(planned.css).toBe(direct.css);
    expect(messageKinds(planned.messages).length).toBeGreaterThan(0);
    expect(messageKinds(planned.messages)).toEqual(messageKinds(direct.messages));
  });
});

describe('a stylesheet with nothing for Tailwind to do', () => {
  // Planning is two full Tailwind builds; a sheet that needs none must never ask for one.
  const refuse: Plan = (): ReturnType<Plan> => { throw new Error('planned for a sheet that needs no Tailwind'); };

  it('is left alone without a plan, empty or plain (control: a Tailwind rule asks for the plan)', async () => {
    for (const css of ['', ':root { --a: 1px; }\n.x { color: red; }']) {
      const out: postcss.Result = await postcss([plannedTailwind(refuse)]).process(css, { from: '/x/sheet.css' });
      expect(out.css).toBe(css);
    }
    await expect(postcss([plannedTailwind(refuse)]).process('@tailwind utilities;', { from: '/x/sheet.css' })).rejects.toThrow('planned for a sheet');
    await expect(postcss([plannedTailwind(refuse)]).process('.y { margin: theme(spacing.2); }', { from: '/x/sheet.css' })).rejects.toThrow('planned for a sheet');
  });

  it("an emptied lazy sheet is not trimmed against a landing build (control: one with rules is)", async () => {
    const drop = dropLandingRules({ landing: '/nowhere/index.css', plan: refuse, lazy: ['/sheet.css'] });
    const out: postcss.Result = await postcss([drop]).process('', { from: '/x/sheet.css' });
    expect(out.css).toBe('');
    await expect(postcss([drop]).process('.z { color: red; }', { from: '/x/sheet.css' })).rejects.toThrow('planned for a sheet');
  });
});

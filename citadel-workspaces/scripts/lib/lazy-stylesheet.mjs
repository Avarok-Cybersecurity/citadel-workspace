import { readFileSync } from 'node:fs';
import fg from 'fast-glob';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import loadConfig from 'tailwindcss/loadConfig.js';

/**
 * A stylesheet that loads with one lazy surface (components/calendar/calendar.css) instead of in
 * the one every page downloads first. Tailwind builds it from the surface's sources alone, which
 * raises two problems this module solves.
 *
 * Copies. It re-emits every utility the surface shares with the rest of the app. Loaded after the
 * landing sheet, a copy of `.p-4` would beat the landing `md:p-6` on any element carrying both,
 * anywhere in the app, once the surface had loaded once. So every rule the landing sheet holds
 * verbatim is dropped from the lazy one (`dropLandingRules`): the lazy sheet only adds.
 *
 * Order. Tailwind orders utilities so that, at equal specificity, the one that should win comes
 * later: `md:w-full` after `w-14`, `duration-200` after `transition-[…]`. A class only the lazy
 * sheet holds lands after the whole landing sheet, so it would beat a landing class the same
 * element carries that Tailwind meant to come after it. Which classes share an element is not
 * knowable from the sources (classes are composed across files), so `lazySheetPlan` keeps on the
 * landing page every lazy-only class that ANY landing class the surface uses could need to
 * follow: same specificity, a property in common with a different value, ordered after it. Those
 * keep their Tailwind position; what moves is only what nothing can need to override.
 */

const classOf = (selector) => {
  let found = null;
  selectorParser((s) => { s.walkClasses((n) => { if (found === null) found = n.value; }); }).processSync(selector);
  return found;
};

const specificityOf = (selector) => {
  let classes = 0;
  let elements = 0;
  selectorParser((s) => {
    s.walk((n) => {
      const pseudoElement = n.type === 'pseudo' && n.value.startsWith('::');
      if (n.type === 'class' || n.type === 'attribute' || (n.type === 'pseudo' && !pseudoElement)) classes += 1;
      if (n.type === 'tag' || pseudoElement) elements += 1;
    });
  }).processSync(selector);
  return `${classes},${elements}`;
};

/** Every class a sheet styles, with its Tailwind position, specificity and declarations. */
export function utilities(root) {
  const found = new Map();
  root.walkRules((rule) => {
    const name = classOf(rule.selector);
    if (name === null) return;
    const entry = found.get(name) ?? { order: found.size, specificity: specificityOf(rule.selector), props: new Map() };
    rule.walkDecls((d) => { if (!d.prop.startsWith('--tw')) entry.props.set(d.prop, d.value); });
    found.set(name, entry);
  });
  return found;
}

/** Whether two declarations can overwrite one another: the same property, or a shorthand and its part. */
const touches = (a, b) => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`)
  || (a.endsWith('radius') && b.endsWith('radius')) || (a.endsWith('gap') && b.endsWith('gap'))
  || (a === 'inset' && /^(top|right|bottom|left)$/.test(b)) || (b === 'inset' && /^(top|right|bottom|left)$/.test(a));

/** Whether `late`, where both apply, wins over `early` only by coming after it. */
export const overrides = (early, late) => early.specificity === late.specificity && late.order > early.order
  && [...early.props].some(([p, v]) => [...late.props].some(([q, w]) => touches(p, q) && v !== w));

const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const usedIn = (text, name) => new RegExp(`(^|[\\s'"\`])${escape(name)}($|[\\s'"\`])`).test(text);

const build = async (config) => (await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined })).root;

/**
 * The landing sheet's Tailwind config, with the lazy-only classes that must keep their position
 * safelisted into it. `landingConfigPath` excludes the lazy sources from its content;
 * `lazyConfigPath`'s content is those sources.
 */
export async function lazySheetPlan({ landingConfigPath, lazyConfigPath }) {
  const landing = loadConfig(landingConfigPath);
  const lazySources = loadConfig(lazyConfigPath).content;
  const everything = utilities(await build({ ...landing, content: landing.content.filter((c) => !c.startsWith('!')) }));
  const onLanding = utilities(await build(landing));
  const text = fg.sync(lazySources).filter((f) => !/__tests__|\.test\./.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
  const used = [...everything.keys()].filter((name) => usedIn(text, name));
  const shared = used.filter((name) => onLanding.has(name)).map((name) => everything.get(name));
  const keep = used.filter((name) => !onLanding.has(name) && shared.some((late) => overrides(everything.get(name), late)));
  return { landingConfig: { ...landing, safelist: [...(landing.safelist ?? []), ...keep] }, kept: keep };
}

/**
 * The plan, made on the first stylesheet that needs it. Vite loads the PostCSS config for every
 * command, `vite preview` included, where no CSS is processed; planning at load cost each of them
 * two Tailwind builds before anything was served.
 */
export function deferredPlan(paths) {
  let planned = null;
  return () => (planned ??= lazySheetPlan(paths));
}

const TAILWIND_AT_RULES = new Set(['tailwind', 'apply', 'config', 'layer', 'screen', 'variants']);

/**
 * Whether a stylesheet has anything for Tailwind to do: a Tailwind at-rule, or `theme()` or
 * `screen()` in a value. One without (a plain sheet, or one the test runner has emptied) must not
 * cost a plan: planning is two full Tailwind builds, about seven seconds, which every test that
 * imports the Calendar's stylesheet used to pay for an empty string.
 */
export function needsTailwind(root) {
  let needed = false;
  root.walkAtRules((at) => { if (TAILWIND_AT_RULES.has(at.name)) needed = true; });
  if (!needed) root.walkDecls((decl) => { if (/\b(theme|screen)\(/.test(decl.value)) needed = true; });
  return needed;
}

/** Tailwind, run with the planned landing config; Tailwind's file dependencies reach the caller. */
export function plannedTailwind(plan) {
  return {
    postcssPlugin: 'planned-tailwind',
    async Once(root, { result }) {
      if (!needsTailwind(root)) return;
      const { landingConfig } = await plan();
      const out = await postcss([tailwindcss(landingConfig)]).process(root, { ...result.opts, map: false });
      if (out.root !== root) root.removeAll().append(out.root.nodes);
      result.messages.push(...out.messages);
    },
  };
}

/** A rule's identity: the at-rules around it, its selector and its declarations, as written. */
export function ruleKey(rule) {
  const around = [];
  for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
    if (parent.type === 'atrule') around.unshift(`@${parent.name} ${parent.params}`);
  }
  return `${around.join(' ')}{${rule.selector}{${(rule.nodes ?? []).map(String).join(';')}}}`;
}

/** Removes from `root` every rule `landing` also holds, then any at-rule left empty. */
export function dropRules(root, landing) {
  const keys = new Set();
  landing.walkRules((rule) => { keys.add(ruleKey(rule)); });
  root.walkRules((rule) => { if (keys.has(ruleKey(rule))) rule.remove(); });
  let emptied = true;
  while (emptied) {
    emptied = false;
    root.walkAtRules((at) => { if (at.nodes !== undefined && at.nodes.length === 0) { at.remove(); emptied = true; } });
  }
}

/** The PostCSS plugin: trims each `lazy` stylesheet (a path suffix) against the landing one. */
export function dropLandingRules({ landing, plan, lazy }) {
  return {
    postcssPlugin: 'drop-landing-rules',
    async OnceExit(root, { result }) {
      const from = (result.opts.from ?? '').replace(/\\/g, '/').split('?')[0];
      // Nothing left to trim (an emptied sheet) needs neither the plan nor the landing build.
      if (!lazy.some((suffix) => from.endsWith(suffix)) || root.nodes.length === 0) return;
      const { landingConfig } = await plan();
      const built = await postcss([tailwindcss(landingConfig), autoprefixer()]).process(readFileSync(landing, 'utf8'), { from: landing });
      dropRules(root, built.root);
    },
  };
}

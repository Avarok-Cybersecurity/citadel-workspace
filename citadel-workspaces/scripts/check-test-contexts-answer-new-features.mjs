/**
 * Every browser context an integration spec opens answers the "What's new" slideshow.
 *
 * The slideshow opens once per new account, over the workspace, and while it is open the rest of
 * the page is aria-hidden. It failed specs four ways, each answered in the spec where it struck
 * (issue #553): actions waited behind it, a "is the tree drawn?" check read no and a space was
 * created one level too deep, a dialog sweep pressed its Pause button, and an answer raced a page
 * the test had closed. The answer is now given once, in every page of every context, by
 * lib/test-context.ts (openContext) and, for @playwright/test's own context, by
 * fixtures/answered-test.ts. This gate refuses any other way to get a context:
 *
 *   - `.newContext(` anywhere but lib/test-context.ts;
 *   - `launchPersistentContext(`, and `browser.newPage(` (an implicit context);
 *   - `test` imported from '@playwright/test' anywhere but fixtures/answered-test.ts;
 *   - the unanswered context (openContextShowingNewFeatures) anywhere but the slideshow's own spec.
 *
 * It also requires the two answering sites to still answer, and before reading the tree it plants
 * each rule's violation in memory and requires it found, and the same line in a comment not found:
 * a rule that cannot see its own violation fails the gate.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'integration-tests', 'src');
const FACTORY = 'lib/test-context.ts';
const FIXTURE = 'fixtures/answered-test.ts';
const SLIDESHOW_SPEC = 'tests/new-features.test.ts';

const RULES = [
  { name: 'a context opened without openContext', re: /\.newContext\(/, allowedIn: [FACTORY],
    plant: 'const c = await browser.newContext();' },
  { name: 'a persistent context', re: /launchPersistentContext\(/, allowedIn: [],
    plant: 'const c = await chromium.launchPersistentContext(dir);' },
  { name: "a page in the browser's implicit context", re: /\bbrowser\w*\.newPage\(/i, allowedIn: [],
    plant: 'const page = await browser.newPage();' },
  { name: "@playwright/test's unanswered `test`", re: /^import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*'@playwright\/test'/, allowedIn: [FIXTURE],
    plant: "import { test, expect } from '@playwright/test';" },
  { name: 'the unanswered context outside the slideshow spec', re: /\bopenContextShowingNewFeatures\(/, allowedIn: [FACTORY, SLIDESHOW_SPEC],
    plant: 'const c = await openContextShowingNewFeatures(browser);' },
];

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);

export function violations(path, source) {
  const found = [];
  source.split('\n').forEach((line, index) => {
    if (isComment(line)) return;
    for (const rule of RULES) {
      if (!rule.allowedIn.includes(path) && rule.re.test(line)) found.push(`${path}:${index + 1}: ${rule.name}\n      ${line.trim()}`);
    }
  });
  return found;
}

function rulesSeeTheirOwnViolations() {
  const blind = RULES.filter((rule) => violations('tests/planted.ts', rule.plant).length !== 1);
  const noisy = RULES.filter((rule) => violations('tests/planted.ts', `  // ${rule.plant}`).length !== 0);
  return [...blind.map((r) => `cannot see its own violation: ${r.name}`), ...noisy.map((r) => `reports a comment: ${r.name}`)];
}

const ANSWERING = [
  { path: FACTORY, must: [/context\.addInitScript\(answerNewFeaturesOnMount\)/, /await answerNewFeaturesIn\(context\)/, /'\[data-testid="slideshow-skip"\]'/] },
  { path: FIXTURE, must: [/await answerNewFeaturesIn\(context\)/] },
];

function answeringSitesStillAnswer() {
  return ANSWERING.flatMap(({ path, must }) => {
    const source = readFileSync(join(SRC, path), 'utf-8');
    return must.filter((re) => !re.test(source)).map((re) => `${path} no longer does ${re}`);
  });
}

function tsFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === 'node_modules' || name === '__tests__') return [];
    if (statSync(full).isDirectory()) return tsFiles(full);
    return name.endsWith('.ts') ? [full] : [];
  });
}

const problems = [...rulesSeeTheirOwnViolations(), ...answeringSitesStillAnswer()];
if (problems.length > 0) {
  console.error(`\n  The gate itself is broken:\n    ${problems.join('\n    ')}\n`);
  process.exit(1);
}

const files = tsFiles(SRC);
const found = files.flatMap((full) => violations(relative(SRC, full), readFileSync(full, 'utf-8')));
if (found.length > 0) {
  console.error(
    `\n  ${found.length} way(s) to a browser context that leaves the "What's new" slideshow up:\n\n    ${found.join('\n    ')}\n\n` +
    "  Open contexts with openContext (lib/test-context.ts) and take `test` from fixtures/answered-test.ts.\n" +
    '  Only the slideshow\'s own spec may see it (openContextShowingNewFeatures).\n',
  );
  process.exit(1);
}

console.log(`  ${files.length} integration source files open contexts that answer the slideshow  ok`);

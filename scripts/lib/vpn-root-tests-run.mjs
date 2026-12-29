/**
 * The VPN helper's root tests that a workflow leaves out, or that its runner (vpn-root-tests.sh)
 * would not find. A root test without `#[ignore]` runs as an ordinary user in every `cargo test`,
 * and in no list of the runner's.
 */

/** @param {string} text @returns {string[]} the test files each `tests:`/`TESTS:` line names */
function named(text) {
  return [...text.matchAll(/^\s*(?:tests|TESTS): ((?:linux|macos)_.*)$/gm)].map((m) => m[1].trim().split(/\s+/)).flat();
}

/**
 * @param {{name: string, text: string}[]} tests the root test files, without `.rs`
 * @param {{file: string, text: string, systems: string[]}[]} workflows
 * @returns {string[]}
 */
export function rootTestFindings(tests, workflows) {
  const findings = tests
    .filter(({ text }) => !/^#\[ignore/m.test(text) || (text.match(/^#\[(tokio::)?test\b/gm) ?? []).length !== (text.match(/^#\[ignore/gm) ?? []).length)
    .map(({ name }) => `${name}: every root test is #[ignore]d, for the runner that lists those`);
  for (const { file, text, systems } of workflows) {
    const runs = named(text);
    if (runs.length === 0) findings.push(`${file} names no root tests`);
    for (const { name } of tests.filter((t) => systems.some((s) => t.name.startsWith(`${s}_`)))) {
      if (!runs.includes(name)) findings.push(`${file} does not run ${name}`);
    }
  }
  return findings;
}

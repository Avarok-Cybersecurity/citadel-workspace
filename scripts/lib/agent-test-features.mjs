/** The features of the agent's crates that hand a test the agent's insides; none belongs in an agent anyone installs. */
export const TEST_FEATURES = ['test-seams', 'fake-os', 'localhost-testing'];

/**
 * What is wrong with an agent built as `tree` says: `cargo tree --prefix none -f '{p} [{f}]'` over its
 * normal and build dependencies. A list without the agent's library proves nothing, so it is wrong too.
 */
export function testFeatureFindings(tree) {
  const crates = [...new Set(tree.split('\n'))].map((line) => /^(\S+) v.*\[([^\]]*)\]/.exec(line)).filter(Boolean);
  if (!crates.some(([, name]) => name === 'citadel-internal-service')) return ["cargo listed no citadel-internal-service: the agent's features were not read"];
  return crates.flatMap(([, name, features]) => features.split(',').filter((f) => TEST_FEATURES.includes(f)).map((f) => `${name} has ${f}`));
}

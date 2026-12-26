/**
 * What publishing a folder's crates to crates.io would take: the order, the versions that must
 * move first, and what crates.io would refuse or silently lose. Pure, over `cargo metadata`.
 */

/** The workspace's crates, with the dependencies that matter here: local and git ones. */
export function cratesOf(metadata) {
  const members = new Set(metadata.workspace_members);
  return metadata.packages.filter((p) => members.has(p.id)).map((p) => ({
    name: p.name,
    version: p.version,
    publishable: p.publish === null,
    deps: p.dependencies.filter((d) => d.path || d.source?.startsWith('git+')).map((d) => ({
      name: d.name, kind: d.kind, hasVersion: d.req !== '*', ...(d.path ? {} : { git: d.source }),
    })),
  }));
}

/** cargo strips a dev-dependency that has no version when it packages; every other one must resolve. */
const isPublished = (d) => d.kind !== 'dev' || d.hasVersion;

function blockersOf(crates, byName) {
  return crates.flatMap((c) => c.deps.filter(isPublished).flatMap((d) => {
    if (d.git) return d.hasVersion ? [] : [`${c.name} -> ${d.name}: a git dependency with no version cannot be published`];
    if (!d.hasVersion) return [`${c.name} -> ${d.name}: a path dependency needs a version`];
    return byName.get(d.name)?.publishable === false ? [`${c.name} -> ${d.name}: ${d.name} is publish = false`] : [];
  }));
}

/** Kahn's algorithm; `stuck` is what a cycle holds back. */
function order(crates) {
  const names = new Set(crates.map((c) => c.name));
  const waiting = new Map(crates.map((c) => [c.name, new Set(c.deps.filter((d) => isPublished(d) && d.name !== c.name && names.has(d.name)).map((d) => d.name))]));
  const done = [];
  for (;;) {
    const next = [...waiting].filter(([, deps]) => deps.size === 0).map(([name]) => name).sort()[0];
    if (next === undefined) return { done, stuck: [...waiting.keys()].sort() };
    done.push(next);
    waiting.delete(next);
    for (const deps of waiting.values()) deps.delete(next);
  }
}

/**
 * @param {ReturnType<typeof cratesOf>} all
 * @param {{ published: Map<string, Set<string>>, differs: Set<string> }} facts the versions
 *   crates.io has, and the crates whose local contents differ from their published version
 */
export function planPublish(all, { published, differs }) {
  const byName = new Map(all.map((c) => [c.name, c]));
  const crates = all.filter((c) => c.publishable);
  const blockers = blockersOf(crates, byName);
  const { done, stuck } = order(crates);
  if (stuck.length > 0) blockers.push(`a dependency cycle holds back ${stuck.join(', ')}`);
  const bumped = new Map();
  const waits = new Map();
  for (const name of done) {
    const c = byName.get(name);
    const through = c.deps.filter((d) => d.kind !== 'dev' && (bumped.has(d.name) || waits.has(d.name))).map((d) => d.name);
    if (!published.get(name)?.has(c.version)) {
      if (through.length > 0) waits.set(name, through);
    } else if (differs.has(name)) bumped.set(name, `its contents differ from the published ${c.version}`);
    else if (through.length > 0) bumped.set(name, `it depends on ${through.join(', ')}, which must move`);
  }
  return {
    order: done,
    publish: done.filter((name) => !published.get(name)?.has(byName.get(name).version) && !waits.has(name)),
    waits: [...waits].map(([name, on]) => ({ name, on })),
    bump: [...bumped].map(([name, reason]) => ({ name, version: byName.get(name).version, reason })),
    isNew: done.filter((name) => published.get(name)?.size === 0),
    blockers,
  };
}

/**
 * The crates this workspace builds from a git source while crates.io users get the registry's:
 * `[patch]` is read only from the workspace being built, never from a published dependency.
 */
export function patchedReach(metadata) {
  const publishable = new Set(cratesOf(metadata).filter((c) => c.publishable).map((c) => c.name));
  const nameOf = new Map(metadata.packages.map((p) => [p.id, p.name]));
  const users = new Map();
  for (const { id, deps } of metadata.resolve.nodes) {
    for (const d of deps.filter((x) => x.dep_kinds.some((k) => k.kind !== 'dev'))) users.set(d.pkg, [...(users.get(d.pkg) ?? []), id]);
  }
  return metadata.packages.filter((p) => p.source?.startsWith('git+')).map((p) => {
    const seen = new Set();
    const queue = [p.id];
    while (queue.length > 0) for (const id of users.get(queue.pop()) ?? []) if (!seen.has(id)) { seen.add(id); queue.push(id); }
    const reaches = [...new Set([...seen].map((id) => nameOf.get(id)))].filter((n) => publishable.has(n)).sort();
    return { crate: p.name, version: p.version, source: p.source, reaches };
  });
}

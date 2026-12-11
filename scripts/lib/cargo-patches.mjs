// The root manifest's `[patch.crates-io]` against every other workspace that resolves a patched
// crate. A `[patch]` applies only in the workspace that declares it, so each workspace needs its
// own copy, and each copy is a second source that can drift from the first.

/** `[patch.crates-io]` entries as crate -> spec, whitespace-normalised so layout is not drift. */
export function patchEntries(manifest) {
  const entries = new Map();
  let inPatch = false;
  for (const raw of manifest.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inPatch = line === '[patch.crates-io]';
      continue;
    }
    if (!inPatch || line === '' || line.startsWith('#')) continue;
    const entry = /^([A-Za-z0-9_-]+)\s*=\s*(\{.*\})\s*$/.exec(line);
    if (entry) entries.set(entry[1], entry[2].replace(/\s+/g, ' '));
  }
  return entries;
}

/** Every `[[package]]` of a Cargo.lock with its source ('' for a path or workspace member). */
export function lockPackages(lock) {
  return lock
    .split(/^\[\[package\]\]$/m)
    .slice(1)
    .map((block) => ({
      name: /^name = "([^"]*)"$/m.exec(block)?.[1] ?? '',
      source: /^source = "([^"]*)"$/m.exec(block)?.[1] ?? '',
    }));
}

/** The lock source a git patch spec resolves to, up to the full commit: `git+<url>?rev=<rev>#`. */
export function expectedSource(spec) {
  const git = /git\s*=\s*"([^"]+)"/.exec(spec)?.[1];
  const rev = /rev\s*=\s*"([^"]+)"/.exec(spec)?.[1];
  return git && rev ? `git+${git}?rev=${rev}#` : null;
}

/**
 * Problems with one workspace, judged against the root's patches. A workspace whose lock resolves
 * a crate the root patches must declare the identical patch, and its lock must resolve that crate
 * from the patched source (a manifest edited without relocking is the same drift, one file later).
 * Returns the problems and how many patched crates were checked, so a pass can say what it saw.
 */
export function auditWorkspace(rootPatches, { manifestPath, manifestText, lockPath, lockText }) {
  const problems = [];
  let checked = 0;
  const own = patchEntries(manifestText);
  const packages = lockPackages(lockText);
  for (const [crate, spec] of rootPatches) {
    const resolved = packages.filter((p) => p.name === crate);
    if (resolved.length === 0) continue;
    checked += 1;
    const ownSpec = own.get(crate);
    if (ownSpec === undefined) {
      problems.push(`${manifestPath}: resolves ${crate} (${lockPath}) but has no [patch.crates-io] entry for it; the root has ${crate} = ${spec}`);
    } else if (ownSpec !== spec) {
      problems.push(`${manifestPath}: patches ${crate} as ${ownSpec}; the root patches it as ${spec}`);
    }
    const source = expectedSource(spec);
    for (const p of resolved) {
      if (source && !p.source.startsWith(source)) {
        problems.push(`${lockPath}: resolves ${crate} from "${p.source || '(no source)'}", not the patched ${source}…`);
      }
    }
  }
  return { problems, checked };
}

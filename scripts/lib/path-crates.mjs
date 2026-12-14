/** Reading `cargo tree --prefix none` for the crates that are folders of this repository. Pure. */

/** The directories of the path dependencies in the output (the crate itself included), each once. */
export function pathCrates(tree) {
  return [...new Set([...tree.matchAll(/^\S+ v\S+ (?:\(proc-macro\) )?\((\/[^)]+)\)/gm)].map((m) => m[1]))].sort();
}

/** The crates no listed path covers: a path covers a crate by being it, its src/, or a folder above it. */
export function cratesOutside(crates, listed) {
  const covers = (path, crate) => path === crate || path === `${crate}/src` || crate.startsWith(`${path.replace(/\/$/, '')}/`);
  return crates.filter((crate) => !listed.some((path) => covers(path, crate)));
}

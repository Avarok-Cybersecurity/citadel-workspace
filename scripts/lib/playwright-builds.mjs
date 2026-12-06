/**
 * Which Playwright browser builds are a stamp input. Pure.
 *
 * The browser cache (~/Library/Caches/ms-playwright on macOS) is shared by every checkout and
 * every session on the machine. Keying stamps on its whole listing meant that another session
 * installing an unrelated build mid-run changed the key, and a push was refused after every
 * check had passed. The browser gates drive only the builds the lockfile's Playwright pins, so
 * those builds, and whether each is installed, are the input.
 */

/** The build directories browsers.json pins for a default install (`chromium_headless_shell-1217`). */
export function pinnedBuilds(browsersJson) {
  const dirs = new Set();
  for (const { name, revision, installByDefault, revisionOverrides } of JSON.parse(browsersJson).browsers) {
    if (!installByDefault) continue;
    const dir = name.replace(/-/g, '_');
    for (const rev of [revision, ...Object.values(revisionOverrides ?? {})]) dirs.add(`${dir}-${rev}`);
  }
  return [...dirs].sort();
}

/** The world entry: each pinned build and whether the cache holds it. Nothing else in the cache counts. */
export function installedEntry(pinned, installedNames) {
  if (pinned.length === 0) return 'no pinned builds';
  const have = new Set(installedNames);
  return pinned.map((dir) => `${dir}:${have.has(dir) ? 'present' : 'absent'}`).join(',');
}

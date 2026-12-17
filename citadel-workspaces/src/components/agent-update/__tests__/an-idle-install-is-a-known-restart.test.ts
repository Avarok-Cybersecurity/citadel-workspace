/**
 * The page's idle install (use-idle-install.ts) restarts the agent as "Restart to update" does, so
 * it must go through the same controller: only then does the page know the agent's absence is the
 * install (restart-phase.ts) and say "Updating" instead of "Open Citadel from the menu bar". It sent
 * `UpdateApply` itself before, and the restart looked like a lost agent.
 *
 * Read from the source, as leader-client-lifecycle.test.ts does: the hook needs a leader tab, a
 * BroadcastChannel and the updater's stores to reach this line, and the property is structural.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const source: string = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'use-idle-install.ts'), 'utf8');

describe('the idle install', () => {
  it('starts through the restart controller, with the live ports "Restart to update" uses', () => {
    expect(source).toMatch(/restartToUpdate\(version, settings\.current, LIVE_RESTART_PORTS\)/);
  });

  it('does not ask the agent to install behind the controller\'s back', () => {
    expect(source).not.toMatch(/askUpdater\(\s*'UpdateApply'/);
  });
});

/**
 * The page's idle install (use-idle-install.ts) is the update's one press without the press
 * (lib/update/start-update.ts), so the agent is asked through the window's restart controller
 * (the watcher registers it: install-through-restart.ts): only then does the page know the agent's
 * absence is the install (restart-phase.ts) and say "Updating" instead of "Open Citadel from the
 * menu bar", and only then is a newer page build taken with it. It sent `UpdateApply` itself
 * before, and the restart looked like a lost agent.
 *
 * Read from the source, as leader-client-lifecycle.test.ts does: the hook needs a leader tab, a
 * BroadcastChannel and the updater's stores to reach this line, and the property is structural.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here: string = dirname(fileURLToPath(import.meta.url));
const source: string = readFileSync(join(here, '..', 'use-idle-install.ts'), 'utf8');
const watcher: string = readFileSync(join(here, '..', 'AgentUpdateWatcher.tsx'), 'utf8');

describe('the idle install', () => {
  it('starts as the one press does, naming the version and what the agent runs', () => {
    expect(source).toMatch(/startUpdate\(\{ version, from: settings\.current \}\)/);
  });

  it('reaches the agent through the restart controller, with the live ports', () => {
    expect(watcher).toMatch(/agentInstaller\.set\(installThroughRestart\(LIVE_RESTART_PORTS,/);
  });

  it('does not ask the agent to install behind the controller\'s back', () => {
    expect(source).not.toMatch(/askUpdater\(\s*'UpdateApply'/);
  });
});

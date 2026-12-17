import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentRunCommand, AGENT_DATA_DIRECTORY_NAME } from '../agent-download';

// The agent has no default backend and no default data directory: it refuses to start without
// both (citadel-workspace-internal-service/src/startup_config.rs). The command the page shows
// must therefore name the directory, and the same one the installers use, so an account made
// from the terminal is the one the installed agent finds.
describe('the run command names the account directory', () => {
  const page: string = 'https://work.example.com';

  it('is the directory every installer passes (Info.plist CitadelAgentDataDirectoryName)', () => {
    const plist: string = readFileSync(join(process.cwd(), '..', 'apps', 'macos-agent', 'Info.plist'), 'utf8');
    const value: string | undefined = /<key>CitadelAgentDataDirectoryName<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
    expect(value, 'Info.plist has no CitadelAgentDataDirectoryName').toBeDefined();
    expect(AGENT_DATA_DIRECTORY_NAME).toBe(value);
  });

  it('passes it under the home directory, in the form each platform\'s shell expands', () => {
    const unix: string = agentRunCommand({ platform: 'macos-arm64', pageOrigin: page, loopbackOrigin: undefined, tenantDomain: 'work.avarok.net' });
    expect(unix).toContain(`--backend filesystem --data-dir ~/${AGENT_DATA_DIRECTORY_NAME}`);
    const windows: string = agentRunCommand({ platform: 'windows-x64', pageOrigin: page, loopbackOrigin: undefined, tenantDomain: 'work.avarok.net' });
    expect(windows).toContain(`--backend filesystem --data-dir "$env:USERPROFILE\\${AGENT_DATA_DIRECTORY_NAME}"`);
  });
});

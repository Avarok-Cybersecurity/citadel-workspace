import { agentRunCommand, type AgentPlatform } from '@/lib/agent-download';
import { readLoopbackAgentOrigin } from '@/lib/websocket-service/resolve-url';
import { pageTenantDomain } from '@/lib/deployment/page-meta';

/**
 * The command that starts the agent for this page. Derived from the page, so the command is right
 * for THIS deployment: the origin that may drive the agent (see agentRunCommand). Linux's form
 * when the device has no build: it is the one shown beside the archives someone on another
 * machine would fetch.
 */
export function runCommandForThisPage(candidates: readonly AgentPlatform[]): string {
  return agentRunCommand({
    platform: candidates[0] ?? 'linux-x64',
    pageOrigin: window.location.origin,
    loopbackOrigin: readLoopbackAgentOrigin(document),
    tenantDomain: pageTenantDomain(),
  });
}

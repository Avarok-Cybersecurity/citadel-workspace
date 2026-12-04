/**
 * The in-page agent's dedicated Worker: the agent from citadel-workspace-client-ts/agent-pkg (the
 * pkg CI builds, never a local one). The page posts `start` as soon as it creates the worker,
 * before the module has loaded, so everything posted meanwhile is queued and handed to `attach`,
 * which replays it and takes over. The agent repo's worker/agent-worker.js does the same.
 */
interface AgentScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: { kind: 'fatal'; reason: string }): void;
}

const scope: AgentScope = self as unknown as AgentScope;
const early: unknown[] = [];
scope.onmessage = (event: MessageEvent<unknown>): void => { early.push(event.data); };

try {
  const agent: typeof import('../../../../citadel-workspace-client-ts/agent-pkg/citadel_internal_service_wasm_agent.js') =
    await import('../../../../citadel-workspace-client-ts/agent-pkg/citadel_internal_service_wasm_agent.js');
  // The binary by a URL Vite resolves at build time: emitted beside the worker's chunk, hashed.
  await agent.default({
    module_or_path: new URL('../../../../citadel-workspace-client-ts/agent-pkg/citadel_internal_service_wasm_agent_bg.wasm', import.meta.url),
  });
  agent.attach(early);
} catch (err: unknown) {
  scope.postMessage({ kind: 'fatal', reason: `the agent module failed to load: ${String(err)}` });
}

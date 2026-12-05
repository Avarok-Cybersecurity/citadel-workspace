/**
 * Whether an error is, or was caused by, one of the agent library's typed refusals
 * (`AgentLeaseHeldError`, `AgentStoreHeldError`). The client that opens the transport rethrows
 * what it caught as a new Error, with the refusal as its `cause`, and a refusal that crossed the
 * WASM client keeps its name but not its class; so the chain is walked and the name compared.
 */
export function isAgentRefusal(error: unknown, name: string): boolean {
  const seen: Set<unknown> = new Set<unknown>();
  for (let e: unknown = error; e instanceof Error && !seen.has(e); e = (e as Error & { readonly cause?: unknown }).cause) {
    if (e.name === name) return true;
    seen.add(e);
  }
  return false;
}

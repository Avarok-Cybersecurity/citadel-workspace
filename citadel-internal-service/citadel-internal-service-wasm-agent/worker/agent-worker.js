// The in-page agent's dedicated Worker (docs/IN-PAGE-AGENT.md). The page posts `start` as
// soon as it creates the worker, before the wasm module has loaded, so everything posted
// meanwhile is queued here and handed to `attach`, which replays it and takes over.
// Built with: wasm-pack build citadel-internal-service-wasm-agent --target web, served as
// ./agent-pkg/ beside this script.
const early = [];
self.onmessage = (event) => early.push(event.data);

try {
    const agent = await import('./agent-pkg/citadel_internal_service_wasm_agent.js');
    await agent.default();
    agent.attach(early);
} catch (err) {
    self.postMessage({ kind: 'fatal', reason: `the agent module failed to load: ${err}` });
}

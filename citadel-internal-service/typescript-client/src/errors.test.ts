/**
 * What crosses `init` when the page's agent cannot start: the agent's typed refusals unchanged,
 * so the page's held-store and lease-held fallbacks can branch on them, and anything else
 * wrapped with what it wraps as `cause`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { initFailure, wrapError } from './errors.js';
import { AgentLeaseHeldError, AgentStoreHeldError } from './transport/agent-errors.js';
import { InternalServiceWasmClient } from './InternalServiceWasmClient.js';
import type { AgentTransport } from './transport/agent-transport.js';

describe('init failures', () => {
    // Control: wrap every error in `initFailure` → the typed error is no longer what is thrown.
    it("passes the agent's held-store and lease-held refusals through unchanged", () => {
        const held = new AgentStoreHeldError('opfs:citadel');
        assert.equal(initFailure(held), held);
        assert.ok(initFailure(held) instanceof AgentStoreHeldError);
        const lease = new AgentLeaseHeldError('generation 3');
        assert.equal(initFailure(lease), lease);
    });

    it('wraps anything else, keeping the original as its cause', () => {
        const original = new TypeError('socket refused');
        const wrapped = initFailure(original);
        assert.notEqual(wrapped, original);
        assert.match(wrapped.message, /^Failed to initialize WASM client: TypeError: socket refused$/);
        assert.equal((wrapped as Error & { cause?: unknown }).cause, original);
        assert.equal(wrapError('outer', 'a string').cause, 'a string');
    });

    // Control: build `init`'s error with a plain `new Error(...)` again → the cause is gone.
    it("init's own failure keeps what failed underneath it", async () => {
        // No WASM loads under node (the glue is a build artefact the browser fetches), so `init`
        // fails before the transport is reached: its real catch path, end to end.
        const errors: Error[] = [];
        const transport: AgentTransport = {
            kind: 'worker',
            connect: async () => assert.fail('the transport is reached only after the WASM loads'),
            reconnect: async () => assert.fail('not reconnected'),
            close: async () => {},
        };
        const client = new InternalServiceWasmClient({ transport, errorHandler: (e) => errors.push(e) });
        const thrown = await client.init().then(
            () => assert.fail('init succeeded without a WASM module'),
            (error: unknown) => error,
        );
        assert.ok(thrown instanceof Error);
        assert.match(thrown.message, /^Failed to initialize WASM client: /);
        const load = (thrown as Error & { cause?: unknown }).cause;
        assert.ok(load instanceof Error && /^Failed to load WASM module: /.test(load.message));
        assert.notEqual((load as Error & { cause?: unknown }).cause, undefined, 'the loader keeps its cause');
        assert.deepEqual(errors, [thrown], 'the error handler is told the same error');
    });
});

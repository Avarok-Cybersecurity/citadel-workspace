import type { ProofSteps } from 'citadel-internal-service-wasm-client';

/** An installed agent from before accounts were shown: it is asked nothing about them. */
export const NO_PROOFS: ProofSteps = { connection: async (): Promise<null> => null, notShown: (why: unknown): never => { throw why; } };

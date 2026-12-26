/**
 * The tenant object's part of a claim-code re-issue (control/claim-reissue.mjs): the kernel, which
 * decides whether the workspace is claimed and replaces the code under one lock, and the object's
 * record, which configures the kernel's password at every start.
 *
 * The new code is recorded as pending before the kernel is asked. A node started while one is
 * pending is configured with no password, so it keeps whichever its own storage holds instead of
 * being rotated back to the old one; the next request settles which that was.
 */
/** How long, and how often, to wait for a node that is still creating its workspace. */
const CREATED_TIMEOUT_MS = 10_000;
const CREATED_POLL_MS = 50;

export class ClaimCode {
  /** `io`: `ready()` the running node once its storage is reachable, `nowMs()`, `wait(ms)`. */
  constructor(provisioning, io) {
    this.provisioning = provisioning;
    this.io = io;
    this.last = Promise.resolve();
  }

  state() {
    return this.#inTurn(async () => (await this.#settled()).state);
  }

  /** `{state: "unclaimed" | "claimed", password_sha256}` after it, or `{state: "superseded"}`. */
  replace({ attempt, code }) {
    return this.#inTurn(async () => {
      const { node, state } = await this.#settled();
      if (state.state === "claimed") return state;
      if (attempt <= this.provisioning.claimAttempt()) return { state: "superseded" };
      await this.provisioning.holdClaimCode(attempt, code);
      const after = JSON.parse(await node.replace_claim_code(code));
      await this.provisioning.settleClaimCode(after.password_sha256);
      return after;
    });
  }

  /** One at a time: a second request must not read between another's record and its kernel call. */
  #inTurn(work) {
    const mine = this.last.then(work);
    this.last = mine.catch(() => {});
    return mine;
  }

  async #settled() {
    const node = await this.io.ready();
    const deadline = this.io.nowMs() + CREATED_TIMEOUT_MS;
    let state = JSON.parse(await node.claim_state());
    while (state.state === "absent") {
      if (this.io.nowMs() >= deadline) throw new Error("the workspace has not been created yet");
      await this.io.wait(CREATED_POLL_MS);
      state = JSON.parse(await node.claim_state());
    }
    await this.provisioning.settleClaimCode(state.password_sha256);
    return { node, state };
  }
}

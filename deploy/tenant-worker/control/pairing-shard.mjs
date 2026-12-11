/**
 * One shard of the pairing drop box on the host that serves the UI (control/pairing-routes.mjs
 * `sharedBox`): a Durable Object that holds pairings and nothing else. Its alarm is at the
 * earliest expiry held, so a shard nobody calls again still forgets everything within ten minutes.
 */
import { DurableObject } from "cloudflare:workers";
import { PairingDropBox, SHARD_BOX } from "./pairing-dropbox.mjs";

export class PairingShard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.box = new PairingDropBox(ctx.storage, SHARD_BOX);
    ctx.blockConcurrencyWhile(() => this.box.load());
  }

  /** RPC from the Worker: one request it has already shaped. */
  async pairing(request) {
    const answer = await this.box.serve(request, Date.now());
    await this.#arm();
    return answer;
  }

  async alarm() {
    await this.box.purgeIfDue(Date.now());
    await this.#arm();
  }

  async #arm() {
    const due = await this.box.purgeDue();
    if (due !== null && (await this.ctx.storage.getAlarm()) !== due) await this.ctx.storage.setAlarm(due);
  }
}

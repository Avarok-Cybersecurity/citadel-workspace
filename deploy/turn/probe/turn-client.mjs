/**
 * One TURN allocation, driven over a link: `{stream, send(bytes), onMessage(fn), onClose(fn),
 * close()}` (links-node.mjs, or the Worker's). It exists to check a relay, so every answer is
 * held to the protocol, including that the server signed it with the shared secret.
 */
import { attr, build, CLASS, METHOD, parse, sameAddress, verifies } from "./stun.mjs";

const RESEND_MS = 500;
const utf8 = new TextEncoder();

export class TurnRefused extends Error {
  constructor(what, code) {
    super(`${what} refused: ${code}`);
    this.code = code;
  }
}

export class TurnClient {
  #link; #credential; #md5; #timeoutMs;
  #waiting = new Map();
  #receivers = new Set();
  #auth = null;
  #closed = null;

  /** `md5(bytes)` resolves with the digest: the Worker and Node find it in different places. */
  constructor(link, { credential, md5, timeoutMs }) {
    this.#link = link;
    this.#credential = credential;
    this.#md5 = md5;
    this.#timeoutMs = timeoutMs;
    link.onMessage((bytes) => this.#take(parse(bytes)));
    link.onClose((why) => {
      this.#closed = new Error(`the server closed the connection: ${why}`);
      for (const { reject } of this.#waiting.values()) reject(this.#closed);
      for (const receiver of this.#receivers) receiver.reject(this.#closed);
    });
  }

  #take(message) {
    if (message === null) return;
    const waiter = this.#waiting.get(message.tid.join());
    if (waiter) return waiter.resolve(message);
    if (message.method === METHOD.data && message.cls === CLASS.indication && message.peer && message.data) {
      for (const receiver of this.#receivers) receiver.take(message);
    }
  }

  /** One request and its answer, re-sent over UDP until answered; `null` key sends it unsigned. */
  async #ask(what, method, attrs, key) {
    if (this.#closed) throw this.#closed;
    const tid = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await build({ method, cls: CLASS.request, tid, attrs, key });
    let timer, resend;
    try {
      return await new Promise((resolve, reject) => {
        this.#waiting.set(tid.join(), { resolve, reject });
        timer = setTimeout(() => reject(new Error(`${what}: no answer in ${this.#timeoutMs} ms`)), this.#timeoutMs);
        if (!this.#link.stream) resend = setInterval(() => this.#link.send(bytes), RESEND_MS);
        this.#link.send(bytes);
      });
    } finally {
      clearTimeout(timer);
      clearInterval(resend);
      this.#waiting.delete(tid.join());
    }
  }

  async #signed(what, method, attrs) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { key, realm, nonce } = this.#auth;
      const who = [attr.username(this.#credential.username), attr.realm(realm), attr.nonce(nonce)];
      const answer = await this.#ask(what, method, [...attrs, ...who], key);
      if (answer.cls === CLASS.success) {
        if (!(await verifies(answer, key))) throw new Error(`${what}: the answer is not signed with the shared secret`);
        return answer;
      }
      if (answer.error !== 438 || !answer.nonce) throw new TurnRefused(what, answer.error);
      this.#auth = { key, realm, nonce: answer.nonce }; // stale nonce: once more with the new one
    }
    throw new Error(`${what}: the server kept refusing the nonce`);
  }

  /** The public address this link is seen from, and that an unsigned request is turned away. */
  async #challenge(attrs) {
    const first = await this.#ask("Allocate", METHOD.allocate, attrs, null);
    if (first.cls === CLASS.success) throw new Error("the server allocated a relay without asking for credentials");
    if (first.error !== 401 || !first.realm || !first.nonce) throw new TurnRefused("Allocate", first.error);
    const { username, credential } = this.#credential;
    this.#auth = { key: await this.#md5(utf8.encode(`${username}:${first.realm}:${credential}`)), realm: first.realm, nonce: first.nonce };
  }

  /** Allocates a relayed address: `{relayed, mapped}`. `family` is 4 or 6, `transport` udp or tcp. */
  async allocate({ family, transport }) {
    const attrs = [attr.transport(transport), attr.family(family)];
    await this.#challenge(attrs);
    const { relayed, mapped } = await this.#signed("Allocate", METHOD.allocate, attrs);
    if (!relayed || !mapped) throw new Error("the allocation names no relayed or mapped address");
    return { relayed, mapped };
  }

  async permit(peer) {
    await this.#signed("CreatePermission", METHOD.createPermission, [attr.peer(peer)]);
  }

  async refresh(seconds) {
    return (await this.#signed("Refresh", METHOD.refresh, [attr.lifetime(seconds)])).lifetime;
  }

  /** The relay sends `bytes` to `peer`, if it is permitted; nothing says whether it did. */
  async sendTo(peer, bytes) {
    const tid = crypto.getRandomValues(new Uint8Array(12));
    this.#link.send(await build({ method: METHOD.send, cls: CLASS.indication, tid, attrs: [attr.peer(peer), attr.data(bytes)], key: null }));
  }

  /** The next datagram relayed from `peer` that `accepts`, or a rejection after `ms`. */
  receive(peer, accepts, ms) {
    return new Promise((resolve, reject) => {
      const done = (settle) => (value) => {
        clearTimeout(timer);
        this.#receivers.delete(receiver);
        settle(value);
      };
      const receiver = {
        take: (m) => sameAddress(m.peer, peer) && accepts(m.data) && done(resolve)(m.data),
        reject: done(reject),
      };
      const timer = setTimeout(() => receiver.reject(new Error(`nothing was relayed from ${peer.ip}:${peer.port} in ${ms} ms`)), ms);
      if (this.#closed) return receiver.reject(this.#closed);
      this.#receivers.add(receiver);
    });
  }

  /** Gives the allocation back, if there is one, and closes the link. */
  async close() {
    try {
      if (this.#auth && !this.#closed) await this.refresh(0);
    } finally {
      this.#link.close();
    }
  }
}

/** When CI issues a relay edge's certificate: never twice for one waiting renewal. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "../wt-cert-decision.mjs";

const nowS = 1_800_000_000;
const days = (n) => nowS + n * 86400;
const actions = (servers) => decide(servers, { nowS, renewBelowDays: 30 }).map((d) => [d.id, d.action]);

test("a server with the edge and a committed request is issued one when it has none or it runs low", () => {
  assert.deepEqual(
    actions([
      { id: "a", webtransport: true, csr: true, notAfter: [null, null] },
      { id: "b", webtransport: true, csr: true, notAfter: [days(29), null] },
      { id: "c", webtransport: true, csr: true, notAfter: [days(31), null] },
    ]),
    [["a", "issue"], ["b", "issue"], ["c", "keep"]],
  );
});

test("a renewal waiting to merge counts, so the same name is not issued again tomorrow", () => {
  assert.deepEqual(actions([{ id: "a", webtransport: true, csr: true, notAfter: [days(10), days(89)] }]), [["a", "keep"]]);
});

test("nothing is issued without a request, nor for a server without the edge", () => {
  assert.deepEqual(
    actions([
      { id: "a", webtransport: true, csr: false, notAfter: [null, null] },
      { id: "b", webtransport: false, csr: true, notAfter: [null, null] },
    ]),
    [["a", "wait"]],
  );
  assert.throws(() => decide([], { nowS, renewBelowDays: 90 }), /1 to 60/);
});

/** plan.mjs: every rendered file has its consequence stated, and differences are classified. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, EFFECTS } from "../plan.mjs";
import { render } from "../render.mjs";
import { inventory } from "./coturn.mjs";

test("every file a relay is given, with the edge or without, says what changing it does", () => {
  for (const webtransport of [false, true]) {
    const i = inventory();
    for (const s of i.servers) s.webtransport = webtransport;
    for (const name of Object.keys(render(i, "turn1"))) assert.ok(EFFECTS[name], `${name} has no stated effect`);
  }
});

test("a file is added, removed, changed or the same, and only a difference carries a diff", () => {
  const got = compare({ a: "1\n", b: "2\n", c: "3\n" }, { b: "2\n", c: "4\n", d: "5\n" });
  assert.deepEqual(got.map(({ name, status }) => [name, status]), [["a", "removed"], ["b", "same"], ["c", "changed"], ["d", "added"]]);
  assert.equal(got[1].diff, "");
  assert.match(got[2].diff, /^-3$/m);
  assert.match(got[2].diff, /^\+4$/m);
});

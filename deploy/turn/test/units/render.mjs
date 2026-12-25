/** `node render.mjs <dir>`: both proof hosts' rendered files, from the tests' inventory, in <dir>/<id>. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderVpnProof } from "../../render-vpn-proof.mjs";
import { proofInventory, TARGETS, WORKSPACE } from "../vpn-proof-fixture.mjs";

const out = process.argv[2];
if (!out) throw new Error("usage: node render.mjs <dir>");
for (const [id, targets] of [["turn1", undefined], ["turn2", TARGETS]]) {
  mkdirSync(join(out, id), { recursive: true });
  for (const [name, text] of Object.entries(renderVpnProof(proofInventory(), id, { workspaceServer: WORKSPACE, targets }))) writeFileSync(join(out, id, name), text);
}

/**
 * The committed contract and schemas, refused at import when the contract breaks a rule: no caller
 * can read an environment from a contract that does not hold.
 */
import { readdirSync, readFileSync } from "node:fs";
import CONTRACT_FILE from "./contract.json" with { type: "json" };
import CONTRACT_SCHEMA from "./contract.schema.json" with { type: "json" };
import { environmentFromProfile } from "./environments.mjs";
import POINTER_SCHEMA from "./pointer.schema.json" with { type: "json" };
import { contractProblems } from "./rules.mjs";
import { SMOKE_IDS } from "./smoke.mjs";

/** Every environment portolan rendered from a profile (environments.mjs); none is stated here. */
const DIR = new URL("./environments/", import.meta.url);
const environments = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".json")).sort().map((f) => {
  const name = f.slice(0, -".json".length);
  return [name, environmentFromProfile(name, JSON.parse(readFileSync(new URL(f, DIR), "utf8")), CONTRACT_FILE.ports)];
}));
const CONTRACT_JSON = { ...CONTRACT_FILE, environments };

const problems = contractProblems(CONTRACT_JSON, CONTRACT_SCHEMA, SMOKE_IDS);
if (problems.length) throw new Error(`deploy/contract/contract.json: ${problems.join("; ")}`);

export const CONTRACT = CONTRACT_JSON;
export { CONTRACT_SCHEMA, POINTER_SCHEMA };

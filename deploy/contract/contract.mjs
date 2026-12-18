/**
 * The committed contract and schemas, refused at import when the contract breaks a rule: no caller
 * can read an environment from a contract that does not hold.
 */
import CONTRACT_JSON from "./contract.json" with { type: "json" };
import CONTRACT_SCHEMA from "./contract.schema.json" with { type: "json" };
import POINTER_SCHEMA from "./pointer.schema.json" with { type: "json" };
import { contractProblems } from "./rules.mjs";
import { SMOKE_IDS } from "./smoke.mjs";

const problems = contractProblems(CONTRACT_JSON, CONTRACT_SCHEMA, SMOKE_IDS);
if (problems.length) throw new Error(`deploy/contract/contract.json: ${problems.join("; ")}`);

export const CONTRACT = CONTRACT_JSON;
export { CONTRACT_SCHEMA, POINTER_SCHEMA };

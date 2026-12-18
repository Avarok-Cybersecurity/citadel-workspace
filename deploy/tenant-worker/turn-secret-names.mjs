/**
 * Prints the Worker secret each server of TURN_POOL needs, one a line, for deploy.sh:
 *   node turn-secret-names.mjs <wrangler.toml> <production|staging>
 */
import { unstable_readConfig } from "wrangler";
import { parsePool, secretName } from "./control/turn/pool-config.mjs";
import { targetOf } from "./deploy-targets.mjs";

const [path, deployment] = process.argv.slice(2);
const { vars } = unstable_readConfig({ config: path, env: targetOf(deployment).wranglerEnv ?? "" });
for (const { id } of parsePool(vars.TURN_POOL)) console.log(secretName(id));

/** Prints the Worker secret each server of TURN_POOL needs, one a line, for deploy.sh: `node turn-secret-names.mjs <wrangler.toml>`. */
import { unstable_readConfig } from "wrangler";
import { parsePool, secretName } from "./control/turn/pool-config.mjs";

const { vars } = unstable_readConfig({ config: process.argv[2] });
for (const { id } of parsePool(vars.TURN_POOL)) console.log(secretName(id));

/**
 * The Worker's WebTransport settings, read once by config (http.mjs): whether members are given
 * routes and the page may reach the edges (WT_ROUTES, "on" or "off", never left out), and the edge
 * relays' secrets (edge-address.mjs).
 */
import { edgeSecrets } from "./edge-address.mjs";
import { wtEdgeOrigins } from "./inventory.mjs";

export function wtConfig(env) {
  const value = env.WT_ROUTES;
  if (value !== "on" && value !== "off") throw new Error(`WT_ROUTES is on or off, not ${JSON.stringify(value)}`);
  const wtRoutes = value === "on";
  return { wtRoutes, edgeSecrets: edgeSecrets(env), wtEdges: wtEdgeOrigins(wtRoutes) };
}

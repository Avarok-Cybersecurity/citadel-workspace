/**
 * The values index.html's empty meta tags are given by the Worker that serves it (control/ui.mjs
 * fills them in as the page streams; nginx's sub_filter lines for the docker image). Pure.
 */
/** Where the page finds the control plane (dispatch.mjs answers `/api/*` on this host). */
export const CONTROL_PLANE_PATH = "/api";

/** The values index.html's empty meta tags are given (nginx's sub_filter lines). */
export function pageMeta(ui) {
  return {
    "citadel-loopback-agent": ui.loopbackAgent,
    "citadel-loopback-bridge": ui.loopbackBridge,
    "citadel-default-server": ui.defaultServer,
    "citadel-control-plane": CONTROL_PLANE_PATH,
    "citadel-pairing-origin": ui.publicOrigin, // the UI's own drop box, for the pq-oauth pop-up
    "citadel-tenant-domain": ui.tenantDomain,
    "citadel-turnstile-site-key": ui.turnstileSiteKey,
    "citadel-deployment": ui.deployment,
    "citadel-billing": ui.billing ? "enabled" : "disabled",
    "citadel-staging-proof-salt": ui.stagingProofSalt,
    ...(ui.indexable ? {} : { robots: "noindex, nofollow" }),
  };
}

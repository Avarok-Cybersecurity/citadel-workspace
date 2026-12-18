/**
 * Owner decision P2: deploy/profiles/<name>.toml is the only per-environment source. portolan
 * renders each deployed profile into environments/<name>.json (portolan.toml [[render]]), and
 * this turns one such file into the environment the contract states. Pure.
 *
 * Secrets arrive grouped by the port that binds them; their role is that port's `secret_role` in
 * contract.json `ports`, so a role cannot disagree with the binding that needs the secret.
 */
const FIELDS = ["label", "apex", "billing", "indexed", "source", "compute", "data_stores", "agent"];

export function environmentFromProfile(name, rendered, ports) {
  const roles = new Map(ports.filter((p) => p.secret_role).map((p) => [p.id, p.secret_role]));
  const missing = [...FIELDS, "secrets"].filter((k) => !Object.hasOwn(rendered, k));
  if (missing.length) throw new Error(`environments/${name}.json: ${missing.join(", ")} not rendered; check portolan.toml`);
  const unknown = Object.keys(rendered.secrets).filter((id) => !roles.has(id));
  if (unknown.length) throw new Error(`environments/${name}.json: no contract port gives secrets of ${unknown.join(", ")} a role`);
  const secrets = ports
    .filter((p) => Object.hasOwn(rendered.secrets, p.id))
    .flatMap((p) => rendered.secrets[p.id].map((s) => (typeof s === "string"
      ? { name: s, role: p.secret_role, required: true }
      : { name: s.name, role: p.secret_role, required: s.required })));
  return { ...Object.fromEntries(FIELDS.map((k) => [k, rendered[k]])), secrets };
}

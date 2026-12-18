/**
 * What any adapter must pass. Pure: the adapter DESCRIBES itself -- what its configuration says
 * per environment, how its pipeline is wired, its migrations -- and every check below compares
 * that description with the contract. A second adapter (AWS, self-hosted) implements the port,
 * writes its own describe, and passes these unchanged; it never edits a rule here.
 *
 * The description (README "Conformance" has the field list):
 *   environments: {<name>: {compute, label, hosts, controlDb, controlHost, publicOrigin,
 *     allowedOrigins, botCheckHostnames, requiredSecrets, paymentSettings, ciEnvironment,
 *     agent: {origin, tenantHostSuffix, dataDir}, infra: {dnsHosts, tlsHosts, botCheckHostnames,
 *     controlDb, ciEnvironment}, values}}
 *   pipeline: {builders, deployers: [{env, source, pointer, builds, verifiesDigest, trigger}],
 *     promotionGates: [{pointer, verifier, onPullRequest}], pointerWriters}
 *   migrations: [{name, text}], handWrittenSmoke: [where]
 */
import { migrationFindings } from "./migrations.mjs";
import { contractProblems, environmentNames, environmentOf } from "./rules.mjs";
import { SMOKE_IDS } from "./smoke.mjs";

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const expectEq = (where, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? [] : [`${where} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`]);
const expectSet = (where, got, want) => (Array.isArray(got) && same(got, want) ? [] : [`${where} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`]);

/** The fields an adapter environment must carry, one per contract resource (rules.mjs RESOURCE_IDS). */
const PROVIDES = {
  compute: ["compute"], "control-db": ["controlDb", "infra.controlDb"], "dns-apex": ["hosts", "infra.dnsHosts"],
  "dns-wildcard": ["hosts", "infra.dnsHosts"], tls: ["infra.tlsHosts"], "bot-check": ["botCheckHostnames", "infra.botCheckHostnames"],
  "secret-store": ["requiredSecrets"], "ci-environment": ["ciEnvironment", "infra.ciEnvironment"],
};
const field = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

function provided(contract, d) {
  return environmentNames(contract).flatMap((name) => {
    const a = d.environments?.[name];
    if (!a) return [`${name}: the adapter has no configuration for it`];
    return Object.entries(PROVIDES).flatMap(([resource, paths]) =>
      paths.filter((p) => field(a, p) === undefined).map((p) => `${name}: provides no ${resource} (${p})`));
  });
}

function matches(contract, d) {
  const extra = Object.keys(d.environments ?? {}).filter((n) => !environmentNames(contract).includes(n));
  return [
    ...extra.map((n) => `${n}: the adapter configures an environment the contract does not have`),
    ...environmentNames(contract).filter((n) => d.environments?.[n]).flatMap((name) => {
      const e = environmentOf(contract, name);
      const a = d.environments[name];
      const hosts = [e.apex, `*.${e.apex}`];
      const at = (f) => `${name}.${f}`;
      return [
        ...expectEq(at("compute"), a.compute, e.compute), ...expectEq(at("label"), a.label, e.label),
        ...expectSet(at("hosts"), a.hosts, hosts), ...expectEq(at("controlDb"), a.controlDb, e.controlDb),
        ...expectEq(at("controlHost"), a.controlHost, e.apex), ...expectEq(at("publicOrigin"), a.publicOrigin, e.origin),
        ...expectSet(at("allowedOrigins"), a.allowedOrigins, [e.origin]), ...expectSet(at("botCheckHostnames"), a.botCheckHostnames, [e.botCheckHostname]),
        ...expectSet(at("requiredSecrets"), a.requiredSecrets, e.requiredSecrets), ...expectEq(at("ciEnvironment"), a.ciEnvironment, e.ciEnvironment),
        ...expectEq(at("agent"), a.agent, { origin: e.agent.origin, tenantHostSuffix: e.agent.tenantHostSuffix, dataDir: e.agent.data_dir }),
        ...expectSet(at("infra.dnsHosts"), a.infra?.dnsHosts, hosts), ...expectSet(at("infra.tlsHosts"), a.infra?.tlsHosts, hosts),
        ...expectEq(at("infra.controlDb"), a.infra?.controlDb, e.controlDb), ...expectEq(at("infra.ciEnvironment"), a.infra?.ciEnvironment, e.ciEnvironment),
        ...(Array.isArray(a.infra?.botCheckHostnames) && a.infra.botCheckHostnames.includes(e.apex) ? [] : [`${at("infra.botCheckHostnames")} lacks ${e.apex}`]),
      ];
    }),
  ];
}

/** `token` appears in `text` as a whole name (not as part of a longer one, e.g. citadel-tenant-staging). */
const mentions = (text, token) => new RegExp(`(?<![a-z0-9-])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9-])`).test(text);

const INVARIANTS = {
  "build-once": (c, d) => [
    ...(d.pipeline.builders.length === 1 ? [] : [`${d.pipeline.builders.length} places build the artifact (${d.pipeline.builders.join(", ")}), not one`]),
    ...d.pipeline.deployers.filter((x) => x.builds).map((x) => `the ${x.env} deploy builds instead of downloading`),
  ],
  "digest-addressed": (c, d) => d.pipeline.deployers.filter((x) => !x.verifiesDigest).map((x) => `the ${x.env} deploy does not verify the artifact's digest`),
  "runs-its-pointer": (c, d) => environmentNames(c).flatMap((name) => {
    const src = c.environments[name].source;
    const mine = d.pipeline.deployers.filter((x) => x.env === name);
    if (mine.length !== 1) return [`${name} is deployed by ${mine.length} pipelines, not one`];
    const [x] = mine;
    if (x.source !== src.kind) return [`${name} deploys ${x.source}, not ${src.kind}`];
    if (src.kind === "pointer" && x.pointer !== src.pointer) return [`${name} deploys from ${x.pointer}, not ${src.pointer}`];
    if (src.kind === "pointer" && x.trigger !== `change:${src.pointer}`) return [`${name} deploys on ${x.trigger}, not on its pointer changing`];
    return [];
  }),
  "verified-before-promotion": (c, d) => environmentNames(c).filter((n) => c.environments[n].source.kind === "pointer").flatMap((name) => {
    const { pointer, verified_by: by } = c.environments[name].source;
    const gates = d.pipeline.promotionGates.filter((g) => g.pointer === pointer && g.verifier === by && g.onPullRequest);
    return gates.length === 1 ? [] : [`${pointer} has ${gates.length} pull-request gates requiring ${by}'s verification, not one`];
  }),
  "rollback-is-a-revert": (c, d) => d.pipeline.pointerWriters.map((w) => `${w} writes a pointer: only a reviewed change may move one`),
  "expand-contract": (c, d) => migrationFindings(d.migrations).map((f) => `${f.file}:${f.line} ${f.reason}: ${f.statement}`),
  "no-payments-without-billing": (c, d) => environmentNames(c).filter((n) => !c.environments[n].billing && d.environments?.[n]).flatMap((n) =>
    d.environments[n].paymentSettings.map((s) => `${n} takes no payments but carries ${s}`)),
  "no-cross-env-fallback": (c, d) => environmentNames(c).filter((n) => d.environments?.[n]).flatMap((n) =>
    environmentNames(c).filter((o) => o !== n).flatMap((o) => {
      const other = environmentOf(c, o);
      return [other.apex, other.compute, other.controlDb]
        .filter((token) => d.environments[n].values.some((v) => mentions(v, token)))
        .map((token) => `${n}'s configuration names ${o}'s ${token}`);
    })),
};

/** {check: problems[]} for every conformance check; an adapter conforms when every list is empty. */
export function conformance(contract, schema, description) {
  return {
    "contract-validates": contractProblems(contract, schema, SMOKE_IDS),
    "every-environment-has-adapter-config": provided(contract, description),
    "nothing-outside-the-contract": matches(contract, description),
    ...Object.fromEntries(Object.entries(INVARIANTS).map(([id, check]) => [`invariant:${id}`, check(contract, description)])),
    "smoke-is-derived": description.handWrittenSmoke.map((w) => `${w} checks a deployed site by hand; smoke obligations come from deploy/contract/smoke.mjs`),
  };
}

export const INVARIANT_CHECK_IDS = Object.freeze(Object.keys(INVARIANTS));

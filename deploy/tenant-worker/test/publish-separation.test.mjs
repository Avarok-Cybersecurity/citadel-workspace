/**
 * The two Workers' configurations keep published pages off the workspaces' origin
 * (publish-separation-rule.mjs): both deployments as committed, and one mistake at a time.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { INTAKE, separationProblems } from "../publish-separation-rule.mjs";
import * as published from "../publish-worker/worker.mjs";

const committed = JSON.parse(env.PUBLISH_CONFIGS);
const DOMAIN = "published.example";

/** Production's own configurations, turned on as publish-worker/wrangler.toml says. */
function turnedOn(change = () => {}) {
  const { w, p } = structuredClone(committed.production);
  w.vars.PUBLISHED_DOMAIN = DOMAIN;
  p.vars.PUBLISHED_DOMAIN = DOMAIN;
  p.routes = [{ pattern: `*.${DOMAIN}/*`, zone_name: DOMAIN }];
  w.services = [{ binding: INTAKE.binding, service: p.name, entrypoint: INTAKE.entrypoint }];
  const related = [];
  change({ w, p, related });
  return separationProblems(w, p, related);
}

describe("published pages stay apart from the workspaces", () => {
  it("as committed, and turned on the documented way", () => {
    for (const name of ["production", "staging"]) expect(separationProblems(committed[name].w, committed[name].p, []), name).toEqual([]);
    expect(turnedOn()).toEqual([]);
  });

  it.each([
    ["W reads the pages' objects", ({ w, p }) => w.durable_objects.bindings.push({ name: "X", class_name: "PublishedSite", script_name: p.name }), /reaches citadel-published/],
    ["W is bound to P's whole Worker", ({ w }) => delete w.services[0].entrypoint, /entrypoint PublishIntake/],
    ["W has a second way to P", ({ w, p }) => w.services.push({ binding: "PAGES", service: p.name }), /needs one binding/],
    ["P holds the registry", ({ w, p }) => (p.d1_databases = w.d1_databases), /binds d1_databases/],
    ["P can call W", ({ w, p }) => (p.services = [{ binding: "W", service: w.name }]), /binds services/],
    ["P is given a key", ({ p }) => (p.vars.STRIPE_KEY = "x"), /is given STRIPE_KEY/],
    ["P serves assets", ({ w, p }) => (p.assets = w.assets), /serves assets/],
    ["P answers on workers.dev", ({ p }) => (p.workers_dev = true), /workers\.dev/],
    ["P's domain is under the workspaces'", ({ w, p }) => {
      for (const c of [w, p]) c.vars.PUBLISHED_DOMAIN = "pages.avarok.net";
      p.routes = [{ pattern: "*.pages.avarok.net/*", zone_name: "avarok.net" }];
    }, /shares a site/],
    ["the Workers disagree on the domain", ({ p }) => (p.vars.PUBLISHED_DOMAIN = "other.example"), /different PUBLISHED_DOMAINs/],
    ["another domain may frame the pages", ({ p }) => (p.vars.WORKSPACE_DOMAIN = "evil.example"), /WORKSPACE_DOMAIN/],
    ["the control API trusts a page", ({ w }) => (w.vars.ALLOWED_ORIGINS += `,https://acme.${DOMAIN}`), /trust it/],
    ["a page may use the workspaces' security keys", ({ related }) => related.push(`https://acme.${DOMAIN}`), /trust it/],
    ["a wider route", ({ p }) => p.routes.push({ pattern: "work.avarok.net/*", zone_name: "avarok.net" }), /one route/],
    ["half turned off", ({ w, p }) => (w.vars.PUBLISHED_DOMAIN = p.vars.PUBLISHED_DOMAIN = ""), /is empty, but/],
  ])("refuses: %s", (_, change, says) => {
    expect(turnedOn(change).join("\n")).toMatch(says);
  });

  it("the intake can put, take down, hold back, forget and name a release, and has no other method", () => {
    const methods = Object.getOwnPropertyNames(published[INTAKE.entrypoint].prototype).sort();
    expect(methods).toEqual(["constructor", "forget", "live", "place", "remove", "setAnswering"]);
  });
});

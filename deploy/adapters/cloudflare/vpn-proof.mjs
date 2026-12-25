/**
 * The VPN proof environment's real ways out (deploy/vpn-proof-env): Cloudflare's API, wrangler,
 * GitHub's API and a public page. deploy/vpn-proof-env/dry.mjs is the other set. Temporary, with it.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TENANT_WORKER = fileURLToPath(new URL("../../tenant-worker", import.meta.url));

/** The multipart body of the empty Worker (cloudflare.mjs emptyWorker). */
function emptyUpload({ migrations }) {
  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify({ main_module: "empty.mjs", compatibility_date: "2026-09-01", bindings: [], migrations })], { type: "application/json" }));
  form.set("empty.mjs", new Blob(['export default { fetch: () => new Response("gone", { status: 410 }) };\n'], { type: "application/javascript+module" }), "empty.mjs");
  return form;
}

export function realTransport(token, { api = "https://api.cloudflare.com/client/v4", cwd = TENANT_WORKER } = {}) {
  if (!token) throw new Error("CITADEL_CF_TOKEN is not set");
  return {
    async request({ method, path, body }) {
      const stub = body?.stub === true;
      const r = await fetch(`${api}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body && !stub ? { "content-type": "application/json" } : {}) },
        body: body === undefined ? undefined : stub ? emptyUpload(body) : JSON.stringify(body),
      });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch { json = { success: r.ok, errors: [{ message: text.slice(0, 200) }] }; }
      return { status: r.status, json };
    },
    async run(args) {
      const env = { ...process.env, CLOUDFLARE_API_TOKEN: token, CI: "1" };
      delete env.CLOUDFLARE_ENV;
      delete env.CITADEL_CF_TOKEN;
      const r = spawnSync("npx", ["--no-install", "wrangler", ...args], { cwd, env, encoding: "utf8" });
      for (const line of `${r.stdout}${r.stderr}`.split("\n")) if (!/Bearer|Authorization/.test(line)) console.log(line);
      if (r.status !== 0) throw new Error(`wrangler ${args[0]} exited ${r.status ?? r.signal}`);
    },
    async page(url) {
      const r = await fetch(url, { redirect: "manual", headers: { "user-agent": "citadel-vpn-proof-env/1.0" }, signal: AbortSignal.timeout(15_000) });
      return { status: r.status, text: await r.text() };
    },
  };
}

/** `api` is what GitHub Actions gives every step as GITHUB_API_URL. */
export function realGithub(token, repository, api, { waitMs = 3000 } = {}) {
  if (!token || !api || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) throw new Error("GH_TOKEN, GITHUB_REPOSITORY and GITHUB_API_URL are needed for the record");
  return async (method, path, body) => {
    const send = () => fetch(`${api}/repos/${repository}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "vpn-proof-env" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // A record that is not written leaves something nobody can remove by itself, so a server's own
    // failure is tried again. The same entry twice says the same thing.
    for (let attempt = 1; ; attempt++) {
      const r = await send().catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
      if (r.ok) return r.json();
      if (attempt === 5 || (r.status !== 0 && r.status < 500 && r.status !== 429)) throw new Error(`GitHub ${method} ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
      await new Promise((done) => setTimeout(done, attempt * waitMs));
    }
  };
}

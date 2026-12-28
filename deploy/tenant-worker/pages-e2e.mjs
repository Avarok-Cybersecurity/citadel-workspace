/**
 * Pages on the hosted server, end to end: real Citadel clients (the wasm proof client) against the
 * tenant's Durable Object under `wrangler dev`, for the workspace's home page and a space's page.
 *
 *   node pages-e2e.mjs <persist-dir>      (from this directory, like mailbox-e2e.mjs; a fresh directory)
 *
 * The owner saves both; a member without "Edit documents" reads both and is refused a save; the
 * server restarts (every workerd process, so only the object's storage survives); the member reads
 * the owner's words back. Local mode only: nothing is deployed.
 */
import { createHash } from "node:crypto";
import { check, client, DEV_OVERRIDES, provision, request, requestOnceEnrolled, secret, short, startWrangler, stopWrangler, verdict } from "./proof-lib.mjs";

const persistTo = process.argv[2];
if (!persistTo) {
  console.error("usage: node pages-e2e.mjs <persist-dir>");
  process.exit(2);
}
const slug = "pages";
const HOME = "workspace-root";
const results = [];
const clients = [];
let wrangler = null;

const save = (node_id, mdx_content) => ({ UpdateNode: { node_id, name: null, description: null, mdx_content, rules: null, chat_enabled: null, is_default: null, metadata: null } });
const read = async (c, node_id) => (await requestOnceEnrolled(c, { GetNode: { node_id } })).Node;
const holds = (node, words) => node?.mdx_content === words && node.mdx_content_hash === createHash("sha256").update(words).digest("hex");

async function account(name) {
  const c = await client(slug);
  clients.push(c);
  const [username, password] = [`${name}${Date.now()}`, secret()];
  await c.register(username, password);
  await c.connect(username, password, undefined);
  return { c, username, password };
}

try {
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  const claimCode = await provision(slug);
  const owner = await account("owner");
  const claimed = await requestOnceEnrolled(owner.c, {
    UpdateWorkspace: { workspace_id: null, name: null, description: null, workspace_master_password: claimCode, metadata: [...Buffer.from('{"initialized":true}')] },
  });
  check(results, "the owner claimed the workspace", claimed.Workspace !== undefined, short(claimed));

  const able = await request(owner.c, "GetServerCapabilities");
  check(results, "the server says it stores a home page", able.ServerCapabilities?.stores_home_page === true, short(able));
  const before = await read(owner.c, HOME);
  check(results, "nothing is stored for the home until somebody saves it", before?.mdx_content === "", short(before));

  const made = await request(owner.c, { CreateNode: { parent_id: HOME, entity_type: { Child: "Office" }, name: "Harbour", description: "", metadata: null } });
  const space = made.Node;
  check(results, "the owner made a space", typeof space?.id === "string", short(made));
  // The words change with the page, so one read back in the other's place is seen.
  const pages = [["the home page", HOME, "# Welcome\n\nThe home, as the owner wrote it."], ["a space's page", space.id, "# Harbour\n\nThe space, as the owner wrote it."]];
  for (const [what, id, words] of pages) {
    const saved = await request(owner.c, save(id, words));
    check(results, `${what} is saved by the owner`, holds(saved.Node, words), short(saved));
  }
  // Signed out before the member joins: the proof client reads one answer per request, and the
  // server tells whoever is signed in of what others do.
  await owner.c.disconnect();

  const member = await account("member");
  for (const [what, id, words] of pages) {
    const seen = await read(member.c, id);
    check(results, `${what} is read by a member`, holds(seen, words), short(seen));
    const refused = await request(member.c, save(id, "# Not yours"));
    check(results, `${what} is not saved by a member without "Edit documents"`, /EditMdx/.test(refused.Error ?? ""), short(refused));
  }

  await member.c.disconnect();
  await stopWrangler(wrangler);
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  await member.c.connect(member.username, member.password, undefined);
  for (const [what, id, words] of pages) {
    const kept = await read(member.c, id);
    check(results, `after a restart, ${what} holds the owner's words`, holds(kept, words), short(kept));
  }
} catch (e) {
  check(results, "the run completed", false, e?.stack ?? String(e));
} finally {
  for (const c of clients) await c.shutdown().catch(() => {});
  if (wrangler !== null) await stopWrangler(wrangler);
}
process.exit(verdict("pages end to end", results));

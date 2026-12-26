/**
 * The tracking issue: opened before anything is made, closed only once everything is proved gone.
 * It is what is left if the record is lost or the runner dies: while it is open with nothing
 * recorded, the hourly check fails (cli.mjs due). It carries the steps by hand, and the repository
 * is public, so it holds names and ids and nothing else.
 */
import { D1, routeOf, WORKER } from "./names.mjs";
import { RECORD_AUTHOR } from "./record.mjs";

export const ISSUE_TITLE = "The VPN proof environment is up";

/** How a person removes it with no tool at all. `items` are those with a recorded id. Pure. */
export function stepsByHand(host, items) {
  const id = (kind, name) => {
    const found = items.find((i) => i.kind === kind && i.name === name && i.id);
    return found ? `recorded id \`${found.id}\`` : "no id recorded yet";
  };
  return `A temporary environment is being made, or is up. This issue closes itself when it is proved gone.

First try the workflow, which removes only what it recorded:

    gh workflow run vpn-proof-env.yml --ref feat/vpn -f action=delete -f send=true

If that cannot work, remove these in the Cloudflare dashboard, in this order. Each must have exactly this name and, where one is recorded, this id. One that is not there was never made: go on to the next. Remove nothing else.

1. Zone avarok.net, Workers Routes: \`${routeOf(host)}\` (${id("route", routeOf(host))}).
2. Workers & Pages: the Worker \`${WORKER}\` (${id("worker", WORKER)}). Deleting it deletes its Durable Objects and their data.
3. Storage & Databases, D1: \`${D1}\` (${id("d1", D1)}).

It is gone when none of the three names is listed in those places, and Durable Objects lists no namespace of \`${WORKER}\`. Then close this issue.
`;
}

/** The issue in GitHub, through `github(method, path, body)`. Only the workflow's own token's count. */
export function githubIssue(github) {
  return {
    /** The numbers of those open. */
    async open() {
      const found = [];
      for (let page = 1; ; page++) {
        const rows = await github("GET", `/issues?state=open&per_page=100&page=${page}`);
        found.push(...rows);
        if (rows.length < 100) break;
      }
      return found.filter((i) => i.title === ISSUE_TITLE && i.user?.login === RECORD_AUTHOR && !i.pull_request).map((i) => i.number);
    },
    create: async (body) => (await github("POST", "/issues", { title: ISSUE_TITLE, body })).number,
    update: (number, body) => github("PATCH", `/issues/${number}`, { body }),
    async close(number, why) {
      await github("POST", `/issues/${number}/comments`, { body: why });
      await github("PATCH", `/issues/${number}`, { state: "closed" });
    },
  };
}

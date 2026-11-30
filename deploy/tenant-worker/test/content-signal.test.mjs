/**
 * The hosted site states one content-signal policy in two places, the landing page's header and
 * robots.txt, and they must never disagree: both come from control/content-signal.mjs.
 */
import SHIPPED_ROBOTS from "../../../citadel-workspaces/public/robots.txt?raw";
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { CONTENT_SIGNAL, withContentSignal } from "../control/content-signal.mjs";
import { productionEnv } from "./helpers.mjs";

const at = (path) => dispatch(new Request(`https://work.avarok.net${path}`), productionEnv());
const signalLines = (text) => text.split("\n").filter((l) => /^content-signal:/i.test(l));

describe("the content signal", () => {
  it("robots.txt and the landing page's header say the same thing", async () => {
    const robots = await at("/robots.txt");
    expect(robots.status).toBe(200);
    const lines = signalLines(await robots.text());
    expect(lines).toHaveLength(1);
    const header = (await at("/")).headers.get("content-signal");
    expect(lines[0].replace(/^content-signal:\s*/i, "")).toBe(header);
    expect(header).toBe(CONTENT_SIGNAL);
  });

  it("goes into the `User-agent: *` group of the robots.txt the UI ships", () => {
    const lines = withContentSignal(SHIPPED_ROBOTS).split("\n");
    const group = lines.findIndex((l) => /^User-agent:\s*\*\s*$/i.test(l));
    expect(group).toBeGreaterThanOrEqual(0);
    expect(lines[group + 1]).toBe(`Content-Signal: ${CONTENT_SIGNAL}`);
    expect(signalLines(SHIPPED_ROBOTS)).toEqual([]);
  });

  it("refuses a robots.txt with nowhere to put it", () => {
    expect(() => withContentSignal("User-agent: GPTBot\nDisallow: /\n")).toThrow(/User-agent: \*/);
  });
});

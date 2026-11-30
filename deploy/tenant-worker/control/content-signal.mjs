/**
 * What the hosted site tells crawlers it may do with its content (contentsignals.org): the one value
 * both the landing page's Content-Signal header (ui.mjs landingHeaders) and the Content-Signal line
 * of the served robots.txt come from. Owner decision D8 (2026-11-30): AI training is allowed, as on
 * avarok.net. It is the hosted site's policy, so the worker adds it; a self-hosted UI's nginx serves
 * public/robots.txt as written.
 */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=yes";

export const ROBOTS_PATH = "/robots.txt";

const ALL_AGENTS_GROUP = /^User-agent:\s*\*[ \t]*$/im;

/** robots.txt with the Content-Signal line placed in its `User-agent: *` group, which must exist. */
export function withContentSignal(robots) {
  if (!ALL_AGENTS_GROUP.test(robots)) throw new Error("robots.txt has no `User-agent: *` group to carry the Content-Signal line");
  return robots.replace(ALL_AGENTS_GROUP, (line) => `${line}\nContent-Signal: ${CONTENT_SIGNAL}`);
}

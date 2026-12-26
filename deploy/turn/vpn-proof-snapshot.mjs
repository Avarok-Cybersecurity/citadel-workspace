#!/usr/bin/env node
/**
 * The VPN proof's before-and-after check (docs/plans/vpn/14 §14.4, steps 0 and 9) and its stop
 * conditions (§14.2). server/vpn-proof-snapshot.sh prints a host's state in sections; this reads
 * two of them and says every line that differs. The run passes only when nothing does.
 *
 *   node vpn-proof-snapshot.mjs compare <before> <after>    exit 1 on any difference
 *   node vpn-proof-snapshot.mjs network <before> <after>    the same, of the sections that are the network's
 *   node vpn-proof-snapshot.mjs cpu <stat-before> <stat-after> <limit-percent>
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** What changes on a healthy host from minute to minute, and so says nothing about the proof. */
const VOLATILE = [
  [/ counter packets \d+ bytes \d+/g, " counter"],
  [/ expires [0-9a-z.]+/g, ""],
];

/** `Map(section => lines)` of a snapshot, each line with its counters and expiries removed. */
export function parseSnapshot(text) {
  const sections = new Map();
  let current = null;
  for (const raw of text.split("\n")) {
    const heading = raw.match(/^### (\S+)$/);
    if (heading) {
      current = heading[1];
      if (sections.has(current)) throw new Error(`snapshot: section ${current} twice`);
      sections.set(current, []);
      continue;
    }
    if (raw.trim() === "") continue;
    if (current === null) throw new Error("snapshot: a line before the first section");
    sections.get(current).push(VOLATILE.reduce((line, [re, by]) => line.replace(re, by), raw).trimEnd());
  }
  if (sections.size === 0) throw new Error("snapshot: no sections");
  return sections;
}

const counts = (lines) => lines.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());

/** Every line one snapshot has and the other has not, as `{section, sign, line}`, sections in order. */
export function diffSnapshots(beforeText, afterText) {
  const [before, after] = [parseSnapshot(beforeText), parseSnapshot(afterText)];
  const out = [];
  for (const section of new Set([...before.keys(), ...after.keys()])) {
    if (!before.has(section) || !after.has(section)) {
      out.push({ section, sign: before.has(section) ? "-" : "+", line: "(the whole section)" });
      continue;
    }
    const [a, b] = [counts(before.get(section)), counts(after.get(section))];
    for (const [line, n] of a) for (let i = b.get(line) ?? 0; i < n; i++) out.push({ section, sign: "-", line });
    for (const [line, n] of b) for (let i = a.get(line) ?? 0; i < n; i++) out.push({ section, sign: "+", line });
  }
  return out;
}

/** What a host's own timer puts back; the proof's files, user and units stay until it is removed. */
export const NETWORK_SECTIONS = ["firewall", "forwarding", "links", "routes", "dns"];
export function networkOf(text) {
  const sections = parseSnapshot(text);
  return NETWORK_SECTIONS.map((name) => {
    if (!sections.has(name)) throw new Error(`snapshot: no section ${name}`);
    return `### ${name}\n${sections.get(name).join("\n")}\n`;
  }).join("");
}

/** The share of all CPUs busy between two readings of /proc/stat's first line, in percent. */
export function cpuBusy(statBefore, statAfter) {
  const fields = (s) => {
    const m = s.match(/^cpu\s+(\d+(?:\s+\d+){3,})/m);
    if (!m) throw new Error("not /proc/stat: no aggregate cpu line");
    return m[1].trim().split(/\s+/).map(Number);
  };
  const [a, b] = [fields(statBefore), fields(statAfter)];
  // idle and iowait are the 4th and 5th; guest time is already inside user and nice.
  const sum = (f) => f.slice(0, 8).reduce((x, y) => x + y, 0);
  const idle = (f) => f[3] + (f[4] ?? 0);
  const total = sum(b) - sum(a);
  if (total <= 0) throw new Error("the two readings are the same instant, or out of order");
  return (100 * (total - (idle(b) - idle(a)))) / total;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  if ((cmd === "compare" || cmd === "network") && args.length === 2) {
    const [before, after] = args.map((f) => readFileSync(f, "utf8")).map(cmd === "network" ? networkOf : (t) => t);
    const diff = diffSnapshots(before, after);
    for (const { section, sign, line } of diff) console.log(`${sign} ${section}: ${line}`);
    console.log(diff.length === 0 ? "no difference" : `${diff.length} line(s) differ: the host is not as it was`);
    process.exit(diff.length === 0 ? 0 : 1);
  } else if (cmd === "cpu" && args.length === 3) {
    const busy = cpuBusy(readFileSync(args[0], "utf8"), readFileSync(args[1], "utf8"));
    const limit = Number(args[2]);
    if (!(limit > 0 && limit <= 100)) throw new Error("the limit is a percentage");
    console.log(`CPU ${busy.toFixed(1)}% busy (stop above ${limit}%)`);
    process.exit(busy > limit ? 1 : 0);
  } else {
    throw new Error("usage: node vpn-proof-snapshot.mjs compare|network <before> <after> | cpu <stat-before> <stat-after> <limit-percent>");
  }
}

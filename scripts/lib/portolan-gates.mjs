/**
 * Citadel's portolan gates (docs/plans/portable-infra ENFORCEMENT.md), read from one
 * `portolan check --format json` report and the baseline it was judged against. Pure.
 *
 *   G1  Rust vendor code only in the adapters that declare the vendor     P0401 in a .rs file
 *   G2  the same for TS/JS                                                 P0401 elsewhere
 *   G3  deployment values come only from profiles                          P0402
 *   G5  ports, profiles, renders and the baseline are valid and current    every other code
 *
 * A finding the baseline records is not reported by portolan at all; the baseline may only
 * shrink (portolan refuses to grow it without --grow, and reports an entry that outlives its
 * finding as P0404).
 */
export const GATES = Object.freeze([
  { id: "G1", what: "Rust vendor code only in adapters", owns: (code, file) => code === "P0401" && file.endsWith(".rs") },
  { id: "G2", what: "TS/JS vendor code only in adapters", owns: (code, file) => code === "P0401" && !file.endsWith(".rs") },
  { id: "G3", what: "deployment values only from profiles", owns: (code) => code === "P0402" },
  { id: "G5", what: "ports, profiles, renders and baseline valid and current", owns: () => true },
]);

export const gateOf = (code, file) => GATES.find((g) => g.owns(code, file)).id;

const SUMMARY = /(\d+) \.ports files, (\d+) ports, (\d+) adapters, \d+ operations, (\d+) profiles, (\d+) sources checked/;

/** What the report says, per gate: the failures, and how many findings the baseline still accepts. */
export function judge(report, baseline) {
  const m = SUMMARY.exec(report.summary);
  if (!m) throw new Error(`portolan's summary is not one this gate reads: ${JSON.stringify(report.summary)}`);
  const [, files, ports, adapters, profiles, sources] = m.map(Number);
  const gates = GATES.map((g) => ({
    id: g.id,
    what: g.what,
    failures: report.diagnostics.filter((d) => gateOf(d.code, d.primary.file) === g.id),
    baselined: baseline.entries.filter((e) => gateOf(e.code, e.file) === g.id).reduce((n, e) => n + e.count, 0),
  }));
  return { files, ports, adapters, profiles, sources, gates, ok: gates.every((g) => g.failures.length === 0) };
}

/** One line a person can act on. */
export const describe = (d) => `${d.primary.file}:${d.primary.line}: ${d.code} ${d.message}${d.hint ? `\n    hint: ${d.hint}` : ""}`;

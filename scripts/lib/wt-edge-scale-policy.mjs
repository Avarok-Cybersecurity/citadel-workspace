/**
 * Which regions the WebTransport edge runs in: the pure decision behind scripts/wt-edge-scale.mjs.
 *
 * fly.io's UDP has no per-flow balancing (docs.fly.io/networking/udp-and-tcp): within a region one
 * machine takes every packet, and a second can take over every live QUIC flow at once. So the edge
 * grows by REGIONS, never by machines in one region, and the rules are:
 *   1. one machine per region: extras are removed, newest first;
 *   2. the primary region always has one;
 *   3. a non-primary region whose machine relayed fewer than `remove_when_sessions_below` sessions
 *      over the window (and has run for a whole window) is removed;
 *   4. when some region's clients averaged a round trip above `add_when_rtt_ms_above` over at least
 *      `add_when_samples_at_least` sessions, the next candidate region is added (one per run), up
 *      to `max_regions`. Anycast then sends each client to its nearest region with a machine.
 * A region near its session cap is only warned about: resizing restarts the machine, which drops
 * every session in that region (the clients redial, and the race falls back to the WebSocket).
 */

/** @typedef {{ id: string, region: string, createdAt: number }} Machine */
/** @typedef {{ relayed: number, rttMs: number | null, samples: number, peakActive: number }} RegionLoad */

const HOUR_MS = 3_600_000;

export function decide({ policy, primary, maxSessions, machines, load, now }) {
  const actions = [];
  const warnings = [];
  const byRegion = new Map();
  for (const m of [...machines].sort((a, b) => a.createdAt - b.createdAt)) {
    const kept = byRegion.get(m.region);
    if (kept) actions.push({ kind: "remove", id: m.id, region: m.region, why: "a second machine in one region would take over live UDP flows" });
    else byRegion.set(m.region, m);
  }
  if (!byRegion.has(primary)) actions.push({ kind: "add", region: primary, why: "the primary region has no machine" });

  const windowMs = policy.window_hours * HOUR_MS;
  for (const [region, machine] of byRegion) {
    const l = load[region];
    if (region !== primary && now - machine.createdAt >= windowMs && (l?.relayed ?? 0) < policy.remove_when_sessions_below) {
      actions.push({ kind: "remove", id: machine.id, region, why: `relayed ${l?.relayed ?? 0} sessions in ${policy.window_hours} h` });
      byRegion.delete(region);
    }
    if (l && l.peakActive >= policy.capacity_warn_fraction * maxSessions) {
      warnings.push(`${region} peaked at ${l.peakActive} of ${maxSessions} sessions: consider a larger machine there`);
    }
  }

  const regions = new Set(byRegion.keys()).add(primary);
  const far = Object.entries(load).filter(
    ([region, l]) => regions.has(region) && l.samples >= policy.add_when_samples_at_least && l.rttMs !== null && l.rttMs > policy.add_when_rtt_ms_above,
  );
  if (far.length > 0) {
    const next = policy.candidate_regions.find((r) => !regions.has(r));
    const detail = far.map(([r, l]) => `${r} ${Math.round(l.rttMs)} ms over ${l.samples}`).join(", ");
    if (next === undefined) warnings.push(`clients are far (${detail}) but every candidate region runs`);
    else if (regions.size >= policy.max_regions) warnings.push(`clients are far (${detail}) but max_regions (${policy.max_regions}) is reached`);
    else actions.push({ kind: "add", region: next, why: `clients are far: ${detail}` });
  }
  return { actions, warnings };
}

/** The app, primary region and session cap, from fly.toml (their SSOT). */
export function flyTomlFacts(text) {
  const read = (re, what) => {
    const m = re.exec(text);
    if (!m) throw new Error(`fly.toml names no ${what}`);
    return m[1];
  };
  return {
    app: read(/^app\s*=\s*"([a-z0-9-]+)"/m, "app"),
    primary: read(/^primary_region\s*=\s*"([a-z]{3})"/m, "primary_region"),
    maxSessions: Number(read(/^\s*EDGE_MAX_SESSIONS\s*=\s*"(\d+)"/m, "EDGE_MAX_SESSIONS")),
  };
}

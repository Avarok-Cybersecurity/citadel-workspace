/**
 * Pure rules for scripts/check-relay-class-line.mjs (docs/plans/vpn/11-security.md, threat 22).
 *
 * VPN traffic crosses a TURN relay only when the relay ranks as ours: below
 * `RankedPath::THIRD_PARTY_RELAY_PRIORITY` in citadel_types. That rests on two numbers kept in
 * other files: the priority the tenant gives Cloudflare's TURN (CLOUDFLARE_IDENTITY in
 * deploy/tenant-worker/control/turn/cloudflare.mjs), which must stay at or above the line, and
 * the priority each of Citadel's own relays has (deploy/turn/inventory.json), which must stay
 * below it. Either moving the wrong way sends VPN through a host whose terms forbid it, or keeps
 * it off our own relays, with no test failing.
 */

/** The line, as the Rust constant states it; throws when the constant cannot be read. */
export function rustLine(pathRankingRs) {
  const found = pathRankingRs.match(/pub const THIRD_PARTY_RELAY_PRIORITY: u8 = (\d+);/);
  if (!found) throw new Error('path_ranking.rs states no THIRD_PARTY_RELAY_PRIORITY');
  return Number(found[1]);
}

/**
 * What is wrong with `cloudflare` (its priority) and `ours` ([{ id, priority }]) against `line`;
 * empty when nothing is.
 */
export function lineFindings({ line, cloudflare, ours }) {
  const findings = [];
  if (!Number.isInteger(cloudflare)) {
    findings.push(`Cloudflare's TURN has no integer priority (${cloudflare}): it would rank as nobody's`);
  } else if (cloudflare < line) {
    findings.push(`Cloudflare's TURN ranks ${cloudflare}, below the third-party line ${line}: VPN traffic would cross it`);
  }
  if (ours.length === 0) findings.push('the inventory lists no relay of ours: nothing would be judged');
  for (const { id, priority } of ours) {
    if (!Number.isInteger(priority) || priority >= line) {
      findings.push(`our relay ${id} ranks ${priority}, not below the third-party line ${line}: VPN traffic would never cross it`);
    }
  }
  return findings;
}

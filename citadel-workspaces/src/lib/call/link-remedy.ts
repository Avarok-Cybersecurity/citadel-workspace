/**
 * What to do about a peer who says our stream arrives with holes: the agent
 * sends that peer's audio twice, and the picture is reduced as for any link
 * that struggles.
 */
import { verdictFromLink, type LinkVerdict } from './congestion';

type Link = 'good' | 'fair' | 'poor' | 'lost';

export class LinkRemedy {
  /** Kept for the call: with the copies in place the link looks good, and it is not. */
  private readonly lossy: Set<bigint> = new Set<bigint>();

  report(cid: bigint, link: Link): LinkVerdict {
    if (link === 'fair' || link === 'poor') this.lossy.add(cid);
    return verdictFromLink(link);
  }

  repeatsTo(cid: bigint): boolean {
    return this.lossy.has(cid);
  }

  clear(): void {
    this.lossy.clear();
  }
}

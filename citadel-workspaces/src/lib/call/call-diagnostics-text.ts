/**
 * The text "Copy call diagnostics" puts on the clipboard, for a person to paste to support.
 *
 * Redacted by construction rather than by scrubbing: it is built only from counts, rates,
 * formats and states. No address, no message, no name: peers are "peer 1", "peer 2", and a
 * session is the last four digits of its number, enough to match two people's reports.
 */
import type { CallHealthReading } from './call-health';
import { healthHints, type HealthHint } from './call-health-hints';
import type { MediaRates, PeerHealth } from './call-media-stats';

export function shortId(cid: bigint): string {
  return `…${cid.toString().slice(-4)}`;
}

function rates(r: MediaRates | null): string {
  if (r === null) return 'not reported';
  const one = (n: number | null): string => (n === null ? '–' : `${n.toFixed(1)}/s`);
  return `audio ${one(r.audio)}, video ${one(r.video)}`;
}

/** The browser and its major version, nothing more of the user agent. */
export function browserLabel(userAgent: string): string {
  const match: RegExpMatchArray | null =
    /(Edg|Firefox|Chrome)\/(\d+)/.exec(userAgent) ?? /Version\/(\d+)[\d.]* (Mobile\/\S+ )?Safari/.exec(userAgent);
  if (match === null) return 'unknown browser';
  return match[0].startsWith('Version') ? `Safari ${match[1]}` : `${match[1] === 'Edg' ? 'Edge' : match[1]} ${match[2]}`;
}

/** The agent's side of the leg: how often its session was opened, the holes it reported, the frames it refused. */
function sessionText(p: PeerHealth, at: number): string {
  const opened: string = p.lastSessionOpenAt === null
    ? 'not opened'
    : `opened ${p.sessionOpens} time${p.sessionOpens === 1 ? '' : 's'}, last ${Math.round((at - p.lastSessionOpenAt) / 1000)} s ago`;
  const refused: string = p.sendRefusals === 0 ? '0' : `${p.sendRefusals} (last: ${(p.lastSendRefusal ?? '').slice(0, 120)})`;
  return `media session: ${opened}; gaps reported: ${p.gaps}; frames refused by the agent: ${refused}`;
}

export function diagnosticsText(reading: CallHealthReading, browser: string): string {
  const { snapshot, carrier } = reading;
  const labels: Map<bigint, string> = new Map(snapshot.peers.map((p: PeerHealth, i: number) => [p.peer, `peer ${i + 1}`]));
  const label = (peer: bigint): string => labels.get(peer) ?? 'peer';
  const mic: string = snapshot.micFormat === null
    ? 'no microphone block yet'
    : `${snapshot.micFormat.channels} ch @ ${snapshot.micFormat.sampleRate} Hz, level ${snapshot.micLevel.toFixed(3)}`;
  const lines: string[] = [
    'Citadel call diagnostics (no addresses, names or messages)',
    `At: ${new Date(reading.at).toISOString()}`,
    `Browser: ${browser}`,
    `This tab: ${carrier.leader ? 'holds the agent connection' : 'relays through the leader tab'}; session ${carrier.session === null ? 'unknown' : shortId(carrier.session)}`,
    `Audio route: ${reading.audioRoute}; microphone: ${mic}`,
    `Audio encoder errors: ${snapshot.audioEncodeErrors}${snapshot.lastAudioEncodeError === null ? '' : ` (last: ${snapshot.lastAudioEncodeError})`}`,
    `Video codec: ${reading.videoCodec ?? 'none'}`,
  ];
  for (const p of snapshot.peers) {
    lines.push(
      `${label(p.peer)} (${shortId(p.peer)}):`,
      `  we send: ${rates(p.sent)}; they receive: ${rates(p.theyReceive)}; their playback: ${p.theirPlayback ?? 'not reported'}`,
      `  they send: ${rates(p.theySend)}; we receive: ${rates(p.received)}; our playback: ${reading.playback.get(p.peer) ?? 'none'}`,
      `  sound decoded: ${p.decodedAudio === null ? 'measuring' : `${Math.round(p.decodedAudio)}/s`}; decoder errors: ${p.audioDecodeErrors}${p.lastAudioDecodeError ? ` (last: ${p.lastAudioDecodeError})` : ''}`,
      `  ${sessionText(p, reading.at)}`,
    );
  }
  const hints: HealthHint[] = healthHints(reading, label);
  lines.push(hints.length === 0 ? 'Hints: none' : 'Hints:', ...hints.map((h: HealthHint): string => `  - ${h.text}`));
  return lines.join('\n');
}

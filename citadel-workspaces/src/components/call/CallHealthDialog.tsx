/**
 * A call's health, each direction on its own: what leaves this device for a peer and what that
 * peer says arrives, then the reverse, with how each browser is playing the sound. "Fix audio"
 * does what this end can; "Copy call diagnostics" puts a redacted report on the clipboard.
 */
import { useState } from 'react';
import { Activity, Copy, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CallHealthReading } from '@/lib/call/call-health';
import type { HealthHint } from '@/lib/call/call-health-hints';
import type { MediaRates, PeerHealth } from '@/lib/call/call-media-stats';

interface CallHealthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reading: CallHealthReading | null;
  hints: HealthHint[];
  nameOf: (peer: bigint) => string;
  onFix: () => Promise<void>;
  /** The redacted text for the clipboard; see lib/call/call-diagnostics-text. */
  diagnostics: () => string;
}

function perSecond(rates: MediaRates | null, kind: keyof MediaRates): string {
  if (rates === null) return 'not reported';
  const value: number | null = rates[kind];
  return value === null ? 'measuring…' : `${Math.round(value)} a second`;
}

function Row({ label, value, testId }: { label: string; value: string; testId: string }): JSX.Element {
  return (
    <div className="flex justify-between gap-3 py-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums" data-testid={testId}>{value}</dd>
    </div>
  );
}

function Direction({ title, rows }: { title: string; rows: Array<[string, string, string]> }): JSX.Element {
  return (
    <section className="rounded-lg border border-border p-3">
      <h4 className="mb-1 text-sm font-semibold">{title}</h4>
      <dl className="text-sm">{rows.map(([label, value, testId]) => <Row key={testId} label={label} value={value} testId={testId} />)}</dl>
    </section>
  );
}

function PeerDirections({ p, name, reading }: { p: PeerHealth; name: string; reading: CallHealthReading }): JSX.Element {
  const level: number = Math.round(reading.snapshot.micLevel * 100);
  return (
    <div className="grid gap-2 md:grid-cols-2" data-testid="call-health-peer">
      <Direction title={`You → ${name}`} rows={[
        ['Your microphone level', `${level}%`, 'health-mic-level'],
        ['Sound frames sent', perSecond(p.sent, 'audio'), 'health-sent-audio'],
        [`${name} receives`, perSecond(p.theyReceive, 'audio'), 'health-they-receive-audio'],
        [`${name}'s playback`, p.theirPlayback ?? 'not reported', 'health-their-playback'],
        ['Video frames sent', perSecond(p.sent, 'video'), 'health-sent-video'],
        [`${name} receives video`, perSecond(p.theyReceive, 'video'), 'health-they-receive-video'],
      ]} />
      <Direction title={`${name} → You`} rows={[
        [`${name} sends sound`, perSecond(p.theySend, 'audio'), 'health-they-send-audio'],
        ['Sound frames received', perSecond(p.received, 'audio'), 'health-received-audio'],
        ['Sound frames decoded', p.decodedAudio === null ? 'measuring…' : `${Math.round(p.decodedAudio)} a second`, 'health-decoded-audio'],
        ['Sound decoder errors', p.lastAudioDecodeError ? `${p.audioDecodeErrors} (${p.lastAudioDecodeError})` : `${p.audioDecodeErrors}`, 'health-decode-errors'],
        ['Your playback', reading.playback.get(p.peer) ?? 'none', 'health-our-playback'],
        ['Video frames received', perSecond(p.received, 'video'), 'health-received-video'],
      ]} />
    </div>
  );
}

export function CallHealthDialog({ open, onOpenChange, reading, hints, nameOf, onFix, diagnostics }: CallHealthDialogProps): JSX.Element {
  const [said, setSaid] = useState<string>('');
  const copy = (): void => {
    navigator.clipboard.writeText(diagnostics()).then(
      (): void => setSaid('Copied. Paste it to whoever is helping you.'),
      (): void => setSaid('The diagnostics could not be copied here.'),
    );
  };
  const mic: string = reading?.snapshot.micFormat
    ? `${reading.snapshot.micFormat.channels} channel${reading.snapshot.micFormat.channels === 1 ? '' : 's'} at ${reading.snapshot.micFormat.sampleRate / 1000} kHz`
    : 'no sound captured yet';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* data-read-at: when the numbers shown were read, so a reader can tell a fresh reading from one taken before a change. */}
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-testid="call-health-dialog" data-read-at={reading?.at}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Activity className="h-5 w-5" aria-hidden="true" />Call health</DialogTitle>
          <DialogDescription>Each direction of this call, measured where it happens. It updates every second.</DialogDescription>
        </DialogHeader>
        {hints.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-warning/10 p-3 text-sm" data-testid="call-health-hints">
            {hints.map((hint: HealthHint, i: number) => <li key={i}>{hint.text}</li>)}
          </ul>
        )}
        {reading === null ? <p className="text-sm text-muted-foreground">Measuring…</p> : (
          <>
            {reading.snapshot.peers.map((p: PeerHealth) => <PeerDirections key={p.peer.toString()} p={p} name={nameOf(p.peer)} reading={reading} />)}
            <dl className="text-xs text-muted-foreground" data-testid="call-health-facts">
              <Row label="Microphone" value={mic} testId="health-mic-format" />
              <Row label="Sound encoder errors" value={`${reading.snapshot.audioEncodeErrors}`} testId="health-encode-errors" />
              <Row label="Video codec" value={reading.videoCodec ?? 'none'} testId="health-codec" />
              <Row label="Sound route" value={reading.audioRoute === 'worklet' ? 'audio worklet' : 'track transforms'} testId="health-route" />
              <Row label="This tab" value={reading.carrier.leader ? 'holds the agent connection' : 'relays through another tab'} testId="health-carrier" />
            </dl>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={(): void => void onFix()} data-testid="call-health-fix" className="h-[44px] md:h-[36px]"><Wrench className="mr-1.5 h-4 w-4" aria-hidden="true" />Fix audio</Button>
          <Button variant="secondary" onClick={copy} data-testid="call-health-copy" className="h-[44px] md:h-[36px]"><Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />Copy call diagnostics</Button>
        </div>
        <p aria-live="polite" className="text-sm text-muted-foreground" data-testid="call-health-said">{said}</p>
      </DialogContent>
    </Dialog>
  );
}

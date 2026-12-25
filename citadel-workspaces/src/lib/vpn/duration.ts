/** A span of whole seconds in words: "10 minutes", "1 minute 30 seconds", "1 hour". Pure. */
const unit = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

export function holdWords(totalSeconds: number): string {
  const s: number = Math.max(0, Math.round(totalSeconds));
  const hours: number = Math.floor(s / 3_600);
  const minutes: number = Math.floor((s % 3_600) / 60);
  const seconds: number = s % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(unit(hours, 'hour'));
  if (minutes > 0) parts.push(unit(minutes, 'minute'));
  if (seconds > 0 || parts.length === 0) parts.push(unit(seconds, 'second'));
  return parts.join(' ');
}

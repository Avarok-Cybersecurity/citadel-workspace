/**
 * The form's URL rule is the server's: these are the vectors of
 * citadel-workspace-types/src/workspace_turn_validate_tests.rs, accepted and refused alike, so the
 * form never refuses a URL the server would take or lets through one it would refuse. Pure.
 */
import { describe, expect, it } from 'vitest';
import { turnUrlProblem } from '../turn-url';

describe('a TURN URL', () => {
  it.each([
    'turn:turn.example.org', 'turn:turn.example.org:3478', 'turn:turn.example.org:3478?transport=udp', 'turn:turn.example.org:3478?transport=tcp',
    'turns:turn.example.org:5349?transport=tcp', 'turns:turn.example.org', 'turn:192.0.2.10:3478', 'turn:[2001:db8::1]:3478?transport=udp',
    'turn:[2001:db8::1]', 'turn:localhost', 'turn:Turn-1.Example.ORG.:3478',
  ])('accepts %s, as the server does', (url: string) => expect(turnUrlProblem(url)).toBeNull());

  it.each([
    '', 'turn.example.org:5349', 'stun:turn.example.org:3478', 'TURN:turn.example.org', 'turns:turn.example.org:5349?transport=udp',
    'turn:turn.example.org:3478?transport=sctp', 'turn:turn.example.org:3478?transport=udp&x=1', 'turn:turn.example.org:0', 'turn:turn.example.org:65536',
    'turn:turn.example.org:34a8', 'turn:turn.example.org:', 'turn:', 'turn:user@turn.example.org', 'turn:turn.example.org/path', 'turn:turn example.org',
    'turn:-bad.example.org', 'turn:bad-.example.org', 'turn:1.2.3.999', 'turn:[2001:db8::zz]:3478', 'turn:[2001:db8::1', 'turn:[2001:db8::1]x',
    'turn:turn.example.org:3478\n', 'turn://turn.example.org',
  ])('refuses %j, as the server does', (url: string) => expect(turnUrlProblem(url)).not.toBeNull());

  it("gives the server's reason for each kind of refusal", () => {
    expect(turnUrlProblem('turn.example.org')).toBe('must start with turn: or turns:');
    expect(turnUrlProblem('turns:turn.example.org?transport=udp')).toBe('turns: runs over TLS, so only ?transport=tcp');
    expect(turnUrlProblem('turn:turn.example.org?transport=tls')).toBe('may only end in ?transport=udp or ?transport=tcp');
    expect(turnUrlProblem('turn:turn.example.org:34a8')).toBe('has a port that is not a number');
    expect(turnUrlProblem('turn:turn.example.org:70000')).toBe('has a port outside 1-65535');
    expect(turnUrlProblem('turn:[2001:db8::1')).toBe('has an IPv6 address without its closing ]');
    expect(turnUrlProblem('turn:[2001:db8::1]x')).toBe('has text after its IPv6 address');
    expect(turnUrlProblem('turn:-bad.example.org')).toBe('has a host that is not a hostname or an IP address');
  });
});

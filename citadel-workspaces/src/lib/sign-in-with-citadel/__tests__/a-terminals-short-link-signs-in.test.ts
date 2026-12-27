/**
 * The short link a terminal prints (`/s#<challenge>.<machine>`): the issuer is asked for the same
 * four fields as ever, and the code stays on this page. Negative controls, each made red and
 * restored: taking the return from anywhere but the allowlist, accepting a second dot, and posting
 * the code as before.
 */
import { describe, expect, it } from 'vitest';
import { SignInFlow } from '../flow';
import { ALLOWLIST, BEGUN, LINK, PROVEN, fakePorts, search, type Script } from './fake-ports';

const CODE_PAGE: string = 'https://work.avarok.net/sign-in/code';
const STATE: string = LINK.challenge.slice(0, 22);
const TERMINAL: Partial<Script> = {
  begin: { ok: true, value: { ...BEGUN, aud: 'sw-mcp', display_name: 'synchronized.work MCP' } },
  prove: { ok: true, value: { ...PROVEN, return: CODE_PAGE, state: STATE } },
};

async function open(hash: string, script: Partial<Script> = TERMINAL): Promise<{ flow: SignInFlow } & ReturnType<typeof fakePorts>> {
  const fake: ReturnType<typeof fakePorts> = fakePorts(script);
  const flow: SignInFlow = new SignInFlow(fake.ports);
  await flow.start('', hash);
  return { flow, ...fake };
}

describe('a short link', () => {
  it('asks the issuer for the four fields and shows the code here, posting it nowhere', async () => {
    const { flow, calls } = await open(`#${LINK.challenge}.build-box`);
    expect(calls.begin).toEqual([{ v: 1, client: 'sw-mcp', challenge: LINK.challenge, state: STATE, return: CODE_PAGE }]);
    expect(flow.state).toMatchObject({ step: 'consent', machine: 'build-box', words: ['argue', 'occur', 'napkin'] });
    await flow.approve('pw');
    expect(flow.state).toMatchObject({ step: 'code', code: PROVEN.code, machine: 'build-box' });
    expect(calls.posted).toEqual([]);
  });

  it('may name no machine', async () => {
    const { flow } = await open(`#${LINK.challenge}`);
    expect(flow.state).toMatchObject({ step: 'consent', machine: null });
  });

  it.each([
    ['a short challenge', `#${LINK.challenge.slice(1)}`],
    ['a name that is not a machine name', `#${LINK.challenge}.<b>`],
    ['an empty name', `#${LINK.challenge}.`],
    ['more than a name', `#${LINK.challenge}.a.b`],
  ])('is refused with %s, before anyone is asked anything', async (_what: string, hash: string) => {
    const { flow, calls } = await open(hash);
    expect(flow.state).toEqual({ step: 'refused', reason: 'malformed_link' });
    expect(calls.allowlist).toBe(0);
  });

  it('is refused by a site that does not list the terminal client', async () => {
    const { flow } = await open(`#${LINK.challenge}`, { allowlist: { ok: true, value: { v: 1, clients: { 'synchronized.work': ALLOWLIST.clients['synchronized.work'] } } } });
    expect(flow.state).toEqual({ step: 'refused', reason: 'unknown_client' });
  });
});

describe('the four-parameter link', () => {
  it('still signs a terminal in, naming no machine', async () => {
    const fake: ReturnType<typeof fakePorts> = fakePorts({ ...TERMINAL, prove: { ok: true, value: { ...PROVEN, return: CODE_PAGE, state: LINK.state } } });
    const flow: SignInFlow = new SignInFlow(fake.ports);
    await flow.start(search({ client: 'sw-mcp', challenge: LINK.challenge, state: LINK.state, return: CODE_PAGE }), '');
    await flow.approve('pw');
    expect(flow.state).toMatchObject({ step: 'code', code: PROVEN.code, machine: null });
    expect(fake.calls.posted).toEqual([]);
  });
});

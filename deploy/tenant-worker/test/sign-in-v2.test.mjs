/**
 * Completing a sign-in by version 2 (sign-in-with-citadel.md §1b), against the contract's known
 * answers (sign-in-v2-kat.json): the challenge names the device, so a code yields an assertion for
 * that device and no other, whoever carries the request.
 */
import { describe, expect, it } from "vitest";
import { CODE_RANDOM_BYTES, codeOf, toHex } from "../control/sign-in-code.mjs";
import { completeSignIn, MAX_CODE_FAILURES } from "../control/sign-in-issuer.mjs";
import { b64, breaks, fromHex, issuer, KAT, katIo, read, SIGN_IN, signInFixture, unb64 } from "./sign-in-helpers.mjs";

const V2 = SIGN_IN.katV2;
const NOW = 1_800_000_000;
const REQUEST = signInFixture("SignInCompleteRequest/valid-v-2.json");
const failing = (name) => V2.must_fail.find((c) => c.case === name);

/** A proven code of the client whose stored challenge is `challenge`, as `/sign-in/prove` records one. */
async function codeFor(challenge) {
  const io = katIo({ now: NOW });
  const code = codeOf(io.random(CODE_RANDOM_BYTES));
  const code_hash = toHex(issuer().sha3(new TextEncoder().encode(code)));
  await io.signIn.addCode({ code_hash, challenge, aud: REQUEST.client, identity_pk: KAT.proof.identity_pk_b64url, issued_at: NOW }, 0);
  return { io, code };
}

const complete = async ({ io, code }, overrides = {}) => read(await completeSignIn(io, issuer(), { ...REQUEST, code, ...overrides }));
const MISMATCH = { status: 400, body: { error: "verifier_mismatch" } };

describe("a version 2 completion", () => {
  it("is signed for the device its challenge names, over that challenge", async () => {
    expect(breaks("SignInCompleteRequest", REQUEST)).toBeNull();
    const done = await complete(await codeFor(V2.challenge_b64url));
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(breaks("SignInCompleteResponse", done.body)).toBeNull();
    const text = new TextDecoder("latin1").decode(unb64(done.body.assertion));
    expect(text).toContain(V2.device);
    expect(text).toContain(new TextDecoder("latin1").decode(fromHex(V2.challenge_hex)));
  });

  it("is refused for another device, and the right one still completes", async () => {
    const held = await codeFor(V2.challenge_b64url);
    expect(await complete(held, { device: failing("another device").device })).toMatchObject(MISMATCH);
    expect((await complete(held)).status).toBe(200);
  });

  it("is refused when the same request is sent as version 1", async () => {
    expect(await complete(await codeFor(V2.challenge_b64url), { v: 1 })).toMatchObject(MISMATCH);
  });

  it("is refused for a version 1 code", async () => {
    const stored = failing("a v 1 code completed as v 2").stored_challenge_hex;
    expect(stored).toBe(KAT.challenge_hex);
    expect(await complete(await codeFor(b64(fromHex(stored))))).toMatchObject(MISMATCH);
  });

  it("is refused a second time", async () => {
    const held = await codeFor(V2.challenge_b64url);
    expect((await complete(held)).status).toBe(200);
    expect(await complete(held)).toMatchObject({ status: 400, body: { error: "code_used" } });
  });

  it("burns the code after as many failures as version 1 does", async () => {
    const held = await codeFor(V2.challenge_b64url);
    for (let i = 0; i < MAX_CODE_FAILURES; i++) expect(await complete(held, { v: i % 2 === 0 ? 1 : 2, device: failing("another device").device })).toMatchObject(MISMATCH);
    expect(await complete(held)).toMatchObject({ status: 400, body: { error: "unknown_code" } });
  });

  it("knows no other version", async () => {
    const held = await codeFor(V2.challenge_b64url);
    for (const v of [0, 3, "2", null]) expect(await complete(held, { v })).toMatchObject({ status: 400, body: { error: "malformed_request" } });
    expect((await complete(held)).status).toBe(200);
  });
});

# pq-oauth: notes for the pull request

Known issues and follow-ups that the branch deliberately does not fix. Copy into the PR body.

## Follow-up: a server-side scope for sign-in windows

A sign-in window (the consent pop-up, which pairs from another device with no certificate)
is confined only by its own agent: `kernel/sign_in/window.rs` refuses its session every
device and roster change, sign-in-method change, account deletion and peer link, and its
key exchanges go unsigned. The server still treats it as any device of the account. A
window agent that skipped that check would be answered.

Holding a window to a narrower scope on the server takes:

- a new `SessionScope` variant;
- a sign-in-only flag on the roster's device bundle, persisted (a CNAC format change);
- dispatch rules that admit C2S and application traffic but refuse P2P and every device
  operation except `WithdrawSelf`;
- the scope exposed to the server application, which, unlike a recovery session, must still
  see the session;
- enforcement in the workspace kernel.

## Known issue: register-then-connect on a human-check workspace

`Register` with `connect_after_register: true` builds its follow-up `Connect` with
`admission_token: None` (`citadel-internal-service/src/kernel/requests/register.rs`). On a
workspace that asks a human check (Turnstile) of every fresh sign-in, the registration
succeeds and its connect is refused. Forwarding the registration's token would not help,
because a Turnstile token is single use.

The UI's pop-up registers with `connect_after_register: false` and signs in with a second
token, so it is not affected. Any client that relies on connect-after-register is.

Proposed fix: on a successful guarded registration, the server returns a one-time follow-up
admission ticket, bound to the new account and expiring within a minute. The agent presents
it in the connect that follows, and the server's admission check accepts it once in place of
a token.

A device's password-less sign-in (`AUTH_DEVICE_START`) and its enrolment are never asked
the check, so pairing a device works on such a workspace unchanged
(`tests/a_device_joins_a_human_check_workspace.rs`).

## Follow-up: a sign-in window whose sign-in fails stays on the roster

The pop-up withdraws its window (`WithdrawOwnDevice`) when it ends: after the code is
issued, on deny, on a refusal, and when it is closed, including before Continue. One case is
left: the pairing grant enrols the window, its pairing session signs out (one live session
per account), and the fresh sign-in with the new device key then fails. No session remains
to withdraw from, and signing in again only to withdraw would repeat the sign-in that just
failed.

The key lives only in the closed window's memory, so nothing can use the entry. It takes one
of the account's device slots until the primary revokes it. Proposed fix: the server drops a
sign-in-window enrolment that has not signed in within a few minutes of its grant. That
needs the sign-in-only flag on the roster from the server-side scope follow-up above.

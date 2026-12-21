# Why a contact went away: ended-pair records

A peer sync that removes a contact tells the page what happened. Until now the server forgot
who ended a pair the moment it did, so the page could only say "removed".

## Record

Per account, a bounded list of pairs that ended: the other account's CID, who ended it
(`ThisAccount` — this device or another of the same account — or `Peer`), and when. No names.
Written by the server in the same step that removes the pair (`deregister_p2p_as_server`), for
both accounts, from each one's side.

## Retention

`ServerMiscSettings::ended_pairs: Option<EndedPairRetention>` with `max_age_ms` and
`max_per_account`, both required inside the struct. `None` keeps today's behaviour (nothing is
recorded), exactly as `pq_sign_in: None` keeps the legacy path; the workspace server and the
tenant worker set it explicitly from their own configuration, which has no default.
Pruned on every write and filtered on every read, so an old record is never returned even if
no pair ended since.

## Wire

A new query, `PeerSignal::GetEndedPairs`, not a change to `GetMutuals`:

- old client, new server: never sends it; `GetMutuals` is unchanged.
- new client, old server: gated by `ENDED_PAIRS_SINCE` against the server's announced version,
  so it is never sent; the reason reads "unknown". (An old server drops an undecodable signal
  silently, so sending anyway would cost the caller a timeout — the gate avoids that.)

## Backends

Memory, filesystem (persists through its memory backend), SQL, Redis and the host-SQL (Durable
Object) backend each implement `record_ended_pair` / `ended_pairs` with no trait default, and the
same test file runs against each that has a test harness here.

## Agent and page

The agent's peer sync, when it removes peers, asks for ended pairs (when the server is new
enough) and sends the page a removal notice: CID, reason, time. The page shows the removal modal
with the reason and a "send request again" action; "Registration missing" from a dial maps to
the same banner without a reason.

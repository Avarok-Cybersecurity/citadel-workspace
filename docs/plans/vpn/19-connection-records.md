# 19. Connection records

Decision 10, as the owner ruled it on 2026-12-25: connection records are in this release, as an
on/off setting that is off unless turned on. Two things are fixed with it. Members are shown the
setting before they use a server, as the terms already say. And the records are held by the
exit's operator only, for a time the operator states, never by Avarok.

An exit that does not turn them on keeps what it kept before: a day's byte total per account
([07](07-exit.md), section 7.7).

## 19.1 What a record holds

One record for each connection a member makes through the exit.

| Field | What it is |
|---|---|
| Start, end | when its first packet crossed and when its last did, in UTC, to the second |
| Account | the member's account id: the one the packet's source address was granted to, which the exit has already checked |
| Protocol | TCP, UDP, ICMP, or the protocol's number |
| Destination | the address and the port. Port 0 where the protocol has none, or where it could not be read |
| Bytes | each way, counted as the limit counts them |

**Never in a record:** a name or a DNS query; anything the member sent or received; the member's
own address, real or granted, and its port; the path the connection took.

**What it cannot tell.** The exit translates addresses in the kernel, so the port a destination
saw is not known to the code that records. Where several members were connected to one
destination at one moment, a complaint that names only that destination and time cannot be tied
to one of them.

## 19.2 What counts as a connection

- **The key.** The protocol, the member's address and port, and the destination's address and
  port. Both directions belong to one connection.
- **It starts** with its first packet that the exit lets pass, and **ends** when nothing has
  crossed for two minutes, when the member's tunnel ends, or when the exit stops. The two minutes
  are one named value for every exit: what a record means does not vary by operator. Protocol
  flags are not read.
- **A day is complete when it ends.** A connection still open when the UTC day turns is written
  for that day and carried on as a new record, so each day's file can be kept and deleted whole.
- **Only what was carried.** A packet the exit refused, or one over the limit, is in no record.
  A day's records for an account add up to that account's byte total for the day.
- **Bounded.** A member's open connections are tracked up to the exit's own cap on connections
  per client. At the cap the one idle longest is ended early and written: nothing is dropped
  unrecorded. A connection open when the exit is killed is lost from its last write on.
- **What is read.** With records off the exit reads the two addresses of a packet and nothing
  else, as before. With records on it also reads the protocol and the two ports.

It is counted where the byte totals are, in `exec`, by a pure transform. So every host that runs
an exit keeps the same records, and nothing privileged is added.

## 19.3 Who turns it on, and for whom

- **The exit's operator**, in the exit's own configuration, beside every other statement of its
  offer. Off is the value the documented example writes. Turning it on needs two more values:
  the days a record is kept, and the most the records may take on disk.
- **For the whole exit.** While it is on, every connection of every member through that exit is
  recorded. There is no list of members to record, and a member cannot switch it: a member's
  choice is which server to use, made after being shown.
- **Stated for each tunnel.** The offer says it, so the workspace's list and the server's row
  say it. The grant says it again for the tunnel it opens, and a client brings a tunnel up only
  if the grant says what the member agreed to for that server. So the setting a member was
  shown is the setting of the connection they use.
- **A change is never silent.** The setting is read when the exit starts. Turning it on, or
  keeping records for longer, changes the offer: a running tunnel ends, and the member is asked
  again before the server is used (section 19.6).

This reads the owner's "per connection" as: one record per connection, one switch per exit, and
one statement per tunnel. If it meant that an operator may record one member and not another,
that is a small addition on the same parts, and it is not built unless asked for.

## 19.4 How long, and how it ends

- **The operator states the days**, from 1 to 365, and the offer carries the number.
- **The exit deletes by itself.** One file a day; a day's file is deleted once it is older than
  the stated days, when the exit starts and each time the day turns. Nothing depends on the
  operator remembering.
- **A shorter time takes effect at the next sweep. A longer one never reaches back:** each file
  carries the days in force when it was begun, and is deleted by the shorter of that and today's.
- **Turned off, recording stops at once.** What was recorded is kept for the time it was
  recorded under and then deleted; the exit goes on sweeping while a file remains.

## 19.5 Where they are, who reads them, how they leave

- **On the exit's own disk**, in a folder of its own inside the exit's data folder, readable by
  the exit's user and nobody else. Not in the workspace's store, not in a log, not in anything
  sent anywhere.
- **Never by Avarok.** Avarok runs no exit, the hosted server refuses to be one, and a relay or
  our edge never sees a destination. So no record can exist on anything Avarok runs.
- **The file is the export.** One line a record, in a documented, versioned text form that
  ordinary tools read, under a first line that names the form's version and the days. The
  operator copies or filters it. No request, no page, no command and no API reads a record.
- **To whom.** Whoever operates the exit's machine. Not a workspace admin who does not run that
  machine, not a member, not us. A member who asks for their own records asks the operator, who
  is responsible for them under the terms.
- **Not encrypted by us.** The file's permissions protect it, and whatever the operator's disk
  does. Stated, not hidden.
- **Bounded on disk.** At the stated size the exit stops granting and ends its tunnels, with a
  reason, and says so in its log. A write that fails does the same. An exit that says it records
  does not serve what it cannot record; an operator who would rather serve turns records off.

## 19.6 What a member sees

| When | What |
|---|---|
| Choosing a server | every row says what the server keeps. With records: "Keeps a record of where you connect, for {days} days" |
| The first time such a server is chosen | a confirmation, once per server: "**{server} keeps a record of where you connect.** For each connection it records the time, the address and port you connected to, and how much data passed. It does not record what you sent. The record stays with whoever runs {server}, for {days} days. Citadel does not hold it." *Use {server}* · *Choose another* |
| Automatic choice | a server that keeps records is never picked until the member has agreed to it |
| While connected | one line in the status, always shown: "Recording where you connect · kept {days} days" |
| The server turns records on, or keeps them longer | the tunnel ends, and before it is used again: "**{server} now keeps a record of where you connect, for {days} days.**" *Keep using it* · *Choose another*. With the kill switch on the block holds meanwhile |
| The server turns records off, or keeps them for less | nothing is asked; the row and the status line change |

The agent records each agreement, with the days agreed to, as it records every other consent.
The page never does.

## 19.7 What the operator and the admin see

- **The operator** has the exit's configuration and its files. The set-up text beside the
  setting says what is recorded, where the files are, that they hold members' personal data,
  and that keeping them lawfully is the operator's.
- **The admin's card** shows what each server keeps, in the same words turned round: "Keeps a
  record of where members connect, for {days} days". It is read-only: an admin chooses whether
  to advertise a server, not what the server records.
- Neither has a switch in the page. An exit's policy has one home, its configuration; a second
  one in the page would be a second source for the offer.

## 19.8 Threats

| Threat | Answer | What remains |
|---|---|---|
| **Someone other than the operator reads the records** | owner-only files in the exit's own folder; no request, page, API, log line or diagnostic carries one | whoever controls the exit's machine or its backups reads them; they are not encrypted by us |
| **Records outlive the time stated** | the exit deletes each day's file itself; a longer time never reaches back | an operator can copy files elsewhere. The statement is the operator's own |
| **Records are turned on without members knowing** | the setting is part of the offer and of every grant: a running tunnel ends, a member is asked again, and such a server is never chosen automatically | an operator can record outside our software, as on any exit |
| **A record names the wrong member** | the account is the one the source address was granted to, already checked; bytes are the limit's own | members at one destination at one moment cannot be told apart by a complaint naming only the destination |
| **Records fill the disk** | bounded by the connection caps and a stated size; at the bound the exit stops serving | an operator who sets the bound too low stops their own exit |
| **Records reach Avarok** | no exit runs on anything of ours, and nothing sends a record anywhere | none found |

## 19.9 Tests, each with a negative control

| What | Proved |
|---|---|
| The transform | every carried packet belongs to exactly one record; a day's records add up to the day's byte total; a connection ends after its idle time and at the day's turn; at the cap the idle one is written, not dropped; ports are read through IPv6's extension headers, and a fragment without them is port 0 |
| What is read | with records off, nothing but the two addresses is read |
| The files | owner-only; one a day; a first line with the version and the days; no file at all with records off |
| Deletion | with a driven clock: kept for exactly the days; a longer time does not extend an old file; a shorter one shortens; turned off, files still age out |
| The bound | at the stated size, and on a failed write, the exit stops granting and ends its tunnels with the reason |
| The statement | the offer and the grant say records exactly when the configuration does; a grant that says more than the member agreed to is not brought up |
| The member | never chosen automatically before agreement; the confirmation the first time; turned on mid-use, the tunnel ends and asks; turned off, nothing is asked; the status line while connected |
| Nowhere else | no log line, request or diagnostic carries a destination; the hosted server refuses to be an exit |

Controls: record before the limit; skip the day's turn; drop at the cap; never sweep; extend an
old file; serve on a failed write; bring up a grant that says more; pick such a server
automatically; write a destination to the log.

## 19.10 Size, by lane

| Lane | Work | Days |
|---|---|---|
| SDK | the transform and the reading of ports; the record and its text form; the port out of `exec`; the configuration's three values; the offer and the grant | about 3 |
| Agent and server, as hosts | the files, their permissions, the daily sweep and the bound; both hosts on one adapter; the proof's renderer | about 2.5 |
| Agent, as a client | agreement per server with its days; never automatic; ending a tunnel whose statement changed; what the view carries | about 1.5 |
| UI | the rows, the confirmation, the status line, the changed notice, the admin's card; tests and geometry | about 1.5 |
| Proof | the end-to-end run and the review of what is read and written | about 0.5 |
| | | **about 9** |

The client's half leans on one piece of [16](16-phasing.md): the check of a listed server before
it is used, which is what notices that an offer changed.

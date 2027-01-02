# 19. Connection records

Decision 10, as the owner ruled it on 2026-12-25, in two parts.

**First:** connection records are in this release, off unless turned on. Members are shown the
setting before they use a server, as the terms already say. The records are held by the exit's
operator only, for a time the operator states, never by Avarok.

**Then, in the owner's words:** "Like usual, the server operator sets the default rule for the
workspace, then, each user can override it." And when a record cannot be written: "Stop
serving/stop the connection, both users get a proper error message/notification."

**And on whether an operator may refuse a member's records:** "No, members decide."

**One release.** All of this ships with the rest of the VPN, in the one integration pull
request, 564, and the one release. No part of connection records waits for a later one.

An exit that records nothing for a member keeps what it kept before: a day's byte total per
account ([07](07-exit.md), section 7.7). What people see, the threats, the tests and the size are
in [20](20-connection-records-in-use.md).

## 19.1 What a record holds

One record for each connection a recorded member makes through the exit.

| Field | What it is |
|---|---|
| Start, end | when its first packet crossed and when its last did, in UTC, to the second |
| Account | the member's account id: the one the packet's source address was granted to, which the exit has already checked |
| Protocol | TCP, UDP, ICMP, or the protocol's number |
| Destination | the address and the port. Port 0 where the protocol has none, or where it could not be read |
| Bytes | each way, counted as the limit counts them |

**Never in a record:** a name or a DNS query; anything the member sent or received; the member's
own address, real or granted, and its port; the path the connection took.

**What it cannot tell.** The exit translates addresses in the kernel, and the port a destination
saw is not recorded: the owner's ruling, so the data stays minimal. Where several members were
connected to one destination at one moment, a complaint that names only that destination and
time cannot be tied to one of them.

## 19.2 What counts as a connection

- **The key.** The protocol, the member's address and port, and the destination's address and
  port. Both directions belong to one connection.
- **It starts** with its first packet that the exit lets pass while the member is recorded, and
  **ends** when nothing has crossed for two minutes, when the member's tunnel ends, when the
  member stops being recorded, or when the exit stops. The two minutes are one named value for
  every exit: what a record means does not vary by operator. Protocol flags are not read.
- **A day is complete when it ends.** A connection still open when the UTC day turns is written
  for that day and carried on as a new record, so each day's file can be kept and deleted whole.
- **Only what was carried.** A packet the exit refused, or one over the limit, is in no record.
  A recorded member's records for a day add up to that account's byte total for the day.
- **Bounded.** A member's open connections are tracked up to the exit's own cap on connections
  per client. At the cap the one idle longest is ended early and written: nothing is dropped
  unrecorded. A connection open when the exit is killed is lost from its last write on.
- **What is read.** For a member who is not recorded the exit reads the two addresses of a
  packet and nothing else, as before. For one who is, it also reads the protocol and the ports.

It is counted where the byte totals are, in `exec`, by a pure transform. So every host that runs
an exit keeps the same records, and nothing privileged is added.

## 19.3 Who decides: the operator's default, then the member

| Who | Sets | Where |
|---|---|---|
| The exit's operator | the exit's **default**: on or off. Off unless turned on | the admin's card, for every exit that follows the workspace; or the exit's own configuration (section 19.5) |
| Each member | their **own choice**, for their own connections through every server: *Each server's setting*, *On for me* or *Off for me* | Settings → VPN |

- **The member's choice comes first.** *Off for me*: no record of that member, even where the
  default is on. *On for me*: their connections are recorded even where it is off. An account
  that never chose has *Each server's setting*.
- **Per member, so two members of one exit can differ.** There is no list of members an operator
  records: the default is for everyone who did not choose.
- **The operator always states two more things:** the days a record is kept, from 1 to 365, and
  the most the records may take on disk. A member can turn records on at any exit, and an
  operator cannot refuse them: the owner's ruling. So every exit states both, whatever its
  default, and its operator is told so before it starts
  ([20](20-connection-records-in-use.md), section 20.2).
- **One choice per account, not one per server.** A member who wants records at one server and
  not at another changes it when they change server. A choice per server is a small addition.

## 19.4 How the choice reaches the exit, and what the grant says

- **The offer** says the default and the days. So the workspace's list and each server's row can
  say, before anything connects, what that server would keep of this member.
- **Every `ask` carries the member's choice:** when a tunnel opens, every twenty seconds after,
  and at once when the choice changes ([04](04-data-path.md), section 4.4). Nothing else carries
  it. An exit holds it only in the grant of an open tunnel, and the workspace server is never
  told it.
- **In order.** An `ask` also carries a number that rises each time the choice changes, and the
  grant repeats it. An exit answers an `ask` older than the last it took with the grant it
  holds, so a datagram that arrives late cannot undo a change. The client takes a grant as its
  answer only when the number is its own. The agent keeps the number with the choice, so it
  never goes back for a new tunnel or a new start. The exit drops it with the tunnel, and with
  the connection, for whoever comes on a new one may be another computer of the member's.
- **The grant states the outcome for this tunnel:** byte counts only, or connection records and
  the days. The exit takes the member's choice where one was made, and its default otherwise.
- **The exit records by the grant.** An account's packets are recorded exactly while the grant
  the exit holds for that account says so. One table decides who is served and who is recorded.
- **The client checks the grant.** A tunnel is used only while its grant says no more than the
  member chose and agreed to: counts only for a member who chose *Off for me*, and never more
  days than they agreed to for that server. A grant that says more ends the tunnel, with the
  reason. So what a member was shown is what the connection they use does.

**Agreement.** Before a grant may say records for a member, by the server's default or by the
member's own choice, the member is shown what that server keeps and for how long, once per
server ([20](20-connection-records-in-use.md), section 20.1). The agent holds the days agreed
to, and they follow a server down and never up: fewer days, or none, lower what it holds, and
any rise needs the member again. Choosing *Off for me* clears every agreement. The agent
records each one, as it records every consent; the page never does. The choice is changed by
its own action too, never saved with the other settings: a window holding an older copy cannot
turn records back on. Both are kept by the agent on each computer: on another one a member
starts from *Each server's setting*, and is asked again before anything is recorded.

**An unattended client** has nobody to ask. Its start-up file says its choice and the most days
it agrees to. A grant that says more is not used, and its log says why.

### The member changes it while connected

The tunnel stays up: the device, the addresses and the routes are untouched.

| Change | What happens |
|---|---|
| To *Off for me* | the agent asks again at once. From that moment `read` takes nothing from the device until a grant says counts only, so nothing sent after the change can be recorded. The exit, on that ask, ends the member's open records there and writes them |
| To *On for me* | the confirmation for the server in use comes first, and the choice is saved only if the member agrees. Then the agent asks again, and the exit records from the first packet after that ask |
| To *Each server's setting* | whichever of the two the server's default makes it |

- **Nothing reaches back.** What was recorded stays for its stated time. What was not is never
  added.
- **The status follows the grant,** never the control: it says "recording" until a grant says
  otherwise.
- **No answer** is the silent exit of [12](12-robustness.md), section 12.2: the tunnel ends, and
  with the kill switch on the block holds.

### The operator changes the default while members are connected

Only members who have *Each server's setting* are touched.

- **Turned off:** the exit stops recording them at once and sends each its new grant.
- **Turned on, or kept for longer:** the exit records nobody new by itself. It closes those
  tunnels, with the reason, and each member is shown the server's new statement before a packet
  is recorded under it.

## 19.5 Where the operator sets the default: the page, or the file

An exit is set up by a file in this release: a self-hosted workspace server's own, or an
unattended node's start-up file ([07](07-exit.md), section 7.8). None has a window. So the
page's switch is the workspace's, on the admin's card, and each exit's file says whether it
follows it. The exit section states three things about records, each required, as every key of
that section is.

| Key | Value |
|---|---|
| `records` | `workspace`: follow the workspace's setting. Or `on` or `off`: this exit's own |
| `records_days` | 1 to 365 |
| `records_most_mb` | the most on disk, in megabytes |

- **The workspace's setting** is one switch on the admin's card, for an admin holding
  `ManageNetwork`: the owner's "default rule for the workspace". It is off until an admin turns
  it on. The server keeps it beside its VPN policy, on a hosted workspace too: it is a setting,
  never a record. It is set by a request of its own, never saved with the rest of the policy,
  so an admin's window holding an older copy cannot turn records back on.
- **Who follows it:** every exit of the workspace whose file says `workspace`: the workspace
  server's own, and a member's node, advertised or not. The server tells each node that says
  `server` to it, in the `Hello` body that carries its words on the members who asked, and again when the setting
  changes. Until a node is told, its default is off. Each node says beside its offer whether it
  follows, so the card can show which servers do.
- **The file wins where it speaks.** `on` or `off` fixes that exit's default, whatever the
  workspace's setting is. The card shows it with "Set in its own configuration" and cannot
  change it. This is how an exit that must not follow the workspace is set. The page decides
  only what a file hands it.
- **The days and the size are always the file's.** The card shows each server's days and does
  not change them: a longer time is a new promise to every member, and the disk is the
  machine's. Either changes when the exit is started again, which ends its tunnels anyway.
- **An exit's log says at each start which is in force,** and again when it is told a change.
  The documented example writes `workspace`.
- **An operator who is not an admin sets the file.** Every exit is started from one, on a
  machine with no page, so there is no window to hold a switch of the operator's own.

## 19.6 How long, and how it ends

- **The operator states the days**, from 1 to 365, and the offer carries the number.
- **The exit deletes by itself.** One file a day; a day's file is deleted once it is older than
  the stated days, when the exit starts and each time the day turns. Nothing depends on the
  operator remembering.
- **A shorter time takes effect at the next sweep. A longer one never reaches back:** each file
  carries the days in force when it was begun, and is deleted by the shorter of that and today's.
- **Turned off, recording stops at once,** by the operator for everyone who follows the server,
  or by a member for themselves. What was recorded is kept for the time it was recorded under
  and then deleted; the exit goes on sweeping while a file remains.

## 19.7 Where they are, who reads them, how they leave

- **On the exit's own disk**, in a folder of its own inside the exit's data folder, readable by
  the exit's user and nobody else: `vpn-connection-records` in a server's data directory, and
  `vpn-connection-records/<account>` in an agent's. Not in the workspace's store, not in a log, not in anything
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

## 19.8 When a record cannot be written

A write fails, or the records reach the size the operator allowed.

- **The exit stops what it cannot record.** It ends each tunnel it was recording, with the
  reason, and refuses an ask that would be recorded, until a write succeeds. A member who is not
  recorded is served as before: nothing of theirs was to be written.
- **Nothing is dropped quietly.** Records not yet written wait in memory, bounded by the
  connections that were open, and are written when the file takes writes again. The exit tries
  each minute, and at each ask that would be recorded, at most once a second. If it stops first
  they are lost, and its log says how many.
- **No packet waits for the disk.** The files are written on a thread of their own. A disk that
  has not taken its records for a minute, or leaves more than 65,536 of them waiting, counts as
  one that cannot be written.
- **One member cannot take the others' room.** A member may take as much of the size as is still
  free, so one never takes more than about half, two about two thirds, and there is room for one
  more. Whoever has their share is stopped alone, until enough of their files age out.
- **The size is where recording stops, not a hard limit.** What the ended tunnels had open is
  still written after it: about a hundred bytes a connection, up to `tracked_connections` for
  each member who was recorded.
- **An exit that keeps nothing on a disk records nobody:** it refuses each ask that would be
  recorded, and its log says why. That is an agent started with another store than the file
  system, or a server with no data directory.
- **The member is told.** The tunnel ends with a reason of its own: a state in the page and a
  notification ([20](20-connection-records-in-use.md), section 20.3). Under *Automatic* the
  agent moves to the next server it may use. A chosen server stays stopped until it can write
  again, or until the member turns records off for themselves. With the kill switch on the
  block holds meanwhile.
- **The operator is told,** once for each failure, not once for each connection:

| Exit | Who is told, and how |
|---|---|
| The workspace server | its log; and every admin holding `ManageNetwork`: the card shows it while it lasts, and each admin's agent raises a notification, with no window open |
| A member's node, advertised or not | its log; and the account its start-up file names as the one who runs it, through the workspace server. The node says it in its `Hello` to the server, in the body its offer travels in |
| A node the workspace advertises | every admin holding `ManageNetwork` too, as for the workspace server. One who is also the account the node names is told once |

- **The account a node tells** is named in its start-up file, by username. It is required, with
  no default, and it must be a contact of the node. Until the server says it can be told, the
  node does not start as an exit. A running exit is never stopped by that answer changing
  ([20](20-connection-records-in-use.md), section 20.3).
- **How they hear.** The server says it in its `Hello` to each of them, as it sends members the
  list. So one who connects later still learns of a failure that is standing. What is said is
  the server, since when, why, and how many connections ended. Never whose.
- **Notifications use the agent's notice path:** shown by the menu-bar app where there is one,
  and by the page where there is none. None is raised while the account's own window is in
  front, which shows it already. A muted account still gets these, as it still gets a call:
  they are rare, and each says that something stopped.
- **An exit is a Linux machine with no window and no tray,** so it can raise no notification of
  its own. That is why a node tells the account its file names, and an advertised one the
  workspace's admins too: their agents can.

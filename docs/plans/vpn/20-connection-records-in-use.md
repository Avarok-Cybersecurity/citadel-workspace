# 20. Connection records: what people see, and how it is proved

The rules are in [19](19-connection-records.md). This file is their surface: the member's
controls and words, the operator's and the admin's, the notifications, the threats, the tests,
the size and the order it is built in.

## 20.1 What a member sees

| Where, or when | What |
|---|---|
| Settings → VPN, under *Protection* | a row, **Connection records**: "A server can keep a record of where you connect: the time, the address and port, and how much data passed. Never what you sent. Each server has its own setting, and yours comes first." A select: *Each server's setting* · *On for me* · *Off for me* |
| Choosing a server | every row says what that server would keep of this member: "Keeps only how much data you use each day", or "Keeps a record of where you connect, for {days} days". Where the member's own choice decides it, the row adds "Records are off for you." or "Records are on for you." |
| The first time a server would keep records of them | a confirmation, once per server: "**{server} keeps a record of where you connect.** For each connection it records the time, the address and port you connected to, and how much data passed. It does not record what you sent. The record stays with whoever runs {server}, for {days} days. Citadel does not hold it." *Use {server}* · *Turn records off for me* · *Choose another* |
| Automatic choice | a server that would keep records of the member is never picked until they agreed to it |
| While connected | one line in the status, always shown while the grant says records: "Recording where you connect · kept {days} days" |
| Changing the choice while connected | under the select, until the grant arrives: "Waiting for {server} to confirm." Turning records off, also: "Nothing is sent until it does." |
| The server turns records on, or keeps them longer | the tunnel ends, and before it is used again: "**{server} now keeps a record of where you connect, for {days} days.**" *Keep using it* · *Turn records off for me* · *Choose another*. With the kill switch on the block holds meanwhile |
| The server turns them off, or keeps them for less | nothing is asked; the row and the status line change |
| A record could not be written | the state of section 20.3, and its notification |

*Turn records off for me* sets the member's choice to *Off for me*, for every server, and goes
on with the tunnel. It is the owner's override, offered at the moment it matters.

## 20.2 What the admin and the operator see

**The admin's card** (Settings → Network, VPN servers) gains one switch above its rows: the
workspace's setting ([19](19-connection-records.md), section 19.5).

| Part | Words |
|---|---|
| The switch | **Keep connection records by default** |
| Under it | "Servers that follow this setting record each connection: the time, the member, the address and port, and how much data passed. Each server keeps its records for the time it states, in files on that server. Each member can turn records on or off for themselves." |
| Turning it on, once | "**Keep connection records by default?** Members who use each server's setting are disconnected from the servers that follow this one, and asked before they continue. These records are personal data. Whoever runs each server holds them, and must keep them lawfully." *Keep records* · *Cancel* |
| After turning it off | "Records already kept stay for the time they were kept under." |
| No server follows it | "No server follows this setting yet. A server follows it when its configuration says so." |

Each row of the card, with the workspace's own server first where it is an exit:

| Part | Words |
|---|---|
| What it keeps by default | "By default, keeps only how much data each member uses each day", or "By default, keeps a record of where members connect, for {days} days" |
| Where that is set | "Follows this workspace's setting.", or "Set in its own configuration." |
| While it cannot write | a notice on the row: "**Can't write its connection records** since {time}. It refuses connections that would be recorded. It needs free disk space, or its records turned off." Where the size was reached: "**Its connection records are full** since {time}: they reached the {size} it allows. It refuses connections that would be recorded." |

**The operator** of an exit has its file and its log. The set-up text beside the file's keys
says what is recorded, where the files are, that they hold members' personal data, and that
keeping them lawfully is the operator's.

## 20.3 The stopped state, and the notifications

**In the page.** One state of [10](10-ui-ux.md), section 10.4: "{server} couldn't write its
connection records, so it ended your connection." *Turn records off for me* · *Choose another*
· *Turn VPN off*. The first is there because a member who is not recorded is still served.

| For | Title | Text | A click opens |
|---|---|---|---|
| The member whose tunnel was ended | VPN stopped | "{server} couldn't write its connection records, so it ended your connection." With the kill switch on: "Internet is blocked until you choose another server or turn the VPN off." Under *Automatic*: "Trying {next}." | Settings → VPN |
| An admin of the workspace | {server} can't write its connection records | "It ended {n} connections and refuses new ones that would be recorded." | Settings → Network |

One notification for each failure. The card and the row hold the state while it lasts, and
nothing is raised when it clears. Both use the agent's notice path
([19](19-connection-records.md), section 19.8): the menu-bar app shows them on macOS, and the
page where there is no such app.

## 20.4 Threats

| Threat | Answer | What remains |
|---|---|---|
| **Someone other than the operator reads the records** | owner-only files in the exit's own folder; no request, page, API, log line or diagnostic carries one | whoever controls the exit's machine or its backups reads them; they are not encrypted by us |
| **Records outlive the time stated** | the exit deletes each day's file itself; a longer time never reaches back | an operator can copy files elsewhere. The statement is the operator's own |
| **Records are turned on without members knowing** | the default is in the offer and the outcome in every grant; turned on, the tunnels of members who follow the server end and each is asked; such a server is never chosen automatically; only an admin can flip the workspace's switch, and the server's log says who and when | an operator can record outside our software, as on any exit |
| **A workspace turns records on at an exit whose operator did not want them** | an exit follows the workspace only where its own file says so; `on` or `off` there is final, and its log says which is in force | an operator who wrote `workspace` gave that choice to the workspace's admins |
| **A member's choice is ignored, or changed by someone else** | it travels in every `ask` and the grant answers it; the client uses no grant that says more than the member chose and agreed to; it is changed only by its own action, behind the ownership gate, so no stale window and no other account can | an exit that says counts and records anyway, as on any exit |
| **A member is recorded after turning records off** | `read` takes nothing from the device between the change and the grant that confirms it | packets already on their way when the control was changed |
| **A record names the wrong member** | the account is the one the source address was granted to, already checked; bytes are the limit's own | members at one destination at one moment cannot be told apart by a complaint naming only the destination |
| **Records fill the disk, by accident or by one member connecting fast** | bounded by the connection caps, the rate cap per client and the stated size; at the size, recorded connections stop and the operator is told; the records name the account that filled them | until the operator acts, recorded members are refused. Anyone can turn records off for themselves and go on |
| **A notification says who was connected, or where** | it names the server, the time and a count, never a member or a destination | none found |
| **Records reach Avarok** | no exit runs on anything of ours, and nothing sends a record anywhere | none found |

## 20.5 Tests, each with a negative control

| What | Proved |
|---|---|
| The transform | every carried packet of a recorded member belongs to exactly one record; a day's records add up to the day's byte total; a connection ends after its idle time and at the day's turn; at the cap the idle one is written, not dropped; ports are read through IPv6's extension headers, and a fragment without them is port 0 |
| What is read | for a member who is not recorded, nothing but the two addresses is read |
| The outcome | for each of the three choices and both defaults, the grant says what section 19.3 says; two members of one exit differ; the exit records exactly those whose grant says so |
| The check | a grant that says records for *Off for me*, or more days than agreed, is not used; agreement follows a server down and never up; *Off for me* clears every agreement; a window saving older settings changes neither the choice nor an agreement |
| A change while connected | the tunnel stays up, on the same device and addresses; turned off, `read` takes nothing until the grant confirms, the open records end at the ask and nothing later is written; turned on, recording starts with the first packet after the ask; an older `ask` that arrives late changes nothing; no answer ends the tunnel |
| The operator's change | turned off: followers get a new grant and are no longer recorded; turned on, or longer: followers' tunnels are closed and nothing of theirs is recorded first; a member with a choice of their own is untouched both ways |
| File and page | `on` or `off` in a file is not changed by the workspace's setting; with `workspace` an exit follows the admin's switch, off until it is set, across a restart of either end; only a holder of `ManageNetwork` may set it, and a window saving an older policy does not change it; a node that has not been told is off; the card says of each server whether it follows; a section without the three keys does not start |
| The files | owner-only; one a day; a first line with the version and the days; no file on a day with nothing to record |
| Deletion | with a driven clock: kept for exactly the days; a longer time does not extend an old file; a shorter one shortens; turned off, files still age out |
| A failed write | on a failed write, and at the size: each recorded tunnel ends with the reason and a recorded ask is refused; an unrecorded member is served throughout; the unwritten records are written once the file takes writes; serving resumes by itself |
| Who is told | the member's state and notification; one notification per failure to each admin, none to a member who is not one, and none for a server the workspace does not advertise; a later admin learns of a standing failure; nothing raised while the window is in front; a muted account still told; no member and no destination in any of it |
| The member | never chosen automatically before agreement; the confirmation the first time; the status line follows the grant |
| Nowhere else | no log line, request or diagnostic carries a destination; the hosted server refuses to be an exit |

Controls: record before the limit; skip the day's turn; drop at the cap; never sweep; extend an old
file; ignore the choice in an `ask`; use a grant that says more; raise an agreement without the
member; keep taking from the device while turning off; take a late `ask` as the newest; record a
follower before they agreed; let the workspace's setting change what a file fixed; save the
workspace's setting with the policy; record at a node before it is told; serve a recorded member on
a failed write; stop an unrecorded member too; notify once per connection; pick such a server
automatically; write a destination to the log.

## 20.6 Size, by lane

| Lane | Work | Days |
|---|---|---|
| SDK | the transform and the reading of ports; the record and its text form; the port out of `exec`; the section's three keys. Since the second ruling: the choice in `ask` and the outcome in the grant, recorded per account; a change while connected, with `read`'s wait; a default changed under running tunnels; stopping what cannot be recorded, and trying again | about 5.5 |
| Agent and server, as hosts | the files, their permissions, the daily sweep and the size; both hosts on one adapter; the proof's renderer. Since: the workspace's switch, kept beside the policy and applied to the server's own exit; the same setting told to the nodes that follow it, by a hosted server too; each node saying whether it follows; "cannot write" said by a node to the server and by the server to admins | about 5 |
| Agent, as a client | agreement per server with its days, down and never up; never automatic; the member's choice as an action, in every `ask`; what the view carries; the stop reason; the notices; an unattended client's keys | about 3.25 |
| UI | the rows, the confirmation, the status line, the changed notice; the member's select; the admin's switch and its confirmation; each row's default, where it is set, and the failing notice; the stopped state; tests and geometry | about 3.5 |
| The menu-bar app | the two places a notice can open | about 0.25 |
| Proof | the end-to-end run, with a choice changed mid-tunnel, the workspace's switch flipped and a write made to fail; the review of what is read and written | about 1 |
| | | **about 18.5** |

It was about 9 before the second ruling: 3, 2.5, 1.5, 1.5 and 0.5 in the order above, with no
menu-bar work. The override, the workspace's switch and the notifications are the other 9.5.

**Not in it, because no exit has a window in this release:** an operator's own switch in a
node's settings, and a notification on the exit's own machine. About 1 together, when a node
can be made a server from its page.

The client's half leans on one piece of [16](16-phasing.md): the check of a listed server before
it is used, which is what notices that an offer changed.

## 20.7 The order it is built in

**First, the shapes, in one small commit.** Types with their tests and no behaviour. The lane
that owns the frames makes it, across the pure crate, the workspace's types and the agent's
types. From then on every lane builds against the same shapes, in parallel.

| Where | What |
|---|---|
| The frames | `ask` with the member's choice and its number; `grant` with the outcome and that number; the new reason in `refuse`, and the two in `close`: records could not be written, and the server's setting changed |
| The offer | the default, and the days, always stated |
| The `Hello` bodies | the workspace's setting, to a node; whether it follows, and whether it can write, from a node; the servers that cannot write, to admins |
| The workspace's requests | setting the default, as a request of its own; what the policy's answer says of each server |
| The agent's types | the choice, the agreements and what is due, in the view; the two actions; the stop reason; the notice kind |
| The exit's section | the three keys |

**Then, in parallel:**

- the SDK: the exit's side (recording by the grant, a changed default, a failed write) and the
  client's (the check, and `read`'s wait);
- the hosts: the files and the sweep; the workspace's setting, and telling the nodes; saying
  that an exit cannot write;
- the agent as a client: the choice and the agreements, the `ask`, the view, the notices;
- the UI, against the view and the policy's answer. A control is mounted only once its shape
  and its handler exist ([16](16-phasing.md), section 16.3);
- the menu-bar app.

**Last, the proof,** which needs all of them.

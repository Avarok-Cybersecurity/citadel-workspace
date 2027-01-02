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

**The admin's card** (Settings → Network, VPN servers) has one switch below its rows: the
workspace's setting ([19](19-connection-records.md), section 19.5). The words are the owner's.

| Part | Words |
|---|---|
| The switch | **Keep connection records** |
| Under it | "This is the default for the workspace's VPN servers. A server with its own setting keeps that. Each server states how many days it keeps records." |

It has no days and no size: those are always the server file's. When it is turned on, members who
go by each server's setting are disconnected from the servers that follow it, and hear what is
kept before they continue (section 20.1).

**The lender's card** (Settings → VPN, *Share this computer's connection*) has the same switch for
that person's own computer, with the days and the size. The records stay on that computer.

| Part | Words |
|---|---|
| Off | "Only how much data each person uses each day is kept." |
| On | "For each connection, this computer keeps who made it, the time, the address and port, and how much data passed. Never what was sent." |
| Always | "People can choose for themselves, and their choice comes first." |
| The fields | **Keep for** 30 **days** · **Use at most** 100 **MB**, where nobody chose yet |
| Turning it on | "**Keep records about the people who use your connection?** They are told, and must agree first. The records stay on this computer, and you are responsible for them. Some countries have rules for this." *Keep records* · *Not now* |
| After turning it off | "No new records are kept. Older ones are deleted after {days} days." |

Each row of the card, with the workspace's own server first where it is an exit:

| Part | Words |
|---|---|
| What it keeps by default | "By default, keeps only how much data each member uses each day", or "By default, keeps a record of where members connect, for {days} days" |
| Where that is set | "Follows this workspace's setting.", or "Set in its own configuration." |
| While it cannot write | a notice on the row: "**Can't write its connection records** since {time}. It refuses connections that would be recorded. It needs free disk space, or its records turned off." Where the size was reached: "**Its connection records are full** since {time}: they reached the {size} it allows. It refuses connections that would be recorded." |

### What an operator is told before the exit starts

An operator cannot refuse to keep a member's records: the owner's ruling, "No, members decide."
So whoever sets up an exit is told, in plain words, what they will hold.

> Any member who uses this server can turn connection records on for their own connections,
> whatever its default is. You cannot refuse them. For each of that member's connections the
> server then stores the time, the member's account, the address and port they connected to,
> and how much data passed. It never stores what was sent. It keeps each record for the days
> you set here, in files on this machine, and then deletes it. You hold those records, and
> nobody else does. They are personal data, and keeping them lawfully is yours to do.

| Place | Form |
|---|---|
| The example start-up file | the whole text, as a comment above the three keys |
| The server's configuration docs, where its exit section is described | the whole text |
| The runbook for setting up an exit | the whole text, as a step read before the exit is first started |
| The exit's log, at each start | one line: "Any member can turn connection records on for themselves. Records are kept {days} days in {folder}. Whoever runs this machine holds them." |
| The admin's card, where the workspace's own server is an exit | under the switch: "Any member can turn records on for their own connections, even while this is off. {server} then keeps them for {days} days, and whoever runs {server} holds them." |

The three documents carry the same words, and a check fails when one of them drifts.

## 20.3 The stopped state, and the notifications

**In the page.** One state of [10](10-ui-ux.md), section 10.4: "{server} couldn't write its
connection records, so it ended your connection." *Turn records off for me* · *Choose another*
· *Turn VPN off*. The first is there because a member who is not recorded is still served.

| For | Title | Text | A click opens |
|---|---|---|---|
| The member whose tunnel was ended | VPN stopped | "{server} couldn't write its connection records, so it ended your connection." With the kill switch on: "Internet is blocked until you choose another server or turn the VPN off." Under *Automatic*: "Trying {next}." | Settings → VPN |
| An admin of the workspace | {server} can't write its connection records | "It ended {n} connections and refuses new ones that would be recorded." | Settings → Network |
| The account a node names | {server} can't write its connection records | "You run this server. It ended {n} connections and refuses new ones that would be recorded. It needs free disk space, or more room for its records." | Settings → VPN, which shows while it lasts: "**{server}, a server you run, can't write its connection records** since {time}. It refuses connections that would be recorded." |

One notification for each failure. The card, the row and that notice hold the state while it
lasts, and nothing is raised when it clears. All three notifications use the agent's notice path
([19](19-connection-records.md), section 19.8): the menu-bar app shows them on macOS, and the
page where there is no such app.

### The account a node tells

An exit the workspace does not advertise has no admin to tell, so every member's node names
its operator's account. The owner's ruling: both sides are notified.

| Question | Answer |
|---|---|
| How it is named | `operator.username` in the node's start-up file: a table `[operator]` with the one key `username`. One account: whoever runs the node |
| Is the key required | yes, in every file that has an `[exit]`, with no default. A file with the key and no `[exit]` is refused too, as any key that does nothing is |
| Who may be named | a member of the workspace who is a contact of the node: the two accounts registered with each other, which the workspace server already records. Never the account the node runs as. The node accepts that one request by itself, whether or not the exit serves the account. The registration is the consent: nobody is told about a server they have no tie to |
| How it is checked | the file, before anything starts. Then the node names the account in its `Hello` to the workspace server, whatever its role, and again whenever a contact is added or removed. The server answers, in its own, whether the account can be told, and if not, which of the two is missing |
| Until the answer is yes | the node does not start as an exit. Its role is off, to the workspace server too, so no admin is shown it and no member is offered it. It starts by itself when the answer becomes yes, with no restart |
| The answer becomes no while the exit runs | the exit keeps running: nobody with the kill switch on loses their internet because a contact list was tidied. Its log says at once that nobody can be told. A write that then fails stops recorded connections as it always does; the member is still told, and an advertised node's admins are. The next start applies the whole rule again |
| The account is offline | the server tells it in its `Hello`, so it is told when its agent next connects, if the failure still stands. Nothing is kept for it past that. The node's log has every failure |
| It is also an admin | it is told once |

**What the node says, word for word.** Each says what to do, and names the file and the key.
`{file}` is the path the agent was started with, `{node}` the account it signs in as
(`account.username`), `{operator}` the account named, and `{workspace}` the workspace's name.

| Case | Where | Text |
|---|---|---|
| The key is missing | the start-up error; the agent does not start | "{file}: `operator.username` is missing. A start-up file with an `[exit]` must name the account of whoever runs this server: that account is told when the server can't write its connection records. Add these two lines with your own Citadel username, then start again:" and the two lines, `[operator]` and `username = "your-username"` |
| The account named is the node's own | the start-up error; the agent does not start | "{file}: `operator.username` is {node}, the account this server signs in as (`account.username`). Nobody reads that account's notifications. Put your own Citadel username in `operator.username`, then start again." |
| The account is not a member of the workspace | the log, at each start and whenever the server says so; the exit is off | "This exit is off. `operator.username` in {file} is {operator}, and {workspace} has no member with that name. If the name is wrong, correct it in {file} and start again. If it is right, {operator} joins {workspace} and then sends a connection request to {node}. The exit starts by itself when that is done." |
| The account has not added the server as a contact yet | the same; the exit is off | "This exit is off until {operator} adds this server as a contact. Signed in to {workspace} as {operator}: open the user directory, find {node}, and send it a connection request. This server accepts it by itself, and the exit then starts by itself. Nothing in {file} needs to change." |
| The account can be told | the log, when the exit comes on, and when a running exit's account can be told again | "{operator} is told if this server can't write its connection records. The exit is on." |
| The contact is removed while the exit runs | the log, at once | "{operator} has removed this server as a contact, so nobody can be told if its records can't be written. The exit keeps running. To be told again, send a connection request to {node} from {operator}'s account." |
| The account leaves the workspace while the exit runs | the log, at once | "{operator} is no longer a member of {workspace}, so nobody can be told if its records can't be written. The exit keeps running. Name another account in `operator.username` in {file}, and start again when you can." |

The steps name the directory and the request in the page's own words, and a check holds them
to it. The example start-up file and the runbook say beside the key: "Name your own account
here, then add this server as a contact from that account. The exit doesn't start until you
do. If you remove it later, nobody can be told when its records can't be written." The
workspace server learns that one name, and no other from a list of named people.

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
| **An exit names someone who has nothing to do with it, to reach them with a notification** | the server tells an account only if it is a contact of that node; the words are fixed; one notification for each failure | a member who uses an exit can be named by it, and is then told when it cannot write: true, and about a server they chose |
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
| Who is told | the member's state and notification; one notification per failure to each admin; no admin is told of a server the workspace does not advertise; a member who is neither an admin nor the account the node names is told nothing; a later admin learns of a standing failure; nothing raised while the window is in front; a muted account still told; no member and no destination in any of it |
| The key is missing | a file with an `[exit]` and no `operator.username` does not start; the error is the text of section 20.3 word for word, with the file's path, the key and the two lines to add; a file with the key and no `[exit]` is refused too |
| The node's own account is named | the agent does not start; the error is the text, with the file and both keys |
| The account is not a member | the agent runs and the exit is off, to the server too; the log has the text, with the file, the key and both names; once the account has joined and is a contact, the exit starts with no restart |
| The account is not a contact yet | the exit is off; the log gives the steps with this server's own username; the node accepts that one request, and serves the account only if its audience does; on the server's yes the exit starts by itself, and the log says so |
| The contact is removed later | a running exit keeps running and its tunnels stay up; the log says so at once, with what to do; a write that then fails stops recorded connections and tells the member, and an advertised node's admins, and nobody else; at the next start the exit is off until the account can be told |
| Who is told for a node | the server says yes only for a member who is a contact of that node; the account is told once per failure with no window open, and when it connects later while the failure stands; one that is also an admin is told once; nobody else is told |
| The operator's text | the example start-up file, the configuration docs and the runbook carry it word for word, and a check fails when one drifts; the exit's log says its line at each start; the card shows its line only where the workspace's own server is an exit |
| The member | never chosen automatically before agreement; the confirmation the first time; the status line follows the grant |
| Nowhere else | no log line, request or diagnostic carries a destination; the hosted server refuses to be an exit |

Controls: record before the limit; skip the day's turn; drop at the cap; never sweep; extend an old
file; ignore the choice in an `ask`; use a grant that says more; raise an agreement without the
member; keep taking from the device while turning off; take a late `ask` as the newest; record a
follower before they agreed; let the workspace's setting change what a file fixed; save the
workspace's setting with the policy; record at a node before it is told; serve a recorded member on
a failed write; stop an unrecorded member too; notify once per connection; pick such a server
automatically; tell an account that is not a contact; come on before the server's yes; start
without the key; start with the node's own account named; stop a running exit when its contact is
removed; leave the file or the key out of an error; drop the operator's text from one document;
write a destination to the log.

## 20.6 Size, by lane

| Lane | Work | Days |
|---|---|---|
| SDK | the transform and the reading of ports; the record and its text form; the port out of `exec`; the section's three keys. Since the second ruling: the choice in `ask` and the outcome in the grant, recorded per account; a change while connected, with `read`'s wait; a default changed under running tunnels; stopping what cannot be recorded, and trying again | about 5.5 |
| Agent and server, as hosts | the files, their permissions, the daily sweep and the size; both hosts on one adapter; the proof's renderer. Since: the workspace's switch, kept beside the policy and applied to the server's own exit; the same setting told to the nodes that follow it, by a hosted server too; each node saying whether it follows; "cannot write" said by a node to the server and by the server to admins. Since the owner's answers: the account a node tells, its check and its `Hello` both ways, and an exit that waits for the yes; the operator's text in three documents, the log line, and the check that keeps them equal | about 6 |
| Agent, as a client | agreement per server with its days, down and never up; never automatic; the member's choice as an action, in every `ask`; what the view carries; the stop reason; the notices, with the one for a server the account runs; an unattended client's keys | about 3.5 |
| UI | the rows, the confirmation, the status line, the changed notice; the member's select; the admin's switch and its confirmation; each row's default, where it is set, and the failing notice; the stopped state; the operator's line under the switch, and the notice for a server the account runs; tests and geometry | about 3.75 |
| The menu-bar app | the two places a notice can open | about 0.25 |
| Proof | the end-to-end run, with a choice changed mid-tunnel, the workspace's switch flipped and a write made to fail; the review of what is read and written | about 1 |
| | | **about 20** |

It was about 9 before the second ruling: 3, 2.5, 1.5, 1.5 and 0.5 in the order above, with no
menu-bar work. The override, the workspace's switch and the notifications are 9.5 more. The
account a node tells is about 1.25, and the operator's text about 0.25.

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
| The `Hello` bodies | the workspace's setting, to a node; whether it follows, whether it can write, and the account it tells, from a node; whether that account can be told, to a node; the servers that cannot write, to admins and to that account |
| The workspace's requests | setting the default, as a request of its own; what the policy's answer says of each server |
| The agent's types | the choice, the agreements and what is due, in the view; the two actions; the stop reason; the notice kind |
| The exit's section, and a node's start-up file | the three keys; the account a node tells |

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

All of it lands in the one integration pull request, with the rest of the VPN.

# 10. UI and UX

One switch. Everything else is there for the person who wants it and out of the way of the person
who does not.

## 10.1 Where it lives

- **Settings → VPN**, a new section in the "You" group, after Privacy and before Volunteer. Shown
  to a signed-in account. Adding a section is five edits the compiler enforces
  (`citadel-workspaces/src/lib/settings/sections.ts` and the files that switch over its type), plus
  the settings harness's lists.
- **Settings → Volunteer** gains one row: VPN relay.
- **Settings → Network** (workspace admins holding `ManageNetwork`) gains one card: VPN servers.
- All copy sits in one `copy` module for the feature, in English, as every feature's does.

It uses the page's existing parts and nothing new: one setting a line with a hairline between
(`citadel-workspaces/src/styles/settings-page.css`), the `Switch`, the small select, the health
pill, the recovery notice for errors.

## 10.2 Settings → VPN, top to bottom

| Row | Control | Notes |
|---|---|---|
| **VPN** — "Send this computer's internet traffic through {server}." | the switch | the first row; a state pill beside the title |
| In the same row, while it is so | a sentence | "People you're connected to directly can see your real address." Shown until Citadel's own traffic is sent through the VPN too, and then with its reason while it still holds: ", because the VPN carries only the networks you chose.", " until your workspace's server confirms it keeps it private.", ", because your workspace's server is too old to keep it private." |
| Handled by | a select of servers | "Servers from {workspace}", then "People who share their connection with you". Each shows label and region if stated. Under the select, in full, what each server would keep of this member: "Keeps only how much data you use each day", or "Keeps a record of where you connect, for {days} days" ([20](20-connection-records-in-use.md), section 20.1) |
| The path, live | a card with the graph | section 10.5 |
| *Routing* | | |
| Send through the VPN | All traffic / Only these networks | the second opens a list of networks |
| *Bypass the VPN* | *Local network*, a switch, on; the person's own entries; a field to add one | "Everything goes through the VPN except what is listed here." Shown with "All traffic". The rows, previews, warnings and refusals are in [23](23-bypass-list-in-use.md), section 23.1 |
| Send Citadel's own traffic through the VPN too | switch, off | "People you're connected to see the VPN server's address, not yours. Calls may be slower." and "Your workspace's server still sees your real address, and anyone who already has it keeps it." Where the system cannot do it, disabled with one sentence: "Citadel can't do this on this computer's system, so apps can't connect to other Citadel servers while the VPN is on." The agent says which; the page never infers it from the system ([06](06-client-os.md), section 6.4) |
| *Protection* | | |
| Block internet if the VPN drops | switch, on | the kill switch, in plain words. Under it: "If the VPN drops, Citadel stops or the workspace can't be reached, this computer's internet stays blocked until the VPN is back or you turn it off." No time ends it ([24](24-when-blocking-lifts.md), section 24.1) |
| The same switch, with "Only these networks" | "Block these networks if the VPN drops" | under it: "If the VPN drops, Citadel stops or the workspace can't be reached, traffic for the networks you chose stays blocked until the VPN is back or you turn it off." The switch never says "internet" here, and the switch outside the page says "Traffic is blocked" ([24](24-when-blocking-lifts.md), section 24.4) |
| Connection records | a select: *Each server's setting* / *On for me* / *Off for me* | the member's own choice, which comes before any server's default. Its words, and what happens when it changes while connected, are in [20](20-connection-records-in-use.md), section 20.1 |
| DNS | read-only: "The server's: 9.9.9.9" | no control; shown so it can be checked |
| IPv6 | read-only: "Through the VPN", or "Blocked while connected: this server has none" | the tunnel is dual-stack by default ([18](18-ipv6.md)); the page says which it is and never infers it |
| *Advanced* (a disclosure, closed) | | |
| Path | Automatic / Direct only / Through {relay} | what the relay system can do today |
| Performance | Balanced / Maximum throughput | "Maximum throughput uses more processor and battery." |

The section's summary line: "Send your internet traffic through a server your workspace or someone
you trust provides."

## 10.3 When the switch cannot be used

Disabled, with one sentence under the label and at most one action. Never a dead control.

| Why | What it says | Action |
|---|---|---|
| In-page agent only (every phone) | "VPN needs the Citadel app on a computer." | Get the app |
| The app was built without VPN | "This version of the Citadel app has no VPN." | |
| The helper is not installed or approved | "Citadel needs your permission to manage VPN connections." | Allow… |
| Helper and app out of step | "VPN support needs updating." | Update |
| An earlier tunnel could not be fully undone | One sentence per thing the helper names: "VPN support could not {close its network device / remove a route / put back your DNS settings / clear its own record}. It keeps trying." For its firewall rules: "VPN support could not remove its firewall rules, so the internet is still blocked." For a system tool that would not start: "VPN support could not run a system tool it needs.", with no word about a block. Each is followed by the way out: "If it stays, restart your computer." ([12](12-robustness.md), section 12.3) | Try again |
| Nothing is offered | "{workspace} does not offer a VPN server." An admin also sees: "Add one in Network settings." | Open Network |
| The workspace's server was built without VPN | "{workspace}'s server does not offer VPN yet." No hint to add a server: none could be listed. The server says this of itself; the page never infers it from the kind of workspace | |
| The terms changed | "Accept the updated terms to use VPN." | Review |
| On through another account | "VPN is on through {other workspace}." | Switch to this one |
| Windows, before phase 2 | "VPN is coming to Windows." | |

## 10.4 States

One pill, one sentence, one main action. The wording follows the connection states the app
already uses.

| State | Pill | Sentence | Action |
|---|---|---|---|
| Off | | | |
| Waiting for permission | Waiting | "Approve Citadel in System Settings to continue." | Open System Settings |
| Connecting | Connecting… | "Connecting to {server}." | Cancel |
| On | Connected | "Through {server}. {n} ms." | |
| Path changed | Connected | a quiet line for a few seconds: "Now through {relay}", or "Now direct". No reason is given: the status says which path, not why | |
| Healing | Reconnecting… | "Reconnecting (attempt 3, next try in 8s). Internet is paused." | Turn VPN off |
| Changing server | Reconnecting… | "{server} stopped. Trying {next}." | Turn VPN off |
| Blocked | Blocked | "Internet is blocked until the VPN reconnects." On Linux, and only where the agent reports the command, a second sentence follows: "If Citadel does not respond, search your apps for "Turn off Citadel VPN", or run `citadel-agent --turn-vpn-off` in a terminal." The command is printed as the agent reports it; macOS and Windows show no such sentence | Turn VPN off · Pause for 5 minutes |
| Paused | Paused 4:12 | "VPN and blocking are paused." | Resume now |
| The server left the list | Blocked, or Stopped | "{server} is not available right now." The list names the servers offering now, so this is said whether the server is offline, switched off or no longer advertised: the agent cannot tell which, and the sentence claims none | Choose another |
| Over a limit | Limited | "You have reached {server}'s limit." | Choose another |
| Access removed | Blocked | "{workspace} no longer gives your role VPN access." Reconnecting would not help, so nothing is retried | Turn VPN off |
| The server could not check access | Reconnecting… | "{server} could not check your access right now." | Turn VPN off |
| The workspace's server, or the VPN server, cannot confirm a member yet | Stopped | "{workspace}'s server is too old to confirm you to {server}. Ask your workspace admin to update it.", or "The Citadel Agent on {server} is too old to share its VPN with you. It needs an update." | Choose another server |
| The server could not write its records | Blocked | "{server} couldn't write its connection records, so it ended your connection." Nothing is retried: the server refuses until it can write again. Under *Automatic* the next server is tried ([19](19-connection-records.md), section 19.8) | Turn records off for me · Choose another · Turn VPN off |
| The workspace cannot be reached, kill switch off, an unattended machine | Stopped | "{workspace} can't be reached, so the VPN is off until it is back. Your traffic goes out without it." | Try again |
| Citadel did not respond, kill switch off | Stopped | "The Citadel Agent did not respond for a while, so the VPN was turned off. Your traffic leaves without the VPN." With "Only these networks" the last sentence is "Traffic for the networks you chose leaves without the VPN." The helper put everything back ([24](24-when-blocking-lifts.md), section 24.6) | Try again · Turn VPN off |
| The rules are gone and nobody lifted them | Stopped | "The VPN stopped on this computer, and Citadel could not find out why. Your traffic goes out without it." ([24](24-when-blocking-lifts.md), section 24.1) | Try again |
| Network needs sign-in | Waiting | "This network needs you to sign in first." | Pause for 5 minutes |
| No datagram path | Blocked, or Stopped | "This network blocks the kind of connection the VPN needs." | Try again |
| Only a path that cannot carry VPN is left | Reconnecting… | "Only a relay reaches {server} right now, and {workspace} does not send VPN through relays." Said at once, from the client's own check; nothing is sent first. It is a wait, not a refusal: VPN resumes by itself when a path that carries it stands | Choose another · Turn VPN off |
| The route's relay cannot carry VPN | Reconnecting… | "The relay that reaches {server} right now cannot carry VPN." Said of a third party's relay and of a volunteer who does not relay VPN alike. The connection is making its route again on one that can, and VPN resumes when that stands ([08](08-relay-and-paths.md), section 8.3) | Turn VPN off |
| The pinned relay cannot carry VPN | Reconnecting… | "{relay} does not carry VPN, and Path is set to go through it." Nothing is moved off a path the person pinned; VPN resumes if {relay} starts carrying it | Switch to Automatic · Turn VPN off |
| Address overlap | (before connecting) | "{server}'s addresses overlap with your local network. Some local devices may be unreachable." | Continue · Cancel |
| The first start failed | Stopped | the reason, then "The VPN is off. You are not protected." Nothing is blocked: no rules were in force yet | Try again |
| The VPN is over, and the helper did not say whether it still blocks | Stopped, or Limited | the reason, then "Internet may still be blocked. Turn the VPN off to end that." The page never says then where the traffic goes | Turn VPN off · the state's own action |

**A tunnel that stopped is blocked, not off.** With the kill switch on, once a tunnel's rules
were in force, no state above in which the tunnel is not carrying shows *Off* or *Stopped*
while the block is on. One that is tried again by itself shows *Reconnecting…*. One that
needs the person shows *Blocked*, and the switch outside the page says "Traffic is blocked.
Turn off to end that" (section 10.11), true of all traffic and of chosen networks alike. Each
sentence on the page says
that internet is blocked, or with "Only these networks" "Traffic for the networks you chose", and *Turn VPN off* and *Pause for 5 minutes* stand beside the state's
own action. *Stopped* is shown where nothing is blocked and the setting is still on: when a
tunnel stops with the kill switch off, when its rules are gone and nobody lifted them, and when
the first start failed. *Off* is only for a VPN the person turned off. An end nobody asked for
raises a native notice, kept until it can be given ([24](24-when-blocking-lifts.md), section 24.6).

**Approved by the lead on 26 December 2026:** the Linux sentence of *Blocked*, and the row
*Citadel did not respond* with both forms of its last sentence.

**Every action has a request behind it, or it is not shown.**

| Action | Carried by |
|---|---|
| The switch, Turn VPN off, Cancel, Try again, Switch to Automatic | saving the settings, which applies them at once. Try again is the person's click, never a loop in the page |
| Pause for 5 minutes, Resume now, Continue (past an overlap), Allow…, Open System Settings, Update | one "act" request with a small set of actions. The page cannot open system settings or install anything; the agent does, and on macOS it asks the menu-bar app |
| Agreeing to a workspace's servers, to a person or to a server's records, withdrawing that, dismissing "new server", and changing the choice about connection records | the same request. The agent records it; the page reads the result in the view |
| Turning *Local network* on or off; adding, changing and removing a bypass entry | the same request, one action each. The list is not in the settings a window saves whole, so an older window cannot bring back an entry that was removed |
| Checking a bypass entry as it is typed | a read-only request. The agent answers the preview or the refusal; the page never decides whether a text is valid |
| Choose another | nothing: it moves focus to the server select |

Times follow the convention the reconnect row already uses: a retry is a delay from when the notice
was sent, turned into a clock time when it arrives. A pause is an end time.

State changes are announced once through a polite live region. An error is a recovery notice with
its plan, never a bare red toast.

## 10.5 The live path

The topology graph that exists, filtered to the VPN connection and laid out left to right:

`You` → `{relay}` (only if there is one, with its VOLUNTEER ribbon) → `{server}` → `Internet`

- Each used link carries its label pill: "Direct · 23 ms", "84 ms".
- Under the graph, one line: "↑ 1.2 Mbit/s  ↓ 18.4 Mbit/s", in tabular figures.
- Line colour follows quality: good, fair, poor, as the graph's lines do now. A failed link is
  drawn failed while the next path connects.
- **Motion.** Flowing dashes and dots only at the Full motion tier. Lite and Off, and the OS's
  reduced-motion setting, show the same graph still. Nothing is conveyed by movement alone.
- **Without sight.** The card has a text equivalent that is always in the page: "You, then Mira's
  laptop as relay, then Frankfurt, then the internet. 84 milliseconds to the relay. Sending 1.2,
  receiving 18.4 megabits per second."
- While off, the card shows the path that would be used, drawn as candidate lines, or one
  sentence if nothing is offered.
- The graph library is loaded with the card, not with the page.

## 10.6 First-run permission, per OS

| OS | What the person sees after flipping the switch the first time |
|---|---|
| macOS | our row turns into a step: "Allow Citadel to manage VPN connections", with *Open System Settings*. The system shows its own "background item added" notice; in Login Items they turn Citadel Agent on and confirm with Touch ID or their password. The row notices and continues by itself |
| Linux, `.deb` | the desktop's own password dialog, once: "Authentication is required to let Citadel manage VPN connections". An administrator answers it; the person who installed the package is not asked. Beside Allow…, which stays: "An administrator of this computer didn't allow it. Nothing was changed.", "The password prompt was closed. Nothing was changed.", or, with no program to ask for a password, "This computer could not show a prompt for an administrator's password. Nothing was changed." |
| Linux, AppImage | no dialog: "On Linux, VPN needs the installed Citadel package (.deb).", with *Get the app* ([06](06-client-os.md), section 6.9) |
| Windows | nothing: the installer already placed the service. If the installed version predates it: "Update the Citadel app to use VPN" |

We never show a prompt that the system will not follow with its own, and never tell someone to
accept a dialog that will not appear.

## 10.7 Consent

Four small dialogs, each shown once per subject. The agent records the answer on the device; the
page learns from the view whether one is due, and does not find out by trying. Text in
[03](03-roles-and-capabilities.md), section 3.7.

1. First use of a workspace's servers.
2. First use of a person as server.
3. Lending this computer's line (section 10.12).
4. First use of a server that would keep connection records of this member, and again if it
   starts to or keeps them for longer. While connected through one, the status says so on a
   line of its own ([20](20-connection-records-in-use.md), section 20.1).

A server the workspace adds later is announced once, "Your workspace added a VPN server", before
it can ever be picked.

The platform terms move to version 5 in the same release, so members accept once; the terms gate
that exists does the rest. The what's-new modal gains one slide, with the switch inside it for
workspaces that offer a server.

## 10.8 Settings → Volunteer: VPN relay

In the General tab, directly under Volunteer Mode, the same row shape:

- **VPN relay**, switch, off. "Also forward VPN traffic for members of this workspace. It is
  heavier than chat and calls. You cannot read it, and it does not leave from your connection."
- Disabled while Volunteer Mode is off, with "Turn on Volunteer Mode first."
- The Network tab shows a second pair of limits, "VPN traffic: in all" and "for any one person",
  each defaulting to **Unlimited**, chosen as a value, never a blank field.
- The status block counts VPN tunnels with the others.

## 10.9 Settings → Network: VPN servers (admins)

One card in the existing card style.

- One switch below the rows: **Keep connection records**, the workspace's setting,
  which every server that follows it takes ([20](20-connection-records-in-use.md), section 20.2).
  Under it, where the workspace's own server is an exit, the line that says what its operator
  then holds.
- A row per node in the workspace whose own `Hello` says `server`, and one for the workspace's
  own server where it is an exit: label, who runs it, region, what it keeps by default ("By
  default, keeps only how much data each member uses each day", or "By default, keeps a record
  of where members connect, for {days} days"), whether that follows the workspace's setting or
  is set in its own configuration, online or not. A server that cannot write its records says
  so on its row.
- Per node: **Advertise to members**, a switch. Off for a node the admin has not chosen. The
  workspace's own server has none: it is offered whenever its configuration makes it an exit.
  With the records switch, this is the whole admin policy.
- Order: move up, move down. It is the last tie-break when choosing.
- "Shown to": roles with *Use VPN*, with a link to roles.
- The relay switch, off by default, worded by the kind of server
  ([08](08-relay-and-paths.md), section 8.3):
  - self-hosted: "Allow VPN through this workspace's relays when nothing else connects", with
    the line "Uses the TURN servers you added." A workspace with none has a switch that would
    open nothing, so it is not shown; in its place: "Add a TURN server of your own to send VPN
    through a relay.";
  - hosted: "Allow VPN through Citadel's relays when nothing else connects", with the line
    "Counts against your plan's relay allowance. Cloudflare's relay never carries VPN."
- On a hosted workspace the card opens with: "This workspace's own server cannot carry VPN
  traffic. Add a server you run", and a link to the set-up guide.
- Empty state: one sentence and that link.
- Where the server's build has no VPN (an older server, or one built without the feature), the
  card is one sentence and nothing else: "VPN is not available on this workspace's server yet."
  No rows and no invitation to add a server, because a server run for it could never be listed.
  The server's answer says this of its own build; the page does not infer it.

## 10.10 Desktop and phone

| | Desktop | Phone (below 768 px) |
|---|---|---|
| Frame | the settings grid: 232 px list, content up to 640 px | the list, or the section with its "Settings" back pill |
| Switch row | label and sentence left, pill and switch right | the switch stays on the title line; the sentence wraps under |
| Server select | 240 px, right | full width, under its label |
| Path card | 640 by about 220 px, nodes in a row | full width, about 200 px; three nodes in a row, four stack two by two; labels never clipped |
| Networks list | inline rows with remove buttons | the same, each row 44 px |
| Tap targets | 24 px floor | 44 px for every control but the switch track itself |
| Advanced | a disclosure | the same |

Checked by the gates that exist: the mobile layout check at 320, 360 and 375 px, the settings
harness (every control 44 by 44 at phone width, every section through axe), and the 250-line cap.

## 10.11 The tray

**VPN**, a switch to the right of Volunteer in the macOS panel, with how the VPN stands below it.
One click turns the VPN on with what the account has, and asks nothing else.

- **One setting.** `NoticeVpn` and `NoticeSetVpn` are answered on the notice plane, by the launch
  token, and go through the same handler as the page's own switch (agent `kernel/vpn/tray`). The
  agent picks and words everything; a panel only shows it.
- **Whose VPN.** The account that holds the tunnel; else one whose switch is on; else the one that
  had it on last; else the first. With more than one signed in, the account's name is shown.
- **Which server.** The one used last, then the workspace's own, then a person's computer the account
  has agreed to on the page. No click agrees to anything for the first time.
- **When a click is not enough**, it says why, with one button: nobody signed in, nobody offers a
  server, none agreed to yet, or no permission for VPN support on this computer.
- **Off** also ends a block, whoever is signed in.
- The macOS panel shows it only in a build that contains the VPN's helper.
- **Linux** has no panel. The `.deb` adds "Turn on Citadel VPN" to the applications menu beside "Turn
  off Citadel VPN". It asks the running agent for the same, by a token the launcher made for this
  person alone, and notifications say "Connecting" and then how it went.

Turning the VPN on from a page also raises a native notice, "VPN on through {server}", so a switch
flipped by a page nobody is looking at is never silent. So does a tunnel its server ended
because a record could not be written ([20](20-connection-records-in-use.md), section 20.3),
and one turned off because the workspace could not be reached
([21](21-without-the-workspace-server.md), section 21.5). The account a member's server names
as its operator is told of a failed record the same way, and Settings → VPN shows a notice
while it lasts.

## 10.12 Sharing this computer's connection

Below the VPN's own rows, "Share this computer's connection": a switch, off by default, and how it
stands in one sentence, with the names of who uses it now.

- **Who may use it.** People the account is connected with, each by name and username, since a name
  is not unique and a username is; spaces, each by its path from the top, for the people its member
  list shows; or everybody the workspace lets use VPN. What was chosen stays listed, so it can be
  taken off after the person or the space is gone.
- **Asked first.** Turning it on, each person added while it is on, and "everybody" each ask with the
  names ([03](03-roles-and-capabilities.md), section 3.7). Taking somebody off does not ask, and
  taking the last one off turns it off.
- **How much.** All together and each person, in Mbit/s.
- **How they reach it.** Each name says "directly" or "through a relay", from the path the agent
  reports for that person, and nothing while it has not. Before anybody has come through, the card
  says only that some may need a relay or not reach it at all.
- **Where a computer cannot**, the reason stands in place of the choices. One that ended by itself
  says why and offers "Try again".
- Every window of the account shows the same: the agent sends each change
  (`VpnOfferNotification`), and nothing is shown as saved before the agent has said so.
- **What the page reads:** `cannot_lend` holds the reason before anybody tries, and turning it on
  anyway is refused with the same one. The state is `Off`, `On`, or `Ended` with the reason, which
  stays until the person acts ([07](07-exit.md), section 7.14).
- **The person who uses it** sees one of three ends: it is not for them, it is no longer offered, or
  the server changed. Their consent sends back the identity and the records the page showed; where
  the offer has changed meanwhile: "What this person offers has changed. Check it, then agree again."

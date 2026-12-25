# 23. The bypass list in use

[22](22-bypass-list.md) says what the list is and what wins over it. This file is how a person
meets it, what an unattended node writes, what an exit never forwards, and what it costs.
Threats are in [11](11-security.md) and tests in [13](13-testing.md), section 13.10.

## 23.1 The page

In Settings → VPN, under "Send through the VPN", where "Reach devices on my local network" was.

| Row | Control | Notes |
|---|---|---|
| *Bypass the VPN* | a group heading | under it: "Everything goes through the VPN except what is listed here." |
| Local network | switch, on | "Printers, casting, file shares and other devices on private addresses." *What this covers* opens its preview |
| Each entry the person added | the text as written, its preview, **Edit**, **Remove** | a public entry carries the warning; an entry not in effect says why |
| Add an address or network | a field and **Add** | the agent checks the text as it is typed. The preview or the reason shows under the field, and **Add** is enabled only for an entry the agent accepts |

| What is shown | Words |
|---|---|
| An entry's preview | its first and last address, how many addresses where that is under a million, and *private* or *public*: "192.168.0.0 to 192.168.255.255 · 65,536 addresses · private" |
| The preview of *Local network* | "Private addresses: 10.*, 172.16.* to 172.31.*, 192.168.* and their IPv6 counterparts. Device discovery: Bonjour, casting, printers." Then: "These addresses are reached directly on any network you join. One that isn't on that network goes to its router." And: "Names only your router knows, like nas.lan, aren't looked up while the VPN is on. Names ending in .local are." |
| On a network that gives its devices public addresses | one more line there: "This network also gives its devices public addresses. Those go through the VPN." |
| A public entry | "Traffic to these addresses leaves outside the VPN and shows your real address." |
| An entry that rule 1 or 2 of [22](22-bypass-list.md), section 22.5, overrides | "Not in effect with {server}: it uses these addresses for the VPN itself." or "Not in effect with {server}: you send {network} through it." |
| With "Only these networks" | in place of the group: "Only the networks above go through the VPN. Everything else already goes directly." The entries are kept |
| Outside the section | the sentence of the *On* state counts the person's own entries in effect: "Through {server}. {n} ms. {k} of your entries bypass it." An entry nobody remembers adding is visible where the state is read |

**Every change is its own request.**

| Action | Carried by |
|---|---|
| Turning *Local network* on or off; adding, changing and removing an entry | the act request, one action each. The agent parses, checks the limits, saves and applies, and every window gets the new list. Nothing here is in the settings a window saves whole, so an older window cannot bring back an entry that was removed |
| Checking text as it is typed | a read-only request: the text in, the entry with its preview or the refusal out. It changes nothing, and the page never decides by itself whether a text is valid |

## 23.2 What the agent says when it refuses an entry

One sentence each, naming the limit where there is one.

| The text | The agent says |
|---|---|
| Is none of the four forms: a regular expression, a name, a port, a list | "That isn't an address or a network. Write an address (192.168.1.20), a network (10.20.0.0/16), a range (192.168.1.10-192.168.1.50), or a wildcard at the end (192.168.*, fd00:*)." |
| Has a wildcard that is not at the end, or not a whole part | "A wildcard goes at the end and stands for whole parts: 192.168.* works; 192.*.1.5 and 192.16* don't." |
| Is a network that does not start where its length says | "{text} isn't the start of a /{length} network. Write {network} for the network, or {address} for the one address." |
| Is a range that runs backwards or mixes IPv4 with IPv6 | "A range runs from a lower address to a higher one of the same kind, like 192.168.1.10-192.168.1.50." |
| Is wider than a /8 in IPv4 or a /16 in IPv6 | "{text} is too wide. An entry can be as wide as 10.* in IPv4 or fd00:* in IPv6. A list that covers the internet is the VPN turned off." |
| Is loopback or the unspecified address | "{text} never leaves this computer, so there is nothing to bypass." |
| Would be the 33rd entry | "The list holds 32 entries. Remove one to add another." |
| Would take the list past 64 networks | "{text} needs {count} separate networks, and the list has room for {left} of its 64. Write a network such as 192.168.1.0/24 in place of a range." |
| Is already covered by another of the person's entries | "{other} already covers {text}." |

A check holds these sentences to the forms and limits the parser really has: a form or a limit
changed in one place fails it.

## 23.3 An unattended node

Nobody is there to ask, so the start-up file says it all. Neither key has a default.

| Key in `[client]` | Value | Rule |
|---|---|---|
| `bypass` | a list. `"lan"` is *Local network*; anything else is an entry in the forms of [22](22-bypass-list.md), section 22.3. `[]` sends everything through the VPN | required. Where `send_through` names networks, in place of `["all"]`, it must be `[]`: nothing else goes through the VPN, and a key that does nothing is refused |
| `on_overlap` | `"continue"` or `"stop"` | required. It answers the overlap question: a network the machine is on overlaps what the tunnel must carry, which is rule 1 or 2 of section 22.5. Bypass entries never raise it, because the tunnel's networks win over them |

`local_network` is gone. A file that still has it is refused, as a file with any unknown key is.

| Case | The start-up error |
|---|---|
| `bypass` is missing | "`client.bypass` is missing: write `["lan"]` to reach the local network directly, `[]` to send everything through the VPN, or add addresses and networks to the list." |
| `bypass` has entries where `send_through` names networks | "`client.bypass` does nothing while `client.send_through` names networks: only those go through the VPN. Write `bypass = []`." |
| An entry is refused | "`client.bypass`:" and the sentence of section 23.2 |
| `on_overlap` is missing | "`client.on_overlap` is missing: write "continue" or "stop"." The code says this itself: the parser's own message names only the field |

**What `on_overlap` does.**

| Value | At start | A tunnel already up |
|---|---|---|
| `"continue"` | the tunnel starts. One log line names the overlapping ranges and says that local devices in them become unreachable | an overlap that appears later is logged the same way, once for each new one |
| `"stop"` | one error naming the ranges, and the agent ends with exit status 1, as a refused sign-in does. It never waits at the question | the tunnel ends. With the kill switch on the overlap is blocked for ten minutes at most ([24](24-when-blocking-lifts.md), section 24.5). A node that also relays goes on relaying; any other ends with status 1, after those ten minutes when the kill switch is on. The tunnel stays off until the agent is started again |

Limits that remain, and are said in the runbook: another VPN that uses a `ppp` interface is not
recognised as one; and on macOS a route a hostile network announces for one single address
cannot be overridden, so that address stays blocked instead of going through the VPN.

## 23.4 What no exit forwards

The other half of the ruling on `169.254.169.254`. An operator who opens private destinations
never means their cloud's credentials, so this list is not theirs to open.

| Always refused | What it is |
|---|---|
| `169.254.0.0/16` and `fe80::/10`, whole | link-local, which a router never forwards. It holds `169.254.169.254`, the metadata address of AWS, Google Cloud, Azure, Oracle Cloud, Akamai and OpenStack, and `fe80::a9fe:a9fe`, OpenStack's and Akamai's over IPv6 |
| `fd00:ec2::254` | AWS's metadata address over IPv6 |
| `fd20:ce::254` | Google Cloud's, on an IPv6-only machine |
| `fd00:c1::a9fe:a9fe` | Oracle Cloud's, on an IPv6-only interface |
| `fd00:a9fe:a9fe::1` | Akamai's |
| `100.100.100.200` | Alibaba Cloud's |
| `168.63.129.16` | Azure's platform address: its guest agent, address assignment and name service. It is in public space, so no rule about private destinations reaches it |

- **Forwarded traffic only.** The rule is on what clients send through the exit. The exit
  machine's own use of these addresses is untouched, and a test proves it: an Azure machine
  needs `168.63.129.16` for its own address assignment and its guest agent.
- **One exception, kept narrow:** a resolver the operator named. DNS to it is allowed on port 53
  and nothing else, even where it is one of these addresses, as a cloud's own resolver often is.
- **Whatever the operator opened.** `block_private_destinations` decides the private ranges. It
  does not decide this list.
- **Enforced twice.** `admit` refuses the packet by its address before it reaches the device;
  a named resolver's address passes. The rendered rule file drops it in the kernel's forward
  path, and there the resolver passes on port 53 only.
- **Tested at each:** `admit` with private destinations open, for every address here and the
  address either side of it; the render test, where the firewall's own checker parses every
  fixture policy and the drop comes before every accept but the resolver's; and the namespace
  run of [13](13-testing.md), section 13.10.
- **One constant** in the pure crate, with its source beside each address. A provider that is
  not on it is covered only where its address is link-local, and the exit's runbook says so.

Each address was read in its provider's own documentation on 2026-12-25:

- AWS: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html
- Google Cloud: https://docs.cloud.google.com/compute/docs/metadata/querying-metadata
- Azure: https://learn.microsoft.com/en-us/azure/virtual-network/what-is-ip-address-168-63-129-16
- Oracle Cloud: https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/gettingmetadata.htm
- Akamai: https://techdocs.akamai.com/cloud-computing/docs/metadata-service-api
- Alibaba Cloud: https://www.alibabacloud.com/help/en/ecs/user-guide/view-instance-metadata
- OpenStack: https://docs.openstack.org/nova/latest/user/metadata.html

## 23.5 Sizes

| Lane | Work | Days |
|---|---|---|
| Pure crate | the list's type, parser and matcher with their property tests; *Local network* held to the standard library; `plan` and `Plan::check` take the list; the never-forwarded constant in `admit` and `ruleset` | 2.5 |
| Helper | the firewall's set and its order; routes from the list and the live table, with gateway, zone, journal and hold; a change in place; root tests on both systems. Part of it was under way as the earlier design | 3 |
| Agent | the list kept for each account; the act actions and the read-only check; the view; the two start-up keys and their texts | 1.5 |
| Page | the group, the check as it is typed, previews, warnings and marks | 2 |
| Proof | the rows of [13](13-testing.md), section 13.10, with their controls | 1.5 |
| | | **about 10.5** |

**Order.** The pure type and its tests first, with the agent's request shapes written down the
same day, so the helper and the page build against them. The page mounts no control whose
request does not exist yet. The exit's constant can land by itself at any time.

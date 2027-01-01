# Citadel agent

This is the local agent (the "internal service") that Citadel Workspace talks
to. It owns your protocol connections: the browser never speaks the Citadel
protocol directly, it speaks to this process over a WebSocket on your own
machine.

Nothing here phones home on its own. The agent connects where you tell it to.

## Running it

On a Mac, use `Citadel-Agent.dmg` rather than this archive: open it, drag
Citadel Agent into Applications, and open it. It runs in the menu bar with the
flags below already set, and starts when you log in. On Windows,
`Citadel-Agent-x64.msi` does the same; on Debian or Ubuntu,
`citadel-agent-linux-x64.deb`; on any other Linux, `Citadel-Agent-x86_64.AppImage`
(run it with `--install-autostart` to have it start when you log in). This
archive is for terminal use and scripts.

```bash
./citadel-agent --bind 127.0.0.1:12345 --backend filesystem --data-dir ~/.citadel-agent --allowed-origins https://work.avarok.net --tenant-host-suffix .work.avarok.net --stun-servers stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302 --identity-unlock-idle-secs 900 --direct-path probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000 --webtransport off
```

Then reload Citadel Workspace in your browser.

Every flag matters:

- **`--bind` has no default.** Run the agent with no arguments and it exits with
  a usage error rather than starting. `127.0.0.1:12345` is what the web app
  expects; bind to `127.0.0.1` rather than `0.0.0.0` unless you intend other
  machines on your network to reach it.
- **`--allowed-origins` names the web app that may drive this agent.** A
  WebSocket is exempt from the browser's same-origin policy, so without this
  list ANY page you visit could open a connection to your agent and act as you.
  Put the origin you load Citadel Workspace from -- `https://work.avarok.net`
  above; `http://localhost:5291` if you run the UI locally -- and nothing else.
  The agent refuses to start without it. `INTERNAL_SERVICE_ALLOWED_ORIGINS` in
  the environment does the same and takes precedence.
- **The agent checks which user of this computer a connection comes from**, and refuses
  one it finds to be another user's. In a container the page's proxy is another user, so
  there, and only there, set
  `INTERNAL_SERVICE_CONNECTION_OWNER=any-user` (or `--connection-owner any-user`).
  `--connection-owner same-user-strict` is a stricter form for macOS. Firefox and Safari then
  reach the agent at `wss://local.avarok.net:12345` only, which needs that name to resolve
  and a site that publishes the address.
- **`--tenant-host-suffix` names where hosted workspaces live**: `.work.avarok.net`,
  so that `acme.work.avarok.net` is reached as a hosted workspace (over `wss://` on
  443) rather than as a server with a port of its own. It is the host of
  `--allowed-origins` with a dot in front. The agent refuses to start without it;
  `INTERNAL_SERVICE_TENANT_HOST_SUFFIX` does the same and takes precedence.
- **`--stun-servers` names exactly three STUN servers** the agent asks for its
  public address, which it needs to connect directly to other members. The agent
  refuses to start without them; `INTERNAL_SERVICE_STUN_SERVERS` does the same
  and takes precedence.
- **`--identity-unlock-idle-secs` is how long your portable identity stays
  unlocked** after its last use, in whole seconds; longer means fewer unlock
  prompts and a longer window for anyone at your machine. The agent refuses to
  start without it; `INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS` does the same
  and takes precedence.
- **`--direct-path` is when a direct connection to another member is trusted,**
  and when the agent gives it up for the relay (re-sending anything it lost).
  Pass the value above, the one every installer ships. The agent refuses to
  start without it; `INTERNAL_SERVICE_DIRECT_PATH` does the same and takes
  precedence.
- **`--webtransport` is whether the agent measures a faster path to your
  workspace** through the relay the workspace server offers. Pass `off`, the
  value every installer ships until that path is live; `measure` only measures
  it and shows it in the network view, never moving your connection; `upgrade`
  also moves your live connection onto it once it measures good, with nothing
  interrupted, and back to the WebSocket if it degrades. A workspace server
  older than 0.12.16 is never moved. The agent
  refuses to start without it; `INTERNAL_SERVICE_WEBTRANSPORT` does the same and
  takes precedence.
- **Apps reach your private network only if you say so,** on the agent page
  under Apps, for your own account. Until then every app request to a private,
  loopback or link-local address is refused; public hosts are unaffected.
- **Self-update stops until the command carries every required flag.** An update
  restarts the agent with the command you started it with; a version that needs a
  flag that command lacks refuses to start, and the previous agent is put back
  (docs/UPGRADING.md).
- **`--backend filesystem --data-dir <folder>` persists your account.** There
  is no default backend and no default folder: run without them and the agent
  exits naming both. The in-memory backend (`--backend in-memory`) is for tests:
  your account and message history would be gone the next time the agent
  restarts. Give the folder as an absolute path, such as `~/.citadel-agent` (the
  one the installers use), so it is the same account wherever you start the
  agent from.

## If the VPN blocks the internet

This applies only to an agent with VPN support. With the VPN's kill switch on and
the tunnel down, this computer reaches nothing else until the VPN is back or you turn
it off; with only some networks sent through the VPN, only those are blocked. No time ends it, and it is there again after a restart of the computer. To end
it without Citadel and without a password:

- On Debian or Ubuntu, search your apps for "Turn off Citadel VPN", or run
  `citadel-agent --turn-vpn-off` in a terminal, with the account that turned the
  VPN on.
- With any other account, an administrator runs
  `sudo /usr/libexec/citadel-agent/citadel-vpn-helper stop --journal-dir /var/lib/citadel-vpn-helper`.

Both say "The VPN is off. Your traffic leaves without the VPN." It then stays off,
also after a restart, until you turn it on in Citadel; `citadel-agent --turn-vpn-off`
says so if that could not be saved. An agent that starts its VPN
from a file (`--vpn-startup`) needs `citadel-agent --turn-vpn-on` first, and then a
restart of the agent.

Such a file's `[client]` must say `include_citadel`: `true` sends Citadel's own traffic
through the VPN too, apart from what the VPN itself runs over; `false` leaves it outside,
and the people the account is connected to directly see this computer's address. `true`
has an effect on Linux only, and only with `send_through = ["all"]`.

It must also say what the server may keep of this computer's connections. `records` is
`"server_setting"`, `"on"` or `"off"`, and `records_days_agreed` the most days a record may
be kept: 0 agrees to none, and is the only value with `"off"`. A server that would keep more
is not used, and the log says so.

With `on_agent_gone = "hold"` in that file the kill switch is on, and on a machine
nobody watches blocking can last until somebody comes: if the VPN does not return, only
one of the commands above ends it. The agent's log says so at every start. Choose
`"restore"` where the machine must stay reachable without its VPN: its traffic then
leaves outside the VPN whenever the tunnel is down. A file that still has
`hold_limit_secs` is refused, since blocking has no time limit.

If your workspace's server presents another key than the one the account knows, no
tunnel is made. An agent that starts its VPN from a file makes it again only when the
known key is back and you have restarted the agent; its log says both. Everyone else
turns the VPN on again in Citadel, after checking with whoever runs the workspace.

## That directory is your account

Not a cache. Your account's identity and key material live there, on your
machine — a Citadel account is not a row on a server that a password can
retrieve.

The consequences are worth knowing before you rely on it:

- **Signing in works only from the machine you registered on**, with the same
  data directory. From anywhere else the agent answers "Client does not exist",
  because it has never heard of the account — the server is not even consulted.
- **Registering again is not a way back in.** It creates a SEPARATE account with
  a new identity. Anyone who had already connected to you still points at the
  old one, so you would be a stranger to your own contacts.
- **Keep the directory if you move machines**, and back it up as you would an
  SSH key or a password manager's vault. It is the same kind of secret.

If you delete `~/.citadel-agent`, or point `--data-dir` somewhere new, you are
creating a new account.

## Windows

The installed agent opens no terminal window. It shows an icon in the notification area, next
to the clock, with the same menu as the Mac's menu bar, and writes what a terminal would have
shown to `%LOCALAPPDATA%\Citadel Agent\agent.log` (the menu's "Show Log"). Started from a
terminal, as below, it prints in that terminal instead.

```powershell
.\citadel-agent.exe --bind 127.0.0.1:12345 --backend filesystem --data-dir "$env:USERPROFILE\.citadel-agent" --allowed-origins https://work.avarok.net --tenant-host-suffix .work.avarok.net --stun-servers stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302 --identity-unlock-idle-secs 900 --direct-path probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000 --webtransport off
```

## Checking it is up

The web app tells you — the "unable to reach the connection service" notice
clears once the agent is listening. From a terminal:

```bash
nc -z 127.0.0.1 12345 && echo "agent is listening"
```

If `nc` is not installed:

```bash
curl -sS --max-time 2 http://127.0.0.1:12345 >/dev/null 2>&1; \
  [ $? -ne 7 ] && echo "agent is listening"
```

(The agent speaks WebSocket, not HTTP, so curl will not get a useful reply — but
exit code 7 is specifically "failed to connect", which is the question being
asked.)

## Verifying your download

Each release ships a `.sha256` beside every archive. Run this in the directory
holding both files:

```bash
# macOS
shasum -a 256 -c Citadel-Agent.dmg.sha256
shasum -a 256 -c citadel-agent-<platform>.tar.gz.sha256

# Linux (shasum is Perl-based and not always installed)
sha256sum -c citadel-agent-<platform>.tar.gz.sha256
```

Both print `OK`. Anything else means the download is not the file that was
published, and you should not run it.

/**
 * The VPN proof's systemd units (docs/plans/vpn/14 §14.3; README.md "VPN proof"): the agent's on
 * both hosts, and on the client the proof's own copy of the privileged helper. Pure.
 */
import { readFileSync } from "node:fs";
import { VPN_PROOF } from "./limits.mjs";

export const ETC = "/etc/citadel-vpn-proof";
export const PASSWORD_CREDENTIAL = `/run/credentials/${VPN_PROOF.unit}.service/password`;

const stagingProfile = () => readFileSync(new URL("../profiles/staging.toml", import.meta.url), "utf8");

/** Staging's apex as the agent's tenant host suffix (".<apex>"), from deploy/profiles/staging.toml. */
export function stagingTenantSuffix() {
  const apex = stagingProfile().match(/^apex = "([a-z0-9.-]+)"$/m)?.[1];
  if (!apex) throw new Error("deploy/profiles/staging.toml names no apex");
  return `.${apex}`;
}

/** Staging's three STUN servers, from deploy/profiles/staging.toml. */
export function stagingStun() {
  const profile = stagingProfile();
  const block = profile.slice(profile.indexOf("[ports.stun]"));
  const servers = block.match(/params = \{ servers = \[([^\]]*)\] \}/)?.[1].match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1));
  if (servers?.length !== 3) throw new Error("deploy/profiles/staging.toml names no three STUN servers");
  return servers;
}

const HARDENING = `NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ProtectClock=yes
ProtectControlGroups=yes
ProtectHostname=yes
ProtectKernelLogs=yes
ProtectKernelModules=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native`;

const ceilings = (memory) => `CPUQuota=${VPN_PROOF.cpuQuota}
MemoryMax=${memory}
MemorySwapMax=0
TasksMax=${VPN_PROOF.tasksMax}`;

/**
 * The agent's unit: its own user, CPU, memory and task ceilings, its own state directory. The exit
 * alone administers the network (its device, its table, its per-device forwarding switches); the
 * client has no capability at all: its helper opens the device and hands it over.
 */
function agentCommand() {
  const a = VPN_PROOF.agent;
  return [
    VPN_PROOF.binary,
    "--bind", a.bind, "--no-tls", "--backend", "filesystem", "--data-dir", a.stateDir,
    "--allowed-origins", a.allowedOrigins, "--stun-servers", stagingStun().join(","), "--direct-path", a.directPath,
    "--tenant-host-suffix", stagingTenantSuffix(), "--identity-unlock-idle-secs", String(a.identityUnlockIdleSecs),
    "--webtransport", a.webtransport, "--vpn-startup", `${ETC}/vpn-proof.toml`,
  ].join(" ");
}

// What the agent and its deregister share: its user, password, store and home.
const agentIdentity = () => `User=${VPN_PROOF.user}
Group=${VPN_PROOF.user}
LoadCredential=password:${ETC}/password
StateDirectory=${VPN_PROOF.agent.stateDir.replace("/var/lib/", "")}
StateDirectoryMode=0700
Environment=HOME=${VPN_PROOF.agent.stateDir}`;

export function unit(entry) {
  const exit = entry.role === "exit";
  return `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}: the VPN proof's ${entry.role}, a guest beside the relay.
[Unit]
Description=Citadel VPN proof (${entry.role})
Wants=network-online.target
After=network-online.target nftables.service${exit ? "" : ` ${VPN_PROOF.helper.unit}.service\nRequires=${VPN_PROOF.helper.unit}.service`}
# Unattended, so it never stays down: a client started before its exit has an account keeps trying.
StartLimitIntervalSec=0

[Service]
ExecStart=${agentCommand()}
${agentIdentity()}
Restart=always
RestartSec=${VPN_PROOF.restartSeconds}
${ceilings(VPN_PROOF.memoryMax)}
LimitNOFILE=65536

AmbientCapabilities=${exit ? "CAP_NET_ADMIN" : ""}
CapabilityBoundingSet=${exit ? "CAP_NET_ADMIN" : ""}
${exit ? "DeviceAllow=/dev/net/tun rw\nProtectKernelTunables=no" : "PrivateDevices=yes\nProtectKernelTunables=yes"}
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
${HARDENING}
`;
}

/**
 * Teardown's one run of the agent: its own command line with --vpn-deregister, which signs in
 * without registering, deregisters the account and exits 0 only once the server confirms. Started
 * with the agent stopped (both bind its port), before the removal deletes its store.
 */
export function deregisterUnit(entry) {
  return `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}: the VPN proof's teardown deregisters its staging account.
[Unit]
Description=Citadel VPN proof: deregister the staging account
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=${agentCommand()} --vpn-deregister
${agentIdentity()}
TimeoutStartSec=${VPN_PROOF.deregisterSeconds}
${ceilings(VPN_PROOF.memoryMax)}
AmbientCapabilities=
CapabilityBoundingSet=
PrivateDevices=yes
ProtectKernelTunables=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
${HARDENING}
`;
}

/**
 * The client's helper, after packaging/linux/citadel-vpn-helper.service but the proof's own: its
 * own socket, journal and callers file, never enabled, under the proof's ceilings. It applies the
 * client's plan (routes to the targets only) and puts the host back when the agent stops.
 */
export function helperUnit(entry) {
  const h = VPN_PROOF.helper;
  return `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}: the VPN proof client's helper, a guest beside the relay.
[Unit]
Description=Citadel VPN proof helper (applies the proof client's plan and puts the host back)

[Service]
Type=simple
ExecStart=${h.binary} serve --socket ${h.socket} --journal-dir ${h.journalDir} --callers ${h.callers} --recovery-retry-secs ${h.recoveryRetrySeconds}
RuntimeDirectory=${h.socket.split("/")[2]}
RuntimeDirectoryMode=0755
StateDirectory=${h.journalDir.replace("/var/lib/", "")}
StateDirectoryMode=0700
Restart=on-failure
RestartSec=1
${ceilings("128M")}
# CAP_NET_ADMIN for the device and routes; CAP_SYS_PTRACE only to read a caller's /proc/<pid>/exe.
CapabilityBoundingSet=CAP_NET_ADMIN CAP_SYS_PTRACE
DeviceAllow=/dev/net/tun rw
RestrictAddressFamilies=AF_UNIX AF_NETLINK AF_INET AF_INET6
${HARDENING}
`;
}

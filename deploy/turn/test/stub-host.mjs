/**
 * A relay's commands, for running install-vpn-proof.sh's and setup.sh's dry runs here. Each stub
 * answers the read-only questions those scripts ask and FAILS, logging MUTATION, on anything that
 * would change a host: the point of the tests that use it is that a dry run asks and never acts.
 * Mocked because these are the host's own I/O (nft, ip, systemctl, ss, getent, ssh, gh) and a real
 * one needs root on a Linux relay; everything the scripts decide runs for real.
 */
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STUBS = {
  // present: the proof is installed (its table, a tagged rule, its unit, user and device).
  nft: `case "$*" in
  "list table inet turn") exit 0 ;;
  "list table inet "*) [ "$STUB_PRESENT" = yes ] && exit 0; exit 1 ;;
  "-a list chain inet turn input") [ "$STUB_PRESENT" = yes ] && echo '    udp dport 7600 accept comment "citadel-vpn-proof" # handle 41'; echo '    udp dport 3478 accept # handle 3'; exit 0 ;;
  "-a list chain inet turn "*) exit 0 ;;
  "--check --file "*) exit 0 ;;
esac
mutation`,
  ip: `case "$*" in
  "-o -4 route show default") echo "default via 192.0.2.1 dev ens3 proto static" ;;
  "-o -6 route show default") echo "default via 2001:db8:5:300::1 dev ens3 proto static metric 1024" ;;
  "link show dev "*) [ "$STUB_PRESENT" = yes ] && exit 0; exit 1 ;;
  *) mutation ;;
esac`,
  // STUB_SSH_PEER: an address with an SSH session to this host.
  ss: `case "$*" in *"sport = :22"*) [ -n "\${STUB_SSH_PEER:-}" ] && echo "0 0 192.0.2.12:22 \${STUB_SSH_PEER}:51515" ;; esac
exit 0`,
  resolvectl: "exit 0",
  id: `if [ "$1" = -u ] && [ $# = 2 ]; then echo 999; else exec /usr/bin/id "$@"; fi`,
  getent: `[ "$STUB_PRESENT" = yes ] && exit 0; exit 2`,
  systemctl: `case "$1" in
  cat) [ "$STUB_PRESENT" = yes ] && exit 0; exit 1 ;;
  list-timers) [ "\${STUB_TIMER:-no}" = yes ] && echo "- - - - $4 -"; exit 0 ;;
  is-active) [ "$STUB_SERVICES" = up ] && exit 0; exit 1 ;;
  is-active) exit 1 ;;
  daemon-reload) exit 0 ;;
  *) mutation ;;
esac`,
  // setup.sh's release download: anything past the guard ends here.
  gh: "mutation",
  // setup.sh's login: answers only the proof-installed question.
  ssh: `last="\${!#}"
case "$last" in
  *citadel-vpn-proof*) [ "$STUB_PRESENT" = yes ] && exit 0; exit 1 ;;
  *) mutation ;;
esac`,
};

/** `{ bin, log, env(present), mutations() }`: a PATH directory of stubs and what they were asked. */
export function stubHost() {
  const bin = mkdtempSync(join(tmpdir(), "vpn-proof-stub-"));
  const log = join(bin, "log");
  writeFileSync(log, "");
  for (const [name, body] of Object.entries(STUBS)) {
    const file = join(bin, name);
    writeFileSync(file, `#!/usr/bin/env bash\necho "${name} $*" >> "$STUB_LOG"\nmutation() { echo "MUTATION ${name} $*" >> "$STUB_LOG"; exit 99; }\n${body}\n`);
    chmodSync(file, 0o755);
  }
  return {
    bin,
    log,
    env: (present, extra = {}) => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: log, STUB_PRESENT: present ? "yes" : "no", ...extra }),
    mutations: () => readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("MUTATION")),
    asked: () => readFileSync(log, "utf8"),
  };
}

# shellcheck shell=bash
# Sourced by smoke-agent.sh when the agent fails to start or to listen: what held or reserved its
# port. The agent listens on TCP and UDP with one port number, and on Windows a bind refused with
# 10013 usually means a reserved range (Hyper-V, WSL, Docker) or an exclusive holder; without these
# lines the next occurrence is a guess.
port_diagnostics() {
  local port="$1"
  echo "== diagnostics for port $port ==" >&2
  if command -v netsh.exe >/dev/null 2>&1; then
    netsh.exe interface ipv4 show excludedportrange protocol=tcp >&2 || true
    netsh.exe interface ipv4 show excludedportrange protocol=udp >&2 || true
    netsh.exe interface ipv4 show dynamicportrange protocol=tcp >&2 || true
    netsh.exe interface ipv4 show dynamicportrange protocol=udp >&2 || true
    echo "-- sockets on :$port --" >&2
    netstat.exe -ano | grep -E "[:.]${port}[[:space:]]" >&2 || echo "  (none)" >&2
  elif command -v lsof >/dev/null 2>&1; then
    lsof -nP -i ":$port" >&2 || echo "  (no sockets on :$port)" >&2
  elif command -v ss >/dev/null 2>&1; then
    ss -lntup "sport = :$port" >&2 || true
  fi
}

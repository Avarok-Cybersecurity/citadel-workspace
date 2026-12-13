#!/usr/bin/env bash
# =============================================================================
# Provision one tenant of the Citadel Workspace stack.
# =============================================================================
#
# deploy.sh UPDATES a stack that exists and refuses to run without a populated
# .env. This is the step before it: create the tenant directory, generate its
# master password, allocate ports, write the ingress config -- so that
# onboarding is a command rather than a runbook.
#
# WHY A TENANT IS A WHOLE SERVER INSTANCE
#
# `WORKSPACE_ROOT_ID` is the constant "workspace-root", used in 92 places in
# citadel-workspace-server-kernel. One server process owns exactly one root
# workspace, and WORKSPACE_MASTER_PASSWORD is the operator credential that
# claims it -- "first user with master password becomes admin". Two tenants
# sharing a server would therefore share a root workspace and its admin, which
# is not multi-tenancy. So the unit of provisioning is a server instance:
# its own compose project, data volumes, ports and password.
#
# FUTURE INTENT, recorded because the constant does not say it: several
# workspaces per server means a tenant-scoped root id rather than a constant,
# threaded through those 92 call sites and the backend key space. Nothing here
# forecloses it; a tenant would stop being one-to-one with a server process.
#
# WHAT THIS DELIBERATELY DOES NOT HOST
#
# `--topology full` runs the agent alongside the server. The agent is the P2P
# ratchet ENDPOINT, not a relay: peer_channel_created.rs takes already-decrypted
# messages off the stream and forwards plaintext to the browser, so running it
# for OTHER people puts their P2P plaintext on this host. The workspace server
# has no such property -- only C2S traffic, under a distinct bundle. Hence
# `server-only` by default; `full` is for a host whose agent serves its operator.
#
# Usage:
#   ./scripts/provision-tenant.sh --tenant acme [options]
#
#   --tenant NAME   Required. [a-z0-9-]; becomes the compose project name.
#   --ingress MODE  nginx | tunnel | none        (default: none)
#   --topology MODE server-only | full           (default: server-only)
#   --domain FQDN   Required unless --ingress none.
#   --loopback-origin URL  Required with --topology full: the origin of each
#                   visitor's OWN agent (LOOPBACK_AGENT_ORIGIN), exactly
#                   https://127.0.0.1:<port>; the released agent answers on
#                   https://127.0.0.1:12345. See docs/INSTALL.md.
#   --base-port N   First port of this tenant's block (default: auto).
#   --root DIR      Where tenants live (default: /srv/citadel-tenants).
#   --dry-run       Print what would be written; touch nothing.
#   --force         Overwrite an existing tenant directory.
# =============================================================================
set -euo pipefail

TENANT="" ; INGRESS="none" ; TOPOLOGY="server-only" ; DOMAIN="" ; LOOPBACK_ORIGIN=""
BASE_PORT="" ; ROOT="/srv/citadel-tenants" ; DRY_RUN=false ; FORCE=false

die() { echo "ERROR: $*" >&2; exit 1; }
usage() { sed -n '/^# Usage:/,/^# ===/p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --tenant)    TENANT="${2:?--tenant needs a value}"; shift 2 ;;
    --ingress)   INGRESS="${2:?--ingress needs a value}"; shift 2 ;;
    --topology)  TOPOLOGY="${2:?--topology needs a value}"; shift 2 ;;
    --domain)    DOMAIN="${2:?--domain needs a value}"; shift 2 ;;
    --loopback-origin) LOOPBACK_ORIGIN="${2:?--loopback-origin needs a value}"; shift 2 ;;
    --base-port) BASE_PORT="${2:?--base-port needs a value}"; shift 2 ;;
    --root)      ROOT="${2:?--root needs a value}"; shift 2 ;;
    --dry-run)   DRY_RUN=true; shift ;;
    --force)     FORCE=true; shift ;;
    --help|-h)   usage; exit 0 ;;
    *)           usage >&2; die "unknown argument: $1" ;;
  esac
done

[ -n "$TENANT" ] || { usage >&2; die "--tenant is required"; }
# The name becomes a compose project, a directory and a volume prefix. Anything
# outside this set would either be rejected downstream or, worse, traverse.
[[ "$TENANT" =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || die "--tenant must match [a-z0-9][a-z0-9-]{0,30}"
case "$INGRESS" in nginx|tunnel|none) ;; *) die "--ingress must be nginx, tunnel or none" ;; esac
case "$TOPOLOGY" in server-only|full) ;; *) die "--topology must be server-only or full" ;; esac
# The domain is substituted into an nginx server_name, a certificate path, a filename and the
# agent's Origin allowlist. Every other operator input here is validated and says why; this one
# was not, so `https://work.example` produced INTERNAL_SERVICE_ALLOWED_ORIGINS=https://https://...
# (which the agent refuses at start), a trailing slash never matched any browser Origin, and a
# `;` or `..` reached a root-owned nginx config or wrote outside the tenant directory.
if [ -n "$DOMAIN" ] && ! grep -Eq '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$' <<<"$DOMAIN"; then
  die "--domain '$DOMAIN' must be a lowercase DNS name (no scheme, port, slash or path)"
fi
if [ "$INGRESS" != "none" ] && [ -z "$DOMAIN" ]; then
  die "--domain is required when --ingress is $INGRESS"
fi
# Ingress serves the UI. Without the UI there is nothing for it to point at, and
# pointing it at the agent instead is the exact mistake the compose file's
# capitalised warning exists to prevent.
if [ "$INGRESS" != "none" ] && [ "$TOPOLOGY" = "server-only" ]; then
  die "--ingress $INGRESS needs --topology full: a server-only tenant serves no UI to route to"
fi

# A full tenant serves the UI, and a served UI has no agent of its own: each
# visitor's page dials the agent on the visitor's machine at this origin, and its
# CSP allows nothing else. deploy.sh refuses a UI deployment without it, so a
# full tenant provisioned without it could never be deployed. Required, not
# defaulted: it names a certificate the operator must actually be able to serve.
if [ "$TOPOLOGY" = "full" ] && [ -z "$LOOPBACK_ORIGIN" ]; then
  die "--topology full needs --loopback-origin (the visitors' own agent; the released agent answers on https://127.0.0.1:12345)"
fi
if [ "$TOPOLOGY" != "full" ] && [ -n "$LOOPBACK_ORIGIN" ]; then
  die "--loopback-origin applies only to --topology full: a server-only tenant serves no UI"
fi
# The shape deploy-ui.sh and the image's own validator require: lowercase host,
# explicit port, no path. Checked here so a tenant is never provisioned with an
# origin the UI would then refuse.
. "$(dirname "${BASH_SOURCE[0]}")/lib/loopback-origin.sh"
if [ -n "$LOOPBACK_ORIGIN" ] && ! problem=$(loopback_origin_problem "$LOOPBACK_ORIGIN" 'Pass --loopback-origin {origin}'); then die "--loopback-origin $problem"; fi

# --- port allocation ---------------------------------------------------------
# A tenant owns a block of 10: +0 server, +1 agent, +2 UI -- spaced so a fourth
# service later cannot collide with the next tenant. Checked against what is
# actually listening, not a registry file that drifts from reality.
# A port check that cannot see is worse than none: it calls every port free and
# hands out one in use. `ss` is Linux-only, so pick a tool that exists and
# REFUSE if none does. Caught by a control: --base-port 443 was accepted on a
# host with no `ss`.
if command -v ss >/dev/null 2>&1; then
  # Captured, not piped: `grep -q` exits on its first match, and under `pipefail`
  # that SIGPIPEs `ss` and makes the pipeline non-zero -- reporting a BUSY port as
  # free, which provisions a tenant onto a port already in use.
  port_busy() { local listening; listening="$(ss -tlnH 2>/dev/null | awk '{print $4}')"; grep -qE "[:.]$1\$" <<<"$listening"; }
elif command -v lsof >/dev/null 2>&1; then
  port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
elif command -v netstat >/dev/null 2>&1; then
  port_busy() { grep -Eq "^tcp.*[:.]$1[[:space:]].*LISTEN" <<<"$(netstat -an 2>/dev/null)"; }
else
  port_busy() { die "no ss, lsof or netstat: cannot tell whether port $1 is free"; }
fi

if [ -z "$BASE_PORT" ]; then
  for candidate in $(seq 12400 10 12990); do
    if ! port_busy "$candidate" && ! port_busy $((candidate+1)) && ! port_busy $((candidate+2)); then
      BASE_PORT="$candidate"; break
    fi
  done
  [ -n "$BASE_PORT" ] || die "no free 3-port block between 12400 and 12990"
fi
SERVER_PORT="$BASE_PORT"; AGENT_PORT=$((BASE_PORT+1)); UI_PORT=$((BASE_PORT+2))

for p in "$SERVER_PORT" "$AGENT_PORT" "$UI_PORT"; do
  port_busy "$p" && die "port $p is already in use; pass --base-port to choose another block"
done

TENANT_DIR="$ROOT/$TENANT"
if [ -e "$TENANT_DIR" ] && [ "$FORCE" != true ]; then
  die "$TENANT_DIR already exists. Re-provisioning destroys its .env (and with it the
  master password that its stored root-workspace password must match). Pass --force
  only if you intend that, and expect the kernel to ROTATE -- anyone holding the old
  password loses access."
fi

# --- the values --------------------------------------------------------------
# openssl, not $RANDOM: the latter is seeded from pid+time and is not a CSPRNG.
MASTER_PASSWORD="$(openssl rand -hex 32)"

if [ "$TOPOLOGY" = "full" ]; then
  # Both spellings: a proxy may present either, and the binary refuses to start
  # on an empty value rather than accepting every page on the internet.
  ORIGINS="https://$DOMAIN"
  [ "$INGRESS" = "none" ] && ORIGINS="http://localhost:$UI_PORT,http://127.0.0.1:$UI_PORT"
else
  ORIGINS=""
fi

# The agent's STUN servers, from the one file every packaged agent starts with
# (apps/macos-agent/Info.plist, read and shape-checked by scripts/lib/agent-settings.py).
# Required, not defaulted: the agent refuses to start without exactly three, and deploy.sh
# refuses an agent deployment whose .env lacks them -- so a tenant written without them
# could be provisioned and never deployed.
STUN_SERVERS="$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get CitadelAgentStunServers)" \
  || die "could not read the agent's STUN servers from apps/macos-agent/Info.plist"
# How long the portable identity stays unlocked, from the same file on the same reasoning.
UNLOCK_IDLE_SECS="$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get CitadelAgentIdentityUnlockIdleSecs)" \
  || die "could not read the agent's identity unlock idle from apps/macos-agent/Info.plist"
# The agent's direct-path policy, from the same file on the same reasoning.
DIRECT_PATH="$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get CitadelAgentDirectPath)" \
  || die "could not read the agent's direct-path policy from apps/macos-agent/Info.plist"

# The WORKSPACE SERVER binds publicly so each user's own agent can dial in. That
# is the supported topology and the protocol is E2E encrypted between client and
# server.
BIND_ADDR="0.0.0.0:$SERVER_PORT"

# The AGENT IS LOOPBACK ONLY, always, in every topology. It is the P2P ratchet
# ENDPOINT -- peer_channel_created.rs forwards already-decrypted plaintext to the
# browser -- and its WebSocket is an unauthenticated control plane that an Origin
# check cannot defend (no CORS preflight; a non-browser client forges the header).
# So this is written as a constant, never derived from an argument, and asserted
# below so a future edit that parameterises it fails here instead of in production.
AGENT_BIND_HOST="127.0.0.1"
[ "$AGENT_BIND_HOST" = "127.0.0.1" ] || die "the agent must bind loopback only; refusing to provision"

render_env() {
  cat <<EOF
# Generated by scripts/provision-tenant.sh for tenant "$TENANT".
# Regenerating this file rotates the root workspace password. See --force.
WORKSPACE_MASTER_PASSWORD=$1
WORKSPACE_BIND_ADDR=$BIND_ADDR
INTERNAL_SERVICE_PORT=$AGENT_PORT
INTERNAL_SERVICE_BIND_HOST=$AGENT_BIND_HOST
INTERNAL_SERVICE_ALLOWED_ORIGINS=$ORIGINS
INTERNAL_SERVICE_STUN_SERVERS=$STUN_SERVERS
INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS=$UNLOCK_IDLE_SECS
INTERNAL_SERVICE_DIRECT_PATH=$DIRECT_PATH
IMAGE_TAG=${IMAGE_TAG:-latest}
EOF
  # The UI's published port must be the one the vhost proxies to: without it
  # compose publishes its own default and every request through the vhost is a 502.
  if [ "$TOPOLOGY" = "full" ]; then
    echo "UI_PORT=$UI_PORT"
    echo "LOOPBACK_AGENT_ORIGIN=$LOOPBACK_ORIGIN"
  fi
  # Redacted on a dry run for the same reason the master password is: a dry run is what an
  # operator pastes where others can see it, and TUNNEL_TOKEN is a live credential.
  if [ "$INGRESS" = "tunnel" ]; then
    if [ "$1" = "__REDACTED__" ]; then echo "TUNNEL_TOKEN=__REDACTED__"; else echo "TUNNEL_TOKEN=${TUNNEL_TOKEN:-__SET_ME__}"; fi
  fi
  return 0
}


# --- emit --------------------------------------------------------------------
echo "tenant      : $TENANT"
echo "topology    : $TOPOLOGY"
echo "ingress     : $INGRESS${DOMAIN:+ ($DOMAIN)}"
echo "ports       : server=$SERVER_PORT agent=$AGENT_PORT ui=$UI_PORT"
echo "directory   : $TENANT_DIR"

if [ "$DRY_RUN" = true ]; then
  echo "--- .env (password redacted) ---"
  render_env "__REDACTED__"
  [ "$INGRESS" = "nginx" ] && { echo "--- $DOMAIN.conf ---"; bash scripts/render-nginx-vhost.sh "$DOMAIN" "$UI_PORT" "$TENANT"; }
  echo "--- dry run: nothing written ---"
  exit 0
fi

mkdir -p "$TENANT_DIR"
# 0600 before content: never exists world-readable, even momentarily.
umask 077
render_env "$MASTER_PASSWORD" > "$TENANT_DIR/.env"
chmod 600 "$TENANT_DIR/.env"
# A server-only tenant gets a compose file declaring only `server`: that is how
# deploy.sh expresses a slimmed deployment (it intersects the deployable set
# with what the file declares), and it is why this topology needs no
# INTERNAL_SERVICE_ALLOWED_ORIGINS -- the agent is not deployed here at all,
# which is the point. Users run their own, on their own machine, on loopback.
# Generated from the canonical file, never maintained as a second one.
if [ "$TOPOLOGY" = "server-only" ]; then
  python3 scripts/trim-compose.py docker-compose.production.yml server \
    > "$TENANT_DIR/docker-compose.production.yml" || die "could not trim the compose file"
else
  cp docker-compose.production.yml "$TENANT_DIR/"
fi
# `rm -rf` first, and NO error suppression. `cp -r src dst` copies INTO dst when dst exists,
# so a --force re-provision put the fresh scripts at scripts/scripts/ and left the PREVIOUS
# revision's select-deploy-services.sh and verify-image-revisions.sh exactly where the
# freshly-copied deploy.sh calls them -- a fix to the revision gate never reaching the tenant,
# silently, because of the `|| true`.
rm -rf "$TENANT_DIR/scripts"
cp -r scripts "$TENANT_DIR/scripts"
# Prove the generated file says what the topology claims, before anyone deploys
# it: a trim that silently kept the agent would put a hosted agent on a public
# host, the one thing this topology exists to prevent.
if [ "$TOPOLOGY" = "server-only" ]; then
  d=$(cd "$TENANT_DIR" && docker compose -f docker-compose.production.yml config --services 2>/dev/null | sort | tr '\n' ' ')
  [ "${d% }" = "server" ] || die "server-only tenant declares '${d% }'; expected exactly 'server'"
  echo "verified   : compose declares exactly [server]"
fi
cp deploy.sh "$TENANT_DIR/deploy.sh"

if [ "$INGRESS" = "nginx" ]; then
  bash scripts/render-nginx-vhost.sh "$DOMAIN" "$UI_PORT" "$TENANT" > "$TENANT_DIR/$DOMAIN.conf"
  echo "wrote $TENANT_DIR/$DOMAIN.conf"
  echo "NEXT: obtain a cert for $DOMAIN, install the vhost, then 'nginx -t && systemctl reload nginx'."
  echo "      The existing mx.avarok.net cert does NOT cover new names; expanding it touches"
  echo "      every other name on it, so a separate cert is the lower-risk choice."
fi
if [ "$INGRESS" = "tunnel" ] && [ -z "${TUNNEL_TOKEN:-}" ]; then
  echo "NEXT: set TUNNEL_TOKEN in $TENANT_DIR/.env (currently __SET_ME__)."
  echo "      Route the tunnel to the UI on 127.0.0.1:$UI_PORT ONLY -- never to the agent."
fi

echo "provisioned. Deploy with:  cd $TENANT_DIR && ./deploy.sh --no-pull$([ "$INGRESS" = tunnel ] && echo ' --tunnel')"

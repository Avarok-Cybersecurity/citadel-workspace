#!/usr/bin/env bash
# The page as its website serves it, on host T of ../netns/hosts.sh, and the member's browser on
# their computer. Sourced by journey.sh after machine.sh.
#
# The website is the shipped image's own nginx configuration (docker/ui/nginx.conf.template) with
# production's values, over the built page, behind TLS. The names a browser asks for are this
# network's; the installed agent keeps the certificate it ships with.
page_setting() { python3 "$REPO/scripts/lib/agent-settings.py" "$REPO/apps/macos-agent/Info.plist" get "$1"; }
PAGE_ORIGIN="$(page_setting CitadelWorkspaceOrigin)"
PAGE_NAME="${PAGE_ORIGIN#https://}"
AGENT_NAME=local.avarok.net
AGENT_PORT="$(page_setting CitadelAgentBind)"
AGENT_PORT="${AGENT_PORT##*:}"
# shellcheck disable=SC2034 # read by journey.sh
PAGE_NAMES=(--name "$PAGE_NAME=$(v4 T),$(v6 T)" --name "$AGENT_NAME=127.0.0.1")

# `serve_page <the built page>`
serve_page() {
  local dir="$WORK/page" image="$REPO/docker/ui"
  mkdir -p "$dir/tmp"
  cp -r "$1" "$dir/html"
  chmod -R a+rX "$dir"
  (
    export AGENT_UPSTREAM=127.0.0.1:12345 WS_PROXY_ENABLED=0 LISTEN_ADDR=127.0.0.1 DEFAULT_WORKSPACE_SERVER="" \
      LOOPBACK_AGENT_ORIGIN="https://127.0.0.1:$AGENT_PORT" LOOPBACK_BRIDGE_ORIGIN="wss://$AGENT_NAME:$AGENT_PORT" \
      WT_EDGES='https://*.wt.avarok.net' CITADEL_TENANT_DOMAIN="$PAGE_NAME"
    sh "$image/16-validate-runtime-vars.sh"
    # shellcheck disable=SC2016 # the names, for envsubst
    envsubst '$AGENT_UPSTREAM $WS_PROXY_ENABLED $LISTEN_ADDR $LOOPBACK_AGENT_ORIGIN $LOOPBACK_BRIDGE_ORIGIN $DEFAULT_WORKSPACE_SERVER $CITADEL_TENANT_DOMAIN $WT_EDGES' \
      < "$image/nginx.conf.template" | sed "s|/usr/share/nginx/html|$dir/html|" > "$dir/site.conf"
  )
  cat > "$dir/nginx.conf" <<EOF
pid $dir/nginx.pid;
error_log stderr;
events { }
http {
  include /etc/nginx/mime.types;
  access_log off;
  client_body_temp_path $dir/tmp/body;
  proxy_temp_path $dir/tmp/proxy;
  fastcgi_temp_path $dir/tmp/fastcgi;
  uwsgi_temp_path $dir/tmp/uwsgi;
  scgi_temp_path $dir/tmp/scgi;
  include $dir/site.conf;
}
EOF
  start page T nginx -c "$dir/nginx.conf" -g 'daemon off;'
  certificate_for "$PAGE_NAME" page-host
  start_front page-front T page-host 8080
}
page_answers() {
  ip netns exec "$(ns T)" curl -sf --max-time 5 --cacert "$WORK/ca.crt" --resolve "$PAGE_NAME:443:$(v4 T)" "$PAGE_ORIGIN/" \
    | grep -qF "content=\"wss://$AGENT_NAME:$AGENT_PORT\""
}
page_is_whole() { ip netns exec "$(ns T)" "$1" "$HERE/start-files.mjs" "$WORK/page/html" http://127.0.0.1:8080/; }
# What the browser is told to trust: this website's key and no other. The agent's own certificate
# is checked as any browser checks it.
page_key() { openssl x509 -in "$WORK/page-host.crt" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64; }

# `in_browser <user> <command...>`: on the member's network, asking the resolver their computer has.
in_browser() {
  local user="$1" etc="$WORK/etc-browser"; shift
  [ -d "$etc" ] || { cp -a "$WORK/etc-A" "$etc"; echo "nameserver 127.0.0.53" > "$etc/resolv.conf"; }
  # shellcheck disable=SC2016 # expanded by the inner shell
  ip netns exec "$(ns A)" unshare --mount --propagation private sh -c \
    'mount --bind "$0" /etc && { mount -t tmpfs tmpfs /run/systemd/resolve 2>/dev/null || true; } && exec "$@"' "$etc" \
    setpriv --reuid "$user" --regid "$(id -g "$user")" --init-groups env "HOME=$(getent passwd "$user" | cut -d: -f6)" "$@"
}

# The page can stop or start no program of another computer: its test asks here, by a file.
does_what_is_asked() {
  while sleep 0.2; do
    if [ -e "$WORK/ask/stop" ]; then rm "$WORK/ask/stop"; stop agent-X; touch "$WORK/ask/stop-done"; fi
    if [ -e "$WORK/ask/start" ]; then rm "$WORK/ask/start"; stop agent-X; start_exit "$(accepts_its_workspace)"; touch "$WORK/ask/start-done"; fi
  done
}

# `page_journey <node> <user>`: page.spec.mts; its results as a table where the run's reader looks.
page_journey() {
  local node="$1" user="$2" status=0
  install -d -o "$user" "$OUT/page" "$WORK/ask"
  # Where the suite's helpers open the page (integration-tests/src/lib/config.ts).
  printf '{"baseUrl":"%s"}\n' "$PAGE_ORIGIN" > "$OUT/page/test.config.json"
  does_what_is_asked & PIDS+=("$!")
  (cd "$OUT/page" && in_browser "$user" env "PAGE_URL=$PAGE_ORIGIN" "PAGE_KEY=$(page_key)" "SERVER=wss://$SERVER_NAME/" "SITE=http://$SITE_NAME/" \
    "MEMBER_ADDRESSES=$(v4 A) $(v6 A)" "EXIT_ADDRESSES=$(v4 X) $(v6 X)" "EXIT_LABEL=$EXIT_LABEL" "ASK=$WORK/ask" CI=true \
    "$node" "$REPO/node_modules/@playwright/test/cli.js" test --config "$HERE/page.config.mts") 2>&1 | tee "$OUT/page.log" || status=1
  # Started by the function above, so not among this shell's own.
  stop agent-X
  touch "$OUT/page/results.tsv"
  { printf '### A person turns the VPN on in the page, server: %s\n\nThe kill switch is not proved by this run.\n\n| Step | Result | Seen |\n|---|---|---|\n' "$KIND"
    awk -F '\t' '{ gsub(/\|/, "/"); print "| " $1 " | " $2 " | " $3 " |" }' "$OUT/page/results.tsv"
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  return "$status"
}

#!/usr/bin/env bash
# Sourced by own-server.sh after own-server-cases.sh, in own-server-records: what the server's disk
# holds of a member whose connections it records, and that it goes on after either end's restart.

# `turns_on_recorded`: the page agrees to the workspace alone first, which must not be enough.
turns_on_recorded() {
  local kept="" ok=fail
  if kept="$(page A turns-on-own-recorded)"; then ok=pass; fi
  result a-server-that-keeps-records-is-used-only-once-they-are-agreed-to "$ok" "refused before, and then the page says: ${kept:-nothing}"
  [ "$ok" = pass ] || stuck "the member's page did not turn its VPN on"
  within 60 carries || stuck "the tunnel never carried"
  MEMBER="$(page A account)"
  watch_the_way "$(tunnel_dev)"
}

# What the member does through the tunnel now, ended so that the server writes it, and the tunnel on again.
uses_it_and_ends() {
  SINCE="$(moment)"
  CARRIED=$(yes_if within 60 carries)
  page A turns-off || say "the member's page did not turn its VPN off"
}
on_again() {
  page A turns-on-saved || say "the member's page did not turn its VPN on again"
  within 60 carries || say "the tunnel does not carry again"
  watch_the_way "$(tunnel_dev)"
}

keeps_what_was_agreed() {
  local form kept closed ok
  uses_it_and_ends
  kept=$(yes_if within 200 is_kept "$RECORDS" "$MEMBER" "$SINCE")
  form="$(head -qn 1 "$RECORDS"/connections-*.tsv 2>/dev/null | sort -u)"
  closed="$(stat -c %a "$RECORDS" "$RECORDS"/connections-*.tsv 2>/dev/null | sort -u | tr '\n' ' ')"
  if [ "$CARRIED" = no ]; then ok=unproven; else ok="$(all_yes "$kept" "$(yes_if [ "$form" = "# citadel vpn connection records, form 1, kept days: 30" ])" "$(yes_if [ "$closed" = "600 700 " ])" "$(yes_if names_nobody_else "$RECORDS" "$MEMBER")")"; fi
  result the-server-keeps-the-members-connections-as-agreed "$ok" "written: $kept; the file begins: ${form:-no file}; who may read the files and the folder: $closed"
  on_again
}

# `goes_on_after <case>`: once the tunnel is back.
goes_on_after() {
  local kept ok
  uses_it_and_ends
  kept=$(yes_if within 200 is_kept "$RECORDS" "$MEMBER" "$SINCE")
  if [ "$CARRIED" = no ]; then ok=unproven; else ok="$(all_yes "$kept")"; fi
  result "$1" "$ok" "carried: $CARRIED; the connections made since are written: $kept"
  on_again
}

# Longer than the server waits before it writes a connection nobody uses any more.
off_for_me() {
  local answer ok
  answer="$(page A records-off)" || say "the server did not confirm that it records no more"
  sleep 2
  uses_it_and_ends
  sleep 150
  if is_kept "$RECORDS" "$MEMBER" "$SINCE"; then ok=fail; elif [ "$CARRIED" = yes ] && [ -n "$answer" ]; then ok=pass; else ok=unproven; fi
  result a-member-who-turns-records-off-is-carried-and-not-recorded "$ok" "the page: ${answer:-nothing}; carried: $CARRIED"
}

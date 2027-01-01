#!/usr/bin/env python3
"""What an admin does in Workspace settings, Network: adds the workspace's own TURN server, through
the agent's local socket as a window would. The secret and the password are read from files.

  admin.py <port of the agent> <account's password file> <label> <turn URL> <TURN secret file> [vpn]
  admin.py <port of the agent> <account's password file> vpn

With `vpn` also, or only, "Allow VPN through Citadel relays"; two people go by it from their next connection to each other.
"""
import sys
from window import Failed, Window


def main():
    port, password, *asked = sys.argv[1:]
    relay, vpn = asked[:3] if asked != ["vpn"] else [], asked[3:] if asked != ["vpn"] else asked
    if len(relay) not in (0, 3) or vpn not in ([], ["vpn"]) or not asked:
        raise Failed(__doc__)
    window = Window(int(port), "admin", f"http://127.0.0.1:{port}", None)
    _, held = window.ask("GetSessions", ["GetSessionsResponse"])
    (cid,) = [s["cid"] for s in held["sessions"]]
    proof = {"Password": list(open(password, "rb").read().strip())}
    window.ask("ConnectionManagement", ["SessionAttached"], management_command={"AttachSession": {"session_cid": cid, "proof": proof, "security_key": False}})
    if relay:
        adds_relay(window, cid, *relay)
    if vpn:
        lets_vpn_through(window, cid)
    print(f"the workspace offers {relay[0]}" if relay else "VPN goes through the workspace's relays")


def adds_relay(window, cid, label, url, secret):
    server = {"label": label, "urls": [url], "region": None, "country": None, "priority": "OnlyOurs", "enabled": True,
              "credential_lifetime_secs": 3600, "credentials": {"SharedSecret": {"secret": open(secret).read().strip()}}}
    answer = window.workspace(cid, {"WorkspaceTurn": {"Add": {"server": server}}}, "WorkspaceTurn")
    names = [s["label"] for s in answer.get("Servers", {}).get("servers", []) if s["enabled"] and s["has_credentials"]]
    if label not in names:
        raise Failed(f"the workspace did not take the TURN server: {answer}")


def lets_vpn_through(window, cid):
    policy = window.workspace(cid, {"WorkspaceVpn": "GetPolicy"}, "WorkspaceVpn")["Policy"]["policy"]
    policy["allow_citadel_relays"] = True
    said = window.workspace(cid, {"WorkspaceVpn": {"SetPolicy": {"policy": policy}}}, "WorkspaceVpn")
    if said.get("Policy", {}).get("policy") != policy:
        raise Failed(f"the workspace did not let VPN through its relays: {said}")


if __name__ == "__main__":
    try:
        main()
    except Failed as why:
        raise SystemExit(str(why))

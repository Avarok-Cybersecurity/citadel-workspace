#!/usr/bin/env python3
"""What a person does in the Network path window of a contact (citadel-workspaces/src/lib/network-path/):
picks the line messages, files and the VPN take, or leaves it to Citadel again.

  pick_path.py <port of the agent> <account's password file> <the contact's account> direct|automatic
"""
import sys
from window import Failed, Window


def main():
    port, password, contact, path = sys.argv[1:]
    if path not in ("direct", "automatic"):
        raise Failed(__doc__)
    window = Window(int(port), "the person", f"http://127.0.0.1:{port}", None)
    _, held = window.ask("GetSessions", ["GetSessionsResponse"])
    (session,) = held["sessions"]
    proof = {"Password": list(open(password, "rb").read().strip())}
    window.ask("ConnectionManagement", ["SessionAttached"], management_command={"AttachSession": {"session_cid": session["cid"], "proof": proof, "security_key": False}})
    (peer,) = [int(cid) for cid, p in session["peer_connections"].items() if p["peer_username"] == contact]
    line = {"cid": session["cid"], "peer_cid": peer, "traffic_class": "reliable"}
    if path == "direct":
        window.ask("PinPath", ["PinPathSuccess"], path="direct", **line)
    else:
        window.ask("UnpinPath", ["UnpinPathSuccess"], **line)
    print(f"the person picked: {path}")


if __name__ == "__main__":
    try:
        main()
    except Failed as why:
        raise SystemExit(str(why))

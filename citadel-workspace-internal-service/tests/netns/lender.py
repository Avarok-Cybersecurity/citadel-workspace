#!/usr/bin/env python3
"""The two people of lent-line.sh, each in a page on their own agent, sending what it sends
(citadel-workspaces/src/lib/websocket/, src/lib/vpn/): X lends its computer's line, A uses it.

  lender.py meet                       both sign up, and connect as two people do
  lender.py lends <kbit/s each> [recorded]
                                       X shares its connection with A, and keeps a record of theirs or not
  lender.py uses                       A agrees to X's computer and turns the VPN on
  lender.py stops                      X shares it no more
  lender.py meets_again                they connect afresh, by what the workspace offers now
  lender.py returns lender|borrower    their agent was started again, and their page signs in
  lender.py state                      what each is told now, as one line of JSON
"""
import json, sys
from people import Person
from window import Failed

OWN = "http://127.0.0.1:9360"
X = Person("vpn-e2e-lender", 9360, OWN, "cvft-X")
A = Person("vpn-e2e-borrower", 9360, OWN, "cvft-A")


def meet():
    for person in (X, A):
        person.open(60)
        person.sign_up()
    A.meets(X)


def meets_again():
    """With the VPN off meanwhile, as a page that disconnects a person asks for."""
    both()
    settings = A.vpn("GetVpnSettings")["settings"]
    A.vpn("SetVpnSettings", settings={**settings, "enabled": False})
    A.window.ask("PeerDisconnect", ["DisconnectNotification"], cid=A.cid, peer_cid=X.cid)
    A.dial(X.cid)
    uses()


def returns(who):
    person = {"lender": X, "borrower": A}[who]
    person.open(60)
    person.sign_in()


def both():
    for person in (X, A):
        person.open(30)
        person.attach()


def lends(each, recorded):
    both()
    X.lends_to([A.cid], 2 * each, each, records={"on": recorded, "days": 30, "most_mb": 200})


def of_x(view):
    return next((s for s in view["offered"] if s["cid"] == X.cid and s["source"] == "Person" and s["online"]), None)


def uses():
    both()
    A.agree_to(X.cid)
    settings = A.vpn("GetVpnSettings")["settings"]
    chosen = {**settings, "server": {"Person": {"cid": X.cid}}, "send_through": "All", "block_when_dropped": True}
    A.vpn("SetVpnSettings", settings={**chosen, "enabled": False})
    A.vpn("SetVpnSettings", settings={**chosen, "enabled": True})
    A.vpn_until("connected", lambda v: v["status"]["state"] == "Connected", 120)


def state():
    both()
    view, lent = A.vpn("GetVpnSettings"), X.window.ask("GetVpnOffer", ["VpnOffer"], cid=X.cid)[1]
    status = view["status"]
    carrier = (status.get("live") or {}).get("carrier")
    print(json.dumps({"borrower": status["state"], "carrier": carrier if isinstance(carrier, str) or carrier is None else next(iter(carrier)),
                      "blocking": status.get("blocking"), "offered": of_x(view) is not None,
                      "lender": lent["state"], "used_by_a": A.cid in lent["used_by"],
                      "kept": view["records"]["kept"], "borrower_account": str(A.cid), "lender_account": str(X.cid)}))


def stops():
    both()
    said = X.offers_its_line(enabled=False)
    if said["state"] != "Off" or said["used_by"]:
        raise Failed(f"X still lends its line: {said}")


if __name__ == "__main__":
    verb, *rest = sys.argv[1:]
    try:
        {"meet": meet, "lends": lambda: lends(int(rest[0]), rest[1:] == ["recorded"]), "uses": uses, "stops": stops, "meets_again": meets_again, "returns": lambda: returns(rest[0]), "state": state}[verb]()
    except (Failed, OSError) as why:
        raise SystemExit(f"{verb}: {why}")

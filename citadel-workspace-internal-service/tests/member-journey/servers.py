"""The kinds of VPN server a member can use, and what differs between them: who offers one, how the
page names the choice, and whose traffic the member agrees to hand over. Everything after that is
the same journey.

  servers.py may-run <kind>    exit 0 when it can be judged; 1, saying why, when it is not built; 2 for no such kind
  servers.py offer <kind>      offers it to everybody, as the admin does; prints what was seen"""
import os, sys, time
from window import Failed


REFUSED = "refused at once"


class Kind:
    """`what`: said in the results. `waits_for`: what has to be built first; None when it can run.
    `ipv6`: whether it carries IPv6; where it does not, the member's is refused at once."""

    def __init__(self, what, choice, consent, agreed, offer=None, waits_for=None, ipv6=True):
        self.ipv6 = ipv6
        self.what, self.choice, self.consent, self.agreed, self._offer, self.waits_for = what, choice, consent, agreed, offer, waits_for

    def seen_from(self, v4, v6):
        """What an outside website sees of a member behind this server, by IPv4 and by IPv6."""
        return [v4, v6 if self.ipv6 else REFUSED]

    def offer(self, admin, member=None):
        """The server's account, once it is offered. `member`: whom a person offers theirs to."""
        if self._offer is None:
            raise Failed(f"{self.what} is not built yet ({self.waits_for})")
        return self._offer(admin, member)


def advertise(admin, _member):
    """The admin's card lists the servers that joined the workspace; the admin ticks this one."""
    admin.open(30)
    admin.attach()
    until, found = time.monotonic() + 90, None
    while found is None:
        said = admin.window.workspace(admin.cid, {"WorkspaceVpn": "GetPolicy"}, "WorkspaceVpn")
        if "Refused" in said:
            raise Failed(f"the workspace refused its admin: {said['Refused']}")
        found = next((c["cid"] for c in said["Policy"]["candidates"] if c["label"] == os.environ["EXIT_LABEL"] and c["online"]), None)
        if found is None and time.monotonic() > until:
            raise Failed(f"the VPN server is not on the admin's card after 90 s: {said['Policy']['candidates']}")
        time.sleep(1)
    policy = {"advertised": [found], "allow_citadel_relays": False}
    said = admin.window.workspace(admin.cid, {"WorkspaceVpn": {"SetPolicy": {"policy": policy}}}, "WorkspaceVpn")
    if said.get("Policy", {}).get("policy") != policy:
        raise Failed(f"the workspace did not take the list: {said}")
    return found


def lend(_admin, member):
    """Another member, on a computer with the same agent and helper, meets this one and lends them its line."""
    from people import EXIT, Person
    if member is None or member.cid is None:
        raise Failed("there is no member to lend to: a person chooses whom")
    lender = Person(**EXIT)
    lender.open(60)
    lender.sign_up()
    member.meets(lender)
    lender.lends_to([member.cid], 100_000, 50_000)
    return lender.cid


def of_the_workspace(cid):
    return {"WorkspaceServer": {"cid": cid}}


def of_a_person(cid):
    return {"Person": {"cid": cid}}


def workspace_agreed(view, cid):
    return view["workspace_agreed"]


def person_agreed(view, cid):
    return any(s["cid"] == cid and s["agreed"] for s in view["offered"])


WORKSPACE = (of_the_workspace, lambda member, cid: member.vpn("VpnAct", action="AgreeWorkspace"), workspace_agreed)
PERSON = (of_a_person, lambda member, cid: member.agree_to(cid), person_agreed)
KINDS = {
    "advertised": Kind("a computer that only serves, which the workspace's admin advertises", *WORKSPACE, offer=advertise),
    "member": Kind("another member's computer, lent to this member", *PERSON, offer=lend, ipv6=False),
    "workspace": Kind("the workspace's own server", *WORKSPACE, waits_for="J19"),
    "both": Kind("a computer that uses one server and offers itself", *PERSON, waits_for="a run of its own"),
}


def main(verb, kind):
    if kind not in KINDS:
        print(f"{', '.join(KINDS)}, not '{kind}'", file=sys.stderr)
        return 2
    if KINDS[kind].waits_for is not None:
        print(f"::error::{KINDS[kind].what} is not built yet ({KINDS[kind].waits_for}), so no step can run", file=sys.stderr)
        return 1
    if verb == "offer":
        from people import ADMIN, Person
        KINDS[kind].offer(Person(**ADMIN))
        print(f"offered: {KINDS[kind].what}")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))

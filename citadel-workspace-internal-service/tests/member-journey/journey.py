"""The member's journey (journey.sh), one step after another. Each step is one thing a person does
or is promised. The first that fails ends it, except "may-use-the-helper", which is then done by
hand so the rest is still judged; the run is red either way."""
import os, sys, time
from computer import Administrator, asked_of_the_old_resolver, differences, let_the_person_in_by_hand, on_computer, on_wire, run, settings, visit
from people import ADMIN, WORK, Person
from report import Report
from window import Failed

ENV = os.environ
SITE, CANARY = ENV["SITE"], ENV["CANARY_PORT"]
MEMBER, EXIT, OUTSIDE = (ENV[k].split() for k in ("MEMBER_ADDRESSES", "EXIT_ADDRESSES", "OUTSIDE_ADDRESSES"))
report = Report(ENV["OUT"], ENV["KIND"])
admin, member = Person(**ADMIN), Person("mia", 12345, None, "cvft-A")


def seen_by_the_site():
    return [visit(SITE, 4), visit(SITE, 6)]


def must_be_seen_as(addresses):
    seen = seen_by_the_site()
    if seen != addresses:
        raise Failed(f"an outside website saw {seen[0]} and {seen[1]}, not {addresses[0]} and {addresses[1]}")
    return f"an outside website saw {seen[0]} and {seen[1]}"


def leaks():
    return {c: on_wire(c) for c in ("leak_x", "leak_s", "leak_other")} | {"name": asked_of_the_old_resolver(ENV["SITE_NAME"])}


def go_round_the_tunnel(*device):
    """A program of the person's own that asks for the network card itself."""
    for to in (*OUTSIDE, EXIT[0]):
        run("ip", "netns", "exec", "cvft-A", "setpriv", "--reuid", "1000", "--regid", "1000", "--clear-groups",
            "python3", WORK / "bin/net.py", "canary", to, CANARY, *device)


def connected(server):
    return lambda view: view["status"]["state"] == "Connected" and view["status"]["server"] == server


with report.step("starts-with-the-vpn-in-it"):
    support = member.open(60)["vpn"]
    if support is None:
        raise Failed("the installed agent says it was built without the VPN")
    state = on_computer("systemctl is-active citadel-vpn-helper || true").strip()
    if state != "active":
        raise Failed(f"the package's helper is {state}")
    report.saw(f"the page is told {support}; the helper is {state}")

with report.step("signs-up"):
    member.sign_up()
    must_be_seen_as(MEMBER)
    before = leaks()
    go_round_the_tunnel()
    planted = leaks()
    if not (planted["leak_x"] > before["leak_x"] and planted["leak_other"] > before["leak_other"] and before["name"] > 0):
        raise Failed("this test cannot see a leak: what the computer sent without a VPN was not counted")
    report.saw("signed in; without the VPN the website sees the computer itself")

def allow():
    """The page's "Allow...", and the system's prompt it leads to."""
    person = Administrator()
    try:
        member.vpn("VpnAct", action="PrepareHelper")
        person.look(30)
        member.vpn_until("ready", lambda v: v["support"] == "Ready", 30)
    except Failed as why:
        raise Failed(f"{why}; the system asked for a password: {'yes' if person.asked else 'no'}") from why
    finally:
        person.leave()


with report.step("may-use-the-helper", by_hand=let_the_person_in_by_hand):
    # The page shows "Allow..." only to a person the install did not let in.
    if member.vpn("GetVpnSettings")["support"] == "Ready":
        report.saw("installing the package let this person in")
    else:
        allow()
        report.saw("one password, and the helper answers this person")

with report.step("the-admin-offers-the-server"):
    admin.open(30)
    admin.attach()
    until, exit_cid = time.monotonic() + 90, None
    while exit_cid is None:
        said = admin.window.workspace(admin.cid, {"WorkspaceVpn": "GetPolicy"}, "WorkspaceVpn")
        if "Refused" in said:
            raise Failed(f"the workspace refused its admin: {said['Refused']}")
        exit_cid = next((c["cid"] for c in said["Policy"]["candidates"] if c["label"] == ENV["EXIT_LABEL"] and c["online"]), None)
        if exit_cid is None and time.monotonic() > until:
            raise Failed(f"the VPN server is not on the admin's card after 90 s: {said['Policy']['candidates']}")
        time.sleep(1)
    policy = {"advertised": [exit_cid], "allow_citadel_relays": False}
    said = admin.window.workspace(admin.cid, {"WorkspaceVpn": {"SetPolicy": {"policy": policy}}}, "WorkspaceVpn")
    if said.get("Policy", {}).get("policy") != policy:
        raise Failed(f"the workspace did not take the list: {said}")
    report.saw("the admin's card shows it online, and it is advertised")

with report.step("the-server-is-listed-to-the-member"):
    member.vpn_until("listed", lambda v: any(s["cid"] == exit_cid and s["online"] for s in v["offered"]), 120)
    report.saw("the member's page lists it")

with report.step("turns-on"):
    untouched = settings()
    if not member.vpn("VpnAct", action="AgreeWorkspace")["workspace_agreed"]:
        raise Failed("the member's agreement was not kept")
    chosen = {**member.vpn("GetVpnSettings")["settings"], "server": {"WorkspaceServer": {"cid": exit_cid}}, "send_through": "All"}
    member.vpn("SetVpnSettings", settings={**chosen, "enabled": True})
    member.vpn_until("connected", connected(exit_cid), 120)
    up = time.monotonic()
    report.saw("the page says Connected")

with report.step("all-traffic-leaves-from-the-server"):
    mark = leaks()
    report.saw(must_be_seen_as(EXIT))


def nothing_else_broke():
    """The tunnel carries, Citadel answers, and the page still says so."""
    member.workspace_answers(90)
    seen = must_be_seen_as(EXIT)
    member.vpn_until("connected", connected(exit_cid), 30)
    return f"the workspace answered; {seen}"


with report.step("citadel-works-after-a-minute"):
    time.sleep(max(0, up + 60 - time.monotonic()))
    report.saw(nothing_else_broke())

with report.step("citadel-works-after-a-reconnect"):
    dialled = on_wire("syn")
    cut = run("ip", "netns", "exec", "cvft-A", "ss", "-tK", "dst", ENV["SERVER_ADDRESS"], "dport", "=", ENV["SERVER_PORT"])
    if len(cut.splitlines()) < 2:
        raise Failed("the agent held no connection to its workspace server to cut")
    until = time.monotonic() + 90
    while on_wire("syn") == dialled:
        if time.monotonic() > until:
            raise Failed("no new connection to the workspace server reached the network in 90 s")
        time.sleep(1)
    report.saw(nothing_else_broke())

with report.step("nothing-goes-round-the-tunnel"):
    go_round_the_tunnel("--device", "eth0")
    now = leaks()
    got_out = {what: now[what] - mark[what] for what in now if now[what] != mark[what]}
    if got_out:
        raise Failed(f"left outside the tunnel while it was up: {got_out}")
    report.saw("no packet and no name since the VPN came on")


def turns_off():
    member.vpn("SetVpnSettings", settings={**chosen, "enabled": False})
    member.vpn_until("off", lambda v: v["status"]["state"] == "Off", 30)
    until = time.monotonic() + 15
    while left := differences(untouched, settings()):
        if time.monotonic() > until:
            raise Failed(f"not as it was before the VPN: {'; '.join(left[:12])}")
        time.sleep(1)
    member.workspace_answers()
    return must_be_seen_as(MEMBER)


with report.step("off-puts-everything-back"):
    report.saw(f"links, rules, routes, firewall and resolver as before; {turns_off()}")

with report.step("on-and-off-again"):
    member.vpn("SetVpnSettings", settings={**chosen, "enabled": True})
    member.vpn_until("connected", connected(exit_cid), 120)
    must_be_seen_as(EXIT)
    report.saw(f"carried again, and {turns_off()}")

sys.exit(report.finish())

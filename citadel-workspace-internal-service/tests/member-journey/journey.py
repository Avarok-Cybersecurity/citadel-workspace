"""The member's journey (journey.sh), one step after another. Each step is one thing a person does
or is promised. One that fails is done by hand where that is possible, and every later step that
does not need what is missing is judged too, so one run names every fault; it is red either way."""
import json, os, sys, time
from pathlib import Path
from computer import (Administrator, asked_of_the_old_resolver, differences, let_the_person_in_by_hand, on_computer, on_wire, run, settings,
                      somebody_else_installed_it, visit, who_may_use_it)
from people import ADMIN, EXIT as EXIT_NODE, WORK, Person
from report import Report
from servers import KINDS
from window import Failed

ENV = os.environ
SITE, CANARY, SERVER = ENV["SITE"], ENV["CANARY_PORT"], KINDS[ENV["KIND"]]
MEMBER, EXIT, OUTSIDE = (ENV[k].split() for k in ("MEMBER_ADDRESSES", "EXIT_ADDRESSES", "OUTSIDE_ADDRESSES"))
THROUGH = SERVER.seen_from(*EXIT)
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
        run("ip", "netns", "exec", "cvft-A", "setpriv", "--reuid", ENV["SUDO_UID"], "--regid", ENV["SUDO_UID"], "--clear-groups",
            "python3", WORK / "bin/net.py", "canary", to, CANARY, *device)


def connected(view):
    return view["status"]["state"] == "Connected" and view["status"]["server"] == exit_cid


def starts():
    support = member.open(60)["vpn"]
    if support is None:
        raise Failed("the installed agent says it was built without the VPN")
    state = on_computer("systemctl is-active citadel-vpn-helper || true").strip()
    if state != "active":
        raise Failed(f"the package's helper is {state}")
    return f"the page is told {support}; the helper is {state}"


def the_page_is_open():
    if member.window is None or member.window.ended:
        raise Failed("the page has no agent to talk to")


def signs_up():
    member.sign_up()
    must_be_seen_as(MEMBER)
    before = leaks()
    go_round_the_tunnel()
    planted = leaks()
    if not (planted["leak_x"] > before["leak_x"] and planted["leak_other"] > before["leak_other"] and before["name"] > 0):
        raise Failed("this test cannot see a leak: what the computer sent without a VPN was not counted")
    return "signed in; without the VPN the website sees the computer itself"


def may_use_the_helper():
    """Whoever installed the package is let in by that. Anybody else presses "Allow..."."""
    installer = who_may_use_it()
    if member.vpn("GetVpnSettings")["support"] != "Ready":
        raise Failed(f"installing the package did not let this person in, only {installer}")
    somebody_else_installed_it()
    other = Person("mia", 12345, None, "cvft-A")
    other.open(30)
    other.attach()
    member.vpn_until("asked to allow it", lambda v: v["support"] == "NeedsHelper", 10)
    for knows_it, wanted, may in ((False, "HelperNotAllowed", []), (True, "Ready", installer)):
        said = member.presses_allow(Administrator(knows_it))
        if (said, who_may_use_it()) != (wanted, may):
            raise Failed(f"the {'right' if knows_it else 'wrong'} password: {said}, and {who_may_use_it()} may use it")
    other.window.wait("word of it in the other window", lambda k, b: k == "VpnNotification" and b["support"] == "Ready", 30)
    other.window.s.close()
    return "a wrong password changes nothing; the right one, once, and the helper answers this person in every window"


def allow_by_hand():
    let_the_person_in_by_hand()
    member.vpn_until("ready", lambda v: v["support"] == "Ready", 30)


def is_offered():
    global exit_cid
    exit_cid = SERVER.offer(admin, member)
    return f"offered: {SERVER.what}"


def ask_the_server_who_it_is():
    global exit_cid
    node = Person(**EXIT_NODE)
    node.open(30)
    _, held = node.window.ask("GetSessions", ["GetSessionsResponse"])
    (exit_cid,) = [s["cid"] for s in held["sessions"]]


def listed_to_the_member():
    member.vpn_until("listed", lambda v: any(s["cid"] == exit_cid and s["online"] for s in v["offered"]), 120)
    return "the member's page lists it"


def turn_on(server):
    global chosen, up, mark
    chosen = {**member.vpn("GetVpnSettings")["settings"], "server": server, "send_through": "All"}
    member.vpn("SetVpnSettings", settings={**chosen, "enabled": True})
    member.vpn_until("connected", connected, 120)
    up, mark = time.monotonic(), leaks()


def turns_on():
    global untouched
    untouched = settings()
    if not SERVER.agreed(SERVER.consent(member, exit_cid), exit_cid):
        raise Failed("the member's agreement was not kept")
    turn_on(SERVER.choice(exit_cid))
    return "the page says Connected"


def turn_on_by_hand():
    """The same server, named as a person's and connected to first: neither its place in the list
    nor the agent's own way to it is needed."""
    member.vpn("SetVpnSettings", settings={**member.vpn("GetVpnSettings")["settings"], "enabled": False})
    member.connect(exit_cid)
    member.agree_to(exit_cid)
    turn_on({"Person": {"cid": exit_cid}})


def all_traffic():
    return must_be_seen_as(THROUGH)


def nothing_else_broke():
    """The tunnel carries, Citadel answers, and the page still says so."""
    broken = []
    for what in (lambda: member.workspace_answers(90), lambda: must_be_seen_as(THROUGH), lambda: member.vpn_until("connected", connected, 30)):
        try:
            what()
        except Failed as why:
            broken.append(str(why))
    if broken:
        raise Failed("; ".join(broken))
    return f"the workspace answered; an outside website saw {THROUGH[0]} and {THROUGH[1]}"


def after_a_minute():
    time.sleep(max(0, up + 60 - time.monotonic()))
    return nothing_else_broke()


def after_a_reconnect():
    dialled = on_wire("syn")
    cut = run("ip", "netns", "exec", "cvft-A", "ss", "-tK", "dst", ENV["SERVER_ADDRESS"], "dport", "=", ENV["SERVER_PORT"])
    if len(cut.splitlines()) < 2:
        raise Failed("the agent held no connection to its workspace server to cut")
    until = time.monotonic() + 90
    while on_wire("syn") == dialled:
        if time.monotonic() > until:
            raise Failed("no new connection to the workspace server reached the network in 90 s")
        time.sleep(1)
    return nothing_else_broke()


def nothing_round_it():
    go_round_the_tunnel("--device", "eth0")
    now = leaks()
    got_out = {what: now[what] - mark[what] for what in now if now[what] != mark[what]}
    if got_out:
        raise Failed(f"left outside the tunnel while it was up: {got_out}")
    return "no packet and no name since the VPN came on"


def all_as_before():
    until = time.monotonic() + 15
    while left := differences(untouched, settings()):
        if time.monotonic() > until:
            raise Failed(f"not as it was before the VPN: {'; '.join(left[:12])}")
        time.sleep(1)
    return f"links, rules, routes, firewall and resolver as before; {must_be_seen_as(MEMBER)}"


def turns_off():
    member.vpn("SetVpnSettings", settings={**member.vpn("GetVpnSettings")["settings"], "enabled": False})
    member.vpn_until("off", lambda v: v["status"]["state"] == "Off", 30)
    back = all_as_before()
    member.workspace_answers()
    return back


def on_and_off_again():
    turn_on(chosen["server"])
    must_be_seen_as(THROUGH)
    return f"carried again; {turns_off()}"


def removes_the_package():
    """With the VPN on. Nothing of Citadel is left to put the network back afterwards."""
    turn_on(chosen["server"])
    must_be_seen_as(THROUGH)
    on_computer("dpkg --purge citadel-agent")
    return all_as_before()


def keep_the_computer(step):
    """Its network settings and what the page is told, as they are when `step` has failed."""
    kept = {**settings(), "wire": run("ip", "netns", "exec", "cvft-R", "nft", "list", "table", "inet", "watch"), "sockets": on_computer("ss -tunap")}
    if member.cid is not None:
        kept["page"] = json.dumps(member.vpn("GetVpnSettings"), indent=1)
    (Path(ENV["OUT"]) / f"when-{step}-failed.txt").write_text("".join(f"##### {what}\n{said}\n" for what, said in kept.items()))


exit_cid = chosen = up = mark = untouched = None
report = Report(ENV["OUT"], ENV["KIND"], keep_the_computer)
CAN_TURN_ON = ("signs-up", "may-use-the-helper", "the-server-is-offered")
report.step("starts-with-the-vpn-in-it", starts, by_hand=the_page_is_open)
report.step("signs-up", signs_up, needs=["starts-with-the-vpn-in-it"], by_hand=lambda: member.workspace_answers())
report.step("may-use-the-helper", may_use_the_helper, needs=["signs-up"], by_hand=allow_by_hand)
report.step("the-server-is-offered", is_offered, by_hand=ask_the_server_who_it_is)
report.step("the-server-is-listed-to-the-member", listed_to_the_member, needs=["signs-up", "the-server-is-offered"])
report.step("turns-on", turns_on, needs=CAN_TURN_ON, by_hand=turn_on_by_hand)
report.step("all-traffic-leaves-from-the-server", all_traffic, needs=["turns-on"])
report.step("citadel-works-after-a-minute", after_a_minute, needs=["turns-on"])
report.step("citadel-works-after-a-reconnect", after_a_reconnect, needs=["turns-on"])
report.step("nothing-goes-round-the-tunnel", nothing_round_it, needs=["turns-on"])
report.step("off-puts-everything-back", turns_off, needs=CAN_TURN_ON)
report.step("on-and-off-again", on_and_off_again, needs=["turns-on"])
report.step("removing-the-package-puts-everything-back", removes_the_package, needs=["turns-on"])
sys.exit(report.finish())

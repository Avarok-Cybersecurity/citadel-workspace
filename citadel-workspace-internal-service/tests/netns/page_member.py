#!/usr/bin/env python3
"""The people of restarted-agent.sh and own-server.sh whose agent has no start-up file: what their page sends
(citadel-workspaces/src/lib/websocket/auth-operations.ts, src/lib/vpn/), and what the desktop app
that started the agent hears of it.

  page_member.py <host> turns-on         signs up, chooses the exit as a person's server, turns the VPN on
  page_member.py <host> signs-up         and does no more: the first to connect to a server is its admin
  page_member.py <host> sets-role <account> <role>
  page_member.py <host> turns-on-own [included]
                                         signs up, chooses the workspace's own server and turns the VPN on,
                                         Citadel's own traffic through it too or not
  page_member.py <host> another-signs-up <account>
                                         another account of the same person, on the same server
  page_member.py <host> another-asks <account>
                                         a request of that account to its server, and its answer
  page_member.py <host> turns-off | turns-on-saved
  page_member.py <host> signs-in         on an agent that was started again
  page_member.py <host> turns-on-again   in a page that is signed in
  page_member.py <host> state            prints what the page is told, and whether VPN is saved as on
  page_member.py <host> hears <seconds>  prints each notice about the VPN, from the agent's first moment
"""
import json, os, sys, time
from people import EXIT, SECURITY, SERVER, WORK, Person
from window import Failed, Window

HOST = sys.argv[1]
NAME = f"vpn-e2e-page-{HOST.lower()}"
page = Person(NAME, 9360, "http://127.0.0.1:9360", f"cvft-{HOST}")


def connected(view):
    return view["status"]["state"] == "Connected"


def save(**changes):
    settings = page.vpn("GetVpnSettings")["settings"]
    page.vpn("SetVpnSettings", settings={**settings, **changes})


def turns_on():
    page.open(60)
    page.sign_up()
    node = Person(**EXIT)
    node.open(30)
    _, held = node.window.ask("GetSessions", ["GetSessionsResponse"])
    (server,) = [s["cid"] for s in held["sessions"]]
    page.connect(server)
    page.agree_to(server)
    save(server={"Person": {"cid": server}}, send_through="All", block_when_dropped=True, enabled=True)
    page.vpn_until("connected", connected, 120)


def signs_up():
    page.open(60)
    page.sign_up()


def sets_role(account, role):
    page.open(30)
    page.attach()
    page.window.workspace(page.cid, {"UpdateMemberRole": {"user_id": account, "role": role, "metadata": None}}, "MemberRoleUpdated")


def offered_own():
    """Until the page has the row: after a change of roles the server says it a second later."""
    own = lambda v: next((s for s in v["offered"] if s["cid"] == 0 and s["source"] == "Workspace"), None)
    page.vpn_until("offered the workspace's own server", own, 60)


def turns_on_own(included):
    signs_up()
    offered_own()
    page.vpn("VpnAct", action="AgreeWorkspace")
    save(server={"WorkspaceServer": {"cid": 0}}, send_through="All", block_when_dropped=True, include_citadel=included, enabled=True)
    page.vpn_until("connected", connected, 120)


def another(name):
    return Person(name, page.port, page.origin, page.netns)


def another_signs_up(name):
    account = another(name)
    account.open(30)
    account.sign_up()


def another_asks(name):
    account = another(name)
    account.open(30)
    account.attach()
    account.workspace_answers(20)


def turns(on):
    page.open(30)
    page.attach()
    if on:
        offered_own()
    save(enabled=on)


def signs_in():
    page.open(60)
    password = list((WORK / f"{NAME}.password").read_bytes())
    page.window.ask("Connect", ["ConnectSuccess", "SessionAlreadyActive"], 90, username=NAME, server_address=SERVER, password=password,
                    security_key=False, resume_lifetime_s=28800, connect_mode={"Standard": {"force_login": True}},
                    udp_mode="Enabled", keep_alive_timeout=None, server_password=None, session_security_settings=SECURITY)


def turns_on_again():
    page.open(30)
    page.attach()
    save(enabled=False)
    save(enabled=True)


def state():
    page.open(30)
    page.attach()
    view = page.vpn("GetVpnSettings")
    print(json.dumps(view["status"]["state"]), "on" if view["settings"]["enabled"] else "off")


def hears(seconds):
    """The desktop app reads the agent's socket as a program of this computer: it has no origin."""
    until = time.monotonic() + seconds
    while True:
        try:
            app = Window(9360, "the desktop app", None, f"cvft-{HOST}")
            break
        except (Failed, OSError):
            if time.monotonic() > until:
                raise
            time.sleep(0.05)
    app.ask("NoticeSubscribe", ["NoticeRows"], 20, token=os.environ["NOTICE_TOKEN"])
    while (left := until - time.monotonic()) > 0:
        try:
            _, notice = app.wait("notice", lambda k, b: k == "NativeNotice" and b["kind"] == "VpnTurnedOff", left)
        except Failed:
            # The time is up, or the agent ended: what was heard is printed.
            return
        print(notice["body"], flush=True)


if __name__ == "__main__":
    try:
        {"turns-on": turns_on, "signs-in": signs_in, "turns-on-again": turns_on_again, "state": state,
         "signs-up": signs_up, "sets-role": lambda: sets_role(*sys.argv[3:5]),
         "turns-on-own": lambda: turns_on_own(sys.argv[3:] == ["included"]),
         "another-signs-up": lambda: another_signs_up(sys.argv[3]), "another-asks": lambda: another_asks(sys.argv[3]),
         "turns-off": lambda: turns(False), "turns-on-saved": lambda: turns(True),
         "hears": lambda: hears(int(sys.argv[3]))}[sys.argv[2]]()
    except (Failed, OSError) as why:
        raise SystemExit(f"{NAME}: {sys.argv[2]}: {why}")

"""The two people of the journey, each through a window on their own agent, sending what the page
sends (citadel-workspaces/src/lib/websocket/auth-operations.ts, src/lib/vpn/). Run by itself, it
signs the admin up: the first account to connect to this server is its admin."""
import os, secrets, time
from pathlib import Path
from window import Failed, Window

SECURITY = {"security_level": "Standard", "secrecy_mode": "BestEffort",
            "crypto_params": {"encryption_algorithm": "AES_GCM_256", "kem_algorithm": "MlKem768Fips203", "sig_algorithm": "None"},
            "header_obfuscator_settings": "Disabled"}
SERVER = os.environ["SERVER"]
WORK = Path(os.environ["WORK"])
EXIT = {"name": "exit", "port": 9360, "origin": "http://127.0.0.1:9360", "netns": "cvft-X"}
ADMIN = {"name": "ada", "port": 9360, "origin": "http://127.0.0.1:9360", "netns": "cvft-P"}


class Person:
    def __init__(self, name, port, origin, netns):
        self.name, self.port, self.origin, self.netns = name, port, origin, netns
        self.window = self.cid = None

    def open(self, seconds):
        """The page opens, waiting for the agent to be up. Returns the agent's greeting."""
        until = time.monotonic() + seconds
        while True:
            try:
                self.window = Window(self.port, self.name, self.origin, self.netns)
                return self.window.wait("greeting", lambda k, b: k == "ServiceConnectionAccepted", 20)[1]
            except (Failed, OSError):
                if time.monotonic() > until:
                    raise
                time.sleep(1)

    def sign_up(self):
        password = secrets.token_hex(16)
        (WORK / f"{self.name}.password").write_text(password)
        mine = self.window.send("Register", server_addr=SERVER, full_name=self.name.title(), username=self.name,
                                proposed_password=list(password.encode()), connect_after_register=True, resume_lifetime_s=28800,
                                session_security_settings=SECURITY, server_password=None)
        for step in ("RegisterSuccess", "ConnectSuccess"):
            kind, body = self.window.wait(step, lambda k, b: b.get("request_id") == mine and (k == step or k.endswith("Failure")), 90)
            if kind != step:
                raise Failed(f"{self.name}: {kind}: {body.get('message', body)}")
        self.cid = body["cid"]
        self.workspace_answers()

    def sign_in(self):
        """On an agent that was started again."""
        password = list((WORK / f"{self.name}.password").read_bytes())
        self.window.ask("Connect", ["ConnectSuccess", "SessionAlreadyActive"], 90, username=self.name, server_address=SERVER, password=password,
                        security_key=False, resume_lifetime_s=28800, connect_mode={"Standard": {"force_login": True}},
                        udp_mode="Enabled", keep_alive_timeout=None, server_password=None, session_security_settings=SECURITY)

    def attach(self):
        _, held = self.window.ask("GetSessions", ["GetSessionsResponse"])
        (self.cid,) = [s["cid"] for s in held["sessions"] if s["username"] == self.name]
        proof = {"Password": list((WORK / f"{self.name}.password").read_bytes())}
        self.window.ask("ConnectionManagement", ["SessionAttached"],
                        management_command={"AttachSession": {"session_cid": self.cid, "proof": proof, "security_key": False}})

    def workspace_answers(self, seconds=60):
        """Citadel itself: a request to the workspace server on this session, and its answer."""
        self.window.workspace(self.cid, {"GetWorkspace": {"workspace_id": None}}, "Workspace", seconds)

    def vpn(self, name, **fields):
        """A VPN request; the view the agent then holds."""
        return self.window.ask(name, ["VpnSettings"], cid=self.cid, **fields)[1]

    def presses_allow(self, administrator):
        """What the page sends for "Allow...", answered at the system's own prompt: what the agent then says."""
        try:
            mine = self.window.send("VpnAct", cid=self.cid, action="PrepareHelper")
            administrator.look(30)
            kind, body = self.window.wait("answer to Allow", lambda k, b: b.get("request_id") == mine, 60)
        finally:
            administrator.leave()
        if not administrator.asked:
            raise Failed(f"the system asked for no password; the agent answered {body.get('reason', kind)}")
        return body["support"] if kind == "VpnSettings" else body["reason"]

    def connect(self, peer):
        """Registers to `peer`'s account and connects to it with UDP, which the VPN's datagrams
        need: the requests an unattended client sends (kernel/vpn/unattended/peers.rs)."""
        try:
            self.window.ask("PeerRegister", ["PeerRegisterSuccess"], cid=self.cid, peer_cid=peer, session_security_settings=SECURITY,
                            connect_after_register=False, peer_session_password=None)
        except Failed as why:
            if "already registered" not in str(why):
                raise
        self.dial(peer)

    def dial(self, peer):
        """The other's agent dials a contact it lost by itself, and may be first: that is connected too, as a page takes it."""
        kind, body = self.window.ask("PeerConnect", ["PeerConnectSuccess", "PeerConnectFailure"], cid=self.cid, peer_cid=peer, udp_mode="Enabled",
                                     session_security_settings=SECURITY, peer_session_password=None, turn=None)
        if kind == "PeerConnectFailure" and not body["message"].startswith("Already connected to peer"):
            raise Failed(f"{self.name}: PeerConnect was refused: {body['message']}")

    def meets(self, other):
        """Asks `other`, who accepts in a page of their own; then they connect, as two people do."""
        asked = self.window.send("PeerRegister", cid=self.cid, peer_cid=other.cid, session_security_settings=SECURITY,
                                 connect_after_register=False, peer_session_password=None)
        other.window.wait("request to connect", lambda k, b: k == "PeerRegisterNotification" and b["peer_cid"] == self.cid, 60)
        other.window.ask("PeerRegister", ["PeerRegisterSuccess"], cid=other.cid, peer_cid=self.cid, session_security_settings=SECURITY,
                         connect_after_register=False, peer_session_password=None)
        kind, body = self.window.wait("answer to it", lambda k, b: b.get("request_id") == asked, 60)
        if kind != "PeerRegisterSuccess":
            raise Failed(f"{self.name}: {kind}: {body.get('message', body)}")
        self.dial(other.cid)

    def offers_its_line(self, **changes):
        """What this person's page sends for their own computer's sharing, and what the agent then says of it."""
        held = self.window.ask("GetVpnOffer", ["VpnOffer"], cid=self.cid)[1]["offer"]
        return self.window.ask("SetVpnOffer", ["VpnOffer"], offer={**held, **changes}, cid=self.cid)[1]

    def lends_to(self, people, total_kbps, per_person_kbps, **more):
        said = self.offers_its_line(enabled=True, to={"Chosen": {"people": people, "rooms": []}},
                                    limits={"total_kbps": total_kbps, "per_person_kbps": per_person_kbps}, **more)
        if said["state"] != "On":
            raise Failed(f"{self.name} does not lend its line: {said}")

    def agree_to(self, server):
        """Once the page lists that person's computer: the agreement names what was shown of it."""
        shown = lambda v: next((s for s in v["offered"] if s["cid"] == server and s["source"] == "Person"), None)
        row = shown(self.vpn_until("offered that person's computer", shown, 90))
        said = self.vpn("VpnAct", action={"AgreePerson": {"cid": server, "identity": row["identity"], "records": row["records"]}})
        if not shown(said)["agreed"]:
            raise Failed(f"{self.name}: the agreement was not kept")
        return said

    def vpn_until(self, what, holds, seconds):
        """The first view `holds` is true of. Asked again each second: what the page is told
        between two answers is the same view."""
        until = time.monotonic() + seconds
        while True:
            view = self.vpn("GetVpnSettings")
            if holds(view):
                return view
            if time.monotonic() > until:
                seen = {k: view[k] for k in ("support", "offered", "workspace_agreed", "status")}
                raise Failed(f"not {what} after {seconds} s: {seen}")
            time.sleep(1)


if __name__ == "__main__":
    admin = Person(**ADMIN)
    admin.open(60)
    admin.sign_up()
    print("the admin signed up")

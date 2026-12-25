#!/usr/bin/env python3
"""What an admin does in Workspace settings, Network: adds the workspace's own TURN server, through
the agent's local socket as a window would. The secret and the password are read from files.
Standard library only (Python keeps 64-bit account ids whole, which JSON in Node does not).

  admin.py <port of the agent> <account's password file> <label> <turn URL> <TURN secret file>
"""
import base64, json, os, socket, struct, sys, uuid


class Window:
    """One WebSocket to the agent on loopback (RFC 6455), JSON frames both ways."""

    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=30)
        at = f"127.0.0.1:{port}"
        self.s.sendall((f"GET / HTTP/1.1\r\nHost: {at}\r\nOrigin: http://{at}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\n\r\n").encode())
        head = b""
        while not head.endswith(b"\r\n\r\n"):
            head += self.exactly(1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise SystemExit(f"the agent refused the window: {head.split(chr(13).encode())[0].decode()}")

    def exactly(self, n):
        got = b""
        while len(got) < n:
            more = self.s.recv(n - len(got))
            if not more:
                raise SystemExit("the agent closed the window")
            got += more
        return got

    def frame(self, opcode, body):
        size = bytes([0x80 | len(body)]) if len(body) < 126 else b"\xfe" + struct.pack("!H", len(body)) if len(body) < 65536 else b"\xff" + struct.pack("!Q", len(body))
        mask = os.urandom(4)
        self.s.sendall(bytes([0x80 | opcode]) + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(body)))

    def read(self):
        """The next whole message, answering pings."""
        whole = b""
        while True:
            first, size = self.exactly(2)
            size &= 0x7F
            if size > 125:
                size = struct.unpack("!H", self.exactly(2))[0] if size == 126 else struct.unpack("!Q", self.exactly(8))[0]
            body = self.exactly(size)
            opcode = first & 0x0F
            if opcode == 9:
                self.frame(10, body)
            elif opcode == 8:
                raise SystemExit("the agent closed the window")
            elif opcode in (0, 1, 2):
                whole += body
                if first & 0x80:
                    return json.loads(whole)

    def ask(self, name, fields, answers):
        """Sends request `name`; the first of `answers` that arrives, as (its name, its fields)."""
        self.frame(2, json.dumps({"Request": {name: {"request_id": str(uuid.uuid4()), **fields}}}).encode())
        while True:
            kind, body = next(iter(self.read().get("Response", {"": None}).items()))
            if kind in answers:
                return kind, body


def workspace_answer(notice):
    """The workspace's own answer inside a message, or None for anything else."""
    try:
        return json.loads(bytes(notice["message"]))["Response"]["WorkspaceTurn"]
    except (KeyError, TypeError, ValueError):
        return None


def main():
    port, password, label, url, secret = sys.argv[1:]
    window = Window(int(port))
    _, held = window.ask("GetSessions", {}, ["GetSessionsResponse"])
    (cid,) = [s["cid"] for s in held["sessions"]]
    proof = {"Password": list(open(password, "rb").read().strip())}
    kind, body = window.ask("ConnectionManagement", {"management_command": {"AttachSession": {"session_cid": cid, "proof": proof, "security_key": False}}},
                            ["SessionAttached", "AttachSessionFailure", "ConnectionManagementFailure"])
    if kind != "SessionAttached":
        raise SystemExit(f"the window was not let in: {kind}: {body.get('message', body)}")
    server = {"label": label, "urls": [url], "region": None, "country": None, "priority": "OnlyOurs", "enabled": True,
              "credential_lifetime_secs": 3600, "credentials": {"SharedSecret": {"secret": open(secret).read().strip()}}}
    request = json.dumps({"Request": {"WorkspaceTurn": {"Add": {"server": server}}}}).encode()
    kind, body = window.ask("Message", {"message": list(request), "cid": cid, "peer_cid": None, "security_level": "Standard"},
                            ["MessageNotification", "MessageSendFailure"])
    while kind == "MessageNotification" and workspace_answer(body) is None:
        kind, body = next(iter(window.read().get("Response", {"": None}).items()))
    answer = workspace_answer(body) if kind == "MessageNotification" else None
    names = [s["label"] for s in (answer or {}).get("Servers", {}).get("servers", []) if s["enabled"] and s["has_credentials"]]
    if label not in names:
        raise SystemExit(f"the workspace did not take the TURN server: {answer or body}")
    print(f"the workspace offers {label}")


if __name__ == "__main__":
    main()

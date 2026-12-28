"""One window on an agent: JSON over a loopback WebSocket, as the page's frames are, read by a
thread into an inbox so what arrives while another answer is awaited is kept. Standard library
only; Python keeps 64-bit account ids whole, which JSON in Node does not."""
import base64, ctypes, json, os, socket, struct, threading, time, uuid


class Failed(Exception):
    pass


def runs_as(port):
    """The user the agent listening on loopback `port` runs as, seen from the calling thread."""
    with open("/proc/thread-self/net/tcp") as sockets:
        for line in sockets:
            fields = line.split()
            if fields[3] == "0A" and int(fields[1].rpartition(":")[2], 16) == port:
                return int(fields[7])
    raise ConnectionRefusedError(f"nothing listens on port {port}")


def dial(port, netns):
    """A connection to loopback, in network namespace `netns` when it is not None. It is one of the
    person's the agent runs for: an agent takes no other user's. Only the thread that opens it goes
    there and becomes them (setfsuid(2), which the socket's owner is taken from)."""
    held = {}

    def go():
        try:
            if netns is not None:
                with open(f"/run/netns/{netns}") as there:
                    os.setns(there.fileno(), os.CLONE_NEWNET)
            ctypes.CDLL(None).setfsuid(runs_as(port))
            held["socket"] = socket.create_connection(("127.0.0.1", port), timeout=30)
        except OSError as why:
            held["why"] = why

    opener = threading.Thread(target=go)
    opener.start()
    opener.join()
    if "why" in held:
        raise Failed(f"no agent answers on port {port}: {held['why']}")
    return held["socket"]


class Window:
    """`origin`: what the window says it was loaded from; None for a program on this computer."""

    def __init__(self, port, who, origin, netns):
        self.who, self.inbox, self.arrived, self.ended = who, [], threading.Condition(), None
        self.sending = threading.Lock()
        self.s = dial(port, netns)
        said = "" if origin is None else f"Origin: {origin}\r\n"
        self.s.sendall((f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{said}Upgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\n\r\n").encode())
        head = b""
        while not head.endswith(b"\r\n\r\n"):
            head += self._exactly(1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise Failed(f"{who}: the agent refused the window: {head.splitlines()[0].decode()}")
        self.s.settimeout(None)
        threading.Thread(target=self._read_all, daemon=True).start()

    def _exactly(self, n):
        got = b""
        while len(got) < n:
            more = self.s.recv(n - len(got))
            if not more:
                raise ConnectionError("the agent closed the window")
            got += more
        return got

    def _frame(self, opcode, body):
        n = len(body)
        size = bytes([0x80 | n]) if n < 126 else b"\xfe" + struct.pack("!H", n) if n < 65536 else b"\xff" + struct.pack("!Q", n)
        mask = os.urandom(4)
        with self.sending:
            self.s.sendall(bytes([0x80 | opcode]) + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(body)))

    def _message(self):
        whole = b""
        while True:
            first, size = self._exactly(2)
            size &= 0x7F
            if size > 125:
                size = struct.unpack("!H", self._exactly(2))[0] if size == 126 else struct.unpack("!Q", self._exactly(8))[0]
            body, opcode = self._exactly(size), first & 0x0F
            if opcode == 9:
                self._frame(10, body)
            elif opcode == 8:
                raise ConnectionError("the agent closed the window")
            elif opcode in (0, 1, 2):
                whole += body
                if first & 0x80:
                    return json.loads(whole)

    def _read_all(self):
        try:
            while True:
                answer = self._message().get("Response")
                if isinstance(answer, dict) and all(isinstance(body, dict) for body in answer.values()):
                    with self.arrived:
                        self.inbox.append(next(iter(answer.items())))
                        self.arrived.notify_all()
        except (OSError, ValueError) as why:
            with self.arrived:
                self.ended = why
                self.arrived.notify_all()

    def send(self, name, **fields):
        request_id = str(uuid.uuid4())
        self._frame(2, json.dumps({"Request": {name: {"request_id": request_id, **fields}}}).encode())
        return request_id

    def wait(self, what, match, seconds):
        """Takes the first message `match(kind, body)` holds for out of the inbox."""
        until = time.monotonic() + seconds
        with self.arrived:
            while True:
                for i, (kind, body) in enumerate(self.inbox):
                    if match(kind, body):
                        return self.inbox.pop(i)
                left = until - time.monotonic()
                if self.ended or left <= 0:
                    seen = ", ".join(sorted({k for k, _ in self.inbox})) or "nothing"
                    raise Failed(f"{self.who}: no {what} in {seconds} s ({self.ended or 'the window is open'}); unread: {seen}")
                self.arrived.wait(left)

    def ask(self, name, answers, seconds=60, **fields):
        """Sends `name`; the first of `answers` to this request, or a failure naming the refusal."""
        mine = self.send(name, **fields)
        kind, body = self.wait(f"answer to {name}", lambda k, b: b.get("request_id") == mine and (k in answers or k.endswith("Failure")), seconds)
        if kind not in answers:
            raise Failed(f"{self.who}: {name} was refused: {kind}: {body.get('message', body.get('reason', body))}")
        return kind, body

    def workspace(self, cid, request, answer, seconds=60):
        """A request to the workspace server on session `cid`, and the `answer` it sent back. The
        workspace protocol has no request ids: the page matches the session and the kind too."""
        payload = json.dumps({"Request": request}).encode()
        mine = self.send("Message", message=list(payload), cid=cid, peer_cid=None, security_level="Standard")
        found = {}

        def answers(kind, body):
            if kind == "MessageSendFailure" and body.get("request_id") == mine:
                found["why"] = body.get("message")
            if kind == "MessageNotification" and body["cid"] == cid:
                try:
                    said = json.loads(bytes(body["message"]))["Response"]
                except (KeyError, TypeError, ValueError):
                    return False
                if isinstance(said, dict) and answer in said:
                    found["said"] = said[answer]
                elif isinstance(said, dict) and "Error" in said:
                    found["why"] = said["Error"]
            return bool(found)

        self.wait(f"{answer} from the workspace", answers, seconds)
        if "why" in found:
            raise Failed(f"{self.who}: the workspace refused: {found['why']}")
        return found["said"]

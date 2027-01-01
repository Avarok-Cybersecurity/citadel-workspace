#!/usr/bin/env python3
"""The network around the hosts of these tests: a resolver, STUN, an echo, a web page, and the canaries.
Standard library only; addresses and ports come from the command line.

  net.py serve <log> [--dns PORT [--name NAME=ADDRESS[,ADDRESS]]...] [--stun PORT]... [--echo PORT] [--web PORT]
  net.py ask <address> <port> <count> <seconds between> [--device DEV]   exit 0: at least 80% answered
  net.py fetch <address> <port> <seconds>                                reads what the web page's /flood sends; prints kbit/s
  net.py look <name>                                                     asks this machine's resolver
  net.py canary <address> <port> [--device DEV]                          sends three, expects nothing
"""
import argparse, http.server, ipaddress, os, selectors, socket, struct, sys, threading, time

MAGIC = 0x2112A442


def stun_answer(data, peer):
    """A binding response (RFC 8489) naming `peer`, or None for anything but a binding request."""
    if len(data) < 20:
        return None
    kind, _, cookie = struct.unpack("!HHI", data[:8])
    if kind != 0x0001 or cookie != MAGIC:
        return None
    ip = ipaddress.ip_address(peer[0])
    ip = getattr(ip, "ipv4_mapped", None) or ip
    key = struct.pack("!I", MAGIC) + data[8:20]
    masked = bytes(a ^ b for a, b in zip(ip.packed, key))
    value = struct.pack("!BBH", 0, 1 if ip.version == 4 else 2, peer[1] ^ (MAGIC >> 16)) + masked
    attribute = struct.pack("!HH", 0x0020, len(value)) + value
    return struct.pack("!HHI", 0x0101, len(attribute), MAGIC) + data[8:20] + attribute


def dns_question(data):
    """(name, type, the question's bytes) of a one-question query, or None."""
    if len(data) < 17 or data[2] & 0x80 or struct.unpack("!H", data[4:6])[0] != 1:
        return None
    labels, at = [], 12
    while at < len(data) and data[at]:
        labels.append(data[at + 1:at + 1 + data[at]].decode("ascii", "replace").lower())
        at += 1 + data[at]
    if at + 5 > len(data):
        return None
    return ".".join(labels), struct.unpack("!H", data[at + 1:at + 3])[0], data[12:at + 5]


def dns_answer(data, names):
    """The addresses `names` gives the name asked for; no data for its other types; NXDOMAIN for
    any other name."""
    asked = dns_question(data)
    if asked is None:
        return None
    version = {1: 4, 28: 6}.get(asked[1])
    packed = [ip.packed for ip in names.get(asked[0], []) if ip.version == version]
    records = b"".join(b"\xc0\x0c" + struct.pack("!HHIH", asked[1], 1, 1, len(ip)) + ip for ip in packed)
    flags = 0x8580 if asked[0] in names else 0x8583
    return data[:2] + struct.pack("!HHHHH", flags, 1, len(packed), 0, 0) + asked[2] + records


class Page(http.server.BaseHTTPRequestHandler):
    """Tells each visitor the address it came from: what an outside website sees."""

    def do_GET(self):
        if self.path == "/flood":
            return self.flood()
        body = f"saw {self.client_address[0]}\n".encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def flood(self):
        """As much as the way to the visitor takes, until it leaves."""
        self.send_response(200)
        self.end_headers()
        try:
            while True:
                self.wfile.write(bytes(65536))
        except OSError:
            pass

    def log_message(self, *_):
        pass


class Web(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6


def udp_socket(port):
    s = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
    s.bind(("::", port))
    return s


def serve(args):
    sel = selectors.DefaultSelector()
    if args.dns:
        names = {name: [ipaddress.ip_address(a) for a in at.split(",")] for name, at in (n.split("=") for n in args.name)}
        sel.register(udp_socket(args.dns), selectors.EVENT_READ, lambda d, p: dns_answer(d, names))
    for port in args.stun:
        sel.register(udp_socket(port), selectors.EVENT_READ, stun_answer)
    if args.echo:
        sel.register(udp_socket(args.echo), selectors.EVENT_READ, lambda d, p: d + b" " + p[0].encode())
    if args.web:
        threading.Thread(target=Web(("::", args.web), Page).serve_forever, daemon=True).start()
    with open(args.log, "a", buffering=1) as log:
        log.write("serving\n")
        while True:
            for key, _ in sel.select():
                data, peer = key.fileobj.recvfrom(2048)
                port = key.fileobj.getsockname()[1]
                log.write(f"{time.time():.3f} port {port} from {peer[0]} {peer[1]} {dns_question(data) and dns_question(data)[0] or ''}\n")
                answer = key.data(data, peer)
                if answer:
                    key.fileobj.sendto(answer, peer)


def client(address, device):
    s = socket.socket(socket.AF_INET6 if ":" in address else socket.AF_INET, socket.SOCK_DGRAM)
    if device:
        s.setsockopt(socket.SOL_SOCKET, 25, device.encode())  # SO_BINDTODEVICE, which needs no privilege
    return s


def ask(args):
    """Each answer must repeat the question; the address the target saw is printed."""
    good, seen = 0, set()
    for n in range(args.count):
        question = f"{os.getpid()}-{n}".encode()
        with client(args.address, args.device) as s:
            s.settimeout(2)
            try:
                s.sendto(question, (args.address, args.port))
                answer = s.recvfrom(2048)[0].split(b" ")
                if answer[0] == question:
                    good += 1
                    seen.add(answer[1].decode())
            except OSError as why:
                print(f"{args.address}: {why}", file=sys.stderr)
        time.sleep(args.every)
    print(f"answered {good} of {args.count}; the target saw {','.join(sorted(seen)) or 'nobody'}")
    return 0 if good * 5 >= args.count * 4 else 1


def mapped(args):
    """One socket, asked about by a STUN server on each port: the address and port each of them saw."""
    with client(args.address, None) as s:
        s.settimeout(3)
        for port in args.port:
            s.sendto(struct.pack("!HHI", 0x0001, 0, MAGIC) + os.urandom(12), (args.address, port))
            said = s.recvfrom(2048)[0]
            at, = struct.unpack("!H", said[26:28])
            print(f"{ipaddress.ip_address(struct.unpack('!I', said[28:32])[0] ^ MAGIC)}:{at ^ (MAGIC >> 16)}")
    return 0


def fetch(args):
    """Counted from a second in, so that a full bucket at the start is not taken for the rate."""
    got, began = 0, None
    try:
        with socket.create_connection((args.address, args.port), timeout=5) as s:
            s.sendall(b"GET /flood HTTP/1.0\r\n\r\n")
            until = time.monotonic() + 1 + args.seconds
            while (now := time.monotonic()) < until:
                n = len(s.recv(65536))
                if n == 0:
                    break
                if now >= until - args.seconds:
                    began = began or now
                    got += n
    except OSError as why:
        print(f"{args.address}: {why}", file=sys.stderr)
    print(round(got * 8 / 1000 / (time.monotonic() - began)) if began else 0)
    return 0


def look(args):
    """Asks this machine's resolver for a name, as any program does. No answer is not an error."""
    try:
        print(", ".join(sorted({a[4][0] for a in socket.getaddrinfo(args.name, 80)})))
    except OSError as why:
        print(f"{args.name}: {why}")
    return 0


def canary(args):
    """A refusal by the machine's own firewall is what a working block looks like, so not an error."""
    for _ in range(3):
        for kind in (socket.SOCK_DGRAM, socket.SOCK_STREAM):
            s = socket.socket(socket.AF_INET6 if ":" in args.address else socket.AF_INET, kind)
            with s:
                if args.device:
                    s.setsockopt(socket.SOL_SOCKET, 25, args.device.encode())
                s.settimeout(0.5)
                try:
                    s.connect((args.address, args.port))
                    s.send(b"canary")
                except OSError as why:
                    print(f"canary to {args.address} port {args.port}: {why}")
    return 0


def main():
    top = argparse.ArgumentParser()
    verbs = top.add_subparsers(dest="verb", required=True)
    s = verbs.add_parser("serve")
    s.add_argument("log")
    s.add_argument("--dns", type=int)
    s.add_argument("--name", action="append", default=[])
    s.add_argument("--stun", type=int, action="append", default=[])
    s.add_argument("--echo", type=int)
    s.add_argument("--web", type=int)
    a = verbs.add_parser("ask")
    a.add_argument("address"), a.add_argument("port", type=int), a.add_argument("count", type=int), a.add_argument("every", type=float)
    c = verbs.add_parser("canary")
    c.add_argument("address"), c.add_argument("port", type=int)
    f = verbs.add_parser("fetch")
    f.add_argument("address"), f.add_argument("port", type=int), f.add_argument("seconds", type=float)
    m = verbs.add_parser("mapped")
    m.add_argument("address"), m.add_argument("port", type=int, nargs="+")
    k = verbs.add_parser("look")
    k.add_argument("name")
    for v in (a, c):
        v.add_argument("--device")
    args = top.parse_args()
    return {"serve": serve, "ask": ask, "canary": canary, "fetch": fetch, "look": look, "mapped": mapped}[args.verb](args)


if __name__ == "__main__":
    sys.exit(main())

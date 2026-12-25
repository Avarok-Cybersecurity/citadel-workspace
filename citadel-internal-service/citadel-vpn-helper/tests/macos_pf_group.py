"""Whether pf on macOS recognises a socket by the group it was made under (vpn plan 06 6.4).

A root process makes sockets while its effective group is one nobody has, and passes them to a
process of an ordinary user. With everything else to the same places blocked, those sockets must
get through and that process's own must not. Without the group rule nothing may.

As root, on a machine that is thrown away: it turns pf on and loads an anchor. The rules name
only the addresses and ports used here, so the runner keeps its own connections.
"""

import json
import os
import pwd
import signal
import socket
import struct
import subprocess
import sys

GROUP = 4350
ANCHOR = "com.apple/250.CitadelVPN"
IP_BOUND_IF = 25  # netinet/in.h
HERE = {socket.AF_INET: "198.51.100.77", socket.AF_INET6: "2001:db8:77::77"}
OUTSIDE = "1.1.1.1"
ECHO, MADE_IN_GROUP, MADE_PLAIN = 47001, 47002, 47003
WAIT = 4
NAMES = {socket.AF_INET: "IPv4", socket.AF_INET6: "IPv6"}
KINDS = {socket.SOCK_STREAM: "TCP", socket.SOCK_DGRAM: "UDP"}
# A query for the name servers of the root, to have something a resolver answers.
QUERY = struct.pack(">6H", 7, 0x0100, 1, 0, 0, 0) + b"\0" + struct.pack(">2H", 2, 1)

PASS = f"pass out quick proto {{ tcp udp }} all group {GROUP} flags any keep state (if-bound)"
BLOCK_TO = "block return out quick to {{ {} }}".format(", ".join([*HERE.values(), OUTSIDE]))
BLOCK_FROM = f"block return out quick proto tcp from any port {{ {MADE_IN_GROUP} {MADE_PLAIN} }}"

failures = []


def run(*args, text=None):
    done = subprocess.run(args, input=text, capture_output=True, text=True)
    if done.returncode:
        raise SystemExit(f"{args}: {done.stderr}")
    return done.stdout


def load(*rules):
    run("/sbin/pfctl", "-a", ANCHOR, "-f", "-", text="".join(r + "\n" for r in rules))
    # A state an earlier case made would answer for this one.
    for place in (*HERE.values(), OUTSIDE):
        run("/sbin/pfctl", "-k", "0.0.0.0/0" if "." in place else "::/0", "-k", place)


def expect(what, got, wanted):
    ok = (got == "answered") == wanted
    print(f"{'ok  ' if ok else 'FAIL'} {what}: {got}", flush=True)
    if not ok:
        failures.append(what)


def in_group(family, kind):
    """A socket of this root process, made while its effective group is GROUP."""
    os.setegid(GROUP)
    try:
        return socket.socket(family, kind)
    finally:
        os.setegid(0)


def as_person():
    user = pwd.getpwnam(os.environ["SUDO_USER"])
    os.setgroups([])
    os.setgid(user.pw_gid)
    os.setuid(user.pw_uid)
    assert os.getuid() != 0 and GROUP not in (os.getgid(), *os.getgroups())


class Person:
    """An ordinary user's process that began before any socket did: what it uses it was passed."""

    def __init__(self, work):
        self.ours, theirs = socket.socketpair()
        self.pid = os.fork()
        if self.pid == 0:
            self.ours.close()
            signal.alarm(60)
            try:
                as_person()
                said = work(theirs)
            except OSError as e:
                said = f"{type(e).__name__} {e}"
            theirs.sendall(json.dumps(said).encode())
            os._exit(0)
        theirs.close()
        self.ours.settimeout(60)

    def give(self, sock):
        socket.send_fds(self.ours, [b"s"], [sock.fileno()])
        sock.close()

    def said(self):
        answer = json.loads(self.ours.recv(4096) or b'"ended without a word"')
        os.waitpid(self.pid, 0)
        self.ours.close()
        return answer


def passed(theirs, family, kind):
    _, fds, _, _ = socket.recv_fds(theirs, 16, 1)
    return socket.socket(family, kind, fileno=fds[0])


def exchange(sock, to, kind, say):
    sock.settimeout(WAIT)
    sock.connect(to)
    sock.send(say)
    if to[0] == OUTSIDE and kind == socket.SOCK_STREAM:
        return "answered"  # Connected: both ends' packets passed, and it speaks TLS, not echo.
    return "answered" if sock.recv(512) else "closed"


def reaches(family, kind, to, given, interface=None):
    say = QUERY if to[0] == OUTSIDE else b"x"

    def work(theirs):
        sock = passed(theirs, family, kind) if given else socket.socket(family, kind)
        if interface:
            sock.setsockopt(socket.IPPROTO_IP, IP_BOUND_IF, socket.if_nametoindex(interface))
        return exchange(sock, to, kind, say)

    person = Person(work)
    if given:
        person.give(in_group(family, kind))
    return person.said()


def echo_server(family, kind):
    sock = socket.socket(family, kind)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((HERE[family], ECHO))
    if kind == socket.SOCK_STREAM:
        sock.listen()
    pid = os.fork()
    if pid:
        sock.close()
        return pid
    while True:
        try:
            if kind == socket.SOCK_STREAM:
                conn, _ = sock.accept()
                conn.settimeout(WAIT)
                conn.sendall(conn.recv(64))
                conn.close()
            else:
                data, who = sock.recvfrom(64)
                sock.sendto(data, who)
        except OSError:
            continue


def accepted(family, given, rules_first, rules):
    """Whether what a listener's accepted connection sends arrives. The client is root's and not
    blocked; only the listener's side is."""
    port = MADE_IN_GROUP if given else MADE_PLAIN
    load()

    def work(theirs):
        listener = passed(theirs, family, socket.SOCK_STREAM)
        theirs.sendall(b"r")
        conn, _ = listener.accept()
        theirs.sendall(b"a")
        theirs.settimeout(30)
        theirs.recv(1)
        conn.sendall(b"y")
        conn.settimeout(WAIT)
        conn.recv(1)
        return "sent"

    person = Person(work)
    listener = in_group(family, socket.SOCK_STREAM) if given else socket.socket(family)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((HERE[family], port))
    listener.listen()
    person.give(listener)
    assert person.ours.recv(1) == b"r"
    if rules_first:
        load(*rules)
    client = socket.socket(family)
    client.settimeout(WAIT)
    try:
        client.connect((HERE[family], port))
        assert person.ours.recv(1) == b"a"
        if not rules_first:
            load(*rules)
        person.ours.sendall(b"g")
        return "answered" if client.recv(1) == b"y" else "closed"
    except OSError as e:
        return f"{type(e).__name__} {e}"
    finally:
        client.close()
        os.kill(person.pid, signal.SIGKILL)
        os.waitpid(person.pid, 0)


def shares_port(family):
    """Told, not judged: whether the person's own socket may share a passed one's port."""
    made = in_group(family, socket.SOCK_DGRAM)
    made.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    made.bind((HERE[family], 0))
    port = made.getsockname()[1]

    def work(_):
        own = socket.socket(family, socket.SOCK_DGRAM)
        own.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        own.bind((HERE[family], port))
        return "shares it"

    return Person(work).said()


def cases():
    route = run("/sbin/route", "-n", "get", OUTSIDE)
    physical = next(l.split()[1] for l in route.splitlines() if "interface:" in l)
    for family, here in HERE.items():
        for kind in KINDS:
            yield f"{NAMES[family]} {KINDS[kind]}", family, kind, (here, ECHO), None
    for kind, port in ((socket.SOCK_STREAM, 443), (socket.SOCK_DGRAM, 53)):
        name = f"IPv4 {KINDS[kind]} by {physical}"
        yield name, socket.AF_INET, kind, (OUTSIDE, port), physical


def main():
    print(run("/usr/bin/sw_vers"))
    run("/sbin/ifconfig", "lo0", "inet", HERE[socket.AF_INET], "netmask", "255.255.255.255", "alias")
    run("/sbin/ifconfig", "lo0", "inet6", HERE[socket.AF_INET6], "prefixlen", "128", "alias")
    servers = [echo_server(f, k) for f in HERE for k in KINDS]
    subprocess.run(["/sbin/pfctl", "-E"], check=True, capture_output=True)
    try:
        for name, *where, interface in cases():
            for rules, given, wanted, said in (
                ((), False, True, "no rules, its own socket"),
                ((PASS, BLOCK_TO), True, True, "blocked but for the group, a passed socket"),
                ((PASS, BLOCK_TO), False, False, "blocked but for the group, its own socket"),
                ((BLOCK_TO,), True, False, "control, no group rule, a passed socket"),
            ):
                load(*rules)
                family, kind, to = where
                expect(f"{name}: {said}", reaches(family, kind, to, given, interface), wanted)
        for family in HERE:
            for first in (True, False):
                when = "rules first" if first else "accepted before the rules"
                name = f"{NAMES[family]} accepted connection, {when}"
                both, block = (PASS, BLOCK_FROM), (BLOCK_FROM,)
                expect(f"{name}: a passed listener", accepted(family, True, first, both), True)
                expect(f"{name}: a plain listener", accepted(family, False, first, both), False)
                expect(f"{name}: control, no group rule", accepted(family, True, first, block), False)
            print(f"told {NAMES[family]}: a plain socket on a passed one's port: {shares_port(family)}")
    finally:
        subprocess.run(["/sbin/pfctl", "-a", ANCHOR, "-F", "all"], capture_output=True)
        for pid in servers:
            os.kill(pid, signal.SIGKILL)
    if failures:
        sys.exit("failed:\n  " + "\n  ".join(failures))


if __name__ == "__main__":
    main()

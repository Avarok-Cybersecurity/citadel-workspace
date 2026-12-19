#!/usr/bin/env python3
"""Do large UDP datagrams reach a relay and come back? fly.io's UDP ingress lost most datagrams of
1400 bytes or more, which QUIC (WebTransport) cannot live with. This measures it before the
WebTransport edge is installed. Python's standard library only; nothing is installed.

    udp-echo.py serve <port> <seconds>                       on the relay, as an unprivileged user
    udp-echo.py send <host> <port> [--count N] [--sizes 1200,1400,1472]   from a client

`serve` echoes every datagram back to its sender, with a hard stop after <seconds>, and answers
nothing larger than 1500 bytes or more than 200 datagrams a second (it is no amplifier: an echo is
never larger than what came in). `send` sends <count> datagrams of each size with Don't Fragment
set where the OS allows it, and prints how many came back. Exit status 0 means every size lost at
most 1% (QUIC tolerates loss, but a size that loses most is the fly.io failure).
"""
import argparse
import os
import socket
import sys
import time

MAX_ECHO = 1500
ECHOES_PER_SECOND = 200
PASS_LOSS_PCT = 1.0


def serve(port, seconds):
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
    sock.bind(("::", port))
    end = time.monotonic() + seconds
    window, sent = int(time.monotonic()), 0
    print(f"echoing on udp {port} for {seconds} s", flush=True)
    while (left := end - time.monotonic()) > 0:
        sock.settimeout(left)
        try:
            data, peer = sock.recvfrom(65535)
        except socket.timeout:
            break
        now = int(time.monotonic())
        if now != window:
            window, sent = now, 0
        if len(data) > MAX_ECHO or sent >= ECHOES_PER_SECOND:
            continue
        sent += 1
        sock.sendto(data, peer)
    print("stopped", flush=True)


def dont_fragment(sock, family):
    # Linux: IP_MTU_DISCOVER=10, IP_PMTUDISC_DO=2. macOS: IP_DONTFRAG=28, IPV6_DONTFRAG=62.
    try:
        if sys.platform.startswith("linux") and family == socket.AF_INET:
            sock.setsockopt(socket.IPPROTO_IP, 10, 2)
        elif sys.platform == "darwin":
            sock.setsockopt(*((socket.IPPROTO_IP, 28) if family == socket.AF_INET else (socket.IPPROTO_IPV6, 62)), 1)
        return True
    except OSError:
        return False


def send(host, port, count, sizes):
    family, _, _, _, address = socket.getaddrinfo(host, port, type=socket.SOCK_DGRAM)[0]
    sock = socket.socket(family, socket.SOCK_DGRAM)
    df = dont_fragment(sock, family)
    print(f"to {address[0]} udp {port}, Don't Fragment {'set' if df else 'NOT set'}")
    worst = 0.0
    for size in sizes:
        tag = os.urandom(4)
        back = set()
        for i in range(count):
            sock.sendto(tag + i.to_bytes(4, "big") + bytes(size - 8), address)
            time.sleep(1 / 100)  # 100 a second, under the server's cap
        deadline = time.monotonic() + 2
        while (left := deadline - time.monotonic()) > 0:
            sock.settimeout(left)
            try:
                data, _ = sock.recvfrom(65535)
            except socket.timeout:
                break
            except OSError as e:  # EMSGSIZE: the local path MTU is below this size
                print(f"  {size:5d} bytes: {e}")
                break
            if data[:4] == tag and len(data) == size:
                back.add(int.from_bytes(data[4:8], "big"))
        loss = 100.0 * (count - len(back)) / count
        worst = max(worst, loss)
        print(f"  {size:5d} bytes: {len(back):4d}/{count} back, {loss:5.1f}% lost")
    return 0 if worst <= PASS_LOSS_PCT else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)
    s = sub.add_parser("serve")
    s.add_argument("port", type=int)
    s.add_argument("seconds", type=int)
    c = sub.add_parser("send")
    c.add_argument("host")
    c.add_argument("port", type=int)
    c.add_argument("--count", type=int, default=200)
    c.add_argument("--sizes", default="1200,1400,1472")
    args = parser.parse_args()
    if args.mode == "serve":
        if not 1 <= args.seconds <= 900:
            raise SystemExit("seconds is 1 to 900")
        serve(args.port, args.seconds)
        return 0
    return send(args.host, args.port, args.count, [int(s) for s in args.sizes.split(",")])


if __name__ == "__main__":
    sys.exit(main())

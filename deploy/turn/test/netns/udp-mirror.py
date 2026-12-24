#!/usr/bin/env python3
"""A UDP mirror for the VPN proof's namespace tests: what address and port did a datagram arrive from?
Python's standard library only; never run outside a test's network namespace.

    udp-mirror.py serve <port> <seconds>               answers each datagram with "<ip> <port>" of its sender
    udp-mirror.py send <ip> <port> <source-port>       prints that answer, or exits 1 when none comes back
"""
import socket
import sys
import time


def serve(port, seconds):
    sock = socket.socket(socket.AF_INET6, socket.SOCK_DGRAM)
    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
    sock.bind(("::", port))
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        sock.settimeout(max(0.1, end - time.monotonic()))
        try:
            _, sender = sock.recvfrom(64)
        except socket.timeout:
            continue
        host = sender[0].removeprefix("::ffff:")
        try:
            sock.sendto(f"{host} {sender[1]}".encode(), sender)
        except OSError:
            pass  # no route back: an untranslated source, which is what a control shows


def send(host, port, source_port):
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.bind(("::" if family == socket.AF_INET6 else "0.0.0.0", source_port))
    sock.settimeout(1.0)
    for _ in range(3):
        sock.sendto(b"vpn-proof", (host, port))
        try:
            answer, _ = sock.recvfrom(128)
        except socket.timeout:
            continue
        print(answer.decode())
        return 0
    print("none")
    return 1


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "serve":
        serve(int(sys.argv[2]), float(sys.argv[3]))
    elif len(sys.argv) == 5 and sys.argv[1] == "send":
        sys.exit(send(sys.argv[2], int(sys.argv[3]), int(sys.argv[4])))
    else:
        sys.exit(__doc__)

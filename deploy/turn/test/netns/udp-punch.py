#!/usr/bin/env python3
"""Both ends of a hole punch for the VPN proof's namespace tests: each sends first, from a port the
other was told, and waits for the other's datagram. Python's standard library only; never run
outside a test's network namespace.

    udp-punch.py <own-port> <peer-ip> <peer-port> <seconds>    exits 0 once the peer is heard, 1 if never
"""
import socket
import sys
import time


def punch(own_port, host, port, seconds):
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.bind(("::" if family == socket.AF_INET6 else "0.0.0.0", own_port))
    sock.settimeout(0.2)
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        sock.sendto(b"vpn-proof-punch", (host, port))
        try:
            _, sender = sock.recvfrom(64)
        except socket.timeout:
            continue
        if sender[0] == host and sender[1] == port:
            # Answer once more, so the peer hears us even if it started later.
            sock.sendto(b"vpn-proof-punch", (host, port))
            print(f"heard {host} {port}")
            return 0
    return 1


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    sys.exit(punch(int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), float(sys.argv[4])))

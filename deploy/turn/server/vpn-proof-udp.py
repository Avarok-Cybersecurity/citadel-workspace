#!/usr/bin/env python3
"""The VPN proof client's two UDP checks of step 2a (deploy/turn/vpn-proof-runbook.md), on turn2,
through its tunnel. Python's standard library only; nothing is installed for them.

    vpn-proof-udp.py stun <address>    a STUN binding request to <address>:3478 (a destination
                                       port coturn's raw chain marks untracked)
    vpn-proof-udp.py dns <address>     a DNS query for example.com to <address>:53, sent FROM
                                       port 50000 (a source port coturn's raw chain marks untracked)

Each prints "answered" or "no answer" and exits 0 or 1. Addresses are literal: they are targets.
"""
import os
import socket
import struct
import sys

STUN_PORT = 3478
DNS_PORT = 53
SOURCE_PORT = 50000
MAGIC = 0x2112A442


def exchange(address, port, payload, source_port, accepts):
    family = socket.AF_INET6 if ":" in address else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.bind(("::" if family == socket.AF_INET6 else "0.0.0.0", source_port))
    sock.settimeout(2.0)
    for _ in range(3):
        sock.sendto(payload, (address, port))
        try:
            answer, _ = sock.recvfrom(2048)
        except socket.timeout:
            continue
        if accepts(answer):
            return True
    return False


def stun(address):
    tid = os.urandom(12)
    request = struct.pack("!HHI", 0x0001, 0, MAGIC) + tid
    return exchange(address, STUN_PORT, request, 0, lambda a: len(a) >= 20 and a[0:2] == b"\x01\x01" and a[8:20] == tid)


def dns(address):
    qid = os.urandom(2)
    question = b"".join(bytes([len(p)]) + p for p in (b"example", b"com")) + b"\x00" + struct.pack("!HH", 1, 1)
    query = qid + struct.pack("!HHHHH", 0x0100, 1, 0, 0, 0) + question
    return exchange(address, DNS_PORT, query, SOURCE_PORT, lambda a: len(a) >= 12 and a[0:2] == qid and (a[2] & 0x80) != 0)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("stun", "dns"):
        sys.exit(__doc__)
    ok = (stun if sys.argv[1] == "stun" else dns)(sys.argv[2])
    print("answered" if ok else "no answer")
    sys.exit(0 if ok else 1)

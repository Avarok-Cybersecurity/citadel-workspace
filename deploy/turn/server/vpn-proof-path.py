#!/usr/bin/env python3
"""One end of the direct path between the VPN proof's two relays, as the agents' hole punch makes it
(deploy/turn/vpn-proof-path.sh runs both ends at once). Standard library only; nothing is installed,
opened or left behind.

    vpn-proof-path.py <own address> <peer address> <port> <token> <seconds>

Sends from <port> to the peer's <port> and listens there: the firewall admits the peer's packets
only as answers to this end's own. Exits 0 once the peer was heard AND says it heard this end.
"""
import socket
import sys
import time


def punch(own, peer, port, token, seconds):
    family = socket.AF_INET6 if ":" in own else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.bind((own, port))
    sock.settimeout(0.2)
    hello, heard = (f"{token} {word}".encode() for word in ("hello", "heard"))
    got = confirmed = False
    lingering = None
    deadline = time.monotonic() + seconds
    while time.monotonic() < (lingering or deadline):
        sock.sendto(heard if got else hello, (peer, port))
        try:
            data, source = sock.recvfrom(256)
        except OSError:  # nothing yet, or the peer's end has not started
            time.sleep(0.05)
            continue
        if source[0] != peer or data not in (hello, heard):
            continue
        got = True
        if data == heard and not confirmed:
            confirmed = True
            lingering = time.monotonic() + 1.5  # the peer still needs this end's "heard"
        time.sleep(0.05)
    return got, confirmed


if __name__ == "__main__":
    if len(sys.argv) != 6:
        sys.exit(__doc__)
    got, confirmed = punch(sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], float(sys.argv[5]))
    print("both ways" if confirmed else "hears the peer, which does not hear it" if got else "hears nothing from the peer")
    sys.exit(0 if confirmed else 1)

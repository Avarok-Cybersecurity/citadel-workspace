#!/usr/bin/env python3
"""One connection to a local agent on each way in that needs no browser.

  ways.py <port> <allowed origin>      prints one JSON object: way -> "served" | "refused: ..."

"served" means the agent's first message arrived. Standard library only, so any user can run it.
"""
import base64, json, os, socket, ssl, sys

BRIDGE = "local.avarok.net"

def attempt(port, host, origin, tls):
    try:
        s = socket.create_connection(("127.0.0.1", port), 5)
        s.settimeout(5)
        if tls:
            c = ssl.create_default_context()
            c.check_hostname, c.verify_mode = False, ssl.CERT_NONE
            s = c.wrap_socket(s, server_hostname=host)
        lines = ["GET / HTTP/1.1", f"Host: {host}:{port}", "Upgrade: websocket", "Connection: Upgrade",
                 "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: " + base64.b64encode(os.urandom(16)).decode()]
        if origin:
            lines.append("Origin: " + origin)
        s.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        f = s.makefile("rb")
        status = f.readline().decode(errors="replace").strip()
        if " 101 " not in status + " ":
            return f"refused: {status or 'closed'}"
        while f.readline().strip():
            pass
        head = f.read(2)
        if len(head) < 2:
            return "refused: closed"
        size = head[1] & 127
        if size == 126:
            size = int.from_bytes(f.read(2), "big")
        elif size == 127:
            size = int.from_bytes(f.read(8), "big")
        body = f.read(size)
        if head[0] & 15 == 8:
            return f"refused: close {int.from_bytes(body[:2], 'big')}, reason {body[2:]!r}"
        return "served"
    except (OSError, ssl.SSLError) as e:
        return f"refused: {type(e).__name__}"

port, origin = int(sys.argv[1]), sys.argv[2]
print(json.dumps({
    "native": attempt(port, "127.0.0.1", None, False),
    "bridge": attempt(port, BRIDGE, origin, True),
}))

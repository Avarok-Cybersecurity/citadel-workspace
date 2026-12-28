#!/usr/bin/env python3
"""One connection to a local agent on each way in that needs no browser.

  ways.py <port> <allowed origin> <pq-handshake>   prints one JSON object: way -> "served" | "refused: ..."

"served" means the agent's first message arrived. "native" is plain, with the standard library.
"bridge" is TLS through tools/pq-handshake: the agent takes a post-quantum key exchange alone, and
Python's ssl offers none on the runners.
"""
import base64, json, os, socket, subprocess, sys

BRIDGE = "local.avarok.net"

def native(port):
    try:
        s = socket.create_connection(("127.0.0.1", port), 5)
        s.settimeout(5)
        lines = ["GET / HTTP/1.1", f"Host: 127.0.0.1:{port}", "Upgrade: websocket", "Connection: Upgrade",
                 "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: " + base64.b64encode(os.urandom(16)).decode()]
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
    except (ConnectionResetError, BrokenPipeError):
        return "refused: closed"
    except OSError as e:
        return f"failed: {type(e).__name__}"

def bridge(tool, port, origin):
    ran = subprocess.run([tool, "first", BRIDGE, str(port), origin], capture_output=True, text=True, timeout=30)
    return ran.stdout.strip() or f"failed: exit {ran.returncode}, {ran.stderr.strip()[-200:]}"

port, origin, tool = int(sys.argv[1]), sys.argv[2], sys.argv[3]
print(json.dumps({"native": native(port), "bridge": bridge(tool, port, origin)}))

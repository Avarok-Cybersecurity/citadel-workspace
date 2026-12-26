"""Says back whatever it is sent, on each `tcp|udp:<port>` given, IPv4 and IPv6. In the network's
namespace: what an answer proves is that the question left by the client's own link."""
import socket, sys, threading


def tcp(port):
    listener = socket.create_server(("::", port), family=socket.AF_INET6, dualstack_ipv6=True)

    def serve(conn):
        while data := conn.recv(64):
            conn.sendall(data)

    while True:
        threading.Thread(target=serve, args=(listener.accept()[0],), daemon=True).start()


def udp(port):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("10.200.0.99", port))
    while True:
        data, who = s.recvfrom(64)
        s.sendto(data, who)


for arg in sys.argv[1:]:
    kind, port = arg.split(":")
    threading.Thread(target={"tcp": tcp, "udp": udp}[kind], args=(int(port),)).start()
print("up", flush=True)

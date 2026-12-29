"""Callers the helper must refuse (tests/linux_callers.rs), each written as what it is, not as how
it could be used. Every one ends by saying `CVH <what the helper answered>`.

    callers.py <case> <helper socket> <greeting, in hex> <a program> [its arguments]
"""

import ctypes
import os
import signal
import socket
import sys
import time

case, path, greeting, program = sys.argv[1:5]
args = sys.argv[4:]


def say(word):
    print(f"CVH {word}", flush=True)


def connected():
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(10)
    s.connect(path)
    return s


def answered(s):
    try:
        s.sendall(bytes.fromhex(greeting))
        # Four bytes of length, then which answer it is: `Welcome` is the first of them.
        return "answered" if s.recv(8)[4:] == bytes(4) else "refused"
    except OSError:
        return "refused"


if case == "itself":
    say(answered(connected()))

elif case == "becomes":  # One process connects and then runs `program`; another keeps the socket.
    s = connected()
    parent = os.getpid()
    if os.fork():
        os.execv(program, args)
    while open(f"/proc/{parent}/comm").read().strip() != os.path.basename(program):
        time.sleep(0.01)
    say("connected")
    say(answered(s))
    os.kill(parent, signal.SIGKILL)

elif case == "ends":  # The process that connected ends; another keeps the socket.
    reads, writes = os.pipe()
    if os.fork() == 0:
        s = connected()
        os.write(writes, str(os.getpid()).encode())
        if os.fork():
            os._exit(0)
        os.close(writes)
        sys.stdin.readline()
        say(answered(s))
        os._exit(0)
    os.wait()
    say(os.read(reads, 16).decode())
    os.close(writes)
    os.read(reads, 1)  # Ends with the one that keeps the socket.

elif case == "debugged":  # `program` started under a debugger of the same user.
    libc = ctypes.CDLL(None, use_errno=True)
    child = os.fork()
    if child == 0:
        libc.ptrace(0, 0, 0, 0)
        os.execv(program, args)
    while True:
        _, status = os.waitpid(child, 0)
        if os.WIFEXITED(status) or os.WIFSIGNALED(status):
            break
        at = os.WSTOPSIG(status)
        libc.ptrace(7, child, 0, 0 if at == signal.SIGTRAP else at)

elif case == "looks":  # What another program of the same user may do to a running `program`.
    pid = int(program)
    libc = ctypes.CDLL(None, use_errno=True)
    say("attached" if libc.ptrace(16, pid, 0, 0) == 0 else "not attached")
    try:
        os.listdir(f"/proc/{pid}/fd")
        say("descriptors seen")
    except OSError:
        say("descriptors hidden")

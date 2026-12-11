#!/usr/bin/env python3
"""Sends the bytes this relay carried, by workspace tag, to the control plane once an hour.

    turn-usage.py send                              (turn-usage.service)
    turn-usage.py sum < log                         the totals of a log, for the tests

Reads only coturn's usage lines, each the bytes of one allocation since its previous line. The tag
is opaque here (control/turn/pool.mjs): no name, member or address leaves this machine. A report is
written down before it is sent and deleted once accepted, and one sent twice counts once there.
"""
import hashlib
import hmac
import json
import os
import pathlib
import re
import subprocess
import sys
import time
import urllib.request

# The control plane takes nothing older (control/turn/usage.mjs OLDEST_SECONDS).
KEPT_SECONDS = 14 * 86400
# The client's side only ("usage:", not "peer usage:"), or every byte would be counted twice.
LINE = re.compile(r"(?<!peer )usage: realm=<[^>]*>, username=<\d+:([0-9a-f]{24})\.[0-9a-f]{24}>, rp=\d+, rb=(\d+), sp=\d+, sb=(\d+)")


def total(lines):
    tags = {}
    for line in lines:
        found = LINE.search(line)
        if found:
            tags[found[1]] = tags.get(found[1], 0) + int(found[2]) + int(found[3])
    return tags


def write_down(state, server):
    cursor = state / "cursor"
    seen = state / "cursor.next"
    seen.unlink(missing_ok=True)
    if cursor.exists():
        seen.write_bytes(cursor.read_bytes())
    log = subprocess.run(
        ["journalctl", "--unit=coturn", "--output=cat", "--no-pager", f"--cursor-file={seen}"],
        check=True, capture_output=True, text=True, errors="replace",
    ).stdout
    tags = total(log.splitlines())
    if tags:
        at = int(time.time())
        pending = state / f"{at}.json.new"
        pending.write_text(json.dumps({"server": server, "at": at, "tags": tags}, separators=(",", ":")))
        pending.rename(state / f"{at}.json")
    if seen.exists():
        seen.replace(cursor)


def deliver(report, url, secret):
    body = report.read_bytes()
    signature = hmac.new(secret, b"citadel-turn-usage\n" + body, hashlib.sha256).hexdigest()
    headers = {"content-type": "application/json", "user-agent": "citadel-turn-usage", "x-citadel-turn-signature": signature}
    with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers, method="POST"), timeout=30) as answer:
        if answer.status != 200:
            raise RuntimeError(f"{url} answered {answer.status}")
    report.unlink()


def main():
    if sys.argv[1:] == ["sum"]:
        print(json.dumps(total(sys.stdin), sort_keys=True))
        return
    if sys.argv[1:] != ["send"]:
        raise SystemExit(__doc__)
    state = pathlib.Path(os.environ["STATE_DIRECTORY"])
    secret = (pathlib.Path(os.environ["CREDENTIALS_DIRECTORY"]) / "secret").read_text().strip().encode()
    write_down(state, os.environ["TURN_SERVER_ID"])
    for report in sorted(state.glob("*.json")):
        if int(report.stem) < time.time() - KEPT_SECONDS:
            print(f"dropped the report of {report.stem}: too old to be taken", file=sys.stderr)
            report.unlink()
            continue
        deliver(report, os.environ["TURN_USAGE_URL"], secret)


main()

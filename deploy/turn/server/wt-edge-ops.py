#!/usr/bin/env python3
"""The WebTransport edge's two timers on a relay (README.md "WebTransport edge").

    wt-edge-ops.py status    every minute: the edge's load and readiness, signed, to WT_STATUS_URL
    wt-edge-ops.py cert      daily: the certificate CI issued for this server's key, if newer
    wt-edge-ops.py check <certificate> <key> <host> <ca-file> [<installed>]
                             whether a certificate may be installed (exit 0) or why not (exit 1)

The certificate is public: CI issues it by DNS-01 for the request this server made, and commits it
(.github/workflows/wt-edge-certs.yml). This fetches it, and installs it only for this server's own
key and name, from a public authority, with more than a day left, and later than the one in place.
The key never leaves this server; a substituted certificate cannot match it.
"""
import calendar
import hashlib
import hmac
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

DAY = 86400
# What the Worker reads a heartbeat as (deploy/tenant-worker): the signature's domain.
STATUS_DOMAIN = b"citadel-wt-edge-status\n"


def openssl(*args, data=None):
    done = subprocess.run(["openssl", *args], input=data, capture_output=True)
    return done.returncode, done.stdout.decode(errors="replace").strip()


def not_after(cert):
    code, out = openssl("x509", "-in", cert, "-noout", "-enddate")
    if code != 0:
        return None
    return calendar.timegm(time.strptime(out.split("=", 1)[1], "%b %d %H:%M:%S %Y %Z"))


def refusal(cert, key, host, ca_file, installed=None):
    """Why `cert` may not be installed, or None when it may."""
    code, names = openssl("x509", "-in", cert, "-noout", "-ext", "subjectAltName")
    if code != 0:
        return "not a certificate"
    listed = {n.strip() for line in names.splitlines()[1:] for n in line.split(",") if n.strip()}
    if listed != {f"DNS:{host}"}:
        return f"it names {sorted(listed)}, not exactly DNS:{host}"
    _, theirs = openssl("x509", "-in", cert, "-noout", "-pubkey")
    code, ours = openssl("pkey", "-in", key, "-pubout")
    if code != 0 or theirs != ours:
        return "it is not for this server's key"
    if openssl("x509", "-in", cert, "-noout", "-checkend", str(DAY))[0] != 0:
        return "it has a day or less left"
    if openssl("verify", "-purpose", "sslserver", "-CAfile", ca_file, "-untrusted", cert, cert)[0] != 0:
        return "no public authority issued it"
    # The placeholder, or an expiring one, is replaced by any acceptable certificate.
    if installed and pathlib.Path(installed).exists() and refusal(installed, key, host, ca_file) is None:
        if not_after(cert) <= not_after(installed):
            return "it is not later than the one in place"
    return None


def ready(tls, host, ca_file):
    """A public certificate for this name and key, with more than a day left: the placeholder is not."""
    return refusal(str(tls / "fullchain.pem"), str(tls / "privkey.pem"), host, ca_file) is None


def local(path):
    with urllib.request.urlopen(os.environ["WT_STATUS_LOCAL"] + path, timeout=5) as answer:
        return answer.read()


def status():
    env = os.environ
    secret = (pathlib.Path(env["CREDENTIALS_DIRECTORY"]) / "secret").read_text().strip().encode()
    try:
        healthy = local("/healthz") == b"ok\n"
        load = json.loads(local("/load"))
    except (OSError, ValueError) as e:
        print(f"the edge does not answer on its status port: {e}", file=sys.stderr)
        healthy, load = False, {"active": 0, "max": 0}
    report = {
        "server": env["WT_SERVER_ID"],
        "at": int(time.time()),
        "active": int(load["active"]),
        "max": int(load["max"]),
        "ready": healthy and ready(pathlib.Path(env["WT_TLS_DIR"]), env["WT_HOST"], env["WT_CA_FILE"]),
    }
    body = json.dumps(report, separators=(",", ":")).encode()
    signature = hmac.new(secret, STATUS_DOMAIN + body, hashlib.sha256).hexdigest()
    headers = {"content-type": "application/json", "user-agent": "citadel-wt-edge-status", "x-citadel-wt-edge-signature": signature}
    request = urllib.request.Request(env["WT_STATUS_URL"], data=body, headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=20) as answer:
        if answer.status != 200:
            raise RuntimeError(f"{env['WT_STATUS_URL']} answered {answer.status}")
    print(f"reported active={report['active']} max={report['max']} ready={report['ready']}")


def cert():
    env = os.environ
    tls = pathlib.Path(env["WT_TLS_DIR"])
    try:
        with urllib.request.urlopen(env["WT_CERT_URL"], timeout=30) as answer:
            fetched = answer.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            print("no certificate has been issued for this server yet")
            return
        raise
    with tempfile.NamedTemporaryFile(dir=tls, prefix=".fetched-", delete=False) as held:
        held.write(fetched)
    candidate = pathlib.Path(held.name)
    try:
        why = refusal(str(candidate), str(tls / "privkey.pem"), env["WT_HOST"], env["WT_CA_FILE"], str(tls / "fullchain.pem"))
        if why:
            print(f"not installed: {why}")
            return
        os.chmod(candidate, 0o640)
        os.chown(candidate, 0, int(subprocess.check_output(["getent", "group", "wt-edge"]).decode().split(":")[2]))
        candidate.replace(tls / "fullchain.pem")
        subprocess.run(["systemctl", "reload", "wt-edge"], check=True)
        print(f"installed a certificate valid until {time.strftime('%Y-%m-%d', time.gmtime(not_after(str(tls / 'fullchain.pem'))))}")
    finally:
        candidate.unlink(missing_ok=True)


def main():
    match sys.argv[1:]:
        case ["status"]:
            status()
        case ["cert"]:
            cert()
        case ["check", certificate, key, host, ca_file, *installed] if len(installed) <= 1:
            why = refusal(certificate, key, host, ca_file, *installed)
            print(why or "acceptable")
            sys.exit(1 if why else 0)
        case _:
            raise SystemExit(__doc__)


main()

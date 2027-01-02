"""The member's computer from outside the page: what a browser on it sees, its network settings,
the administrator's prompt, and what crosses the router it is behind."""
import os, pty, re, select, subprocess, time
from pathlib import Path
from servers import REFUSED
from window import Failed

NAME = os.environ["COMPUTER"]
HELPER = "/usr/libexec/citadel-agent/citadel-vpn-helper"
CALLERS = "/etc/citadel-vpn-helper/callers"
SETTINGS = {
    "links": "ip -o link show | cut -d: -f2",
    "rules": "ip rule show; ip -6 rule show",
    "routes": "ip route show table all; ip -6 route show table all",
    "firewall": "nft list ruleset",
    "resolver": "resolvectl dns; resolvectl domain; resolvectl default-route; readlink /etc/resolv.conf; cat /etc/resolv.conf",
}


def run(*command, check=True):
    done = subprocess.run([str(c) for c in command], capture_output=True, text=True, timeout=120)
    if check and done.returncode != 0:
        raise Failed(f"{' '.join(map(str, command[:6]))} failed: {(done.stderr or done.stdout).strip()[-400:]}")
    return done.stdout


def on_computer(command, *options):
    return run("systemd-run", f"--machine={NAME}", "--quiet", "--pipe", "--wait", "--collect", *options, "sh", "-c", command)


def settings():
    """Everything a tunnel changes on a computer, by name."""
    return {what: on_computer(command) for what, command in SETTINGS.items()}


def differences(before, after):
    found = []
    for what in before:
        old, new = before[what].splitlines(), after[what].splitlines()
        found += [f"{what}: gone: {line}" for line in old if line not in new] + [f"{what}: left: {line}" for line in new if line not in old]
    return found


def no_answer(why):
    """curl's reason, as its last line tells it: 7 is a connection refused or with no way, 28 a wait for nothing."""
    last = why.splitlines()[-1]
    within = re.search(r"curl: \(7\) Failed to connect to \S+ port \d+ after (\d+) ms", last)
    return REFUSED if within and int(within.group(1)) < 1000 else f"no answer: {last}"


def visit(site, family):
    """The address the website saw, asked by name as a browser does, or why there was no answer."""
    try:
        said = on_computer(f"curl -{family} -sS --max-time 15 {site}", "--uid=member")
    except Failed as why:
        return no_answer(str(why))
    return said.strip().removeprefix("saw ").removeprefix("::ffff:")


def on_wire(counter):
    """Packets the router counted under `counter` (../netns/hosts.sh watch_wire)."""
    return int(re.search(r"packets (\d+)", run("ip", "netns", "exec", "cvft-R", "nft", "list", "counter", "inet", "watch", counter)).group(1))


def asked_of_the_old_resolver(name):
    return sum(line.endswith(f" {name}") for line in (Path(os.environ["WORK"]) / "net-D.log").read_text().splitlines())


def agent_pid():
    return on_computer("systemctl show -p MainPID --value member-login").strip()


class Administrator:
    """The person at the computer, who types a password when the system asks for one in a window: theirs, or a wrong one."""

    def __init__(self, knows_it=True):
        self.asked = False
        self.password = Path(os.environ["PASSWORD_FILE"]).read_text().strip() + ("" if knows_it else "-wrong")
        self.terminal, theirs = pty.openpty()
        self.agent = subprocess.Popen(["systemd-run", f"--machine={NAME}", "--quiet", "--pty", "--wait", "--collect", "--uid=member",
                                       "pkttyagent", "--process", agent_pid()], stdin=theirs, stdout=theirs, stderr=theirs, start_new_session=True)
        os.close(theirs)
        time.sleep(3)  # it says nothing once it is registered with polkit

    def look(self, seconds):
        """Answers a prompt that shows within `seconds`."""
        until, seen = time.monotonic() + seconds, ""
        while time.monotonic() < until and not self.asked:
            if select.select([self.terminal], [], [], 0.5)[0]:
                try:
                    seen += os.read(self.terminal, 4096).decode(errors="replace")
                except OSError:
                    return
                if "assword:" in seen:
                    os.write(self.terminal, f"{self.password}\n".encode())
                    self.asked = True

    def leave(self):
        self.agent.terminate()
        self.agent.wait(20)
        os.close(self.terminal)


def who_may_use_it():
    """The users of the helper's own list, as it reads it."""
    return re.findall(r"^linux_user=(\d+)$", on_computer(f"cat {CALLERS}"), re.M)


def somebody_else_installed_it():
    """The list as it is where another person installed the package: this one is not in it."""
    on_computer(f"sed -i '/^linux_user=/d' {CALLERS}")


def let_the_person_in_by_hand():
    """What the page's "Allow..." is for, done as root so that the steps after it are still judged.
    The step it stands for stays failed."""
    uid = on_computer("id -u member").strip()
    on_computer(f"{HELPER} authorize-user --uid {uid}", f"--setenv=PKEXEC_UID={uid}")

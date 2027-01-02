"""What decides the journey's verdict, with nothing running: python3 -m unittest discover."""
import contextlib, io, ipaddress, os, re, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent / "netns")]
os.environ.setdefault("COMPUTER", "none")
from built_by import fetch_commit, run_id, why_not  # noqa: E402
from computer import differences, no_answer  # noqa: E402
from report import STEPS, Report  # noqa: E402
from servers import KINDS, REFUSED, main as servers  # noqa: E402
from window import Failed  # noqa: E402


def verdict(broken, by_hand=None, needs=None, at_a_failure=lambda step: None):
    """A run in which the steps of `broken` fail: its exit status, its results by step and its words."""
    def judge(name):
        if name in broken:
            raise Failed("it did not")
        return "it did"

    with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()) as said, contextlib.redirect_stderr(io.StringIO()):
        os.environ.pop("GITHUB_STEP_SUMMARY", None)
        report = Report(folder, "advertised", at_a_failure)
        for name in STEPS:
            report.step(name, lambda: judge(name), needs=(needs or {}).get(name, ()), by_hand=(by_hand or {}).get(name))
        status = report.finish()
        rows = dict(line.split("\t")[:2] for line in (Path(folder) / "results.tsv").read_text().splitlines())
        return status, rows, said.getvalue()


def nor_by_hand():
    raise Failed("nor by hand")


class Verdict(unittest.TestCase):
    NEEDS = {"all-traffic-leaves-from-the-server": ["turns-on"]}

    def test_green_only_when_every_step_passed(self):
        status, rows, said = verdict([], needs=self.NEEDS)
        self.assertEqual((status, set(rows.values())), (0, {"pass"}))
        self.assertIn("Every step passed.", said)

    def test_a_failure_keeps_only_the_steps_that_need_it_from_being_judged(self):
        status, rows, said = verdict(["turns-on", "on-and-off-again"], needs=self.NEEDS)
        self.assertEqual(status, 1)
        self.assertEqual([n for n, r in rows.items() if r != "pass"], ["turns-on", "all-traffic-leaves-from-the-server", "on-and-off-again"])
        self.assertEqual(rows["all-traffic-leaves-from-the-server"], "not judged")
        self.assertIn("The first step that fails is turns-on. Fails: turns-on, on-and-off-again. Not judged: all-traffic-leaves-from-the-server.", said)

    def test_a_step_done_by_hand_stays_failed_and_the_steps_that_need_it_are_judged(self):
        status, rows, _ = verdict(["turns-on"], by_hand={"turns-on": lambda: None}, needs=self.NEEDS)
        self.assertEqual((status, rows["turns-on"], rows["all-traffic-leaves-from-the-server"]), (1, "fail", "pass"))

    def test_a_step_that_by_hand_fails_too_holds_nothing(self):
        status, rows, _ = verdict(["turns-on"], by_hand={"turns-on": nor_by_hand}, needs=self.NEEDS)
        self.assertEqual((status, rows["all-traffic-leaves-from-the-server"], rows["off-puts-everything-back"]), (1, "not judged", "pass"))

    def test_each_failure_is_kept_and_failing_to_keep_it_changes_nothing(self):
        kept = []
        verdict(["signs-up", "turns-on"], at_a_failure=kept.append)
        self.assertEqual(kept, ["signs-up", "turns-on"])
        status, rows, _ = verdict(["turns-on"], at_a_failure=lambda step: nor_by_hand())
        self.assertEqual((status, rows["on-and-off-again"]), (1, "pass"))

    def test_the_journey_takes_every_step_in_order(self):
        taken = re.findall(r'^report\.step\("([^"]+)"', (HERE / "journey.py").read_text(), re.M)
        self.assertEqual(taken, STEPS)

    def test_what_is_left_or_gone_is_named(self):
        before = {"routes": "default via a\n", "firewall": ""}
        self.assertEqual(differences(before, dict(before)), [])
        self.assertEqual(differences(before, {"routes": "", "firewall": "table inet x {\n"}),
                         ["routes: gone: default via a", "firewall: left: table inet x {"])


class Servers(unittest.TestCase):
    def may_run(self, kind):
        with contextlib.redirect_stderr(io.StringIO()) as said:
            return servers("may-run", kind), said.getvalue()

    def test_only_a_kind_that_is_built_may_run_and_the_others_say_what_they_wait_for(self):
        for kind in ("advertised", "member"):
            self.assertEqual(self.may_run(kind), (0, ""))
        for kind, waits_for in (("workspace", "J19"), ("both", "a run of its own")):
            status, said = self.may_run(kind)
            self.assertEqual((status, waits_for in said), (1, True))
            self.assertRaises(Failed, KINDS[kind].offer, None)
        self.assertEqual(self.may_run("someone")[0], 2)

    def test_a_person_lends_to_somebody_and_never_to_nobody(self):
        os.environ.setdefault("SERVER", "none")
        os.environ.setdefault("WORK", "none")
        with self.assertRaisesRegex(Failed, "no member to lend to"):
            KINDS["member"].offer(None)

    def test_each_kind_asks_for_its_own_agreement(self):
        view = {"workspace_agreed": True, "offered": [{"cid": 7, "agreed": False}, {"cid": 8, "agreed": True}]}
        self.assertEqual([KINDS["advertised"].agreed(view, 7), KINDS["member"].agreed(view, 7), KINDS["member"].agreed(view, 8)], [True, False, True])
        self.assertEqual((KINDS["workspace"].choice(7), KINDS["both"].choice(7)), ({"WorkspaceServer": {"cid": 7}}, {"Person": {"cid": 7}}))


class Computer(unittest.TestCase):
    def test_it_has_what_the_package_asks_for(self):
        """Its network has no package archive: apt could fetch nothing."""
        repo = HERE.parents[2]
        asked = re.findall(r"^(?:\$\{VPN_HELPER:\+)?(?:Recommends|Depends): ([^\n]+)", (repo / "scripts/package-linux-agent.sh").read_text(), re.M)
        has = re.search(r"--include=(\S+)", (HERE / "make-computer.sh").read_text()).group(1).split(",")
        packages = [p.split(" | ") for line in asked for p in line.split(", ")]
        self.assertEqual([p for p in packages if not set(p) & set(has)], [])
        for needed in ("libnotify-bin", "iproute2", "nftables", "pkexec"):
            self.assertTrue(any(needed in p for p in packages), needed)


class LentLine(unittest.TestCase):
    def test_it_carries_no_ipv6_and_refuses_it_at_once(self):
        self.assertEqual(KINDS["member"].seen_from("4", "6"), ["4", REFUSED])
        self.assertEqual(KINDS["advertised"].seen_from("4", "6"), ["4", "6"])
        refused = "systemd-run failed: curl: (7) Failed to connect to outside.citadel.test port 80 after {} ms: Couldn't connect to server"
        self.assertEqual(no_answer(refused.format(1)), REFUSED)
        for other in (refused.format(9000), "curl: (28) Connection timed out after 15001 ms", "curl: (6) Could not resolve host: outside"):
            self.assertEqual(no_answer(other), f"no answer: {other}")

    def test_the_network_answers_for_every_resolver_a_lent_line_names(self):
        here = Path(__file__).resolve().parent
        named = subprocess.run([here / "lent-resolvers.sh"], check=True, capture_output=True, text=True).stdout.strip()
        self.assertEqual([str(ipaddress.IPv4Address(one)) for one in named.split(", ")], named.split(", "))
        rules = here.parents[2] / "citadel-internal-service/citadel-internal-service/src/kernel/vpn/lend/rules.rs"
        count = re.search(r"const RESOLVERS: \[IpAddr; (\d+)\]", rules.read_text())
        self.assertEqual(len(named.split(", ")), int(count.group(1)))


class BuiltBy(unittest.TestCase):
    RUN = {"id": 7, "path": ".github/workflows/vpn-linux.yml", "head_sha": "abc", "head_repository": {"full_name": "o/r"}}

    def test_tests_and_workflows_may_differ(self):
        self.assertIsNone(why_not(self.RUN, "o/r", []))
        self.assertIsNone(why_not(self.RUN, "o/r", ["citadel-workspace-internal-service/tests/netns/nodes.sh",
                                                    "citadel-workspace-internal-service/tests/member-journey/journey.py", ".github/workflows/vpn-journey.yml",
                                                    "citadel-workspaces/integration-tests/src/lib/account.ts"]))

    def test_any_other_file_refuses_the_programs(self):
        for path in ("citadel-workspace-internal-service/src/main.rs", "citadel-internal-service/citadel-vpn-helper/src/main.rs",
                     "citadel-workspaces/src/App.tsx", "citadel-workspace-server-kernel/src/lib.rs", "citadel-protocol/Cargo.toml", "Cargo.lock",
                     "docker/workspace-server/kernel.toml", "scripts/package-linux-agent.sh", ".github/actions/appimage-tools/action.yml",
                     "citadel-workspace-internal-service/tests/netns.rs"):
            self.assertIn(path, why_not(self.RUN, "o/r", [".github/workflows/vpn-journey.yml", path]) or "")

    def test_another_workflow_or_a_fork_refuses_the_programs(self):
        self.assertIsNotNone(why_not({**self.RUN, "path": ".github/workflows/validate.yml"}, "o/r", []))
        self.assertIsNotNone(why_not({**self.RUN, "head_repository": {"full_name": "fork/r"}}, "o/r", []))

    def test_a_full_clone_keeps_its_history(self):
        def git(where, *command):
            return subprocess.run(["git", "-C", where, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", *command],
                                  check=True, capture_output=True, text=True).stdout.strip()
        with tempfile.TemporaryDirectory() as root:
            far, near = f"{root}/far", f"{root}/near"
            git(root, "init", "-q", far)
            git(far, "config", "uploadpack.allowAnySHA1InWant", "true")
            for n in "123":
                git(far, "commit", "-q", "--allow-empty", "-m", n)
            git(root, "clone", "-q", f"file://{far}", near)
            git(far, "commit", "-q", "--allow-empty", "-m", "4")
            before = os.getcwd()
            os.chdir(near)
            try:
                for wanted, count in ((git(far, "rev-parse", "HEAD~1"), "3"), (git(far, "rev-parse", "HEAD"), "4")):
                    fetch_commit(wanted)
                    self.assertEqual(git(near, "rev-list", "--count", wanted), count)
            finally:
                os.chdir(before)

    def test_the_run_is_named_by_id_or_branch(self):
        self.assertEqual([run_id("51988955172"), run_id("vpn-journey/51988955172")], ["51988955172"] * 2)
        for name in ("feat/vpn", "vpn-journey/", "vpn-journey/7/../8", "7\n"):
            self.assertRaises(SystemExit, run_id, name)


if __name__ == "__main__":
    unittest.main()

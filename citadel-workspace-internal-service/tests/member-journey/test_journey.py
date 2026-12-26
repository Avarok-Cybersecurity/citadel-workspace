"""What decides the journey's verdict, with nothing running: python3 -m unittest discover."""
import contextlib, io, os, re, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent / "netns")]
os.environ.setdefault("COMPUTER", "none")
from computer import differences  # noqa: E402
from report import STEPS, Report  # noqa: E402
from window import Failed  # noqa: E402


def verdict(broken, by_hand=None):
    """A run in which the steps of `broken` fail: its exit status and its results by step."""
    with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()) as said, contextlib.redirect_stderr(io.StringIO()):
        os.environ.pop("GITHUB_STEP_SUMMARY", None)
        report = Report(folder, "advertised")
        try:
            for name in STEPS:
                with report.step(name, by_hand=by_hand):
                    if name in broken:
                        raise Failed("it did not")
                    report.saw("it did")
            status = report.finish()
        except SystemExit as end:
            status = end.code
        rows = dict(line.split("\t")[:2] for line in (Path(folder) / "results.tsv").read_text().splitlines())
        return status, rows, said.getvalue()


class Verdict(unittest.TestCase):
    def test_green_only_when_every_step_passed(self):
        status, rows, said = verdict([])
        self.assertEqual((status, set(rows.values())), (0, {"pass"}))
        self.assertIn("Every step passed.", said)

    def test_the_first_failure_is_named_and_the_rest_is_not_reached(self):
        status, rows, said = verdict(["turns-on"])
        self.assertEqual(status, 1)
        self.assertEqual((rows["signs-up"], rows["turns-on"], rows["off-puts-everything-back"]), ("pass", "fail", "not reached"))
        self.assertIn("The first step that fails is turns-on.", said)

    def test_a_step_done_by_hand_goes_on_and_stays_failed(self):
        status, rows, _ = verdict(["may-use-the-helper"], by_hand=lambda: None)
        self.assertEqual((status, rows["may-use-the-helper"], rows["on-and-off-again"]), (1, "fail", "pass"))

    def test_a_step_that_by_hand_fails_too_ends_the_run(self):
        def broken():
            raise Failed("nor by hand")
        status, rows, _ = verdict(["may-use-the-helper"], by_hand=broken)
        self.assertEqual((status, rows["turns-on"]), (1, "not reached"))

    def test_the_journey_takes_every_step_in_order(self):
        taken = re.findall(r'^with report\.step\("([^"]+)"', (HERE / "journey.py").read_text(), re.M)
        self.assertEqual(taken, STEPS)

    def test_what_is_left_or_gone_is_named(self):
        before = {"routes": "default via a\n", "firewall": ""}
        self.assertEqual(differences(before, dict(before)), [])
        self.assertEqual(differences(before, {"routes": "", "firewall": "table inet x {\n"}),
                         ["routes: gone: default via a", "firewall: left: table inet x {"])


if __name__ == "__main__":
    unittest.main()

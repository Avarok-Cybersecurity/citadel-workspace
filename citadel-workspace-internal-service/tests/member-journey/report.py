"""One line per step, the first failure named, and what was not reached. A step is `pass`, `fail`,
or `not reached`."""
import os, sys, traceback
from contextlib import contextmanager
from pathlib import Path

STEPS = ["starts-with-the-vpn-in-it", "signs-up", "may-use-the-helper", "the-admin-offers-the-server", "the-server-is-listed-to-the-member",
         "turns-on", "all-traffic-leaves-from-the-server", "citadel-works-after-a-minute", "citadel-works-after-a-reconnect",
         "nothing-goes-round-the-tunnel", "off-puts-everything-back", "on-and-off-again"]


class Report:
    def __init__(self, folder, kind):
        self.folder, self.kind, self.results, self.seen = Path(folder), kind, {}, ""

    def saw(self, words):
        self.seen = words

    @contextmanager
    def step(self, name, by_hand=None):
        """Judges the block. A failure ends the run, unless `by_hand` does the step's work: then
        the step stays failed and the run goes on."""
        expected = STEPS[len(self.results)]
        if name != expected:
            raise AssertionError(f"step {name} is out of order: {expected} comes next")
        self.seen = ""
        try:
            yield
        except Exception as why:  # whatever went wrong is this step's failure, and is reported
            traceback.print_exc()
            self._put(name, "fail", str(why) or type(why).__name__)
            if by_hand is None:
                sys.exit(self.finish())
            try:
                by_hand()
                print(f"== {name} was done by hand, so that the steps after it are judged", flush=True)
            except Exception as also:
                print(f"== {name} could not be done by hand either: {also}", flush=True)
                sys.exit(self.finish())
        else:
            self._put(name, "pass", self.seen)

    def _put(self, name, result, seen):
        self.results[name] = (result, " ".join(seen.split()))
        print(f"== {name}: {result}: {self.results[name][1]}", flush=True)

    def finish(self):
        """Writes what happened; the exit status: 0 only when every step passed."""
        rows = [(n, *self.results.get(n, ("not reached", ""))) for n in STEPS]
        failed = [n for n, result, _ in rows if result != "pass"]
        first = f"The first step that fails is {failed[0]}." if failed else "Every step passed."
        (self.folder / "results.tsv").write_text("".join("\t".join(r) + "\n" for r in rows))
        table = "".join(f"| {n} | {r} | {s.replace('|', '/')} |\n" for n, r, s in rows)
        text = (f"### A member turns the VPN on, server: {self.kind}\n\n{first} The kill switch is not proved by this run.\n\n"
                f"| Step | Result | Seen |\n|---|---|---|\n{table}")
        if "GITHUB_STEP_SUMMARY" in os.environ:
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as page:
                page.write(text)
        print(f"{'::error::' if failed else ''}{first}", flush=True)
        return 1 if failed else 0

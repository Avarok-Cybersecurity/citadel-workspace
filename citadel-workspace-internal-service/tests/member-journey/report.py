"""One line per step, every step that fails, and what could not be judged. A step is `pass`, `fail`,
or `not judged`."""
import os, traceback
from pathlib import Path

STEPS = ["starts-with-the-vpn-in-it", "signs-up", "may-use-the-helper", "the-server-is-offered", "the-server-is-listed-to-the-member",
         "turns-on", "all-traffic-leaves-from-the-server", "citadel-works-after-a-minute", "citadel-works-after-a-reconnect",
         "nothing-goes-round-the-tunnel", "off-puts-everything-back", "on-and-off-again", "removing-the-package-puts-everything-back"]


class Report:
    """`at_a_failure(step)`: keeps what the person who reads the run will ask for."""

    def __init__(self, folder, kind, at_a_failure=lambda step: None):
        self.folder, self.kind, self.at_a_failure = Path(folder), kind, at_a_failure
        self.results, self.holds = {}, set()

    def step(self, name, do, needs=(), by_hand=None):
        """Judges `do`, which returns what was seen. A step whose `needs` do not hold is not judged.
        What a step gives the later ones holds once it passed, or once `by_hand` did its work: then
        it stays failed, and they are judged all the same."""
        expected = STEPS[len(self.results)]
        if name != expected:
            raise AssertionError(f"step {name} is out of order: {expected} comes next")
        missing = [need for need in needs if need not in self.holds]
        if missing:
            return self._put(name, "not judged", f"needs {', '.join(missing)}")
        try:
            self._put(name, "pass", do())
        except Exception as why:  # whatever went wrong is this step's failure, and is reported
            traceback.print_exc()
            self._put(name, "fail", str(why) or type(why).__name__)
            self._try("keeping what a reader needs", lambda: self.at_a_failure(name))
            if by_hand is None or not self._try("doing it by hand, so that later steps are judged,", by_hand):
                return
        self.holds.add(name)

    def _try(self, what, do):
        try:
            do()
            print(f"== {what} worked", flush=True)
            return True
        except Exception as why:
            print(f"== {what} failed: {why}", flush=True)
            return False

    def _put(self, name, result, seen):
        self.results[name] = (result, " ".join(seen.split()))
        print(f"== {name}: {result}: {self.results[name][1]}", flush=True)

    def finish(self):
        """Writes what happened; the exit status: 0 only when every step passed."""
        rows = [(n, *self.results[n]) for n in STEPS]
        failed = [n for n, result, _ in rows if result == "fail"]
        others = [n for n, result, _ in rows if result == "not judged"]
        first = f"The first step that fails is {failed[0]}." if failed else "Every step passed."
        first += f" Fails: {', '.join(failed)}." if failed[1:] else ""
        first += f" Not judged: {', '.join(others)}." if others else ""
        (self.folder / "results.tsv").write_text("".join("\t".join(r) + "\n" for r in rows))
        table = "".join(f"| {n} | {r} | {s.replace('|', '/')} |\n" for n, r, s in rows)
        text = (f"### A member turns the VPN on, server: {self.kind}\n\n{first} The kill switch is not proved by this run.\n\n"
                f"| Step | Result | Seen |\n|---|---|---|\n{table}")
        if "GITHUB_STEP_SUMMARY" in os.environ:
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as page:
                page.write(text)
        print(f"{'::error::' if failed or others else ''}{first}", flush=True)
        return 1 if failed or others else 0

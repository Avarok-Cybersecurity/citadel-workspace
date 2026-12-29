#!/usr/bin/env python3
"""Whether the programs an earlier run of "VPN on Linux" built are the ones this checkout would
build, so a journey can use them without building again.

  built_by.py <a run's id, or a branch named vpn-journey/<id>>

Prints the run and the commit it built, and gives the id to the steps after it. Exits 1 when a file
other than a test or a workflow differs between that commit and this one, or when the run is not
that workflow's own, on this repository."""
import json, os, re, subprocess, sys

BUILDER = ".github/workflows/vpn-linux.yml"
# What decides nothing about the programs. docs/GATES.md is the generated list of checks.
NOT_BUILT = ("citadel-workspace-internal-service/tests/member-journey/", "citadel-workspace-internal-service/tests/netns/",
             ".github/workflows/", "citadel-workspaces/integration-tests/")
NOT_BUILT_FILES = ("docs/GATES.md",)


def run_id(named):
    found = re.fullmatch(r"(?:vpn-journey/)?([0-9]+)", named)
    if not found:
        raise SystemExit(f"'{named}' names no run: a run's id, or a branch vpn-journey/<id>")
    return found.group(1)


def built(paths):
    """Those of `paths` that a program may be built from."""
    return [p for p in paths if not p.startswith(NOT_BUILT) and p not in NOT_BUILT_FILES]


def why_not(run, repository, differing):
    """Why this run's programs are not this checkout's, or None."""
    if run["path"].split("@")[0] != BUILDER or run["head_repository"]["full_name"] != repository:
        return f"run {run['id']} is not {BUILDER} of {repository}: {run['path']} of {run['head_repository']['full_name']}"
    others = built(differing)
    if others:
        return f"run {run['id']} built other sources ({run['head_sha']}): {', '.join(others[:10])} and {max(0, len(others) - 10)} more differ"
    return None


def said(*command):
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout


def fetch_commit(sha):
    """`sha` in this checkout. A full clone keeps its history: a fetch with a depth would cut it."""
    if subprocess.run(["git", "cat-file", "-e", f"{sha}^{{commit}}"], capture_output=True).returncode == 0:
        return
    cut = said("git", "rev-parse", "--is-shallow-repository").strip() == "true"
    said("git", "fetch", "--quiet", *(["--depth=1"] if cut else []), "origin", sha)


def main():
    repository = os.environ["GITHUB_REPOSITORY"]
    run = json.loads(said("gh", "api", f"repos/{repository}/actions/runs/{run_id(sys.argv[1])}"))
    here = said("git", "rev-parse", "HEAD").strip()
    if run["head_sha"] != here:
        fetch_commit(run["head_sha"])
    differing = said("git", "diff", "--name-only", "--no-renames", "-z", run["head_sha"], here).split("\0")[:-1]
    refusal = why_not(run, repository, differing)
    if refusal:
        raise SystemExit(f"::error::{refusal}")
    tested = f"The programs are those run {run['id']} built from {run['head_sha']}; the test is {here}."
    print(tested)
    for where, line in (("GITHUB_STEP_SUMMARY", tested), ("GITHUB_OUTPUT", f"run={run['id']}")):
        with open(os.environ[where], "a") as file:
            print(line, file=file)


if __name__ == "__main__":
    main()

"""Unit tests of ci/turnserver-tests.sh. Run: python3 -m unittest discover -s ci/tests"""
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "turnserver-tests.sh"
RELAYED = """
#[ignore = "needs coturn (turnserver) on PATH"]
#[tokio::test(flavor = "multi_thread")]
async fn crosses_a_relay() {}

#[ignore = "live: needs a credential"]
#[tokio::test]
async fn crosses_another_relay() {}

#[tokio::test]
#[ignore = "needs turnserver on PATH"]
async fn is_released(#[case] mode: u8) {}

#[test]
fn runs_always() {}
"""


def names(sources: dict[str, str]) -> subprocess.CompletedProcess[str]:
    with tempfile.TemporaryDirectory() as crate:
        for path, text in sources.items():
            file = Path(crate, path)
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(text)
        return subprocess.run([SCRIPT, crate, "--names"], capture_output=True, text=True, check=False)


class Names(unittest.TestCase):
    def test_every_test_that_wants_turnserver_and_no_other(self) -> None:
        found = names({"tests/it/relayed.rs": RELAYED, "src/lib.rs": RELAYED.replace("is_released", "in_the_library")})
        self.assertEqual(found.stdout.split(), ["crosses_a_relay", "in_the_library", "is_released"])

    def test_a_crate_without_one_fails(self) -> None:
        found = names({"src/lib.rs": "#[test]\nfn runs_always() {}\n"})
        self.assertEqual((found.returncode, found.stdout), (1, ""))


if __name__ == "__main__":
    unittest.main()

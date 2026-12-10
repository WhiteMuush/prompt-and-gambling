import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["CASINO_DATA"] = tempfile.mkdtemp(prefix="casino-wallet-")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wallet as W  # noqa: E402


class Wallet(unittest.TestCase):
    def setUp(self):
        for f in W.DATA.glob("*"):
            f.unlink()

    def test_read_only_does_not_rewrite(self):
        with W.wallet() as w:
            w["balance"] = 5
        before = W.WALLET.stat().st_mtime_ns
        with W.wallet() as w:
            _ = w["balance"]
        self.assertEqual(W.WALLET.stat().st_mtime_ns, before)

    def test_corrupt_file_set_aside(self):
        W.DATA.mkdir(parents=True, exist_ok=True)
        W.WALLET.write_text("{pas du json")
        with W.wallet() as w:
            self.assertEqual(w["balance"], W.START_BALANCE)
        saved = list(W.DATA.glob("wallet.corrupt-*.json"))
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0].read_text(), "{pas du json")


if __name__ == "__main__":
    unittest.main()

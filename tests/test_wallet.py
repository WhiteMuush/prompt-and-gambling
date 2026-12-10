import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["CASINO_DATA"] = tempfile.mkdtemp(prefix="casino-wallet-")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wallet as W  # noqa: E402


class Portefeuille(unittest.TestCase):
    def setUp(self):
        for f in W.DATA.glob("*"):
            f.unlink()

    def test_lecture_seule_ne_reecrit_pas(self):
        with W.wallet() as w:
            w["balance"] = 5
        before = W.WALLET.stat().st_mtime_ns
        with W.wallet() as w:
            _ = w["balance"]
        self.assertEqual(W.WALLET.stat().st_mtime_ns, before)

    def test_fichier_corrompu_mis_de_cote(self):
        W.DATA.mkdir(parents=True, exist_ok=True)
        W.WALLET.write_text("{pas du json")
        with W.wallet() as w:
            self.assertEqual(w["balance"], W.START_BALANCE)
        saved = list(W.DATA.glob("wallet.corrompu-*.json"))
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0].read_text(), "{pas du json")


if __name__ == "__main__":
    unittest.main()

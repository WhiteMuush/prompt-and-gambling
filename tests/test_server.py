"""Tests du casino sur un portefeuille jetable : python3 -m unittest discover tests"""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ["CASINO_DATA"] = tempfile.mkdtemp(prefix="casino-test-")
sys.path.insert(0, str(ROOT))
import wallet as W  # noqa: E402
import server as S  # noqa: E402


def fresh(**over):
    if W.WALLET.exists():
        W.WALLET.unlink()
    with W.wallet() as w:
        w["daily_chest"] = __import__("time").strftime("%Y-%m-%d")
        w.update(over)


def call(handler, body):
    with W.wallet() as w:
        r = handler(w, body)
        r["balance"] = w["balance"]
        return r


def state():
    with W.wallet() as w:
        return w


class Slots(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)

    def test_mise_debitee_et_gain_credite(self):
        r = call(S.play_slots, {"bet": 10})
        self.assertEqual(r["balance"], 1000 - 10 + r["payout"])

    def test_solde_insuffisant(self):
        with self.assertRaises(S.BetError):
            call(S.play_slots, {"bet": 5000})

    def test_mise_invalide(self):
        for bad in (0, -5, 1.5, "10", None):
            with self.assertRaises(S.BetError):
                call(S.play_slots, {"bet": bad})

    def test_tour_offert_ne_coute_rien(self):
        fresh(balance=0, boosts={"free_spins": 1, "lucky": 0, "insurance": 0, "claude_x2_until": 0})
        r = call(S.play_slots, {"free": True})
        self.assertTrue(r["free"])
        self.assertEqual(r["balance"], r["payout"])
        self.assertEqual(state()["boosts"]["free_spins"], 0)

    def test_jackpot_alimente_par_les_mises(self):
        before = state()["jackpot"]
        call(S.play_slots, {"bet": 100})
        after = state()["jackpot"]
        self.assertTrue(after == before + 2 or after == W.JACKPOT_SEED)

    def test_porte_bonheur_double_un_vrai_gain(self):
        fresh(balance=1000, boosts={"free_spins": 0, "lucky": 1, "insurance": 0, "claude_x2_until": 0})
        S.rng.choices = lambda names, weights, k: ["star"] * 3
        try:
            r = call(S.play_slots, {"bet": 10})
        finally:
            del S.rng.choices
        self.assertEqual(r["payout"], 10 * 30 * 2)
        self.assertEqual(state()["boosts"]["lucky"], 0)

    def test_retour_theorique(self):
        from itertools import product
        total = sum(S.SYMBOLS.values())
        rtp = sum(S.SYMBOLS[a] * S.SYMBOLS[b] * S.SYMBOLS[c] / total ** 3 * S.slot_pay([a, b, c])[0]
                  for a, b, c in product(S.SYMBOLS, repeat=3))
        self.assertTrue(0.9 < rtp < 1.0, rtp)


class Roulette(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)

    def test_paiements(self):
        self.assertEqual(S.roulette_win("number", 7, 7), (True, 36))
        self.assertEqual(S.roulette_win("red", None, 0), (False, 0))
        self.assertEqual(S.roulette_win("dozen", 2, 13)[0], True)
        self.assertEqual(S.roulette_win("column", 1, 34)[0], True)

    def test_pari_inconnu_refuse_sans_debit(self):
        with self.assertRaises(S.BetError):
            call(S.play_roulette, {"bets": [{"type": "triche", "amount": 10}]})
        self.assertEqual(state()["balance"], 1000)

    def test_assurance_rend_la_moitie(self):
        fresh(balance=1000, boosts={"free_spins": 0, "lucky": 0, "insurance": 1, "claude_x2_until": 0})
        S.rng.randrange = lambda n: 0
        try:
            r = call(S.play_roulette, {"bets": [{"type": "red", "amount": 100}]})
        finally:
            del S.rng.randrange
        self.assertEqual(r["refund"], 50)
        self.assertEqual(r["balance"], 950)


class Blackjack(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.new_shoe
        rig("10", "6", "9", "8", "5", "4", "3")

    def tearDown(self):
        S.new_shoe = self._shoe

    def test_totaux(self):
        self.assertEqual(S.total([("A", "S"), ("K", "H")]), 21)
        self.assertEqual(S.total([("A", "S"), ("A", "H"), ("9", "C")]), 21)
        self.assertEqual(S.total([("10", "S"), ("6", "H"), ("9", "C")]), 25)

    def test_main_survit_au_redemarrage(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if r.get("done"):
            return
        importlib.reload(S)
        r = call(S.play_blackjack, {"action": "stand"})
        self.assertTrue(r["done"])

    def test_pas_de_double_distribution(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if not r.get("done"):
            with self.assertRaises(S.BetError):
                call(S.play_blackjack, {"action": "deal", "bet": 50})

    def test_doubler_debite_deux_fois(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if r.get("done"):
            return
        r = call(S.play_blackjack, {"action": "double"})
        self.assertEqual(r["bet"], 100)
        self.assertEqual(r["balance"], 900 + r["payout"])


class Maison(unittest.TestCase):
    def setUp(self):
        fresh(balance=50000, wagered_total=0)

    def test_achat_boost(self):
        r = call(S.shop_buy, {"id": "free10"})
        self.assertEqual(r["balance"], 50000 - 600)
        self.assertEqual(state()["boosts"]["free_spins"], 10)

    def test_rang_requis(self):
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "theme:tapis"})

    def test_cosmetique_pas_achete_deux_fois(self):
        call(S.shop_buy, {"id": "theme:nuit"})
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "theme:nuit"})

    def test_exclusif_pas_en_vente(self):
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "theme:or"})

    def test_equiper_seulement_possede(self):
        with self.assertRaises(S.BetError):
            call(S.shop_equip, {"id": "back:noir"})

    def test_coffre_offert_gratuit(self):
        fresh(balance=0, free_chests={"maison": 1, "noir": 0})
        r = call(S.shop_chest, {"chest": "maison"})
        self.assertIn("label", r["reward"])
        self.assertEqual(state()["free_chests"]["maison"], 0)

    def test_coffre_noir_verrouille(self):
        with self.assertRaises(S.BetError):
            call(S.shop_chest, {"chest": "noir"})

    def test_coffres_rendent_moins_que_le_prix(self):
        for chest in S.CHESTS.values():
            tot = sum(t[0] for t in chest["table"])
            tokens = sum(t[0] * t[2] for t in chest["table"] if t[1] == "tokens") / tot
            self.assertLess(tokens, chest["price"])

    def test_mission_reclamee_une_fois(self):
        with W.wallet() as w:
            W.ensure_missions(w)
            m = w["missions"]["list"][0]
            m["progress"] = W.MISSION_POOL[m["id"]][1]
            mid = m["id"]
        call(S.missions_claim, {"id": mid})
        with self.assertRaises(S.BetError):
            call(S.missions_claim, {"id": mid})

    def test_rangs(self):
        fresh(wagered_total=25_000)
        self.assertEqual(W.rank_of(state())["name"], "Insider")


if __name__ == "__main__":
    unittest.main()


def rig(*cards):
    """Sabot truqué : les cartes sortent dans l'ordre donné (joueur, joueur, croupier, croupier, puis tirages)."""
    deck = [(c, "S") for c in cards]
    filler = [("2", "C")] * (40 - len(deck))
    S.new_shoe = lambda: filler + deck[::-1]


class Split(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.new_shoe

    def tearDown(self):
        S.new_shoe = self._shoe

    def test_separer_cree_deux_mains_et_debite(self):
        rig("8", "8", "10", "7", "3", "2")
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        self.assertTrue(r["can_split"])
        r = call(S.play_blackjack, {"action": "split"})
        self.assertEqual(len(r["hands"]), 2)
        self.assertEqual(r["balance"], 900)
        self.assertEqual(r["active"], 0)
        r = call(S.play_blackjack, {"action": "stand"})
        self.assertEqual(r["active"], 1)
        r = call(S.play_blackjack, {"action": "stand"})
        self.assertTrue(r["done"])
        self.assertEqual([h["outcome"] for h in r["hands"]], ["lose", "lose"])
        self.assertEqual(r["balance"], 900)

    def test_separer_refuse_si_cartes_differentes(self):
        rig("8", "9", "10", "7")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        with self.assertRaises(S.BetError):
            call(S.play_blackjack, {"action": "split"})

    def test_figures_de_meme_valeur_se_separent(self):
        rig("K", "10", "9", "7", "A", "9")
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        self.assertTrue(r["can_split"])

    def test_as_separes_une_carte_puis_fin(self):
        rig("A", "A", "10", "7", "K", "9")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        r = call(S.play_blackjack, {"action": "split"})
        self.assertTrue(r["done"])
        # 21 après séparation paie 1 pour 1, pas 3 pour 2
        self.assertEqual([h["outcome"] for h in r["hands"]], ["win", "win"])
        self.assertEqual(r["payout"], 50 * 2 + 50 * 2)

    def test_doubler_apres_separation(self):
        rig("8", "8", "10", "7", "3", "2", "10", "10")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        call(S.play_blackjack, {"action": "split"})
        r = call(S.play_blackjack, {"action": "double"})
        self.assertEqual(r["hands"][0]["bet"], 100)
        self.assertEqual(r["active"], 1)
        r = call(S.play_blackjack, {"action": "double"})
        self.assertTrue(r["done"])
        # 8+3+10 = 21 et 8+2+10 = 20 contre 17 : deux mains gagnées à 100
        self.assertEqual(r["payout"], 400)
        self.assertEqual(r["balance"], 1000 - 200 + 400)


class Recompenses(unittest.TestCase):
    def test_coffre_offert_chaque_jour_une_fois(self):
        fresh(balance=0, daily_chest="")
        with W.wallet() as w:
            S.public_wallet(w)
            S.public_wallet(w)
        self.assertEqual(state()["free_chests"]["maison"], 1)

    def test_nouveau_rang_offre_un_coffre_noir(self):
        fresh(balance=10_000, wagered_total=4_990)
        call(S.play_slots, {"bet": 20})
        self.assertEqual(W.rank_of(state())["name"], "Regular")
        self.assertEqual(state()["free_chests"]["noir"], 1)


class Mines(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        S.rng.sample = lambda population, k: [0, 1, 2][:k]

    def tearDown(self):
        del S.rng.sample

    def test_multiplicateur(self):
        self.assertAlmostEqual(S.mines_mult(0, 3), 1.0)
        self.assertAlmostEqual(S.mines_mult(1, 3), 0.97 * 25 / 22, places=6)
        self.assertGreater(S.mines_mult(2, 3), S.mines_mult(1, 3))

    def test_partie_gagnee(self):
        r = call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        self.assertEqual(r["balance"], 900)
        r = call(S.play_mines, {"action": "reveal", "index": 10})
        self.assertTrue(r["safe"])
        self.assertEqual(r["revealed"], [10])
        r = call(S.play_mines, {"action": "cashout"})
        self.assertEqual(r["payout"], int(100 * S.mines_mult(1, 3)))
        self.assertEqual(r["balance"], 900 + r["payout"])
        self.assertEqual(sorted(r["mines"]), [0, 1, 2])

    def test_mine_fait_perdre(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        r = call(S.play_mines, {"action": "reveal", "index": 1})
        self.assertFalse(r["safe"])
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 900)
        with self.assertRaises(S.BetError):
            call(S.play_mines, {"action": "cashout"})

    def test_pas_deux_fois_la_meme_case(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        call(S.play_mines, {"action": "reveal", "index": 10})
        with self.assertRaises(S.BetError):
            call(S.play_mines, {"action": "reveal", "index": 10})

    def test_bornes(self):
        for bad in (0, 25, "3"):
            with self.assertRaises(S.BetError):
                call(S.play_mines, {"action": "start", "bet": 100, "mines": bad})
        self.assertEqual(state()["balance"], 1000)
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        for bad in (-1, 25, "4"):
            with self.assertRaises(S.BetError):
                call(S.play_mines, {"action": "reveal", "index": bad})

    def test_encaisser_sans_case_rend_la_mise(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        r = call(S.play_mines, {"action": "cashout"})
        self.assertEqual(r["balance"], 1000)

    def test_toutes_les_cases_sures_encaisse_seul(self):
        S.rng.sample = lambda population, k: list(range(24))
        call(S.play_mines, {"action": "start", "bet": 10, "mines": 24})
        r = call(S.play_mines, {"action": "reveal", "index": 24})
        self.assertTrue(r["done"])
        self.assertEqual(r["payout"], int(10 * S.mines_mult(1, 24)))


class Historique(unittest.TestCase):
    def test_derniers_numeros_roulette(self):
        fresh(balance=1000)
        for _ in range(15):
            call(S.play_roulette, {"bets": [{"type": "red", "amount": 1}]})
        with W.wallet() as w:
            pub = S.public_wallet(w)
        self.assertEqual(len(pub["roulette_last"]), 12)
        self.assertTrue(all(0 <= n <= 36 for n in pub["roulette_last"]))


class Crash(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self.t = 1000.0
        S.now = lambda: self.t
        S.rng.random = lambda: 0.5          # point de crash 0,97 / 0,5 = ×1,94

    def tearDown(self):
        del S.rng.random
        S.now = __import__("time").time

    def test_point_de_crash(self):
        self.assertEqual(S.crash_point(0.5), 1.94)
        self.assertEqual(S.crash_point(0.0), 1.0)
        self.assertEqual(S.crash_point(0.99), 97.0)

    def test_multiplicateur_croit(self):
        self.assertEqual(S.crash_mult(0), 1.0)
        self.assertGreater(S.crash_mult(5), S.crash_mult(2))

    def test_encaisser_avant_le_crash(self):
        r = call(S.play_crash, {"action": "start", "bet": 100})
        self.assertNotIn("crash", r)
        self.assertEqual(r["balance"], 900)
        self.t += 3
        r = call(S.play_crash, {"action": "cashout"})
        m = S.crash_mult(3)
        self.assertLess(m, 1.94)
        self.assertEqual(r["payout"], int(100 * m))
        self.assertEqual(r["crash"], 1.94)

    def test_trop_tard(self):
        call(S.play_crash, {"action": "start", "bet": 100})
        self.t += 30
        r = call(S.play_crash, {"action": "cashout"})
        self.assertEqual(r["payout"], 0)
        self.assertEqual(r["balance"], 900)

    def test_etat_annonce_le_crash(self):
        call(S.play_crash, {"action": "start", "bet": 100})
        self.t += 1
        self.assertFalse(call(S.play_crash, {"action": "state"})["done"])
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertTrue(r["done"])
        self.assertEqual(r["crash"], 1.94)

    def test_encaissement_automatique(self):
        call(S.play_crash, {"action": "start", "bet": 100, "auto": 1.5})
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertEqual(r["payout"], 150)
        self.assertEqual(r["balance"], 1050)

    def test_auto_trop_haut_perd(self):
        call(S.play_crash, {"action": "start", "bet": 100, "auto": 3})
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertEqual(r["payout"], 0)

    def test_refus(self):
        with self.assertRaises(S.BetError):
            call(S.play_crash, {"action": "start", "bet": 100, "auto": 1.0})
        call(S.play_crash, {"action": "start", "bet": 100})
        with self.assertRaises(S.BetError):
            call(S.play_crash, {"action": "start", "bet": 100})


class AssuranceBlackjack(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.new_shoe

    def tearDown(self):
        S.new_shoe = self._shoe

    def test_as_visible_propose_l_assurance(self):
        rig("10", "7", "A", "K")
        r = call(S.play_blackjack, {"action": "deal", "bet": 100})
        self.assertTrue(r["can_insure"])
        self.assertFalse(r["done"])
        self.assertEqual(r["dealer"][1][0], "?")

    def test_assurance_gagnante(self):
        rig("10", "7", "A", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "insure"})
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 1000)

    def test_assurance_perdue_la_main_continue(self):
        rig("10", "7", "A", "6", "4")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "insure"})
        self.assertFalse(r["done"])
        self.assertFalse(r["can_insure"])
        self.assertEqual(r["balance"], 850)

    def test_refuser_puis_blackjack_du_croupier(self):
        rig("10", "7", "A", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "decline"})
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 900)

    def test_jouer_refuse_implicitement(self):
        rig("10", "7", "A", "6", "4")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "hit"})
        self.assertEqual(r["player_total"], 21)
        self.assertEqual(state()["balance"] + 0, r["balance"])

    def test_pas_d_assurance_sans_as(self):
        rig("10", "7", "9", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        with self.assertRaises(S.BetError):
            call(S.play_blackjack, {"action": "insure"})


class Robustesse(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)

    def test_mise_booleenne_refusee(self):
        with self.assertRaises(S.BetError):
            call(S.play_slots, {"bet": True})

    def test_requete_http_non_objet(self):
        import json as _json
        import threading
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer
        srv = ThreadingHTTPServer(("127.0.0.1", 0), S.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            for body in (b"[1,2]", b"42", b'"null"'):
                req = urllib.request.Request(f"http://127.0.0.1:{srv.server_port}/api/play/slots", data=body, method="POST")
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req, timeout=5)
                self.assertEqual(ctx.exception.code, 400)
                self.assertIn("error", _json.loads(ctx.exception.read()))
        finally:
            srv.shutdown()


def hand(spec):
    """« AS KS QS JS 10S » -> cartes du serveur."""
    return [(c[:-1], c[-1]) for c in spec.split()]


class Poker(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.poker_deck

    def tearDown(self):
        S.poker_deck = self._shoe

    def test_evaluation(self):
        cases = {
            "AS KS QS JS 10S": "royal", "9H 8H 7H 6H 5H": "straight_flush", "QC QD QH QS 2C": "four",
            "3C 3D 3H 9S 9C": "full", "2D 8D JD 4D KD": "flush", "AC 2D 3H 4S 5C": "straight",
            "10C JD QH KS AC": "straight", "7C 7D 7H KS 2C": "three", "5C 5D 9H 9S AC": "two_pair",
            "JC JD 4H 8S 2C": "jacks", "10C 10D 4H 8S 2C": None, "2C 5D 9H JS KC": None,
            "QC KD AH 2S 3C": None,
        }
        for spec, expected in cases.items():
            self.assertEqual(S.poker_rank(hand(spec))[0], expected, spec)

    def rigged(self, spec):
        cards = hand(spec)
        S.poker_deck = lambda: [("2", "C")] * 20 + list(reversed(cards))

    def test_garder_et_tirer(self):
        self.rigged("JC JD 4H 8S 2C 7D 7H 7S")
        r = call(S.play_poker, {"action": "deal", "bet": 10})
        self.assertEqual(r["balance"], 990)
        self.assertEqual(len(r["cards"]), 5)
        r = call(S.play_poker, {"action": "draw", "hold": [0, 1]})
        self.assertEqual(r["cards"][:2], [["J", "C"], ["J", "D"]])
        self.assertEqual(r["rank"], "full")
        self.assertEqual(r["payout"], 90)
        self.assertEqual(r["balance"], 1080)

    def test_rien_ne_paie_rien(self):
        self.rigged("2C 5D 9H JS KC 3D 6H 8S 4C 10D")
        call(S.play_poker, {"action": "deal", "bet": 10})
        r = call(S.play_poker, {"action": "draw", "hold": []})
        self.assertEqual(r["payout"], 0)

    def test_retour_theorique_de_la_table(self):
        self.assertEqual(S.POKER_PAY["full"], 9)
        self.assertEqual(S.POKER_PAY["flush"], 6)

    def test_refus(self):
        with self.assertRaises(S.BetError):
            call(S.play_poker, {"action": "draw", "hold": []})
        call(S.play_poker, {"action": "deal", "bet": 10})
        with self.assertRaises(S.BetError):
            call(S.play_poker, {"action": "deal", "bet": 10})
        for bad in ([5], [0, 0], "01", [True]):
            with self.assertRaises(S.BetError):
                call(S.play_poker, {"action": "draw", "hold": bad})

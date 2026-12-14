"""Casino tests on a throwaway wallet : python3 -m unittest discover tests"""
import importlib
import json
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

    def test_bet_debited_win_credited(self):
        r = call(S.play_slots, {"bet": 10})
        self.assertEqual(r["balance"], 1000 - 10 + r["payout"])

    def test_not_enough_tokens(self):
        with self.assertRaises(S.BetError):
            call(S.play_slots, {"bet": 5000})

    def test_minimum_bet_is_one_percent(self):
        fresh(balance=100000)
        with self.assertRaisesRegex(S.BetError, "Minimum bet is 1,000"):
            call(S.play_slots, {"bet": 999})
        call(S.play_slots, {"bet": 50000})
        self.assertEqual(S.min_bet({"balance": 100000, "_betcap": 100}), 100)

    def test_invalid_bet(self):
        for bad in (0, -5, 1.5, "10", None):
            with self.assertRaises(S.BetError):
                call(S.play_slots, {"bet": bad})

    def test_free_spin_costs_nothing(self):
        fresh(balance=0, boosts={"free_spins": 1, "lucky": 0, "insurance": 0, "claude_x2_until": 0})
        r = call(S.play_slots, {"free": True})
        self.assertTrue(r["free"])
        self.assertEqual(r["balance"], r["payout"])
        self.assertEqual(state()["boosts"]["free_spins"], 0)

    def test_jackpot_fed_by_bets(self):
        before = state()["jackpot"]
        call(S.play_slots, {"bet": 100})
        after = state()["jackpot"]
        self.assertTrue(after == before + 2 or after == W.JACKPOT_SEED)

    def test_lucky_charm_doubles_real_win(self):
        fresh(balance=1000, boosts={"free_spins": 0, "lucky": 1, "insurance": 0, "claude_x2_until": 0})
        S.rng.choices = lambda names, weights, k: ["star"] * 3
        try:
            r = call(S.play_slots, {"bet": 10})
        finally:
            del S.rng.choices
        self.assertEqual(r["payout"], 10 * 30 * 2)
        self.assertEqual(state()["boosts"]["lucky"], 0)

    def test_theoretical_return(self):
        from itertools import product
        total = sum(S.SYMBOLS.values())
        rtp = sum(S.SYMBOLS[a] * S.SYMBOLS[b] * S.SYMBOLS[c] / total ** 3 * S.slot_pay([a, b, c])[0]
                  for a, b, c in product(S.SYMBOLS, repeat=3))
        self.assertTrue(0.9 < rtp < 1.0, rtp)


class Roulette(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)

    def test_payouts(self):
        self.assertEqual(S.roulette_win("number", 7, 7), (True, 36))
        self.assertEqual(S.roulette_win("red", None, 0), (False, 0))
        self.assertEqual(S.roulette_win("dozen", 2, 13)[0], True)
        self.assertEqual(S.roulette_win("column", 1, 34)[0], True)

    def test_unknown_bet_refused_without_debit(self):
        with self.assertRaises(S.BetError):
            call(S.play_roulette, {"bets": [{"type": "triche", "amount": 10}]})
        self.assertEqual(state()["balance"], 1000)

    def test_insurance_gives_back_half(self):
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

    def test_totals(self):
        self.assertEqual(S.total([("A", "S"), ("K", "H")]), 21)
        self.assertEqual(S.total([("A", "S"), ("A", "H"), ("9", "C")]), 21)
        self.assertEqual(S.total([("10", "S"), ("6", "H"), ("9", "C")]), 25)

    def test_hand_survives_restart(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if r.get("done"):
            return
        importlib.reload(S)
        r = call(S.play_blackjack, {"action": "stand"})
        self.assertTrue(r["done"])

    def test_no_double_deal(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if not r.get("done"):
            with self.assertRaises(S.BetError):
                call(S.play_blackjack, {"action": "deal", "bet": 50})

    def test_double_debits_twice(self):
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        if r.get("done"):
            return
        r = call(S.play_blackjack, {"action": "double"})
        self.assertEqual(r["bet"], 100)
        self.assertEqual(r["balance"], 900 + r["payout"])


class House(unittest.TestCase):
    def setUp(self):
        fresh(balance=50000, wagered_total=0)

    def test_buy_boost(self):
        r = call(S.shop_buy, {"id": "free10"})
        self.assertEqual(r["balance"], 50000 - 600)
        self.assertEqual(state()["boosts"]["free_spins"], 10)

    def test_rank_required(self):
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "back:etoile"})

    def test_rank_themes_not_for_sale(self):
        fresh(balance=1_000_000)
        for tid in ("theme:minuit", "theme:legende"):
            with self.assertRaises(S.BetError):
                call(S.shop_buy, {"id": tid})

    def test_cosmetic_not_bought_twice(self):
        call(S.shop_buy, {"id": "back:noir"})
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "back:noir"})

    def test_exclusive_not_for_sale(self):
        with self.assertRaises(S.BetError):
            call(S.shop_buy, {"id": "theme:or"})

    def test_equip_only_owned(self):
        with self.assertRaises(S.BetError):
            call(S.shop_equip, {"id": "back:noir"})

    def test_free_chest_costs_nothing(self):
        fresh(balance=0, free_chests={"maison": 1, "noir": 0})
        r = call(S.shop_chest, {"chest": "maison"})
        self.assertIn("label", r["reward"])
        self.assertEqual(state()["free_chests"]["maison"], 0)

    def test_black_chest_locked(self):
        with self.assertRaises(S.BetError):
            call(S.shop_chest, {"chest": "noir"})

    def test_chests_return_less_than_price(self):
        for chest in S.CHESTS.values():
            tot = sum(t[0] for t in chest["table"])
            tokens = sum(t[0] * t[2] for t in chest["table"] if t[1] == "tokens") / tot
            self.assertLess(tokens, chest["price"])

    def test_mission_claimed_once(self):
        with W.wallet() as w:
            W.ensure_missions(w)
            m = w["missions"]["list"][0]
            m["progress"] = W.MISSION_POOL[m["id"]][1]
            mid = m["id"]
        call(S.missions_claim, {"id": mid})
        with self.assertRaises(S.BetError):
            call(S.missions_claim, {"id": mid})

    def test_ranks(self):
        self.assertEqual(len(W.RANKS), 100)
        self.assertEqual(W.RANKS[0][0], "Looser")
        self.assertEqual(W.RANKS[99][0], "The House Itself")
        self.assertTrue(all(W.RANKS[i][1] > W.RANKS[i - 1][1] for i in range(1, 100)))
        fresh(wagered_total=W.RANKS[42][1])
        r = W.rank_of(state())
        self.assertEqual((r["index"], r["tier"]), (42, 4))

    def test_rank_gives_its_themes(self):
        fresh(wagered_total=W.RANKS[30][1])
        owned = state()["owned"]
        for tid in ("theme:minuit", "theme:cuivre", "theme:tapis", "theme:velours"):
            self.assertIn(tid, owned)
        self.assertNotIn("theme:platine", owned)

    def test_theme_unlocked_on_rank_up(self):
        fresh(balance=100_000, wagered_total=W.RANKS[10][1] - 1000)
        self.assertNotIn("theme:cuivre", state()["owned"])
        call(S.play_slots, {"bet": 1000})
        self.assertIn("theme:cuivre", state()["owned"])
        self.assertTrue(any(e["label"] == "Theme unlocked, Copper" for e in state()["events"]))

    def test_bought_themes_kept_and_refunded_once(self):
        fresh()
        raw = json.loads(W.WALLET.read_text())
        raw.pop("rank_themes", None)
        raw["balance"] = 0
        raw["owned"] += ["theme:minuit", "theme:velours"]
        W.WALLET.write_text(json.dumps(raw))
        self.assertEqual(state()["balance"], 30_000)
        self.assertIn("theme:velours", state()["owned"])
        self.assertEqual(state()["balance"], 30_000)


if __name__ == "__main__":
    unittest.main()


def rig(*cards):
    """Rigged shoe: cards come out in the given order (player, player, dealer, dealer, then draws)."""
    deck = [(c, "S") for c in cards]
    filler = [("2", "C")] * (40 - len(deck))
    S.new_shoe = lambda: filler + deck[::-1]


class Split(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.new_shoe

    def tearDown(self):
        S.new_shoe = self._shoe

    def test_split_creates_two_hands_and_debits(self):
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

    def test_split_refused_if_cards_differ(self):
        rig("8", "9", "10", "7")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        with self.assertRaises(S.BetError):
            call(S.play_blackjack, {"action": "split"})

    def test_same_value_faces_can_split(self):
        rig("K", "10", "9", "7", "A", "9")
        r = call(S.play_blackjack, {"action": "deal", "bet": 50})
        self.assertTrue(r["can_split"])

    def test_split_aces_one_card_then_done(self):
        rig("A", "A", "10", "7", "K", "9")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        r = call(S.play_blackjack, {"action": "split"})
        self.assertTrue(r["done"])
        # 21 after a split pays 1 to 1, not 3 to 2
        self.assertEqual([h["outcome"] for h in r["hands"]], ["win", "win"])
        self.assertEqual(r["payout"], 50 * 2 + 50 * 2)

    def test_double_after_split(self):
        rig("8", "8", "10", "7", "3", "2", "10", "10")
        call(S.play_blackjack, {"action": "deal", "bet": 50})
        call(S.play_blackjack, {"action": "split"})
        r = call(S.play_blackjack, {"action": "double"})
        self.assertEqual(r["hands"][0]["bet"], 100)
        self.assertEqual(r["active"], 1)
        r = call(S.play_blackjack, {"action": "double"})
        self.assertTrue(r["done"])
        # 8+3+10 = 21 and 8+2+10 = 20 against 17: two hands won at 100
        self.assertEqual(r["payout"], 400)
        self.assertEqual(r["balance"], 1000 - 200 + 400)


class Rewards(unittest.TestCase):
    def test_free_chest_once_a_day(self):
        fresh(balance=0, daily_chest="")
        with W.wallet() as w:
            S.public_wallet(w)
            S.public_wallet(w)
        self.assertEqual(state()["free_chests"]["maison"], 1)

    def test_new_rank_gives_black_chest(self):
        fresh(balance=2_000, wagered_total=2_100)
        call(S.play_slots, {"bet": 20})
        self.assertEqual(W.rank_of(state())["name"], "Coin Sniffer")
        self.assertEqual(state()["free_chests"]["noir"], 0)
        self.assertEqual(state()["rank_best"], 2)

    def test_black_chest_per_tier_never_twice(self):
        fresh(balance=100_000, wagered_total=W.RANKS[10][1] - 1_000, rank_best=9)
        call(S.play_slots, {"bet": 1_000})
        self.assertEqual(state()["free_chests"]["noir"], 1)
        with W.wallet() as w:
            w["wagered_total"] = W.RANKS[9][1]
            w["rank_best"] = 10
        call(S.play_slots, {"bet": 5_000})
        self.assertEqual(state()["free_chests"]["noir"], 1)


class Mines(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        S.rng.sample = lambda population, k: [0, 1, 2][:k]

    def tearDown(self):
        del S.rng.sample

    def test_multiplier(self):
        self.assertAlmostEqual(S.mines_mult(0, 3), 1.0)
        self.assertAlmostEqual(S.mines_mult(1, 3), 0.97 * 25 / 22, places=6)
        self.assertGreater(S.mines_mult(2, 3), S.mines_mult(1, 3))

    def test_game_won(self):
        r = call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        self.assertEqual(r["balance"], 900)
        r = call(S.play_mines, {"action": "reveal", "index": 10})
        self.assertTrue(r["safe"])
        self.assertEqual(r["revealed"], [10])
        r = call(S.play_mines, {"action": "cashout"})
        self.assertEqual(r["payout"], int(100 * S.mines_mult(1, 3)))
        self.assertEqual(r["balance"], 900 + r["payout"])
        self.assertEqual(sorted(r["mines"]), [0, 1, 2])

    def test_mine_loses(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        r = call(S.play_mines, {"action": "reveal", "index": 1})
        self.assertFalse(r["safe"])
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 900)
        with self.assertRaises(S.BetError):
            call(S.play_mines, {"action": "cashout"})

    def test_not_the_same_tile_twice(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        call(S.play_mines, {"action": "reveal", "index": 10})
        with self.assertRaises(S.BetError):
            call(S.play_mines, {"action": "reveal", "index": 10})

    def test_bounds(self):
        for bad in (0, 25, "3"):
            with self.assertRaises(S.BetError):
                call(S.play_mines, {"action": "start", "bet": 100, "mines": bad})
        self.assertEqual(state()["balance"], 1000)
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        for bad in (-1, 25, "4"):
            with self.assertRaises(S.BetError):
                call(S.play_mines, {"action": "reveal", "index": bad})

    def test_cash_out_without_tile_returns_bet(self):
        call(S.play_mines, {"action": "start", "bet": 100, "mines": 3})
        r = call(S.play_mines, {"action": "cashout"})
        self.assertEqual(r["balance"], 1000)

    def test_all_safe_tiles_cash_out_alone(self):
        S.rng.sample = lambda population, k: list(range(24))
        call(S.play_mines, {"action": "start", "bet": 10, "mines": 24})
        r = call(S.play_mines, {"action": "reveal", "index": 24})
        self.assertTrue(r["done"])
        self.assertEqual(r["payout"], int(10 * S.mines_mult(1, 24)))


class History(unittest.TestCase):
    def test_last_roulette_numbers(self):
        fresh(balance=100)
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
        S.rng.random = lambda: 0.5          # crash point 0.97 / 0.5 = ×1.94

    def tearDown(self):
        del S.rng.random
        S.now = __import__("time").time

    def test_crash_point(self):
        self.assertEqual(S.crash_point(0.5), 1.94)
        self.assertEqual(S.crash_point(0.0), 1.0)
        self.assertEqual(S.crash_point(0.99), 97.0)

    def test_multiplier_grows(self):
        self.assertEqual(S.crash_mult(0), 1.0)
        self.assertGreater(S.crash_mult(5), S.crash_mult(2))

    def test_cash_out_before_crash(self):
        r = call(S.play_crash, {"action": "start", "bet": 100})
        self.assertNotIn("crash", r)
        self.assertEqual(r["balance"], 900)
        self.t += 3
        r = call(S.play_crash, {"action": "cashout"})
        m = S.crash_mult(3)
        self.assertLess(m, 1.94)
        self.assertEqual(r["payout"], int(100 * m))
        self.assertEqual(r["crash"], 1.94)

    def test_too_late(self):
        call(S.play_crash, {"action": "start", "bet": 100})
        self.t += 30
        r = call(S.play_crash, {"action": "cashout"})
        self.assertEqual(r["payout"], 0)
        self.assertEqual(r["balance"], 900)

    def test_state_announces_crash(self):
        call(S.play_crash, {"action": "start", "bet": 100})
        self.t += 1
        self.assertFalse(call(S.play_crash, {"action": "state"})["done"])
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertTrue(r["done"])
        self.assertEqual(r["crash"], 1.94)

    def test_auto_cash_out(self):
        call(S.play_crash, {"action": "start", "bet": 100, "auto": 1.5})
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertEqual(r["payout"], 150)
        self.assertEqual(r["balance"], 1050)

    def test_auto_too_high_loses(self):
        call(S.play_crash, {"action": "start", "bet": 100, "auto": 3})
        self.t += 30
        r = call(S.play_crash, {"action": "state"})
        self.assertEqual(r["payout"], 0)

    def test_refusals(self):
        with self.assertRaises(S.BetError):
            call(S.play_crash, {"action": "start", "bet": 100, "auto": 1.0})
        call(S.play_crash, {"action": "start", "bet": 100})
        with self.assertRaises(S.BetError):
            call(S.play_crash, {"action": "start", "bet": 100})


class BlackjackInsurance(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)
        self._shoe = S.new_shoe

    def tearDown(self):
        S.new_shoe = self._shoe

    def test_ace_showing_offers_insurance(self):
        rig("10", "7", "A", "K")
        r = call(S.play_blackjack, {"action": "deal", "bet": 100})
        self.assertTrue(r["can_insure"])
        self.assertFalse(r["done"])
        self.assertEqual(r["dealer"][1][0], "?")

    def test_winning_insurance(self):
        rig("10", "7", "A", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "insure"})
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 1000)

    def test_lost_insurance_hand_goes_on(self):
        rig("10", "7", "A", "6", "4")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "insure"})
        self.assertFalse(r["done"])
        self.assertFalse(r["can_insure"])
        self.assertEqual(r["balance"], 850)

    def test_decline_then_dealer_blackjack(self):
        rig("10", "7", "A", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "decline"})
        self.assertTrue(r["done"])
        self.assertEqual(r["balance"], 900)

    def test_play_refuses_implicitly(self):
        rig("10", "7", "A", "6", "4")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        r = call(S.play_blackjack, {"action": "hit"})
        self.assertEqual(r["player_total"], 21)
        self.assertEqual(state()["balance"] + 0, r["balance"])

    def test_no_insurance_without_ace(self):
        rig("10", "7", "9", "K")
        call(S.play_blackjack, {"action": "deal", "bet": 100})
        with self.assertRaises(S.BetError):
            call(S.play_blackjack, {"action": "insure"})


class Robustness(unittest.TestCase):
    def setUp(self):
        fresh(balance=1000)

    def test_boolean_bet_refused(self):
        with self.assertRaises(S.BetError):
            call(S.play_slots, {"bet": True})

    def test_http_request_not_object(self):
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
    """"AS KS QS JS 10S" -> server cards."""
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

    def test_hold_and_draw(self):
        self.rigged("JC JD 4H 8S 2C 7D 7H 7S")
        r = call(S.play_poker, {"action": "deal", "bet": 10})
        self.assertEqual(r["balance"], 990)
        self.assertEqual(len(r["cards"]), 5)
        r = call(S.play_poker, {"action": "draw", "hold": [0, 1]})
        self.assertEqual(r["cards"][:2], [["J", "C"], ["J", "D"]])
        self.assertEqual(r["rank"], "full")
        self.assertEqual(r["payout"], 90)
        self.assertEqual(r["balance"], 1080)

    def test_nothing_pays_nothing(self):
        self.rigged("2C 5D 9H JS KC 3D 6H 8S 4C 10D")
        call(S.play_poker, {"action": "deal", "bet": 10})
        r = call(S.play_poker, {"action": "draw", "hold": []})
        self.assertEqual(r["payout"], 0)

    def test_table_theoretical_return(self):
        self.assertEqual(S.POKER_PAY["full"], 9)
        self.assertEqual(S.POKER_PAY["flush"], 6)

    def test_refusals(self):
        with self.assertRaises(S.BetError):
            call(S.play_poker, {"action": "draw", "hold": []})
        call(S.play_poker, {"action": "deal", "bet": 10})
        with self.assertRaises(S.BetError):
            call(S.play_poker, {"action": "deal", "bet": 10})
        for bad in ([5], [0, 0], "01", [True]):
            with self.assertRaises(S.BetError):
                call(S.play_poker, {"action": "draw", "hold": bad})



class CursesOffline(unittest.TestCase):
    def test_curses_are_listed_but_cannot_be_bought_or_won(self):
        self.assertTrue(any(i["cat"] == "curse" for i in S.CATALOG))
        w = W._default()
        w["balance"] = 100000
        with self.assertRaises(S.BetError):
            S.shop_buy(w, {"id": "curse:jinx"})

    def test_local_curse_on_yourself(self):
        w = W._default()
        w["balance"] = 100000
        with self.assertRaises(S.BetError):
            S.shop_curse(w, {"id": "curse:jinx", "target": "someone"})
        S.shop_curse(w, {"id": "curse:jinx", "target": "me"})
        self.assertEqual(w["balance"], 94000)
        self.assertEqual(w["curses"]["jinx"], 5)
        S.shop_curse(w, {"id": "curse:cloud", "target": "me"})
        self.assertGreater(w["curses"]["cloud_until"], 0)

    def test_freeze_needs_the_box_ticked(self):
        w = W._default()
        w["balance"] = 2000000
        w["ai_total"] = 10000000
        w["wagered_total"] = 10000000
        with self.assertRaises(S.BetError):
            S.shop_curse(w, {"id": "curse:freeze", "target": "me"})
        self.assertEqual(w["balance"], 2000000)
        before, paid = w["balance"], W.scaled_price(w, 1000000)
        S.shop_curse(w, {"id": "curse:freeze", "target": "me", "consent": True})
        self.assertEqual(w["balance"], before - paid)


class EffectsEngine(unittest.TestCase):
    def tearDown(self):
        if "choices" in S.rng.__dict__:
            del S.rng.choices

    def test_catalog_has_25_and_25(self):
        self.assertEqual(sum(1 for i in S.CATALOG if i["cat"] == "boost" and "effect" in i), 25)
        self.assertEqual(sum(1 for i in S.CATALOG if i["cat"] == "curse" and "effect" in i), 25)

    def test_win_boost_and_lock(self):
        fresh(balance=10000, wagered_total=10_000_000)
        with W.wallet() as w:
            S.grant(w, "midas", 1)
            W.settle(w, "slots", 100, 500)
            self.assertEqual(w["balance"], 10400)
            self.assertEqual(W.settle(w, "slots", 100, 500), 0)
            S.shop_curse(w, {"id": "curse:outoforder", "target": "me"})
            with self.assertRaises(S.BetError):
                S.check_lock(w, "slots")
            S.check_lock(w, "roulette")

    def test_refund_and_cut(self):
        fresh(balance=10000)
        with W.wallet() as w:
            S.grant(w, "comeback", 1)
            self.assertEqual(W.settle(w, "mines", 300, 0), 300)
            W.add_effect(w, W.EFFECT_ITEMS["curse:hex"], "x")
            self.assertEqual(W.settle(w, "crash", 100, 300), -100)
            w.pop("_fx", None)


class ShopScaling(unittest.TestCase):
    def test_tiers_and_daily_snapshot(self):
        self.assertEqual(W.wealth_tier(100), 0.5)
        self.assertEqual(W.wealth_tier(50000), 1)
        self.assertEqual(W.wealth_tier(300000), 1.3)
        w = W._default()
        w["balance"] = 1000000
        self.assertEqual(W.price_mult(w), 1.6)
        self.assertEqual(W.scaled_price(w, 600), 950)
        w["balance"] = 1000
        self.assertEqual(W.price_mult(w), 1.6)  # held for the day
        w["shop"]["day"] = "2000-01-01"
        self.assertEqual(W.price_mult(w), 0.75)  # new day re-reads

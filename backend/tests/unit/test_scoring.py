"""Tests for fuzzy matching and scoring functionality."""
# spell-checker: ignore elefant, girafe, tigger, gatos, gato, flores

from __future__ import annotations

import unicodedata
from typing import TYPE_CHECKING

import pytest

from app.scoring import GuessMatcher, GuessTarget, _generate_variants, normalize_text

if TYPE_CHECKING:
    from typing import Literal

CAT = "cat"
CATS = "cats"
CATES = "cates"
DOGS = "dogs"
DOG = "dog"
BOX = "box"
BOXES = "boxes"
GIRAFFE = "giraffe"
GIRAFE = "girafe"
TIGGER = "tigger"
TIGER = "tiger"
ELEFANT = "elefant"
ELEPHANT = "elephant"
ONE_HUNDRED = 100.0
THRESHOLD = 85
COLOR = "color"
COLOUR = "colour"
SING = "sing"
SINGING = "singing"


class TestGuessMatcher:
    """Test suite for GuessMatcher class."""

    @pytest.fixture
    def matcher(self) -> GuessMatcher:
        """Create a GuessMatcher instance."""
        return GuessMatcher()

    def test_generate_variants(self) -> None:
        """Test variant generation."""
        variants = _generate_variants(normalize_text(CAT))
        assert CAT in variants
        assert CATS in variants
        assert CATES in variants

        dog_variants = _generate_variants(normalize_text(DOGS))
        assert DOGS in dog_variants
        assert DOG in dog_variants

    def test_exact_match_plural(self, matcher: GuessMatcher) -> None:
        """Test exact matching with plurals."""
        assert matcher.exact_match(CAT, CATS)
        assert matcher.exact_match(CATS, CAT)
        assert matcher.exact_match(BOX, BOXES)
        assert matcher.exact_match(BOXES, BOX)

    def test_fuzzy_match_typo(self, matcher: GuessMatcher) -> None:
        """Test fuzzy matching with typos."""
        # girafe/giraffe: ~92% similarity — well above threshold
        is_match, score = matcher.fuzzy_match(GIRAFE, GIRAFFE)
        assert is_match
        assert score >= THRESHOLD

        # tigger/tiger: ~91% similarity — above threshold
        is_match, score = matcher.fuzzy_match(TIGGER, TIGER)
        assert is_match
        assert score >= THRESHOLD

        # elefant/elephant: ~80% similarity — below the 85% threshold,
        # so this is intentionally NOT a fuzzy match with current settings.
        is_match, score = matcher.fuzzy_match(ELEFANT, ELEPHANT)
        assert not is_match
        assert score < THRESHOLD

    def test_fuzzy_match_short_substring_not_credited(self, matcher: GuessMatcher) -> None:
        """A single CJK char must not fully match a longer word (partial_ratio gate)."""
        is_match, score = matcher.fuzzy_match("大", "大象")
        assert not is_match
        assert score < THRESHOLD
        # Multi-character substrings are still trusted above the length gate.
        assert matcher.fuzzy_match("new york", "new york city")[0]

    def test_fuzzy_match_partial_needs_most_of_the_target(self, matcher: GuessMatcher) -> None:
        """A short guess inside a long target, or a long guess containing a target, is no match."""
        assert matcher.match_guess("pine", "pineapple") is None
        assert matcher.match_guess("apple", "pineapple") is None
        assert matcher.match_guess("apple pineapple banana strawberry watermelon", "apple") is None
        targets = [
            GuessTarget(i, label, [])
            for i, label in enumerate(["apple", "pineapple", "banana", "strawberry", "watermelon"])
        ]
        spam = ["apple pineapple banana strawberry watermelon"] * 5
        assert matcher.score_guesses_against_targets(spam, targets) == []

    def test_fuzzy_match_no_match(self, matcher: GuessMatcher) -> None:
        """Test fuzzy matching with completely different words."""
        is_match, score = matcher.fuzzy_match(CAT, ELEPHANT)
        assert not is_match
        assert score < THRESHOLD

    def test_match_guess_exact(self, matcher: GuessMatcher) -> None:
        """An exact match scores full similarity."""
        assert matcher.match_guess(CAT, CAT) == ONE_HUNDRED

    def test_match_guess_fuzzy(self, matcher: GuessMatcher) -> None:
        """A near miss on the target matches with its fuzzy similarity."""
        # girafe scores ~92% against giraffe — above the 85% threshold
        similarity = matcher.match_guess(GIRAFE, GIRAFFE)

        assert similarity is not None
        assert THRESHOLD <= similarity < ONE_HUNDRED

    def test_match_guess_with_alternatives(self, matcher: GuessMatcher) -> None:
        """An exact alias matches."""
        assert matcher.match_guess(COLOUR, COLOR, [COLOUR]) == ONE_HUNDRED

    def test_match_guess_no_match(self, matcher: GuessMatcher) -> None:
        """A different word does not match."""
        assert matcher.match_guess(ELEPHANT, CAT) is None

    def test_match_guess_blank_guess(self, matcher: GuessMatcher) -> None:
        """A guess that normalizes to nothing never matches."""
        assert matcher.match_guess("  ", CAT) is None

    def test_match_guess_non_latin_script(self, matcher: GuessMatcher) -> None:
        """Non-Latin answers must score (regression: ascii-ignore blanked them)."""
        # Russian and CJK — previously normalized to "" and never matched.
        cyrillic_cat = "кот"
        cjk_cat = "猫"
        assert normalize_text(cyrillic_cat.capitalize()) == cyrillic_cat
        assert normalize_text(cjk_cat) == cjk_cat
        assert matcher.match_guess(cyrillic_cat, cyrillic_cat) is not None
        assert matcher.match_guess(cjk_cat, cjk_cat) is not None

    def test_normalize_text_strips_accents(self) -> None:
        """Accents are still stripped so café matches cafe."""
        cafe = "cafe"
        assert normalize_text("Café") == cafe

    @pytest.mark.parametrize(
        ("guess", "target"),
        [
            ("ガラス", "カラス"),
            ("ばす", "はす"),
            ("ぱん", "はん"),
            ("ぱん", "ばん"),
            ("かいしゃ", "がいしゃ"),
            ("かいしゃいん", "がいしゃいん"),
            ("はんだんりょく", "ぱんだんりょく"),
        ],
    )
    @pytest.mark.parametrize("form", ["NFC", "NFD"])
    def test_japanese_voicing_changes_the_answer(
        self, matcher: GuessMatcher, guess: str, target: str, form: Literal["NFC", "NFD"]
    ) -> None:
        """Voiced and unvoiced kana must not earn each other's points."""
        guess = unicodedata.normalize(form, guess)
        target = unicodedata.normalize(form, target)
        for answer, wrong_guess in ((target, guess), (guess, target)):
            targets = [GuessTarget(1, answer, [])]
            assert matcher.score_guesses_against_targets([wrong_guess, answer], targets, "ja") == [answer]
            assert matcher.match_guess(wrong_guess, "猫", [answer], locale="ja") is None

    def test_fuzzy_scoring_accepts_japanese_typos_and_explicit_aliases(self, matcher: GuessMatcher) -> None:
        """Only the voicing shortcut is excluded from fuzzy scoring."""
        targets = [GuessTarget(1, "がいしゃいん", ["かいしゃいん"])]
        for guess in ("かいしゃいん", "がいしゃいんん"):
            assert matcher.score_guesses_against_targets([guess], targets, "ja") == [guess]

    @pytest.mark.parametrize(
        ("guess", "target"),
        [
            ("ねこ", "ネコ"),
            ("ネコ", "ねこ"),
            ("ｶﾗｽ", "カラス"),
            ("ｶﾞﾗｽ", "ガラス"),
            ("ｶﾞﾗｽ", "がらす"),
            ("\uff43\uff41\uff54", "cat"),
            ("\uff23\uff21\uff34", "cat"),
        ],
    )
    def test_japanese_width_and_kana_variants_score(self, matcher: GuessMatcher, guess: str, target: str) -> None:
        """Hiragana, katakana, half-width kana and full-width letters spell the same answer."""
        assert matcher.match_guess(guess, target, locale="ja") == ONE_HUNDRED
        assert matcher.match_guess(guess, "猫", [target], locale="ja") == ONE_HUNDRED

    @pytest.mark.parametrize(("guess", "target"), [("ｶﾞﾗｽ", "カラス"), ("ガラス", "からす"), ("ばす", "ハス")])
    def test_width_and_kana_folding_keeps_voicing(self, matcher: GuessMatcher, guess: str, target: str) -> None:
        """Folding width or script never joins a voiced kana with an unvoiced one."""
        assert matcher.match_guess(guess, target, locale="ja") is None
        assert matcher.match_guess(guess, "猫", [target], locale="ja") is None

    @pytest.mark.parametrize("answer", ["ガラス", "ばす", "ぱん", "café"])
    def test_canonical_forms_score_the_same_answer(self, matcher: GuessMatcher, answer: str) -> None:
        """Decomposed answers and accent-free Latin guesses still score."""
        guess = unicodedata.normalize("NFD", answer)
        targets = [GuessTarget(1, answer, [])]
        assert matcher.score_guesses_against_targets([guess], targets, "ja") == [guess]
        assert matcher.match_guess(guess, "猫", [answer], locale="ja") == ONE_HUNDRED
        assert matcher.match_guess("cafe", "café") == ONE_HUNDRED


class TestLocalePlurals:
    """Plural endings come from the guesser's language, not always from English."""

    @pytest.fixture
    def matcher(self) -> GuessMatcher:
        """Create a GuessMatcher instance."""
        return GuessMatcher()

    def test_german_does_not_add_an_english_plural(self, matcher: GuessMatcher) -> None:
        """German "Eis" (ice cream) is not a plural of "Ei" (egg)."""
        assert not matcher.exact_match("Eis", "Ei", locale="de")
        assert matcher.match_guess("Eis", "Ei", locale="de") is None

    def test_english_plurals_still_match(self, matcher: GuessMatcher) -> None:
        """English keeps its -s, -es and -ing endings."""
        assert matcher.exact_match(CATS, CAT, locale="en")
        assert matcher.exact_match(BOXES, BOX, locale="en-GB")
        assert matcher.exact_match(SINGING, SING, locale="en")
        assert not matcher.exact_match(SINGING, SING, locale="de")
        assert SING in _generate_variants(SINGING, "en")
        assert SING not in _generate_variants(SINGING, "de")
        assert SING not in _generate_variants(SINGING, "es")

    def test_spanish_plural_matches(self, matcher: GuessMatcher) -> None:
        """Spanish plurals add -s or -es, so they still match."""
        assert matcher.exact_match("gatos", "gato", locale="es")
        assert matcher.exact_match("flores", "flor", locale="es")

    def test_cjk_has_no_suffix_variants(self) -> None:
        """Japanese words get no Latin suffixes."""
        assert _generate_variants("ねこ", "ja") == frozenset({"ねこ"})

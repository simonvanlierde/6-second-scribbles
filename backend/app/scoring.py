"""Fuzzy matching and scoring logic for guess validation.

Uses rapidfuzz for high-performance fuzzy string matching.
"""
# spell-checker: ignore dakuten handakuten

from __future__ import annotations

__all__ = [
    "GuessMatcher",
    "GuessTarget",
    "guess_matcher",
    "normalize_text",
]

import functools
import unicodedata
from dataclasses import dataclass

from rapidfuzz import fuzz

_JAPANESE_VOICING_MARKS = frozenset({"\u3099", "\u309a"})
_REMOVE_JAPANESE_VOICING = str.maketrans("", "", "".join(_JAPANESE_VOICING_MARKS))


@dataclass(frozen=True)
class GuessTarget:
    """One canonical guess target with its localized accepted answers."""

    item_id: int
    label: str
    aliases: list[str]


# Katakana ァ..ヶ and the iteration marks ヽヾ sit 0x60 above their hiragana.
_KATAKANA_TO_HIRAGANA = {cp: cp - 0x60 for cp in (*range(0x30A1, 0x30F7), 0x30FD, 0x30FE)}


# Scoring normalizes each guess once per target and alias, and each label once per guess.
@functools.lru_cache(maxsize=4096)
def normalize_text(text: str) -> str:
    """Normalize text for comparison: casefold, strip, remove accents, fold width and kana.

    Keeps every script's base characters and the Japanese dakuten and handakuten
    (U+3099/U+309A), which distinguish letters. Other combining marks are optional,
    so ``café`` matches ``cafe``. Compatibility forms fold to their plain letter
    (full-width Latin letters, half-width ``ｶﾗｽ``), and katakana folds to hiragana,
    so ``ネコ`` matches ``ねこ``.

    NOTE: locales with other meaningful combining marks (such as Vietnamese tones)
    would need locale-aware stripping, with the room locale passed from ``score_round``.
    """
    # NFKD on both sides of casefold: U+2102 (double-struck C) only gains its case after NFKD.
    decomposed = unicodedata.normalize("NFKD", unicodedata.normalize("NFKD", text).casefold())
    without_marks = "".join(ch for ch in decomposed if ch in _JAPANESE_VOICING_MARKS or not unicodedata.combining(ch))
    without_marks = without_marks.translate(_KATAKANA_TO_HIRAGANA)
    # Strip after dropping marks: a stray mark would otherwise shield a space next to it.
    return unicodedata.normalize("NFC", without_marks).strip()


def _differs_only_in_japanese_voicing(guess: str, target: str) -> bool:
    if guess == target or guess.isascii() or target.isascii():
        return False
    guess_base = unicodedata.normalize("NFD", guess).translate(_REMOVE_JAPANESE_VOICING)
    target_base = unicodedata.normalize("NFD", target).translate(_REMOVE_JAPANESE_VOICING)
    return guess_base == target_base


# Languages whose regular plural adds -s or -es. Others (German "Ei"/"Eis", Dutch,
# Polish, Italian, CJK) form plurals differently, so a blind -s would join two words.
ENGLISH = "en"
_S_PLURAL_LANGUAGES = frozenset({ENGLISH, "es", "fr", "pt"})


@functools.lru_cache(maxsize=1024)
def _generate_variants(normalized: str, locale: str | None = None) -> frozenset[str]:
    """Generate the plural (and English -ing) variants of a normalized word.

    ``locale`` is the guesser's language; None keeps the English rules.
    """
    language = (locale or ENGLISH).split("-")[0].lower()
    variants = {normalized}

    if language in _S_PLURAL_LANGUAGES:
        if normalized.endswith("s"):
            variants.add(normalized[:-1])
            if normalized.endswith("es"):
                variants.add(normalized[:-2])
        else:
            variants.add(f"{normalized}s")
            variants.add(f"{normalized}es")

    if language == ENGLISH and normalized.endswith("ing"):
        variants.add(normalized[:-3])

    # A word that is all suffix ("s", "es", "ing") would leave "", which every such word shares.
    variants.discard("")
    return frozenset(variants)


PARTIAL_MIN_LENGTH = 4
# "new york" (8) must still reach "new york city" (13), a ratio of 0.62.
PARTIAL_MIN_COVERAGE = 0.6


class GuessMatcher:
    """Handles fuzzy matching of player guesses against correct answers."""

    FUZZY_MATCH_THRESHOLD = 85

    def exact_match(self, guess: str, target: str, locale: str | None = None) -> bool:
        """Check if guess exactly matches target, allowing the language's plural endings."""
        return bool(
            _generate_variants(normalize_text(guess), locale) & _generate_variants(normalize_text(target), locale)
        )

    def fuzzy_match(self, guess: str, target: str, locale: str | None = None) -> tuple[bool, float]:
        """Check if guess fuzzy matches target."""
        guess_norm = normalize_text(guess)
        target_norm = normalize_text(target)

        if self.exact_match(guess, target, locale):
            return True, 100.0

        token_score = fuzz.token_sort_ratio(guess_norm, target_norm)
        # partial_ratio scores any substring 100, so trust it only when the guess is
        # no longer than the target and spells out most of it ("new york" for
        # "new york city"). Otherwise "pine" would match "pineapple", and one long
        # guess listing every word would match every target. The 4-char floor also
        # keeps a single CJK character from fully matching "大象".
        covers = PARTIAL_MIN_LENGTH <= len(guess_norm) <= len(target_norm) and (
            len(guess_norm) >= PARTIAL_MIN_COVERAGE * len(target_norm)
        )
        partial_score = fuzz.partial_ratio(guess_norm, target_norm) if covers else 0
        similarity = max(token_score, partial_score)
        if similarity < self.FUZZY_MATCH_THRESHOLD:
            return False, similarity

        # Keep the similarity for round highlights even when this difference changes the answer.
        return not _differs_only_in_japanese_voicing(guess_norm, target_norm), similarity

    def match_guess(
        self, guess: str, target: str, aliases: list[str] | None = None, locale: str | None = None
    ) -> float | None:
        """Return the similarity when the guess matches the target or one of its aliases, else None.

        Aliases count only on an exact match; the target also counts on a fuzzy one.
        """
        if not normalize_text(guess):
            return None
        if self.exact_match(guess, target, locale) or any(
            self.exact_match(guess, alias, locale) for alias in aliases or []
        ):
            return 100.0
        is_match, similarity = self.fuzzy_match(guess, target, locale)
        return similarity if is_match else None

    def score_guesses_against_targets(
        self, guesses: list[str], targets: list[GuessTarget], locale: str | None = None
    ) -> list[str]:
        """Return the guesses that matched a target; each target counts once, so the score is the length."""
        matched_item_ids: set[int] = set()
        matched_guesses: list[str] = []

        for guess in guesses:
            best_target: GuessTarget | None = None
            best_similarity = 0.0

            for target in targets:
                if target.item_id in matched_item_ids:
                    continue
                similarity = self.match_guess(guess, target.label, target.aliases, locale)
                if similarity is not None and (best_target is None or similarity > best_similarity):
                    best_target = target
                    best_similarity = similarity

            if best_target is not None:
                matched_item_ids.add(best_target.item_id)
                matched_guesses.append(guess)

        return matched_guesses


guess_matcher = GuessMatcher()

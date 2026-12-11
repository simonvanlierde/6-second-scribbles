"""Property tests for guess normalization, matching and scoring."""

from hypothesis import example, given, settings
from hypothesis import strategies as st

# spell-checker: ignore abcdeiknorstgy
from app.scoring import GuessTarget, _generate_variants, guess_matcher, normalize_text

words = st.text(alphabet=st.characters(categories=["L", "M", "Zs"]), max_size=12)
ascii_words = st.text(alphabet="abcdeiknorstgy ", min_size=1, max_size=10)
fast = settings(max_examples=150, deadline=None)


@fast
@given(st.text())
# A combining mark before a space hid the space from strip() until the mark was dropped.
@example("\u0301 a")
def test_normalize_text_is_idempotent(text: str) -> None:
    """Normalizing twice changes nothing."""
    once = normalize_text(text)
    assert normalize_text(once) == once


@fast
@given(words.map(normalize_text).filter(bool))
def test_every_variant_of_a_word_is_a_word(word: str) -> None:
    """Stripping a suffix never leaves an empty word, which would match any other."""
    assert "" not in _generate_variants(word)


def test_suffix_only_words_do_not_match_each_other() -> None:
    """Short words that are all suffix only match themselves."""
    for guess, target in (("s", "ing"), ("es", "s"), ("ing", "es")):
        assert guess_matcher.match_guess(guess, target) is None, (guess, target)


# ASCII only: upper() is not reversible for every letter (the Turkish dotless i, U+0131, becomes "I", which
# casefolds to "i"), and that is a different word, not a different case.
@fast
@given(ascii_words, ascii_words)
def test_case_and_outer_spaces_never_change_a_match(guess: str, target: str) -> None:
    """Upper or title case and outer whitespace give the same result."""
    expected = guess_matcher.match_guess(guess, target)
    for variant in (guess.upper(), guess.title(), f"  {guess}\t"):
        assert guess_matcher.match_guess(variant, target) == expected


@fast
@given(st.lists(words, max_size=6), st.lists(words, max_size=5))
def test_no_target_is_matched_twice(guesses: list[str], labels: list[str]) -> None:
    """Each target scores at most once, so the score is at most min(guesses, targets)."""
    targets = [GuessTarget(item_id=i, label=label, aliases=[]) for i, label in enumerate(labels)]
    matched = guess_matcher.score_guesses_against_targets(guesses, targets)

    assert len(matched) <= min(len(guesses), len(targets))


hiragana_words = st.text(alphabet=st.characters(min_codepoint=0x3041, max_codepoint=0x3096), min_size=1, max_size=8)


@fast
@given(hiragana_words, hiragana_words)
def test_katakana_spelling_never_changes_a_match(guess: str, target: str) -> None:
    """The same word in katakana scores like its hiragana spelling."""
    katakana = "".join(chr(ord(ch) + 0x60) for ch in guess)
    expected = guess_matcher.match_guess(guess, target, locale="ja")
    assert guess_matcher.match_guess(katakana, target, locale="ja") == expected


# Printable ASCII sits 0xFEE0 below its full-width form; the space becomes the ideographic space.
_FULL_WIDTH = {cp: cp + 0xFEE0 for cp in range(0x21, 0x7F)} | {0x20: 0x3000}


@fast
@given(ascii_words, ascii_words)
def test_full_width_letters_never_change_a_match(guess: str, target: str) -> None:
    """Full-width letters (U+FF01..U+FF5E, typed with a Japanese IME) score like ASCII."""
    full_width = guess.translate(_FULL_WIDTH)
    expected = guess_matcher.match_guess(guess, target, locale="ja")
    assert guess_matcher.match_guess(full_width, target, locale="ja") == expected

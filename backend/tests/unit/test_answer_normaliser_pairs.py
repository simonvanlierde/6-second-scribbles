"""The exact answer matcher against the pair fixture shared with sensebank.

sensebank checks the deck for answers the game would confuse, with a port of this matcher.
Both repositories keep ``tests/fixtures/answer-normaliser-pairs.json`` byte-identical and
run their own matcher over it, so a change to one matcher fails here or there until the
other follows or the pair is listed in ``known_differences``.
"""
# spell-checker: ignore sensebank normaliser

import json
from pathlib import Path

import pytest
import yaml

from app.scoring import guess_matcher

REPO = Path(__file__).resolve().parents[3]
FIXTURE = json.loads((REPO / "tests/fixtures/answer-normaliser-pairs.json").read_text(encoding="utf-8"))
KNOWN = {(d["locale"], d["a"], d["b"]): d["6-second-scribbles"] for d in FIXTURE["known_differences"]}


def _cases() -> list:
    cases = []
    for expected, group in ((True, "same"), (False, "different")):
        for locale, pairs in FIXTURE[group].items():
            for a, b, *_ in pairs:
                cases.append(
                    pytest.param(locale, a, b, KNOWN.get((locale, a, b), expected), id=f"{group}-{locale}-{a}-{b}")
                )
    return cases


@pytest.mark.parametrize(("locale", "a", "b", "expected"), _cases())
def test_exact_match_follows_the_shared_pairs(locale: str, a: str, b: str, *, expected: bool) -> None:
    """Each pair matches, or not, as the fixture says, in either order."""
    assert guess_matcher.exact_match(a, b, locale) is expected
    assert guess_matcher.exact_match(b, a, locale) is expected


def test_the_pairs_cover_every_deck_locale() -> None:
    """A new deck locale needs its own accepted and rejected pairs."""
    deck = yaml.safe_load((REPO / "backend/scripts/seed_data.yaml").read_text(encoding="utf-8"))
    locales = {tr["locale"] for prompt in deck["prompts"] for tr in prompt["translations"]}
    for group in ("same", "different"):
        assert {locale for locale, pairs in FIXTURE[group].items() if pairs} == locales

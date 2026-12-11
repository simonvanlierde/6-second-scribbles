"""The rate-limit bucket follows the client IP the trusted proxy saw, never one a client wrote."""

from __future__ import annotations

import pytest
from starlette.requests import Request

from app.core.config import settings
from app.core.rate_limits import client_network, get_client_identifier

PEER = "172.18.0.5"  # the Caddy container, as the backend sees it
IPV6_NETWORK = "2001:db8:1:2::/64"
NO_ADDRESS = "unknown"


def _bucket(*, trust: bool, forwarded_for: str | None, peer: str | None = PEER) -> str:
    headers = [] if forwarded_for is None else [(b"x-forwarded-for", forwarded_for.encode())]
    scope = {"type": "http", "headers": headers, "client": None if peer is None else (peer, 50000)}
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(settings, "rate_limit_trust_forwarded_for", trust)
        return client_network(get_client_identifier(Request(scope)))


@pytest.mark.parametrize(
    ("forwarded_for", "expected"),
    [
        ("203.0.113.7", "203.0.113.7"),
        # Caddy overwrites the header with the visitor IP, but any proxy that appends
        # puts the address it saw last: the entries before it are the client's own words.
        ("198.51.100.1, 203.0.113.7", "203.0.113.7"),
        ("1.1.1.1,2.2.2.2, 203.0.113.7", "203.0.113.7"),
        (" 203.0.113.7 ", "203.0.113.7"),
        # An empty last entry falls back to the peer instead of one shared "" bucket.
        ("203.0.113.7,", PEER),
        ("", PEER),
        (None, PEER),
        ("2001:db8:1:2::1", IPV6_NETWORK),
        ("198.51.100.1, 2001:db8:1:2:ffff::9", IPV6_NETWORK),
    ],
    ids=[
        "single",
        "spoofed leftmost",
        "several spoofed",
        "whitespace",
        "trailing comma",
        "empty header",
        "no header",
        "ipv6 by /64",
        "ipv6 after spoofed",
    ],
)
def test_trusted_proxy_bucket_uses_the_last_forwarded_entry(forwarded_for: str | None, expected: str) -> None:
    """Behind Caddy, only the entry the proxy wrote picks the bucket."""
    assert _bucket(trust=True, forwarded_for=forwarded_for) == expected


@pytest.mark.parametrize("forwarded_for", ["203.0.113.7", "198.51.100.1, 203.0.113.7", "203.0.113.7,", None])
def test_untrusted_header_is_ignored(forwarded_for: str | None) -> None:
    """Without a trusted proxy in front, a client cannot pick its own bucket with the header."""
    assert _bucket(trust=False, forwarded_for=forwarded_for) == PEER


def test_ipv6_peer_is_grouped_by_64() -> None:
    """A directly connected IPv6 client cannot rotate through its /64 to get fresh buckets."""
    assert _bucket(trust=False, forwarded_for=None, peer="2001:db8:1:2::abcd") == IPV6_NETWORK


@pytest.mark.parametrize("trust", [True, False])
def test_no_peer_and_no_header_shares_one_bucket(*, trust: bool) -> None:
    """A connection with no address at all still lands in a bucket rather than skipping the limit."""
    assert _bucket(trust=trust, forwarded_for=None, peer=None) == NO_ADDRESS

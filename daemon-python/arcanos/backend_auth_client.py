"""
Backend authentication helpers for daemon URLs.
"""

from __future__ import annotations

import re
from urllib.parse import urlparse

# Former template destinations must never receive a credential, on any port or path.
_TEMPLATE_HOSTS = frozenset({"your-app.railway.app", "<your-service>.up.railway.app"})


def validate_backend_url(base_url: str, allow_http_dev: bool = False) -> str:
    """
    Purpose: Validate backend URL and enforce HTTPS for non-local URLs.
    Inputs/Outputs: base_url string, allow_http_dev flag; returns normalized URL or raises ValueError.
    Edge cases: Empty input returns empty string; localhost/127.0.0.1 allows HTTP; non-local HTTP requires allow_http_dev flag.
    """
    if not base_url:
        return ""
    
    base_url = base_url.strip()
    if not base_url:
        return ""
    
    # Every caller appends an endpoint to this base. Reject ambiguous authorities
    # and credentials in the URL before the HTTP library can reinterpret them.
    invalid = "Invalid backend address."
    if re.search(r"[\x00-\x20\x7f\\?#]", base_url):
        raise ValueError(invalid)
    parsed = urlparse(base_url)
    scheme = parsed.scheme.lower()
    hostname = parsed.hostname or ""
    if not hostname or parsed.username is not None or parsed.netloc.endswith(":") or parsed.port == 0:
        raise ValueError(invalid)
    if "[" in parsed.netloc:
        # urlparse validates the IPv6 literal but can ignore text after the closing bracket.
        if ":" not in hostname or not re.fullmatch(r"\[[0-9A-Fa-f:.]+\](?::[0-9]+)?", parsed.netloc):
            raise ValueError(invalid)
    else:
        dns_name = hostname.encode("idna").decode("ascii").lower().removesuffix(".")
        if dns_name in _TEMPLATE_HOSTS or len(dns_name) > 253 or any(
            not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in dns_name.split(".")
        ):
            raise ValueError(invalid)
    
    # Allow HTTP for localhost/127.0.0.1 or when explicitly allowed for dev
    is_localhost = hostname.lower() in ("localhost", "127.0.0.1", "::1")
    allow_http = is_localhost or allow_http_dev
    
    if scheme == "http" and not allow_http:
        raise ValueError(
            f"Backend URL must use HTTPS for non-local URLs. "
            f"Got: {base_url}. "
            f"Use https:// or set BACKEND_ALLOW_HTTP=true for development."
        )
    
    if scheme not in ("http", "https"):
        raise ValueError(
            f"Backend URL must use http:// or https:// scheme. Got: {base_url}"
        )
    
    # Normalize: remove trailing slash
    normalized = base_url.rstrip("/")
    
    if scheme == "http" and allow_http_dev and not is_localhost:
        # Log warning when HTTP is explicitly allowed for non-localhost
        import logging
        logger = logging.getLogger("arcanos.backend_auth")
        logger.warning(
            f"Backend URL uses HTTP with BACKEND_ALLOW_HTTP=true: {normalized}. "
            f"This should only be used in development environments."
        )
    
    return normalized


def normalize_backend_url(base_url: str, allow_http_dev: bool = False) -> str:
    """
    Purpose: Normalize backend base URL for request building with HTTPS enforcement.
    Inputs/Outputs: base_url string, optional allow_http_dev flag; returns normalized URL without trailing slash.
    Edge cases: Empty input returns empty string; validates HTTPS unless localhost or allow_http_dev is True.
    """
    if not base_url:
        return ""
    
    # Validate and normalize URL (enforces HTTPS for non-local URLs)
    return validate_backend_url(base_url, allow_http_dev)


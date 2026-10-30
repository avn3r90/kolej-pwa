# -*- coding: utf-8 -*-
# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
#
# SPDX-License-Identifier: GPL-2.0-or-later

"""
Centralized, high-performance HTTP client management with connection pooling,
HTTP Keep-Alive reuse, and graceful resource cleanup for FastAPI lifespan.
"""

import httpx
from typing import Optional

_shared_client: Optional[httpx.AsyncClient] = None

def get_http_client() -> httpx.AsyncClient:
    """Returns the shared connection-pooled AsyncClient, instantiating it if closed or uninitialized."""
    global _shared_client
    if _shared_client is None or _shared_client.is_closed:
        _shared_client = httpx.AsyncClient(
            limits=httpx.Limits(
                max_keepalive_connections=25,
                max_connections=40,
                keepalive_expiry=60.0
            ),
            timeout=httpx.Timeout(10.0, connect=5.0)
        )
    return _shared_client

async def close_http_client() -> None:
    """Gracefully closes all pooled connections during application shutdown."""
    global _shared_client
    if _shared_client is not None and not _shared_client.is_closed:
        await _shared_client.aclose()
        _shared_client = None

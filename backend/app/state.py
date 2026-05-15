"""Mutable global application state.

Initialized to defaults; overwritten during the FastAPI lifespan startup.
"""
from __future__ import annotations

from app.market import PriceCache

price_cache: PriceCache = PriceCache()
market_source = None  # MarketDataSource, set during lifespan startup

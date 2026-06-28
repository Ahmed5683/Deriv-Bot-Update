import asyncio
import os
import time
import json
from datetime import datetime
from typing import Optional, List, Dict, Any
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRouter
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
import websockets
import httpx
import uvicorn

APP_ID   = os.getenv("DERIV_APP_ID", "")
TOKEN    = os.getenv("DERIV_TOKEN", "")
PORT     = int(os.getenv("PORT", "8080"))

# Old WebSocket endpoint — still used for market scanning (OHLC / tick data)
WS_URL        = "wss://ws.derivws.com/websockets/v3?app_id=1089"

# New Deriv REST base URL (v2 API)
DERIV_REST    = "https://api.derivws.com"

# ── Auto-trading settings (overridable via env) ──────────────
TRADE_STAKE        = float(os.getenv("TRADE_STAKE",        "1.0"))
TRADE_STOP_LOSS    = float(os.getenv("TRADE_STOP_LOSS",    "0.50"))
TRADE_TAKE_PROFIT  = float(os.getenv("TRADE_TAKE_PROFIT",  "2.00"))
TRADE_ON_DEMO_ONLY = os.getenv("TRADE_ON_DEMO_ONLY", "true").lower() == "true"

# Limit concurrent WebSocket connections
_ws_semaphore = asyncio.Semaphore(15)

SYMBOL_CONFIG = {
    # Crash Indices
    "CRASH500":  {"multiplier": 400, "name": "Crash 500"},
    "CRASH600":  {"multiplier": 400, "name": "Crash 600"},
    "CRASH900":  {"multiplier": 400, "name": "Crash 900"},
    "CRASH1000": {"multiplier": 400, "name": "Crash 1000"},
    # Boom Indices
    "BOOM500":   {"multiplier": 400, "name": "Boom 500"},
    "BOOM600":   {"multiplier": 400, "name": "Boom 600"},
    "BOOM900":   {"multiplier": 400, "name": "Boom 900"},
    "BOOM1000":  {"multiplier": 300, "name": "Boom 1000"},
}

# ── EMA settings ─────────────────────────────────────────────
EMA_FAST            = 50     # EMA 50  (orange)
EMA_SLOW            = 200    # EMA 200 (purple)

# ── DPO + Aroon + ADX strategy settings ──────────────────────
DPO_PERIOD          = 500    # Detrended Price Oscillator period
AROON_PERIOD        = 250    # Aroon Up/Down period
ADX_PERIOD          = 120    # ADX period
ADX_THRESHOLD       = 10.0   # Only trade when ADX < this value

CACHE_TTL           = 60
TRADE_COOLDOWN_SECS = 300

# Need enough candles for DPO(500) + shift(251) = 751 bars, rounded up
ANALYSIS_CANDLES    = 900
CHART_CANDLES       = 1100

_analysis_cache:      Optional[Dict] = None
_analysis_cache_time: float = 0
_chart_cache:         Dict[str, Dict]  = {}
_chart_cache_time:    Dict[str, float] = {}
_trade_log:      List[Dict] = []
_trade_cooldown: Dict[str, float] = {}


# ──────────────────────────────────────────────────
# WebSocket helpers
# ──────────────────────────────────────────────────

async def ws_send_recv(ws, payload: Dict, timeout: float = 15.0) -> Dict:
    await ws.send(json.dumps(payload))
    resp = json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))
    if resp.get("error"):
        raise RuntimeError(resp["error"].get("message", "Unknown error"))
    return resp


async def _fetch_candles_once(symbol: str, count: int, granularity: int = 60) -> List[Dict]:
    async def _do():
        async with websockets.connect(WS_URL, open_timeout=15) as ws:
            return await ws_send_recv(ws, {
                "ticks_history": symbol,
                "adjust_start_time": 1,
                "count": count,
                "end": "latest",
                "granularity": granularity,
                "style": "candles",
            }, timeout=15.0)
    async with _ws_semaphore:
        resp = await asyncio.wait_for(_do(), timeout=25)
    return resp.get("candles", [])


async def fetch_candles_ws(symbol: str, count: int, granularity: int = 60) -> List[Dict]:
    """Fetch with one automatic retry and a hard per-attempt timeout."""
    try:
        return await _fetch_candles_once(symbol, count, granularity)
    except Exception as e:
        await asyncio.sleep(2)
        try:
            return await _fetch_candles_once(symbol, count, granularity)
        except Exception as e2:
            raise RuntimeError(f"fetch failed after 2 attempts: {e2}") from e2




# ──────────────────────────────────────────────────
# EMA helpers
# ──────────────────────────────────────────────────

def _ema(prices: List[float], period: int) -> List[float]:
    """Exponential Moving Average. Returns list aligned with prices[period-1:]."""
    if len(prices) < period:
        return []
    k    = 2.0 / (period + 1)
    seed = sum(prices[:period]) / period
    out  = [seed]
    for p in prices[period:]:
        out.append(p * k + out[-1] * (1 - k))
    return out


def get_ema_trend(closes: List[float]) -> Dict[str, Any]:
    """
    Compute EMA50 and EMA200, classify trend, and detect crossovers.
    UPTREND:       price > EMA50 > EMA200
    DOWNTREND:     price < EMA50 < EMA200
    SIDEWAYS:      neither condition met
    bullish_cross: EMA50 just crossed above EMA200 (current bar)
    bearish_cross: EMA50 just crossed below EMA200 (current bar)
    """
    price      = closes[-1]
    ema50_vals  = _ema(closes, EMA_FAST)
    ema200_vals = _ema(closes, EMA_SLOW)

    if not ema50_vals or not ema200_vals:
        return {
            "trend":         "SIDEWAYS",
            "ema50":         None,
            "ema200":        None,
            "ema50_vals":    ema50_vals,
            "ema200_vals":   ema200_vals,
            "bullish_cross": False,
            "bearish_cross": False,
        }

    ema50  = round(ema50_vals[-1],  4)
    ema200 = round(ema200_vals[-1], 4)

    if price > ema50 and ema50 > ema200:
        trend = "UPTREND"
    elif price < ema50 and ema50 < ema200:
        trend = "DOWNTREND"
    else:
        trend = "SIDEWAYS"

    # Crossover: compare the last two bars (both arrays end on the same close)
    bullish_cross = False
    bearish_cross = False
    if len(ema50_vals) >= 2 and len(ema200_vals) >= 2:
        prev50  = ema50_vals[-2]
        prev200 = ema200_vals[-2]
        curr50  = ema50_vals[-1]
        curr200 = ema200_vals[-1]
        bullish_cross = (prev50 <= prev200) and (curr50 > curr200)
        bearish_cross = (prev50 >= prev200) and (curr50 < curr200)

    return {
        "trend":         trend,
        "ema50":         ema50,
        "ema200":        ema200,
        "ema50_vals":    ema50_vals,
        "ema200_vals":   ema200_vals,
        "bullish_cross": bullish_cross,
        "bearish_cross": bearish_cross,
    }


def detect_ema_state(price: float, trend: str, ema50: float, ema200: float) -> Dict[str, Any]:
    """
    Classify market state using EMA50/200.
    PULLBACK:  In UPTREND but price < EMA50 (pulling back to fast EMA)
               In DOWNTREND but price > EMA50
    IN_TREND:  Fully aligned with both EMAs
    SIDEWAYS:  EMAs not aligned
    """
    if trend == "UPTREND":
        if price < ema50:
            return {
                "state":       "PULLBACK",
                "bos_level":   None,
                "choch_level": None,
                "description": f"Pullback ▲ Price {price:.4f} below EMA50 {ema50:.4f} · EMA50 > EMA200",
            }
        return {
            "state":       "IN_TREND",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Uptrend · Price {price:.4f} > EMA50 {ema50:.4f} > EMA200 {ema200:.4f}",
        }
    elif trend == "DOWNTREND":
        if price > ema50:
            return {
                "state":       "PULLBACK",
                "bos_level":   None,
                "choch_level": None,
                "description": f"Pullback ▼ Price {price:.4f} above EMA50 {ema50:.4f} · EMA50 < EMA200",
            }
        return {
            "state":       "IN_TREND",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Downtrend · Price {price:.4f} < EMA50 {ema50:.4f} < EMA200 {ema200:.4f}",
        }
    else:
        return {
            "state":       "SIDEWAYS",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Sideways · EMA50 {ema50:.4f} ≈ EMA200 {ema200:.4f} · price {price:.4f}",
        }


# ──────────────────────────────────────────────────
# Indicators
# ──────────────────────────────────────────────────

def calc_dpo(closes: List[float], period: int = DPO_PERIOD) -> Dict:
    """Detrended Price Oscillator — identical to the user's reference implementation.

    shift = period // 2 + 1  (= 126 for period=250)
    DPO[i] = close[i] - SMA(close[i-shift-period+1 : i-shift+1])

    Cross UP  (−→+): buy signal for BOOM symbols.
    Cross DOWN (+→−): sell signal for CRASH symbols.
    """
    shift  = period // 2 + 1
    needed = period + shift      # 376 bars for DPO(250)

    if len(closes) < needed + 1:
        return {"value": None, "cross_up": False, "cross_down": False, "values": []}

    dpo_vals: List[float] = []
    for i in range(needed - 1, len(closes)):
        sma_end   = i - shift + 1
        sma_start = sma_end - period
        if sma_start < 0:
            continue
        sma = sum(closes[sma_start:sma_end]) / period
        dpo_vals.append(closes[i] - sma)

    if not dpo_vals:
        return {"value": None, "cross_up": False, "cross_down": False, "values": []}

    current  = dpo_vals[-1]
    previous = dpo_vals[-2] if len(dpo_vals) >= 2 else None

    cross_up   = previous is not None and previous < 0 and current > 0
    cross_down = previous is not None and previous > 0 and current < 0

    return {
        "value":      round(current, 4),
        "cross_up":   cross_up,
        "cross_down": cross_down,
        "values":     [round(v, 4) for v in dpo_vals[-100:]],
    }


def calc_aroon(candles: List[Dict], period: int = AROON_PERIOD) -> Dict:
    """Aroon Up/Down — identical to the user's reference implementation.

    Window = the `period` bars immediately before the current bar.
    Aroon Up   = ((period − days_since_highest_high) / period) × 100
    Aroon Down = ((period − days_since_lowest_low)  / period) × 100
    Returns current values plus last 100 historical up/down values.
    """
    if len(candles) < period + 1:
        return {"up": None, "down": None, "up_gt_down": False, "down_gt_up": False,
                "up_values": [], "down_values": []}

    up_vals:   List[float] = []
    down_vals: List[float] = []

    # Compute rolling Aroon for last 100 bars (or as many as available)
    total      = len(candles)
    start_idx  = max(period + 1, total - 100)
    for i in range(start_idx, total):
        window = candles[i - period - 1: i - 1]
        if len(window) < period:
            continue
        highs = [float(c["high"]) for c in window]
        lows  = [float(c["low"])  for c in window]
        hi_idx  = highs.index(max(highs))
        lo_idx  = lows.index(min(lows))
        dsH = period - hi_idx - 1
        dsL = period - lo_idx - 1
        up_vals.append(round(((period - dsH) / period) * 100, 1))
        down_vals.append(round(((period - dsL) / period) * 100, 1))

    # Current value from the last computed bar
    aroon_up   = up_vals[-1]   if up_vals   else None
    aroon_down = down_vals[-1] if down_vals else None

    return {
        "up":          aroon_up,
        "down":        aroon_down,
        "up_gt_down":  (aroon_up or 0) > (aroon_down or 0),
        "down_gt_up":  (aroon_down or 0) > (aroon_up or 0),
        "up_values":   up_vals,
        "down_values": down_vals,
    }


def calc_adx(candles: List[Dict], period: int = ADX_PERIOD) -> Dict:
    """Average Directional Index (Wilder smoothing).

    Returns current ADX value and last 100 historical values.
    ADX < ADX_THRESHOLD → low-trend / range-bound market (our trade entry condition).
    """
    if len(candles) < period * 2 + 1:
        return {"value": None, "below_threshold": False, "values": []}

    highs  = [float(c["high"])  for c in candles]
    lows   = [float(c["low"])   for c in candles]
    closes = [float(c["close"]) for c in candles]

    tr_list, pdm_list, ndm_list = [], [], []
    for i in range(1, len(candles)):
        h, l, pc = highs[i], lows[i], closes[i - 1]
        tr  = max(h - l, abs(h - pc), abs(l - pc))
        pdm = max(highs[i] - highs[i - 1], 0) if (highs[i] - highs[i - 1]) > (lows[i - 1] - lows[i]) else 0.0
        ndm = max(lows[i - 1] - lows[i], 0)   if (lows[i - 1] - lows[i]) > (highs[i] - highs[i - 1]) else 0.0
        tr_list.append(tr)
        pdm_list.append(pdm)
        ndm_list.append(ndm)

    def wilder_smooth(data: List[float], p: int) -> List[float]:
        if len(data) < p:
            return []
        smoothed = [sum(data[:p])]
        for v in data[p:]:
            smoothed.append(smoothed[-1] - smoothed[-1] / p + v)
        return smoothed

    atr  = wilder_smooth(tr_list,  period)
    pdi  = wilder_smooth(pdm_list, period)
    ndi  = wilder_smooth(ndm_list, period)

    min_len = min(len(atr), len(pdi), len(ndi))
    if min_len == 0:
        return {"value": None, "below_threshold": False, "values": []}

    dx_list = []
    for i in range(min_len):
        a = atr[i]
        if a == 0:
            dx_list.append(0.0)
            continue
        pdi_val = 100 * pdi[i] / a
        ndi_val = 100 * ndi[i] / a
        denom   = pdi_val + ndi_val
        dx_list.append(100 * abs(pdi_val - ndi_val) / denom if denom else 0.0)

    adx_vals = wilder_smooth(dx_list, period)
    if not adx_vals:
        return {"value": None, "below_threshold": False, "values": []}

    current = round(adx_vals[-1], 2)
    return {
        "value":           current,
        "below_threshold": current < ADX_THRESHOLD,
        "values":          [round(v, 2) for v in adx_vals[-100:]],
    }


# ──────────────────────────────────────────────────
# Analysis
# ──────────────────────────────────────────────────

async def analyze_symbol(symbol: str, config: Dict) -> Optional[Dict]:
    try:
        candles = await fetch_candles_ws(symbol, ANALYSIS_CANDLES)
        if len(candles) < max(EMA_SLOW, DPO_PERIOD + DPO_PERIOD // 2 + 1) + 10:
            return None

        highs  = [float(c["high"])  for c in candles]
        lows   = [float(c["low"])   for c in candles]
        closes = [float(c["close"]) for c in candles]
        price  = closes[-1]

        ema_data   = get_ema_trend(closes)
        trend      = ema_data["trend"]
        ema50      = ema_data["ema50"]
        ema200     = ema_data["ema200"]

        dpo        = calc_dpo(closes, DPO_PERIOD)
        aroon      = calc_aroon(candles, AROON_PERIOD)
        adx        = calc_adx(candles, ADX_PERIOD)
        state_info = detect_ema_state(price, trend, ema50 or 0, ema200 or 0)

        volatility = round(
            ((max(highs[-20:]) - min(lows[-20:])) / min(lows[-20:])) * 100, 1
        ) if len(highs) >= 20 else 0.0

        return {
            "symbol":        symbol,
            "name":          config["name"],
            "price":         round(price, 4),
            "volatility":    volatility,
            "state":         state_info["state"],
            "trend":         trend,
            "ema50":         ema50,
            "ema200":        ema200,
            "support":       ema50  if trend == "UPTREND"   else ema200,
            "resistance":    ema200 if trend == "UPTREND"   else ema50,
            "bos_level":     state_info.get("bos_level"),
            "choch_level":   state_info.get("choch_level"),
            "description":   state_info["description"],
            "dpo":           dpo,
            "aroon":         aroon,
            "adx":           adx,
            "ema_cross": {
                "bullish_cross": ema_data["bullish_cross"],
                "bearish_cross": ema_data["bearish_cross"],
            },
            "last_updated":  datetime.utcnow().isoformat(),
        }

    except Exception as e:
        print(f"[SCAN ERROR] {symbol}: {e}")
        return None


async def run_full_analysis() -> Dict:
    symbols_list = list(SYMBOL_CONFIG.items())
    tasks        = [analyze_symbol(symbol, config) for symbol, config in symbols_list]
    all_results  = await asyncio.gather(*tasks, return_exceptions=True)

    results: List[Dict] = []
    failed:  List[str]  = []
    skipped: List[str]  = []
    for (symbol, _), r in zip(symbols_list, all_results):
        if isinstance(r, dict):
            results.append(r)
        elif r is None:
            skipped.append(symbol)
        else:
            failed.append(f"{symbol}({r})")

    if skipped:
        print(f"[SCAN SKIP]  no/insufficient candles: {', '.join(skipped)}")
    if failed:
        print(f"[SCAN FAIL]  exceptions: {', '.join(failed)}")
    print(f"[SCAN OK]    {len(results)}/{len(symbols_list)} symbols succeeded")

    await asyncio.gather(*[_trigger_trade_if_confirmed(r) for r in results])

    counts: Dict[str, int] = {
        "PULLBACK": 0, "IN_TREND": 0, "SIDEWAYS": 0,
    }
    for r in results:
        counts[r["state"]] = counts.get(r["state"], 0) + 1

    return {
        "timestamp":           datetime.utcnow().isoformat(),
        "pullback_count":      counts.get("PULLBACK", 0),
        "bos_count":           0,
        "choch_count":         0,
        "trending_count":      counts.get("IN_TREND", 0),
        "consolidation_count": counts.get("SIDEWAYS", 0),
        "symbols":             results,
    }


async def build_chart_data(symbol: str) -> Dict:
    candles = await fetch_candles_ws(symbol, CHART_CANDLES)

    closes = [float(c["close"]) for c in candles]

    ema_data    = get_ema_trend(closes)
    trend       = ema_data["trend"]
    ema50       = ema_data["ema50"]
    ema200      = ema_data["ema200"]

    ema50_vals  = [round(v, 4) for v in ema_data["ema50_vals"]]
    ema200_vals = [round(v, 4) for v in ema_data["ema200_vals"]]

    dpo   = calc_dpo(closes, DPO_PERIOD)
    aroon = calc_aroon(candles, AROON_PERIOD)

    candle_data = [
        {"time": c["epoch"], "open": float(c["open"]), "high": float(c["high"]),
         "low": float(c["low"]), "close": float(c["close"])}
        for c in candles
    ]
    return {
        "symbol":        symbol,
        "trend":         trend,
        "candles":       candle_data,
        "ema50_values":  ema50_vals,
        "ema200_values": ema200_vals,
        "ema50":         ema50,
        "ema200":        ema200,
        "dpo":           dpo,
        "aroon":         aroon,
        "ema_cross": {
            "bullish_cross": ema_data["bullish_cross"],
            "bearish_cross": ema_data["bearish_cross"],
        },
        "bar_count":     len(candles),
        "last_updated":  datetime.utcnow().isoformat(),
    }


# ──────────────────────────────────────────────────
# Auto-trading engine  (new Deriv API v2)
# ──────────────────────────────────────────────────

async def _get_authenticated_ws_url() -> str:
    """Use new Deriv REST API to get an OTP-authenticated WebSocket URL.

    Flow:
      1. GET /trading/v1/options/accounts  → pick demo or real account
      2. POST /trading/v1/options/accounts/{id}/otp → get authenticated WS URL
    """
    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Deriv-App-ID":  APP_ID,
        "Content-Type":  "application/json",
    }
    target_type = "demo" if TRADE_ON_DEMO_ONLY else "real"

    async with httpx.AsyncClient(timeout=15) as client:
        # Step 1 — list accounts
        resp = await client.get(f"{DERIV_REST}/trading/v1/options/accounts", headers=headers)
        if resp.status_code != 200:
            raise RuntimeError(f"GET accounts failed {resp.status_code}: {resp.text}")
        accounts = resp.json().get("data", [])

        account = next(
            (a for a in accounts if a.get("account_type") == target_type and a.get("status") == "active"),
            None
        )
        if not account:
            raise RuntimeError(
                f"No active {target_type} account found. "
                f"Available: {[a.get('account_type') for a in accounts]}"
            )

        account_id = account["account_id"]
        print(f"[TRADE]     Using account {account_id} ({target_type}), "
              f"balance={account.get('balance')} {account.get('currency')}")

        # Step 2 — get OTP → authenticated WS URL
        otp_resp = await client.post(
            f"{DERIV_REST}/trading/v1/options/accounts/{account_id}/otp",
            headers=headers,
        )
        if otp_resp.status_code not in (200, 201):
            raise RuntimeError(f"OTP request failed {otp_resp.status_code}: {otp_resp.text}")

        ws_url = otp_resp.json()["data"]["url"]
        print(f"[TRADE]     Authenticated WS URL obtained")
        return ws_url


async def _place_multiplier_trade(symbol: str, contract_type: str) -> Dict:
    """Place MULTUP or MULTDOWN via new Deriv API v2 WebSocket."""
    if not TOKEN or not APP_ID:
        return {"ok": False,
                "error": "DERIV_TOKEN and DERIV_APP_ID not configured",
                "contract_type": contract_type, "symbol": symbol}

    # Get a fresh OTP-authenticated WebSocket URL
    try:
        trade_ws = await _get_authenticated_ws_url()
    except Exception as e:
        return {"ok": False, "error": f"Auth setup failed: {e}",
                "contract_type": contract_type, "symbol": symbol}

    multiplier = SYMBOL_CONFIG[symbol]["multiplier"]
    last_error = "unknown"

    for attempt in range(3):
        try:
            async with websockets.connect(
                trade_ws,
                open_timeout=20,
                ping_interval=None,
            ) as ws:
                # No authorize step needed — OTP URL is pre-authenticated

                prop_resp = await ws_send_recv(ws, {
                    "proposal":           1,
                    "amount":             TRADE_STAKE,
                    "basis":              "stake",
                    "contract_type":      contract_type,
                    "currency":           "USD",
                    "underlying_symbol":  symbol,   # new API uses underlying_symbol
                    "multiplier":         multiplier,
                    "limit_order":        {"stop_loss": TRADE_STOP_LOSS,
                                          "take_profit": TRADE_TAKE_PROFIT},
                }, timeout=20.0)

                if prop_resp.get("error"):
                    err_msg = prop_resp["error"].get("message", str(prop_resp["error"]))
                    return {"ok": False, "error": f"Proposal failed: {err_msg}",
                            "contract_type": contract_type, "symbol": symbol}

                proposal    = prop_resp.get("proposal", {})
                proposal_id = proposal.get("id")
                ask_price   = proposal.get("ask_price")

                if not proposal_id:
                    return {"ok": False, "error": "No proposal ID returned by Deriv",
                            "contract_type": contract_type, "symbol": symbol}

                buy_resp = await ws_send_recv(ws, {"buy": proposal_id, "price": ask_price}, timeout=20.0)
                if buy_resp.get("error"):
                    err_msg = buy_resp["error"].get("message", str(buy_resp["error"]))
                    return {"ok": False, "error": f"Buy failed: {err_msg}",
                            "contract_type": contract_type, "symbol": symbol}

                buy = buy_resp.get("buy", {})
                return {
                    "ok":            True,
                    "contract_id":   buy.get("contract_id"),
                    "contract_type": contract_type,
                    "symbol":        symbol,
                    "multiplier":    multiplier,
                    "ask_price":     ask_price,
                    "balance_after": buy.get("balance_after"),
                }

        except (websockets.exceptions.ConnectionClosed,
                websockets.exceptions.WebSocketException) as e:
            last_error = f"WS error (attempt {attempt+1}/3): {e}"
            print(f"[TRADE WS]  {symbol} {last_error}")
            if attempt < 2:
                await asyncio.sleep(2 ** attempt)
        except asyncio.TimeoutError:
            last_error = f"Timeout (attempt {attempt+1}/3)"
            print(f"[TRADE WS]  {symbol} {last_error}")
            if attempt < 2:
                await asyncio.sleep(2 ** attempt)
        except Exception as e:
            return {"ok": False, "error": str(e), "contract_type": contract_type, "symbol": symbol}

    return {"ok": False, "error": last_error, "contract_type": contract_type, "symbol": symbol}


async def _trigger_trade_if_confirmed(sym: Dict) -> None:
    """DPO + Aroon + ADX strategy:
      BOOM  symbols → BUY  (MULTUP):   DPO crosses above 0  AND  Aroon Up > Aroon Down  AND ADX < 10
      CRASH symbols → SELL (MULTDOWN): DPO crosses below 0  AND  Aroon Down > Aroon Up  AND ADX < 10
    """
    global _trade_log, _trade_cooldown

    symbol   = sym["symbol"]
    is_boom  = symbol.startswith("BOOM")
    is_crash = symbol.startswith("CRASH")
    if not is_boom and not is_crash:
        return

    dpo   = sym.get("dpo")   or {}
    aroon = sym.get("aroon") or {}
    adx   = sym.get("adx")   or {}

    # ADX filter — only trade in low-trend / range-bound conditions
    adx_val = adx.get("value")
    if adx_val is None or adx_val >= ADX_THRESHOLD:
        return

    if is_boom:
        # Buy signal: DPO crosses from − to + AND Aroon Up dominant
        if not (dpo.get("cross_up") and aroon.get("up_gt_down")):
            return
        contract_type = "MULTUP"
        signal_label  = f"DPO↑ Aroon Up> ADX{adx_val:.1f}<{ADX_THRESHOLD}"
    else:
        # Sell signal: DPO crosses from + to − AND Aroon Down dominant
        if not (dpo.get("cross_down") and aroon.get("down_gt_up")):
            return
        contract_type = "MULTDOWN"
        signal_label  = f"DPO↓ Aroon Dn> ADX{adx_val:.1f}<{ADX_THRESHOLD}"

    now = time.time()
    if now - _trade_cooldown.get(symbol, 0) < TRADE_COOLDOWN_SECS:
        return

    _trade_cooldown[symbol] = now
    result    = await _place_multiplier_trade(symbol, contract_type)
    direction = "BUY" if contract_type == "MULTUP" else "SELL"
    dpo_val   = dpo.get("value", 0.0)

    entry = {
        "timestamp":     datetime.utcnow().isoformat(),
        "symbol":        symbol,
        "direction":     direction,
        "contract_type": contract_type,
        "strategy":      "DPO+Aroon",
        "signal":        signal_label,
        "dpo":           round(dpo_val, 4) if dpo_val else None,
        "aroon_up":      aroon.get("up"),
        "aroon_down":    aroon.get("down"),
        "contract_id":   result.get("contract_id"),
        "ok":            result.get("ok", False),
        "error":         result.get("error"),
    }
    _trade_log.insert(0, entry)
    if len(_trade_log) > 50:
        _trade_log = _trade_log[:50]

    status = f"✅ {result.get('contract_id')}" if result.get("ok") else f"❌ {result.get('error')}"
    print(f"[TRADE] {symbol} {direction} | {signal_label} | DPO={dpo_val} | {status}")


# ──────────────────────────────────────────────────
# FastAPI app
# ──────────────────────────────────────────────────

app = FastAPI(title="Deriv Market Scanner")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
router = APIRouter(prefix="/api")


@router.get("/healthz")
async def health():
    return {"status": "ok"}


@router.get("/market/symbols")
async def get_symbols():
    return [
        {"symbol": s, "name": c["name"], "multiplier": c["multiplier"]}
        for s, c in SYMBOL_CONFIG.items()
    ]


@router.get("/market/analysis")
async def market_analysis():
    global _analysis_cache, _analysis_cache_time
    now = time.time()
    if _analysis_cache and (now - _analysis_cache_time) < CACHE_TTL:
        return _analysis_cache
    try:
        data = await run_full_analysis()
        _analysis_cache      = data
        _analysis_cache_time = now
        return data
    except Exception as e:
        if _analysis_cache:
            return _analysis_cache
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/market/chart/{symbol}")
async def get_chart(symbol: str):
    if symbol not in SYMBOL_CONFIG:
        raise HTTPException(status_code=404, detail="Symbol not found")
    now = time.time()
    if symbol in _chart_cache and (now - _chart_cache_time.get(symbol, 0)) < CACHE_TTL:
        return _chart_cache[symbol]
    try:
        data = await build_chart_data(symbol)
        _chart_cache[symbol]      = data
        _chart_cache_time[symbol] = now
        return data
    except Exception as e:
        if symbol in _chart_cache:
            return _chart_cache[symbol]
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/trading/status")
async def trading_status():
    now = time.time()
    cooldowns = {
        s: round(TRADE_COOLDOWN_SECS - (now - t))
        for s, t in _trade_cooldown.items()
        if now - t < TRADE_COOLDOWN_SECS
    }
    return {"trades": _trade_log, "cooldowns": cooldowns}


@router.get("/trading/config")
async def trading_config():
    return {
        "trading_enabled":    bool(TOKEN and APP_ID),
        "trade_on_demo_only": TRADE_ON_DEMO_ONLY,
        "stake":              TRADE_STAKE,
        "stop_loss":          TRADE_STOP_LOSS,
        "take_profit":        TRADE_TAKE_PROFIT,
        "cooldown_secs":      TRADE_COOLDOWN_SECS,
    }


app.include_router(router)

# ── Production: serve built frontend ──────────────────────────
_FRONTEND = Path(__file__).parent.parent / "dashboard" / "dist" / "public"

if _FRONTEND.exists():
    app.mount("/assets", StaticFiles(directory=str(_FRONTEND / "assets")), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        return FileResponse(str(_FRONTEND / "index.html"))


@app.on_event("startup")
async def start_background_scanner():
    async def _loop():
        print(f"[SCANNER] Started — Strategy: DPO({DPO_PERIOD})+Aroon({AROON_PERIOD}) | BOOM=SELL · CRASH=BUY")
        while True:
            tick_start = time.time()
            try:
                data = await run_full_analysis()
                global _analysis_cache, _analysis_cache_time
                _analysis_cache      = data
                _analysis_cache_time = time.time()
                pb      = data.get("pullback_count", 0)
                elapsed = time.time() - tick_start
                print(f"[SCANNER] Scan complete — {len(data.get('symbols', []))} symbols | {pb} pullback(s) | {elapsed:.1f}s  [DPO+Aroon]")
            except Exception as e:
                print(f"[SCANNER] Error during scan: {e}")
            elapsed = time.time() - tick_start
            await asyncio.sleep(max(0, 60 - elapsed))
    asyncio.create_task(_loop())


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=PORT)

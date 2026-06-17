import asyncio
import os
import time
import math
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
import uvicorn

APP_ID   = os.getenv("DERIV_APP_ID", "")
TOKEN    = os.getenv("DERIV_TOKEN", "")
PORT     = int(os.getenv("PORT", "8080"))
WS_URL   = "wss://ws.derivws.com/websockets/v3?app_id=1089"

# ── Auto-trading settings (overridable via env) ──────────────
TRADE_STAKE        = float(os.getenv("TRADE_STAKE",        "1.0"))
TRADE_STOP_LOSS    = float(os.getenv("TRADE_STOP_LOSS",    "0.50"))
TRADE_TAKE_PROFIT  = float(os.getenv("TRADE_TAKE_PROFIT",  "2.00"))
TRADE_ON_DEMO_ONLY = os.getenv("TRADE_ON_DEMO_ONLY", "true").lower() == "true"

# Limit concurrent WebSocket connections
_ws_semaphore = asyncio.Semaphore(15)

SYMBOL_CONFIG = {
    # Crash Indices
    "CRASH500":  {"multiplier": 300, "name": "Crash 500"},
    "CRASH600":  {"multiplier": 400, "name": "Crash 600"},
    "CRASH900":  {"multiplier": 400, "name": "Crash 900"},
    "CRASH1000": {"multiplier": 400, "name": "Crash 1000"},
    # Boom Indices
    "BOOM500":   {"multiplier": 300, "name": "Boom 500"},
    "BOOM600":   {"multiplier": 400, "name": "Boom 600"},
    "BOOM900":   {"multiplier": 400, "name": "Boom 900"},
    "BOOM1000":  {"multiplier": 300, "name": "Boom 1000"},
}

# ── Indicator settings ──────────────────────────────────────
TSI_PERIOD          = 55     # Pearson r trend strength — user-specified period
TSI_OVERSOLD        = -0.9
TSI_OVERBOUGHT      =  0.9
SUPERTREND_PERIOD   = 21
SUPERTREND_FACTOR   = 14.0

# ── EMA settings ─────────────────────────────────────────────
EMA_FAST            = 100    # EMA 100 (orange)
EMA_SLOW            = 350    # EMA 350 (purple)

CACHE_TTL           = 60
TRADE_COOLDOWN_SECS = 300

# Need enough candles for EMA350 warmup + analysis headroom
ANALYSIS_CANDLES    = 700
CHART_CANDLES       = 1000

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


async def _fetch_candles_once(symbol: str, count: int) -> List[Dict]:
    async def _do():
        async with websockets.connect(WS_URL, open_timeout=15) as ws:
            return await ws_send_recv(ws, {
                "ticks_history": symbol,
                "adjust_start_time": 1,
                "count": count,
                "end": "latest",
                "granularity": 60,
                "style": "candles",
            }, timeout=15.0)
    async with _ws_semaphore:
        resp = await asyncio.wait_for(_do(), timeout=25)
    return resp.get("candles", [])


async def fetch_candles_ws(symbol: str, count: int) -> List[Dict]:
    """Fetch with one automatic retry and a hard per-attempt timeout."""
    try:
        return await _fetch_candles_once(symbol, count)
    except Exception as e:
        await asyncio.sleep(2)
        try:
            return await _fetch_candles_once(symbol, count)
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
    Compute EMA100 and EMA350 and classify trend.
    UPTREND:   price > EMA100 > EMA350
    DOWNTREND: price < EMA100 < EMA350
    SIDEWAYS:  neither condition met
    """
    price       = closes[-1]
    ema100_vals = _ema(closes, EMA_FAST)
    ema350_vals = _ema(closes, EMA_SLOW)

    if not ema100_vals or not ema350_vals:
        return {
            "trend":        "SIDEWAYS",
            "ema100":       None,
            "ema350":       None,
            "ema100_vals":  ema100_vals,
            "ema350_vals":  ema350_vals,
        }

    ema100 = round(ema100_vals[-1], 4)
    ema350 = round(ema350_vals[-1], 4)

    if price > ema100 and ema100 > ema350:
        trend = "UPTREND"
    elif price < ema100 and ema100 < ema350:
        trend = "DOWNTREND"
    else:
        trend = "SIDEWAYS"

    return {
        "trend":       trend,
        "ema100":      ema100,
        "ema350":      ema350,
        "ema100_vals": ema100_vals,
        "ema350_vals": ema350_vals,
    }


def detect_ema_state(price: float, trend: str, ema100: float, ema350: float,
                     tsi_val: float) -> Dict[str, Any]:
    """
    Classify market state using EMA100/350.
    PULLBACK:  In UPTREND but price < EMA100 (pulling back to EMA)
               In DOWNTREND but price > EMA100 (pulling back to EMA)
    IN_TREND:  Fully aligned
    SIDEWAYS:  EMAs not aligned
    """
    if trend == "UPTREND":
        if price < ema100:
            return {
                "state":       "PULLBACK",
                "bos_level":   None,
                "choch_level": None,
                "description": f"Pullback ▲ Price {price:.4f} below EMA100 {ema100:.4f} · EMA100 > EMA350 · TSI {tsi_val:+.3f}",
            }
        return {
            "state":       "IN_TREND",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Uptrend · Price {price:.4f} > EMA100 {ema100:.4f} > EMA350 {ema350:.4f}",
        }
    elif trend == "DOWNTREND":
        if price > ema100:
            return {
                "state":       "PULLBACK",
                "bos_level":   None,
                "choch_level": None,
                "description": f"Pullback ▼ Price {price:.4f} above EMA100 {ema100:.4f} · EMA100 < EMA350 · TSI {tsi_val:+.3f}",
            }
        return {
            "state":       "IN_TREND",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Downtrend · Price {price:.4f} < EMA100 {ema100:.4f} < EMA350 {ema350:.4f}",
        }
    else:
        return {
            "state":       "SIDEWAYS",
            "bos_level":   None,
            "choch_level": None,
            "description": f"Sideways · EMA100 {ema100:.4f} ≈ EMA350 {ema350:.4f} · price {price:.4f}",
        }


# ──────────────────────────────────────────────────
# Indicators
# ──────────────────────────────────────────────────

def calc_tsi(closes: List[float], period: int = TSI_PERIOD) -> Dict:
    """Trend Strength Index — Pearson's r, range −1 to +1."""
    values: List[float] = []
    xs = list(range(period))
    mx = (period - 1) / 2.0
    sx = sum((x - mx) ** 2 for x in xs)
    for end in range(period, len(closes) + 1):
        window = closes[end - period:end]
        my    = sum(window) / period
        num   = sum((xs[i] - mx) * (window[i] - my) for i in range(period))
        sy    = sum((window[i] - my) ** 2 for i in range(period))
        denom = math.sqrt(sx * sy)
        values.append(round(num / denom if denom else 0.0, 4))
    current = values[-1] if values else 0.0
    return {
        "value":         current,
        "is_oversold":   current < TSI_OVERSOLD,
        "is_overbought": current > TSI_OVERBOUGHT,
        "values":        values[-100:],
    }


def calc_supertrend(highs: List[float], lows: List[float], closes: List[float],
                    period: int = SUPERTREND_PERIOD, factor: float = SUPERTREND_FACTOR) -> Dict:
    """Supertrend indicator using Wilder's ATR.
    direction:    1  = bullish (price above ST line)
                 -1  = bearish (price below ST line)
    bullish_cross: True on the bar where trend flips bearish → bullish
    bearish_cross: True on the bar where trend flips bullish → bearish
    """
    n = len(closes)
    empty = {"value": 0.0, "direction": 1,
             "bullish_cross": False, "bearish_cross": False,
             "values": [], "directions": []}
    if n < period + 2:
        return empty

    tr = [max(highs[i+1] - lows[i+1],
              abs(highs[i+1] - closes[i]),
              abs(lows[i+1]  - closes[i]))
          for i in range(n - 1)]
    if len(tr) < period:
        return empty

    atr_vals = [sum(tr[:period]) / period]
    for i in range(period, len(tr)):
        atr_vals.append((atr_vals[-1] * (period - 1) + tr[i]) / period)

    final_upper: List[float] = [0.0] * n
    final_lower: List[float] = [0.0] * n
    direction:   List[int]   = [1]   * n

    for i in range(period, n):
        k   = i - period
        hl2 = (highs[i] + lows[i]) / 2.0
        atr = atr_vals[k]
        bu  = hl2 + factor * atr
        bl  = hl2 - factor * atr

        if i == period:
            final_upper[i] = bu
            final_lower[i] = bl
            direction[i]   = 1
        else:
            final_upper[i] = bu if (bu < final_upper[i-1] or closes[i-1] > final_upper[i-1]) else final_upper[i-1]
            final_lower[i] = bl if (bl > final_lower[i-1] or closes[i-1] < final_lower[i-1]) else final_lower[i-1]

            if   direction[i-1] == -1 and closes[i] > final_upper[i]:
                direction[i] = 1
            elif direction[i-1] ==  1 and closes[i] < final_lower[i]:
                direction[i] = -1
            else:
                direction[i] = direction[i-1]

    st_vals = [round(final_lower[i] if direction[i] == 1 else final_upper[i], 4)
               for i in range(period, n)]
    st_dirs = direction[period:]

    curr_dir = direction[-1]
    prev_dir = direction[-2]

    return {
        "value":          st_vals[-1] if st_vals else 0.0,
        "direction":      curr_dir,
        "bullish_cross":  prev_dir == -1 and curr_dir ==  1,
        "bearish_cross":  prev_dir ==  1 and curr_dir == -1,
        "values":         st_vals[-100:],
        "directions":     st_dirs[-100:],
    }


# ──────────────────────────────────────────────────
# Analysis
# ──────────────────────────────────────────────────

async def analyze_symbol(symbol: str, config: Dict) -> Optional[Dict]:
    try:
        candles = await fetch_candles_ws(symbol, ANALYSIS_CANDLES)
        if len(candles) < EMA_SLOW + 10:
            return None

        highs  = [float(c["high"])  for c in candles]
        lows   = [float(c["low"])   for c in candles]
        closes = [float(c["close"]) for c in candles]
        price  = closes[-1]

        ema_data   = get_ema_trend(closes)
        trend      = ema_data["trend"]
        ema100     = ema_data["ema100"]
        ema350     = ema_data["ema350"]

        tsi        = calc_tsi(closes, TSI_PERIOD)
        supertrend = calc_supertrend(highs, lows, closes, SUPERTREND_PERIOD, SUPERTREND_FACTOR)

        state_info = detect_ema_state(price, trend, ema100 or 0, ema350 or 0, tsi["value"])

        volatility = round(
            ((max(highs[-20:]) - min(lows[-20:])) / min(lows[-20:])) * 100, 1
        ) if len(highs) >= 20 else 0.0

        return {
            "symbol":      symbol,
            "name":        config["name"],
            "price":       round(price, 4),
            "volatility":  volatility,
            "state":       state_info["state"],
            "trend":       trend,
            "ema100":      ema100,
            "ema350":      ema350,
            "support":     ema100 if trend == "UPTREND" else ema350,
            "resistance":  ema350 if trend == "UPTREND" else ema100,
            "bos_level":   state_info.get("bos_level"),
            "choch_level": state_info.get("choch_level"),
            "description": state_info["description"],
            "tsi":         tsi,
            "supertrend":  supertrend,
            "last_updated": datetime.utcnow().isoformat(),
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

    highs  = [float(c["high"])  for c in candles]
    lows   = [float(c["low"])   for c in candles]
    closes = [float(c["close"]) for c in candles]

    ema_data   = get_ema_trend(closes)
    trend      = ema_data["trend"]
    ema100     = ema_data["ema100"]
    ema350     = ema_data["ema350"]

    # EMA arrays aligned to closes (starting from index EMA_FAST-1 / EMA_SLOW-1)
    ema100_vals = [round(v, 4) for v in ema_data["ema100_vals"]]
    ema350_vals = [round(v, 4) for v in ema_data["ema350_vals"]]

    supertrend = calc_supertrend(highs, lows, closes, SUPERTREND_PERIOD, SUPERTREND_FACTOR)

    candle_data = [
        {"time": c["epoch"], "open": float(c["open"]), "high": float(c["high"]),
         "low": float(c["low"]), "close": float(c["close"])}
        for c in candles
    ]
    return {
        "symbol":       symbol,
        "trend":        trend,
        "candles":      candle_data,
        "ema100_values": ema100_vals,
        "ema350_values": ema350_vals,
        "ema100":       ema100,
        "ema350":       ema350,
        "supertrend":   supertrend,
        "bar_count":    len(candles),
        "last_updated": datetime.utcnow().isoformat(),
    }


# ──────────────────────────────────────────────────
# Auto-trading engine
# ──────────────────────────────────────────────────

async def _place_multiplier_trade(symbol: str, contract_type: str) -> Dict:
    """Place MULTUP or MULTDOWN via Deriv WebSocket API."""
    if not TOKEN or not APP_ID:
        return {"ok": False,
                "error": "DERIV_APP_ID and DERIV_TOKEN not configured — set them as secrets to enable auto-trading",
                "contract_type": contract_type, "symbol": symbol}

    multiplier = SYMBOL_CONFIG[symbol]["multiplier"]
    trade_ws   = f"wss://ws.derivws.com/websockets/v3?app_id={APP_ID}"

    try:
        async with websockets.connect(trade_ws, open_timeout=15) as ws:
            auth_resp = await ws_send_recv(ws, {"authorize": TOKEN}, timeout=15.0)
            auth      = auth_resp.get("authorize", {})

            if TRADE_ON_DEMO_ONLY and auth.get("is_virtual") != 1:
                return {"ok": False,
                        "error": "Token is for a real-money account. Set TRADE_ON_DEMO_ONLY=false env var to allow real trading.",
                        "contract_type": contract_type, "symbol": symbol}

            prop_resp = await ws_send_recv(ws, {
                "proposal":      1,
                "amount":        TRADE_STAKE,
                "basis":         "stake",
                "contract_type": contract_type,
                "currency":      "USD",
                "symbol":        symbol,
                "multiplier":    multiplier,
                "limit_order":   {"stop_loss": TRADE_STOP_LOSS,
                                  "take_profit": TRADE_TAKE_PROFIT},
            }, timeout=15.0)
            proposal    = prop_resp.get("proposal", {})
            proposal_id = proposal.get("id")
            ask_price   = proposal.get("ask_price")

            if not proposal_id:
                return {"ok": False, "error": "No proposal ID returned",
                        "contract_type": contract_type, "symbol": symbol}

            buy_resp = await ws_send_recv(ws, {"buy": proposal_id, "price": ask_price}, timeout=15.0)
            buy      = buy_resp.get("buy", {})

            return {
                "ok":            True,
                "contract_id":   buy.get("contract_id"),
                "contract_type": contract_type,
                "symbol":        symbol,
                "multiplier":    multiplier,
                "ask_price":     ask_price,
                "balance_after": buy.get("balance_after"),
            }
    except RuntimeError as e:
        return {"ok": False, "error": str(e), "contract_type": contract_type, "symbol": symbol}
    except Exception as e:
        return {"ok": False, "error": str(e), "contract_type": contract_type, "symbol": symbol}


async def _trigger_trade_if_confirmed(sym: Dict) -> None:
    """Entry signals — applies to ALL symbols regardless of type:
      SELL (MULTDOWN): TSI ≥ +0.9 in the last 10 bars + Supertrend bearish crossover
      BUY  (MULTUP):  TSI ≤ −0.9 in the last 10 bars + Supertrend bullish crossover
    Both signals are checked independently for every symbol.
    If both fire simultaneously the stronger TSI extreme wins.
    """
    global _trade_log, _trade_cooldown

    symbol = sym["symbol"]
    if symbol not in SYMBOL_CONFIG:
        return

    tsi        = sym.get("tsi")        or {}
    supertrend = sym.get("supertrend") or {}

    tsi_vals  = tsi.get("values", [])
    recent_10 = tsi_vals[-10:] if len(tsi_vals) >= 10 else tsi_vals
    tsi_val   = tsi.get("value", 0.0)
    st_val    = supertrend.get("value", 0.0)

    sell_signal = (
        any(v >= TSI_OVERBOUGHT for v in recent_10)
        and supertrend.get("bearish_cross", False)
    )
    buy_signal = (
        any(v <= TSI_OVERSOLD for v in recent_10)
        and supertrend.get("bullish_cross", False)
    )

    if not sell_signal and not buy_signal:
        return

    # Both fired simultaneously — pick the stronger TSI extreme
    if sell_signal and buy_signal:
        sell_signal = abs(tsi_val - TSI_OVERBOUGHT) <= abs(tsi_val - TSI_OVERSOLD)
        buy_signal  = not sell_signal

    contract_type = "MULTDOWN" if sell_signal else "MULTUP"

    now = time.time()
    if now - _trade_cooldown.get(symbol, 0) < TRADE_COOLDOWN_SECS:
        return

    _trade_cooldown[symbol] = now
    result = await _place_multiplier_trade(symbol, contract_type)

    direction = "SELL" if contract_type == "MULTDOWN" else "BUY"
    entry = {
        "timestamp":      datetime.utcnow().isoformat(),
        "symbol":         symbol,
        "direction":      direction,
        "contract_type":  contract_type,
        "trend":          sym.get("trend", ""),
        "tsi":            round(tsi_val, 4),
        "supertrend":     round(st_val,  4),
        "supertrend_dir": supertrend.get("direction", 0),
        "contract_id":    result.get("contract_id"),
        "ok":             result.get("ok", False),
        "error":          result.get("error"),
    }
    _trade_log.insert(0, entry)
    if len(_trade_log) > 50:
        _trade_log = _trade_log[:50]

    st_dir_str = "UP" if supertrend.get("direction") == 1 else "DN"
    status     = f"✅ {result.get('contract_id')}" if result.get("ok") else f"❌ {result.get('error')}"
    print(f"[TRADE] {symbol} {direction} | TSI {tsi_val:+.3f} | ST {st_val:.4f}({st_dir_str}) | {status}")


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
        print(f"[SCANNER] Background scanner started — EMA({EMA_FAST},{EMA_SLOW}) + TSI({TSI_PERIOD}) + Supertrend({SUPERTREND_PERIOD},{SUPERTREND_FACTOR})")
        while True:
            tick_start = time.time()
            try:
                data = await run_full_analysis()
                global _analysis_cache, _analysis_cache_time
                _analysis_cache      = data
                _analysis_cache_time = time.time()
                pb      = data.get("pullback_count", 0)
                elapsed = time.time() - tick_start
                print(f"[SCANNER] Scan complete — {len(data.get('symbols', []))} symbols | {pb} pullback(s) | {elapsed:.1f}s")
            except Exception as e:
                print(f"[SCANNER] Error during scan: {e}")
            elapsed = time.time() - tick_start
            await asyncio.sleep(max(0, 60 - elapsed))
    asyncio.create_task(_loop())


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=PORT)

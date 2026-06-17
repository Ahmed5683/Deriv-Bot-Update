import { useGetMarketAnalysis, getGetMarketAnalysisQueryKey } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { useState, useEffect, useCallback } from "react";
import type { SymbolAnalysis } from "@workspace/api-client-react";

type State = "PULLBACK" | "IN_TREND" | "SIDEWAYS";
type Trend = "UPTREND" | "DOWNTREND" | "SIDEWAYS";

interface TradeEntry {
  timestamp:      string;
  symbol:         string;
  direction:      "BUY" | "SELL";
  contract_type:  string;
  trend:          string;
  tsi:            number | null;
  supertrend:     number | null;
  supertrend_dir: number | null;
  contract_id:    string | null;
  ok:             boolean;
  error?:         string;
}

interface TradingStatus {
  trades:    TradeEntry[];
  cooldowns: Record<string, number>;
}

function stateLabel(state: State, trend: Trend): string {
  if (state === "PULLBACK")  return trend === "UPTREND" ? "PULLBACK ▲" : "PULLBACK ▼";
  if (state === "SIDEWAYS")  return "SIDEWAYS ⟷";
  return trend === "UPTREND" ? "UPTREND ▲" : "DOWNTREND ▼";
}

function stateClass(state: State, trend: Trend): string {
  if (state === "PULLBACK") return "bg-amber-500/10 text-amber-400 border-amber-500/30";
  if (state === "SIDEWAYS") return "bg-gray-500/10 text-gray-400 border-gray-500/30";
  return trend === "UPTREND"
    ? "bg-green-500/10 text-green-400 border-green-500/30"
    : "bg-red-500/10 text-red-400 border-red-500/30";
}

function trendArrow(trend: Trend) {
  if (trend === "UPTREND")   return <span className="text-green-400 font-bold">▲</span>;
  if (trend === "DOWNTREND") return <span className="text-red-400 font-bold">▼</span>;
  return <span className="text-gray-400 font-bold">⟷</span>;
}

function tsiDisplay(tsi: SymbolAnalysis["tsi"]) {
  if (!tsi) return { label: "—", color: "text-muted-foreground", slope: 0, slopeColor: "text-gray-500", slopeArrow: "→" };
  const vals  = tsi.values ?? [];
  const slope = vals.length >= 5 ? vals[vals.length - 1] - vals[vals.length - 5] : 0;
  const slopeArrow = slope >  0.003 ? "↑" : slope < -0.003 ? "↓" : "→";
  const slopeColor = slope >  0.003 ? "text-green-400" : slope < -0.003 ? "text-red-400" : "text-gray-500";
  if (tsi.is_oversold)   return { label: `${tsi.value.toFixed(3)} OVS`, color: "text-green-400", slope, slopeColor, slopeArrow };
  if (tsi.is_overbought) return { label: `${tsi.value.toFixed(3)} OVB`, color: "text-red-400",   slope, slopeColor, slopeArrow };
  return { label: tsi.value.toFixed(3), color: "text-cyan-400", slope, slopeColor, slopeArrow };
}

interface SummaryCardProps {
  label: string; count: number; colorClass: string; icon: string;
}
function SummaryCard({ label, count, colorClass, icon }: SummaryCardProps) {
  return (
    <div className={`rounded-lg border p-4 flex flex-col gap-1 ${colorClass}`}>
      <div className="text-xs font-mono uppercase tracking-widest opacity-70">{icon} {label}</div>
      <div className="text-3xl font-bold font-mono tabular-nums">{count}</div>
    </div>
  );
}

function CountdownBar({ seconds }: { seconds: number }) {
  const pct = ((60 - seconds) / 60) * 100;
  return (
    <div className="w-full h-0.5 bg-muted rounded-full overflow-hidden">
      <div className="h-full bg-primary transition-all duration-1000" style={{ width: `${pct}%` }} />
    </div>
  );
}

interface TradingConfig {
  trading_enabled:    boolean;
  trade_on_demo_only: boolean;
  stake:              number;
  stop_loss:          number;
  take_profit:        number;
  cooldown_secs:      number;
}

export default function Dashboard() {
  const [, setLocation] = useLocation();
  const [countdown, setCountdown] = useState(60);
  const [tradingStatus, setTradingStatus] = useState<TradingStatus>({ trades: [], cooldowns: {} });
  const [tradingConfig, setTradingConfig] = useState<TradingConfig | null>(null);

  const { data, isLoading, dataUpdatedAt, refetch } = useGetMarketAnalysis({
    query: { refetchInterval: 60_000, queryKey: getGetMarketAnalysisQueryKey() },
  });

  useEffect(() => {
    setCountdown(60);
    const id = setInterval(() => {
      setCountdown(c => {
        if (c <= 1) { refetch(); return 60; }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [dataUpdatedAt, refetch]);

  const fetchTradingStatus = useCallback(async () => {
    try {
      const res  = await fetch("/api/trading/status");
      const json = await res.json();
      setTradingStatus(json);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    fetchTradingStatus();
    const id = setInterval(fetchTradingStatus, 5000);
    return () => clearInterval(id);
  }, [fetchTradingStatus]);

  useEffect(() => {
    fetch("/api/trading/config")
      .then(r => r.json())
      .then(setTradingConfig)
      .catch(() => {});
  }, []);

  const symbols: SymbolAnalysis[] = data?.symbols ?? [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-mono tracking-tight text-primary">
            DERIV MARKET SCANNER
          </h1>
          <p className="text-xs text-muted-foreground font-mono mt-0.5">
            EMA100(orange) · EMA350(purple) · TSI(55) · Supertrend(21,14) · BUY or SELL on any symbol
            {tradingConfig
              ? tradingConfig.trading_enabled
                ? <span className="text-green-400"> · Auto-trading ON{tradingConfig.trade_on_demo_only ? " (demo)" : " (LIVE)"} · ${tradingConfig.stake} SL${tradingConfig.stop_loss} TP${tradingConfig.take_profit}</span>
                : <span className="text-amber-400"> · Auto-trading OFF (set DERIV_APP_ID + DERIV_TOKEN)</span>
              : null}
          </p>
        </div>

        <div className="text-right">
          <div className="text-xs font-mono text-muted-foreground">
            {data?.timestamp
              ? new Date(data.timestamp + "Z").toLocaleTimeString()
              : "Scanning..."}
          </div>
          <div className="text-xs font-mono text-muted-foreground mt-1">
            Next scan in <span className="text-primary font-bold">{countdown}s</span>
          </div>
          <div className="mt-1 w-32 ml-auto">
            <CountdownBar seconds={countdown} />
          </div>
        </div>
      </header>

      <main className="px-6 py-5 space-y-6">
        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))
          ) : (
            <>
              <SummaryCard label="Pullbacks"   count={data?.pullback_count ?? 0}      colorClass="bg-amber-500/10 border-amber-500/25 text-amber-400"  icon="↩" />
              <SummaryCard label="In Trend"    count={data?.trending_count ?? 0}      colorClass="bg-green-500/10 border-green-500/25 text-green-400"  icon="◎" />
              <SummaryCard label="Sideways"    count={data?.consolidation_count ?? 0} colorClass="bg-gray-500/10 border-gray-500/25 text-gray-400"     icon="⟷" />
              <SummaryCard label="Scanned"     count={symbols.length}                 colorClass="bg-cyan-500/10 border-cyan-500/25 text-cyan-400"      icon="⬡" />
            </>
          )}
        </div>

        {/* Symbol table */}
        <div className="rounded-lg border border-border overflow-hidden">
          <div className="px-4 py-3 border-b border-border bg-card flex items-center justify-between">
            <span className="text-sm font-mono font-semibold">MARKET STATE · {symbols.length > 0 ? `${symbols.length} SYMBOLS` : "SYMBOLS"}</span>
            <span className="text-xs font-mono text-muted-foreground">
              {symbols.length > 0 ? `${symbols.length} scanned` : isLoading ? "Scanning first run (~60s)…" : ""}
            </span>
          </div>

          {isLoading && symbols.length === 0 ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm font-mono">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="text-left px-4 py-3">Symbol</th>
                    <th className="text-right px-4 py-3">Price</th>
                    <th className="text-right px-4 py-3">Vol%</th>
                    <th className="text-center px-4 py-3">State</th>
                    <th className="text-right px-4 py-3">EMA100</th>
                    <th className="text-right px-4 py-3">EMA350</th>
                    <th className="text-center px-4 py-3">TSI(55)</th>
                    <th className="text-center px-4 py-3">TSI Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {symbols.map((sym: SymbolAnalysis) => {
                    const { label: tsiLbl, color: tsiClr, slope, slopeColor, slopeArrow } = tsiDisplay(sym.tsi);
                    const ema100 = (sym as any).ema100 as number | null | undefined;
                    const ema350 = (sym as any).ema350 as number | null | undefined;
                    return (
                      <tr
                        key={sym.symbol}
                        className="border-b border-border/50 hover:bg-muted/30 cursor-pointer transition-colors"
                        onClick={() => setLocation(`/symbol/${sym.symbol}`)}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {trendArrow(sym.trend as Trend)}
                            <div>
                              <div className="font-semibold text-foreground">{sym.symbol}</div>
                              <div className="text-xs text-muted-foreground">{sym.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {sym.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {sym.volatility.toFixed(1)}%
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded text-xs font-bold border ${stateClass(sym.state as State, sym.trend as Trend)}`}>
                            {stateLabel(sym.state as State, sym.trend as Trend)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-xs text-orange-400">
                          {ema100 != null ? ema100.toFixed(4) : "—"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-xs text-purple-400">
                          {ema350 != null ? ema350.toFixed(4) : "—"}
                        </td>
                        <td className={`px-4 py-3 text-center text-xs font-bold tabular-nums ${tsiClr}`}>
                          {tsiLbl}
                        </td>
                        <td className="px-4 py-3 text-center text-xs font-bold tabular-nums">
                          <span className={slopeColor}>
                            {slopeArrow} {slope !== 0 ? Math.abs(slope).toFixed(4) : "—"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Signal scanner */}
        {!isLoading && symbols.length > 0 && (
          <div className="rounded-lg border border-border/50 bg-card/20 p-4">
            <div className="text-xs font-mono text-foreground/60 font-semibold mb-3 uppercase tracking-widest">
              ⚡ Signal Scanner — All Symbols · BUY or SELL based on indicators
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {symbols.map(s => {
                const st       = (s as any).supertrend;
                const tsiVals  = s.tsi?.values ?? [];
                const recent10 = tsiVals.slice(-10);
                const tsiVal   = s.tsi?.value ?? 0;
                const stDir    = st?.direction === 1 ? "↑" : st?.direction === -1 ? "↓" : "—";

                // SELL: TSI overbought + bearish cross
                const tsiSell  = recent10.some(v => v >= 0.9);
                const stSell   = st?.bearish_cross ?? false;
                const sellReady = tsiSell && stSell;

                // BUY: TSI oversold + bullish cross
                const tsiBuy  = recent10.some(v => v <= -0.9);
                const stBuy   = st?.bullish_cross ?? false;
                const buyReady = tsiBuy && stBuy;

                const anyReady   = sellReady || buyReady;
                const inCooldown = (tradingStatus.cooldowns[s.symbol] ?? 0) > 0;

                const signalLabel = sellReady ? "SELL" : buyReady ? "BUY" : null;
                const signalColor = sellReady
                  ? "bg-red-500/15 text-red-400"
                  : "bg-green-500/15 text-green-400";
                const glowClass = sellReady
                  ? "border-red-500/50 shadow-[0_0_12px_rgba(239,68,68,0.15)]"
                  : buyReady
                    ? "border-green-500/50 shadow-[0_0_12px_rgba(34,197,94,0.15)]"
                    : "border-border/30 hover:border-border/60";

                return (
                  <div
                    key={s.symbol}
                    className={`rounded border bg-card p-3 cursor-pointer transition-colors ${glowClass}`}
                    onClick={() => setLocation(`/symbol/${s.symbol}`)}
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="font-mono font-bold text-foreground text-sm">{s.symbol}</span>
                      {signalLabel && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${signalColor}`}>
                          {signalLabel}
                        </span>
                      )}
                    </div>

                    {anyReady && !inCooldown && (
                      <div className={`text-xs font-bold animate-pulse mb-1.5 ${sellReady ? "text-red-400" : "text-green-400"}`}>
                        ⚡ {sellReady ? "SELL" : "BUY"} SIGNAL READY
                      </div>
                    )}
                    {inCooldown && (
                      <div className="text-xs text-muted-foreground font-mono mb-1.5">⏱ cooldown {tradingStatus.cooldowns[s.symbol]}s</div>
                    )}

                    <div className="space-y-0.5">
                      {/* SELL conditions */}
                      <div className="text-[10px] font-mono text-muted-foreground/50 uppercase tracking-wide mt-1">Sell signal</div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${tsiSell ? "text-red-400" : "text-muted-foreground/40"}`}>
                        {tsiSell ? "✓" : "✗"} TSI ≥ +0.9
                        <span className={`ml-auto ${Math.abs(tsiVal) > 0 ? (tsiVal > 0 ? "text-red-400" : "text-green-400") : "text-muted-foreground/50"}`}>
                          {tsiVal >= 0 ? "+" : ""}{tsiVal.toFixed(3)}
                        </span>
                      </div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${stSell ? "text-red-400" : "text-muted-foreground/40"}`}>
                        {stSell ? "✓" : "✗"} ST bearish ×
                        <span className="text-muted-foreground/60 ml-auto">{stDir}</span>
                      </div>
                      {/* BUY conditions */}
                      <div className="text-[10px] font-mono text-muted-foreground/50 uppercase tracking-wide mt-1.5">Buy signal</div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${tsiBuy ? "text-green-400" : "text-muted-foreground/40"}`}>
                        {tsiBuy ? "✓" : "✗"} TSI ≤ −0.9
                      </div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${stBuy ? "text-green-400" : "text-muted-foreground/40"}`}>
                        {stBuy ? "✓" : "✗"} ST bullish ×
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Trade log */}
        {tradingStatus.trades.length > 0 && (
          <div className="rounded-lg border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border bg-card flex items-center justify-between">
              <span className="text-sm font-mono font-semibold">TRADE LOG</span>
              <span className="text-xs font-mono text-muted-foreground">{tradingStatus.trades.length} trades</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="border-b border-border text-muted-foreground uppercase tracking-wider">
                    <th className="text-left px-4 py-2">Time</th>
                    <th className="text-left px-4 py-2">Symbol</th>
                    <th className="text-center px-4 py-2">Direction</th>
                    <th className="text-right px-4 py-2">TSI</th>
                    <th className="text-right px-4 py-2">ST Dir</th>
                    <th className="text-left px-4 py-2">Contract ID</th>
                    <th className="text-center px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {tradingStatus.trades.map((t, i) => (
                    <tr key={i} className="border-b border-border/40 hover:bg-muted/20">
                      <td className="px-4 py-2 text-muted-foreground">
                        {new Date(t.timestamp + "Z").toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-2 font-bold text-foreground">{t.symbol}</td>
                      <td className="px-4 py-2 text-center">
                        <span className={`px-1.5 py-0.5 rounded font-bold ${
                          t.direction === "BUY"
                            ? "bg-green-500/15 text-green-400"
                            : "bg-red-500/15 text-red-400"
                        }`}>
                          {t.direction}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-cyan-400">
                        {t.tsi !== null ? t.tsi.toFixed(3) : "—"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        <span className={t.supertrend_dir === 1 ? "text-green-400" : t.supertrend_dir === -1 ? "text-red-400" : "text-muted-foreground"}>
                          {t.supertrend_dir === 1 ? "↑ UP" : t.supertrend_dir === -1 ? "↓ DN" : "—"}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-muted-foreground">
                        {t.contract_id ?? (t.error ? <span className="text-red-400/80">{t.error.slice(0, 30)}</span> : "—")}
                      </td>
                      <td className="px-4 py-2 text-center">
                        {t.ok
                          ? <span className="text-green-400">✓</span>
                          : <span className="text-red-400">✗</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="text-xs font-mono text-muted-foreground border-t border-border pt-4">
          EMA100 (orange) / EMA350 (purple) · UPTREND: price &gt; EMA100 &gt; EMA350 · DOWNTREND: price &lt; EMA100 &lt; EMA350 ·
          PULLBACK: In trend but price crossed back over EMA100 · TSI(55) = Pearson r · Overbought ≥ +0.9 · Oversold ≤ −0.9 ·
          SELL signal (any symbol): TSI ≥ +0.9 last 10 bars + Supertrend bearish crossover ·
          BUY signal (any symbol): TSI ≤ −0.9 last 10 bars + Supertrend bullish crossover · SL $0.50 · TP $2.00
        </div>
      </main>
    </div>
  );
}

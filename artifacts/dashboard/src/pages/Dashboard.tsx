import { useGetMarketAnalysis, getGetMarketAnalysisQueryKey } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { useState, useEffect, useCallback } from "react";
import type { SymbolAnalysis } from "@workspace/api-client-react";

type State = "PULLBACK" | "IN_TREND" | "SIDEWAYS";
type Trend = "UPTREND" | "DOWNTREND" | "SIDEWAYS";

interface TradeEntry {
  timestamp:     string;
  symbol:        string;
  direction:     "BUY" | "SELL";
  contract_type: string;
  trend:         string;
  hv:            number | null;
  ema_cross:     string | null;
  contract_id:   string | null;
  ok:            boolean;
  error?:        string;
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

function hvDisplay(hv: { value: number; below_threshold: boolean; values: number[] } | undefined) {
  if (!hv) return { label: "—", color: "text-muted-foreground" };
  const color = hv.below_threshold ? "text-green-400" : "text-amber-400";
  const tag   = hv.below_threshold ? " OK" : " HI";
  return { label: `${hv.value.toFixed(3)}${tag}`, color };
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
            DPO(250) + Aroon(200) · HV(76) · BOOM=BUY · CRASH=SELL · signal fires on DPO zero-cross + Aroon confirmation + HV&lt;0.5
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
                    <th className="text-right px-4 py-3">EMA50</th>
                    <th className="text-right px-4 py-3">EMA200</th>
                    <th className="text-center px-4 py-3">HV(76)</th>
                    <th className="text-right px-4 py-3">DPO(250)</th>
                    <th className="text-center px-4 py-3">Aroon U/D</th>
                  </tr>
                </thead>
                <tbody>
                  {symbols.map((sym: SymbolAnalysis) => {
                    const hv       = (sym as any).hv    as { value: number; below_threshold: boolean } | undefined;
                    const dpo      = (sym as any).dpo   as { value: number | null; cross_up: boolean; cross_down: boolean } | undefined;
                    const aroon    = (sym as any).aroon as { up: number | null; down: number | null; up_gt_down: boolean; down_gt_up: boolean } | undefined;
                    const ema50    = (sym as any).ema50  as number | null | undefined;
                    const ema200   = (sym as any).ema200 as number | null | undefined;
                    const { label: hvLbl, color: hvClr } = hvDisplay(hv);
                    const dpoVal   = dpo?.value ?? null;
                    const dpoColor = dpo?.cross_up ? "text-green-400" : dpo?.cross_down ? "text-red-400" : dpoVal != null && dpoVal > 0 ? "text-green-400/60" : "text-red-400/60";
                    const aroonLabel = aroon ? `${aroon.up?.toFixed(0) ?? "—"} / ${aroon.down?.toFixed(0) ?? "—"}` : "—";
                    const aroonColor = aroon?.up_gt_down ? "text-green-400" : aroon?.down_gt_up ? "text-red-400" : "text-muted-foreground";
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
                          {ema50 != null ? ema50.toFixed(4) : "—"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-xs text-purple-400">
                          {ema200 != null ? ema200.toFixed(4) : "—"}
                        </td>
                        <td className={`px-4 py-3 text-center text-xs font-bold tabular-nums ${hvClr}`}>
                          {hvLbl}
                        </td>
                        <td className={`px-4 py-3 text-right text-xs font-bold tabular-nums ${dpoColor}`}>
                          {dpoVal != null ? dpoVal.toFixed(2) : "—"}
                          {dpo?.cross_up && <span className="ml-1 text-green-400 text-[10px]">↑×0</span>}
                          {dpo?.cross_down && <span className="ml-1 text-red-400 text-[10px]">↓×0</span>}
                        </td>
                        <td className={`px-4 py-3 text-center text-xs font-mono tabular-nums ${aroonColor}`}>
                          {aroonLabel}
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
              ⚡ Signal Scanner — BOOM=BUY · CRASH=SELL · DPO zero-cross + Aroon + HV&lt;0.5
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {symbols.map(s => {
                const hv       = (s as any).hv    as { value: number; below_threshold: boolean } | undefined;
                const dpo      = (s as any).dpo   as { value: number | null; cross_up: boolean; cross_down: boolean } | undefined;
                const aroon    = (s as any).aroon as { up: number | null; down: number | null; up_gt_down: boolean; down_gt_up: boolean } | undefined;
                const isBoom   = s.symbol.startsWith("BOOM");
                const isCrash  = s.symbol.startsWith("CRASH");
                const hvOk     = hv?.below_threshold ?? true;
                const dpoOk    = isBoom ? (dpo?.cross_up ?? false) : (dpo?.cross_down ?? false);
                const aroonOk  = isBoom ? (aroon?.up_gt_down ?? false) : (aroon?.down_gt_up ?? false);
                const direction= isBoom ? "BUY" : "SELL";
                const ready    = hvOk && dpoOk && aroonOk;
                const inCooldown = (tradingStatus.cooldowns[s.symbol] ?? 0) > 0;
                const sigColor = isBoom ? "text-green-400" : "text-red-400";
                const sigBg    = isBoom ? "bg-green-500/15 text-green-400" : "bg-red-500/15 text-red-400";
                const glowClass = ready
                  ? isBoom
                    ? "border-green-500/50 shadow-[0_0_12px_rgba(34,197,94,0.15)]"
                    : "border-red-500/50 shadow-[0_0_12px_rgba(239,68,68,0.15)]"
                  : "border-border/30 hover:border-border/60";

                return (
                  <div
                    key={s.symbol}
                    className={`rounded border bg-card p-3 cursor-pointer transition-colors ${glowClass}`}
                    onClick={() => setLocation(`/symbol/${s.symbol}`)}
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="font-mono font-bold text-foreground text-sm">{s.symbol}</span>
                      <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${sigBg}`}>
                        {direction}
                      </span>
                    </div>

                    {ready && !inCooldown && (
                      <div className={`text-xs font-bold animate-pulse mb-1.5 ${sigColor}`}>
                        ⚡ {direction} SIGNAL READY
                      </div>
                    )}
                    {inCooldown && (
                      <div className="text-xs text-muted-foreground font-mono mb-1.5">⏱ cooldown {tradingStatus.cooldowns[s.symbol]}s</div>
                    )}

                    <div className="space-y-0.5 mt-1">
                      <div className={`text-xs font-mono flex items-center gap-1 ${hvOk ? sigColor : "text-muted-foreground/40"}`}>
                        {hvOk ? "✓" : "✗"} HV &lt; 0.5
                        <span className="ml-auto text-[10px] text-muted-foreground">
                          {hv ? hv.value.toFixed(3) : "—"}
                        </span>
                      </div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${dpoOk ? sigColor : "text-muted-foreground/40"}`}>
                        {dpoOk ? "✓" : "✗"} DPO {isBoom ? "↑ cross 0" : "↓ cross 0"}
                        <span className="ml-auto text-[10px] text-muted-foreground">
                          {dpo?.value != null ? dpo.value.toFixed(1) : "—"}
                        </span>
                      </div>
                      <div className={`text-xs font-mono flex items-center gap-1 ${aroonOk ? sigColor : "text-muted-foreground/40"}`}>
                        {aroonOk ? "✓" : "✗"} Aroon {isBoom ? "Up>" : "Dn>"}
                        <span className="ml-auto text-[10px] text-muted-foreground">
                          {aroon ? `${aroon.up?.toFixed(0)}/${aroon.down?.toFixed(0)}` : "—"}
                        </span>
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
                    <th className="text-center px-4 py-2">Signal</th>
                    <th className="text-right px-4 py-2">HV</th>
                    <th className="text-right px-4 py-2">DPO</th>
                    <th className="text-left px-4 py-2">Contract ID</th>
                    <th className="text-center px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {tradingStatus.trades.map((t: any, i: number) => (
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
                      <td className="px-4 py-2 text-center text-xs text-cyan-400/80 font-mono">
                        {t.signal ?? "—"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-cyan-400">
                        {t.hv != null ? t.hv.toFixed(3) : "—"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                        {t.dpo != null ? t.dpo.toFixed(2) : "—"}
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
          Strategy: DPO(250) + Aroon(200) · HV(76) filter (ATR-based, 24/7 annualised √525600) ·
          BOOM=BUY: DPO crosses above 0 + Aroon Up &gt; Down + HV &lt; 0.5 ·
          CRASH=SELL: DPO crosses below 0 + Aroon Down &gt; Up + HV &lt; 0.5 ·
          SL $0.50 · TP $2.00 · Cooldown 5 min per symbol
        </div>
      </main>
    </div>
  );
}

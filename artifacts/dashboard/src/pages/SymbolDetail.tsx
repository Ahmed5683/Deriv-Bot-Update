import {
  useGetChartData,
  getGetChartDataQueryKey,
  useGetMarketAnalysis,
  useGetSymbolList,
} from "@workspace/api-client-react";
import { useParams, useLocation } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { CandleChart } from "@/components/CandleChart";
import type { SymbolAnalysis } from "@workspace/api-client-react";

const ALL_SYMBOLS = [
  "CRASH500","CRASH600","CRASH900","CRASH1000",
  "BOOM500","BOOM600","BOOM900","BOOM1000",
];

function StatPill({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-1.5">
      <div className="text-[10px] text-[#6b7280] font-mono uppercase tracking-wide">{label}</div>
      <div className={`text-xs font-bold font-mono mt-0.5 ${color}`}>{value}</div>
    </div>
  );
}

export default function SymbolDetail() {
  const { symbol } = useParams<{ symbol: string }>();
  const [, setLocation] = useLocation();

  const { data: symbolList } = useGetSymbolList();

  const { data: chart, isLoading: chartLoading } = useGetChartData(symbol!, {
    query: {
      enabled: !!symbol,
      queryKey: getGetChartDataQueryKey(symbol!),
    },
  });

  const { data: marketData } = useGetMarketAnalysis();
  const symData: SymbolAnalysis | undefined = marketData?.symbols.find(
    (s: SymbolAnalysis) => s.symbol === symbol
  );

  const hv       = (symData as any)?.hv       as { value: number; below_threshold: boolean; values: number[] } | undefined;
  const emaCross = (symData as any)?.ema_cross as { bullish_cross: boolean; bearish_cross: boolean } | undefined;

  const chartHv       = (chart as any)?.hv       as typeof hv;
  const chartEmaCross = (chart as any)?.ema_cross as typeof emaCross;

  const displayHv       = chartHv       ?? hv;
  const displayEmaCross = chartEmaCross ?? emaCross;

  const ema50  = (symData as any)?.ema50  as number | null | undefined;
  const ema200 = (symData as any)?.ema200 as number | null | undefined;

  const chartEma50  = (chart as any)?.ema50  as number | null | undefined;
  const chartEma200 = (chart as any)?.ema200 as number | null | undefined;

  const ema50_values:  number[] = (chart as any)?.ema50_values  ?? [];
  const ema200_values: number[] = (chart as any)?.ema200_values ?? [];

  const displayEma50  = chartEma50  ?? ema50;
  const displayEma200 = chartEma200 ?? ema200;

  const trend = chart?.trend ?? symData?.trend ?? "";

  const isCrash = symbol?.startsWith("CRASH") ?? false;
  const isBoom  = symbol?.startsWith("BOOM")  ?? false;

  const hvColor   = displayHv?.below_threshold ? "text-green-400" : "text-amber-400";
  const hvLabel   = displayHv?.below_threshold ? "LOW (trade OK)" : "HIGH (no trade)";

  const crossTag  = displayEmaCross?.bullish_cross
    ? " ▲ BULL ×"
    : displayEmaCross?.bearish_cross
    ? " ▼ BEAR ×"
    : "";

  const signalActive = displayHv?.below_threshold && (
    (isCrash && displayEmaCross?.bullish_cross) ||
    (isBoom  && displayEmaCross?.bearish_cross)
  );
  const signalDir = isCrash ? "BUY" : "SELL";

  const stateColor =
    symData?.trend === "UPTREND"   && symData?.state === "IN_TREND"  ? "text-green-400" :
    symData?.trend === "DOWNTREND" && symData?.state === "IN_TREND"  ? "text-red-400"   :
    symData?.state === "PULLBACK"  ? "text-amber-400" :
    symData?.state === "SIDEWAYS"  ? "text-gray-400"  : "text-foreground";

  const updatedTime = chart?.last_updated
    ? new Date(chart.last_updated + "Z").toLocaleTimeString([], {
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      })
    : "";

  const symbolOptions = symbolList ?? ALL_SYMBOLS.map(s => ({ symbol: s, name: s, multiplier: 0 }));

  const trendColor =
    trend === "UPTREND"   ? "text-green-400" :
    trend === "DOWNTREND" ? "text-red-400"   : "text-gray-400";

  return (
    <div className="min-h-screen bg-[#0d1117] text-foreground">
      {/* ── Top bar ─────────────────────────────────────────── */}
      <div className="border-b border-[#1e293b] px-5 py-3 flex items-center gap-4">
        <button
          className="text-[10px] font-mono text-[#6b7280] hover:text-primary transition-colors px-2 py-1 border border-[#1e293b] rounded"
          onClick={() => setLocation("/")}
        >
          ← BACK
        </button>

        <div className="flex items-center gap-3 min-w-0">
          <span className="text-lg font-bold font-mono text-primary">{symbol}</span>
          <span className="text-xs text-[#6b7280] font-mono hidden sm:block">
            Candlestick · 1m · {chart?.bar_count ?? "…"} bars
          </span>
          {symData && (
            <span className={`text-xs font-bold font-mono ${stateColor}`}>
              {symData.state.replace(/_/g, " ")} · {symData.trend}
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-3">
          {updatedTime && (
            <span className="text-[10px] font-mono text-[#6b7280] hidden md:block">
              updated {updatedTime}
            </span>
          )}
          {symData && (
            <span className="text-base font-bold font-mono tabular-nums">
              {symData.price.toLocaleString(undefined, { minimumFractionDigits: 4 })}
            </span>
          )}

          <select
            value={symbol}
            onChange={(e) => setLocation(`/symbol/${e.target.value}`)}
            className="bg-[#111827] border border-[#1e293b] text-sm font-mono text-foreground rounded px-3 py-1.5 focus:outline-none focus:border-primary cursor-pointer hover:border-[#334155] transition-colors"
          >
            {symbolOptions.map((s) => (
              <option key={s.symbol} value={s.symbol}>
                {s.symbol}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Legend ──────────────────────────────────────────── */}
      <div className="px-5 py-2 flex items-center gap-5 border-b border-[#1e293b] bg-[#0d1117]">
        <div className="flex items-center gap-1.5 text-xs font-mono text-[#9ca3af]">
          <span style={{ color: "#f97316" }} className="text-base leading-none">●</span>
          <span style={{ color: "#f97316" }} className="font-bold">EMA50</span>
          <span className="text-[#6b7280]">— Fast trend</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-mono text-[#9ca3af]">
          <span style={{ color: "#a855f7" }} className="text-base leading-none">●</span>
          <span style={{ color: "#a855f7" }} className="font-bold">EMA200</span>
          <span className="text-[#6b7280]">— Slow trend</span>
        </div>
        {signalActive && (
          <span className={`ml-2 text-xs font-bold font-mono animate-pulse ${isCrash ? "text-green-400" : "text-red-400"}`}>
            ⚡ {signalDir} SIGNAL ACTIVE
          </span>
        )}
        {trend && (
          <span className={`ml-auto text-xs font-bold font-mono ${trendColor}`}>
            {trend}
          </span>
        )}
      </div>

      {/* ── Chart subtitle ────────────────────────────────────── */}
      <div className="px-5 pt-2 pb-1">
        <span className="text-[11px] font-mono text-[#6b7280]">
          {symbol} — last {chart?.bar_count ?? 700} candles (1m) · EMA50(orange) · EMA200(purple)
        </span>
      </div>

      {/* ── Stats row ────────────────────────────────────────── */}
      {symData && (
        <div className="px-5 pb-2 flex flex-wrap gap-2">
          <StatPill label="Volatility (20-bar)" value={`${symData.volatility.toFixed(1)}%`} color="text-foreground" />
          {displayEma50 != null && (
            <StatPill label="EMA50" value={displayEma50.toFixed(4)} color="text-orange-400" />
          )}
          {displayEma200 != null && (
            <StatPill label="EMA200" value={displayEma200.toFixed(4)} color="text-purple-400" />
          )}
          {displayHv && (
            <StatPill
              label={`HV(${76})${crossTag}`}
              value={`${displayHv.value.toFixed(2)}%  ${hvLabel}`}
              color={hvColor}
            />
          )}
          {displayEmaCross && (displayEmaCross.bullish_cross || displayEmaCross.bearish_cross) && (
            <StatPill
              label="EMA Cross"
              value={displayEmaCross.bullish_cross ? "EMA50 crossed ↑ ABOVE EMA200" : "EMA50 crossed ↓ BELOW EMA200"}
              color={displayEmaCross.bullish_cross ? "text-green-400" : "text-red-400"}
            />
          )}
        </div>
      )}

      {/* ── Description ───────────────────────────────────────── */}
      {symData?.description && (
        <div className="px-5 pb-2">
          <div className="text-xs font-mono text-[#6b7280] bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
            {symData.description}
          </div>
        </div>
      )}

      {/* ── Canvas chart ──────────────────────────────────────── */}
      <div className="px-5 pb-5">
        <div className="rounded-lg border border-[#1e293b] bg-[#0d1117] overflow-hidden">
          {chartLoading ? (
            <Skeleton className="h-[660px] w-full rounded-lg" />
          ) : (
            <CandleChart
              candles={chart?.candles ?? []}
              trend={trend}
              ema50Values={ema50_values}
              ema200Values={ema200_values}
            />
          )}
        </div>
      </div>

      {/* ── Footer ────────────────────────────────────────────── */}
      <div className="px-5 pb-5 text-[10px] font-mono text-[#4b5563]">
        EMA50 (orange) = 50-period exponential moving average ·
        EMA200 (purple) = 200-period exponential moving average ·
        UPTREND: price &gt; EMA50 &gt; EMA200 · DOWNTREND: price &lt; EMA50 &lt; EMA200 ·
        PULLBACK: in trend but price crosses back over EMA50 ·
        HV(76) = Historical Volatility, period 76 · Filter: only trade when HV &lt; 50 ·
        CRASH: BUY when EMA50 crosses above EMA200 + HV &lt; 50 ·
        BOOM: SELL when EMA50 crosses below EMA200 + HV &lt; 50
      </div>
    </div>
  );
}

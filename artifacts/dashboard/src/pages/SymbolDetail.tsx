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

  const tsi        = symData?.tsi;
  const supertrend = (symData as any)?.supertrend as {
    value: number; direction: number; bullish_cross: boolean; bearish_cross: boolean;
    values: number[]; directions: number[];
  } | undefined;

  const chartST  = (chart as any)?.supertrend as typeof supertrend;
  const stData   = chartST ?? supertrend;

  const ema100     = (symData as any)?.ema100 as number | null | undefined;
  const ema350     = (symData as any)?.ema350 as number | null | undefined;

  const chartEma100 = (chart as any)?.ema100 as number | null | undefined;
  const chartEma350 = (chart as any)?.ema350 as number | null | undefined;

  const ema100_values: number[] = (chart as any)?.ema100_values ?? [];
  const ema350_values: number[] = (chart as any)?.ema350_values ?? [];

  const displayEma100 = chartEma100 ?? ema100;
  const displayEma350 = chartEma350 ?? ema350;

  const tsiColor =
    tsi?.is_oversold   ? "text-green-400" :
    tsi?.is_overbought ? "text-red-400"   : "text-cyan-400";
  const tsiTag =
    tsi?.is_oversold   ? "OVERSOLD"   :
    tsi?.is_overbought ? "OVERBOUGHT" : "NEUTRAL";

  const trend = chart?.trend ?? symData?.trend ?? "";

  const stDirLabel = stData
    ? stData.direction === 1 ? "BULLISH ↑" : "BEARISH ↓"
    : "—";
  const stColor = stData
    ? stData.direction === 1 ? "text-green-400" : "text-red-400"
    : "text-[#9ca3af]";
  const stCrossTag = stData?.bullish_cross ? " ▲ BULL ×" : stData?.bearish_cross ? " ▼ BEAR ×" : "";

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
          <span style={{ color: "#f97316" }} className="font-bold">EMA100</span>
          <span className="text-[#6b7280]">— Fast trend</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-mono text-[#9ca3af]">
          <span style={{ color: "#a855f7" }} className="text-base leading-none">●</span>
          <span style={{ color: "#a855f7" }} className="font-bold">EMA350</span>
          <span className="text-[#6b7280]">— Slow trend</span>
        </div>
        {trend && (
          <span className={`ml-auto text-xs font-bold font-mono ${trendColor}`}>
            {trend}
          </span>
        )}
      </div>

      {/* ── Chart subtitle ────────────────────────────────────── */}
      <div className="px-5 pt-2 pb-1">
        <span className="text-[11px] font-mono text-[#6b7280]">
          {symbol} — last {chart?.bar_count ?? 1000} candles (1m) · EMA100(orange) · EMA350(purple)
        </span>
      </div>

      {/* ── Stats row ────────────────────────────────────────── */}
      {symData && (
        <div className="px-5 pb-2 flex flex-wrap gap-2">
          <StatPill label="Volatility" value={`${symData.volatility.toFixed(1)}%`} color="text-foreground" />
          {displayEma100 != null && (
            <StatPill label="EMA100" value={displayEma100.toFixed(4)} color="text-orange-400" />
          )}
          {displayEma350 != null && (
            <StatPill label="EMA350" value={displayEma350.toFixed(4)} color="text-purple-400" />
          )}
          {tsi && (
            <StatPill
              label="TSI(55) Pearson r"
              value={`${tsi.value >= 0 ? "+" : ""}${tsi.value.toFixed(3)}  ${tsiTag}`}
              color={tsiColor}
            />
          )}
          {stData && (
            <StatPill
              label={`Supertrend(21,14)${stCrossTag}`}
              value={`${stData.value.toFixed(4)}  ${stDirLabel}`}
              color={stColor}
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
              tsiValues={tsi?.values ?? []}
              supertrendValues={stData?.values ?? []}
              supertrendDirections={stData?.directions ?? []}
              ema100Values={ema100_values}
              ema350Values={ema350_values}
            />
          )}
        </div>
      </div>

      {/* ── Footer ────────────────────────────────────────────── */}
      <div className="px-5 pb-5 text-[10px] font-mono text-[#4b5563]">
        EMA100 (orange) = 100-period exponential moving average ·
        EMA350 (purple) = 350-period exponential moving average ·
        UPTREND: price &gt; EMA100 &gt; EMA350 · DOWNTREND: price &lt; EMA100 &lt; EMA350 ·
        PULLBACK: in trend but price crosses back over EMA100 ·
        TSI(55) = Pearson r (−1 to +1) · Oversold ≤ −0.9 · Overbought ≥ +0.9 ·
        Supertrend(21, 14) = ATR-based trend line ·
        CRASH: SELL when TSI ≥ +0.9 (last 10 bars) + Supertrend bearish crossover ·
        BOOM: BUY when TSI ≤ −0.9 (last 10 bars) + Supertrend bullish crossover
      </div>
    </div>
  );
}

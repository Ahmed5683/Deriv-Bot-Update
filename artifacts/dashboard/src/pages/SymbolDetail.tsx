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
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
} from "recharts";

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

function DpoTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const val: number = payload[0].value;
  return (
    <div className="bg-[#111827] border border-[#1e293b] rounded px-2 py-1 text-[11px] font-mono">
      <span className={val >= 0 ? "text-green-400" : "text-red-400"}>
        DPO {val.toFixed(4)}
      </span>
    </div>
  );
}

function AroonTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[#111827] border border-[#1e293b] rounded px-2 py-1 text-[11px] font-mono space-y-0.5">
      {payload.map((p: any) => (
        <div key={p.dataKey} style={{ color: p.color }}>
          {p.dataKey === "up" ? "Aroon Up" : "Aroon Down"}: {p.value?.toFixed(1)}
        </div>
      ))}
    </div>
  );
}

function AdxTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const val: number = payload[0].value;
  return (
    <div className="bg-[#111827] border border-[#1e293b] rounded px-2 py-1 text-[11px] font-mono">
      <span className={val < 10 ? "text-green-400" : "text-yellow-400"}>
        ADX {val.toFixed(2)}{val < 10 ? " ✓ gate open" : " ✗ gate closed"}
      </span>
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

  const dpo   = ((chart as any)?.dpo   ?? (symData as any)?.dpo)   as { value: number | null; cross_up: boolean; cross_down: boolean; values: number[] } | undefined;
  const aroon = ((chart as any)?.aroon ?? (symData as any)?.aroon) as { up: number | null; down: number | null; up_gt_down: boolean; down_gt_up: boolean; up_values: number[]; down_values: number[] } | undefined;
  const adx   = ((chart as any)?.adx   ?? (symData as any)?.adx)   as { value: number | null; below_threshold: boolean; values: number[] } | undefined;

  const isBoom  = symbol?.startsWith("BOOM")  ?? false;
  const isCrash = symbol?.startsWith("CRASH") ?? false;

  const signalActive =
    (isBoom  && dpo?.cross_up   && aroon?.up_gt_down)  ||
    (isCrash && dpo?.cross_down && aroon?.down_gt_up);
  const signalDir   = isBoom ? "BUY" : "SELL";
  const signalColor = isBoom ? "text-green-400" : "text-red-400";

  const trend = (chart as any)?.trend ?? symData?.trend ?? "";
  const trendColor =
    trend === "UPTREND"   ? "text-green-400" :
    trend === "DOWNTREND" ? "text-red-400"   : "text-gray-400";

  const stateColor =
    symData?.trend === "UPTREND"   && symData?.state === "IN_TREND"  ? "text-green-400" :
    symData?.trend === "DOWNTREND" && symData?.state === "IN_TREND"  ? "text-red-400"   :
    symData?.state === "PULLBACK"  ? "text-amber-400" :
    symData?.state === "SIDEWAYS"  ? "text-gray-400"  : "text-foreground";

  const updatedTime = (chart as any)?.last_updated
    ? new Date((chart as any).last_updated + "Z").toLocaleTimeString([], {
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      })
    : "";

  const symbolOptions = symbolList ?? ALL_SYMBOLS.map(s => ({ symbol: s, name: s, multiplier: 0 }));

  const dpoValues: number[]       = dpo?.values       ?? [];
  const aroonUpValues: number[]   = aroon?.up_values   ?? [];
  const aroonDownValues: number[] = aroon?.down_values ?? [];
  const adxValues: number[]       = adx?.values        ?? [];

  const dpoChartData = dpoValues.map((v, i) => ({ idx: i, dpo: v }));

  const aroonLen = Math.max(aroonUpValues.length, aroonDownValues.length);
  const aroonChartData = Array.from({ length: aroonLen }, (_, i) => ({
    idx:  i,
    up:   aroonUpValues[i]   ?? null,
    down: aroonDownValues[i] ?? null,
  }));

  const dpoMax = dpoValues.length
    ? Math.ceil(Math.max(Math.abs(Math.max(...dpoValues)), Math.abs(Math.min(...dpoValues))) * 1.1)
    : 100;

  const adxChartData = adxValues.map((v, i) => ({ idx: i, adx: v }));
  const adxMax = adxValues.length ? Math.ceil(Math.max(...adxValues) * 1.1) : 50;

  return (
    <div className="min-h-screen bg-[#0d1117] text-foreground">

      {/* ── Top bar ── */}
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
            Candlestick · 1m · {(chart as any)?.bar_count ?? "…"} bars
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
              <option key={s.symbol} value={s.symbol}>{s.symbol}</option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Signal banner ── */}
      <div className="px-5 py-2 flex items-center gap-5 border-b border-[#1e293b] bg-[#0d1117]">
        <div className="flex items-center gap-2 text-xs font-mono text-[#9ca3af]">
          <span className="font-bold text-cyan-400">Strategy:</span>
          DPO(500) zero-cross + Aroon(350) confirmation
        </div>
        <div className="flex items-center gap-3 ml-auto">
          {signalActive && (
            <span className={`text-xs font-bold font-mono animate-pulse ${signalColor}`}>
              ⚡ {signalDir} SIGNAL ACTIVE
            </span>
          )}
          {trend && (
            <span className={`text-xs font-bold font-mono ${trendColor}`}>{trend}</span>
          )}
        </div>
      </div>

      {/* ── Stats row ── */}
      <div className="px-5 pt-3 pb-2 flex flex-wrap gap-2">
        {symData && (
          <StatPill label="Volatility (20-bar)" value={`${symData.volatility.toFixed(1)}%`} color="text-foreground" />
        )}
        {dpo && (
          <StatPill
            label={`DPO(500)${dpo.cross_up ? " ↑ crossed 0" : dpo.cross_down ? " ↓ crossed 0" : ""}`}
            value={dpo.value != null ? dpo.value.toFixed(4) : "—"}
            color={dpo.cross_up ? "text-green-400" : dpo.cross_down ? "text-red-400" : dpo.value != null && dpo.value > 0 ? "text-green-400/70" : "text-red-400/70"}
          />
        )}
        {aroon && (
          <StatPill
            label="Aroon(350) Up / Down"
            value={`${aroon.up?.toFixed(1) ?? "—"} / ${aroon.down?.toFixed(1) ?? "—"}`}
            color={aroon.up_gt_down ? "text-green-400" : aroon.down_gt_up ? "text-red-400" : "text-muted-foreground"}
          />
        )}
        {(symData as any)?.adx && (
          <StatPill
            label={`ADX(120) ${(symData as any).adx.below_threshold ? "< 10 ✓" : "≥ 10 ✗"}`}
            value={(symData as any).adx.value != null ? (symData as any).adx.value.toFixed(2) : "—"}
            color={(symData as any).adx.below_threshold ? "text-green-400" : "text-red-400"}
          />
        )}
        {isBoom && dpo && aroon && (
          <StatPill
            label="BOOM signal conditions"
            value={`DPO↑: ${dpo.cross_up ? "✓" : "✗"} AroonU>D: ${aroon.up_gt_down ? "✓" : "✗"} ADX<10: ${(symData as any)?.adx?.below_threshold ? "✓" : "✗"}`}
            color={signalActive ? "text-green-400" : "text-muted-foreground"}
          />
        )}
        {isCrash && dpo && aroon && (
          <StatPill
            label="CRASH signal conditions"
            value={`DPO↓: ${dpo.cross_down ? "✓" : "✗"} AroonD>U: ${aroon.down_gt_up ? "✓" : "✗"} ADX<10: ${(symData as any)?.adx?.below_threshold ? "✓" : "✗"}`}
            color={signalActive ? "text-red-400" : "text-muted-foreground"}
          />
        )}
      </div>

      {/* ── Description ── */}
      {symData?.description && (
        <div className="px-5 pb-2">
          <div className="text-xs font-mono text-[#6b7280] bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
            {symData.description}
          </div>
        </div>
      )}

      {/* ── Candlestick chart ── */}
      <div className="px-5 pb-4">
        <div className="rounded-lg border border-[#1e293b] bg-[#0d1117] overflow-hidden">
          <div className="px-4 py-2 border-b border-[#1e293b]">
            <span className="text-[11px] font-mono text-[#6b7280]">
              {symbol} — last {(chart as any)?.bar_count ?? 650} candles (1m) · drag to scroll · wheel to pan
            </span>
          </div>
          {chartLoading ? (
            <Skeleton className="h-[520px] w-full rounded-lg" />
          ) : (
            <CandleChart candles={(chart as any)?.candles ?? []} trend={trend} />
          )}
        </div>
      </div>

      {/* ── DPO Chart ── */}
      <div className="px-5 pb-4">
        <div className="rounded-lg border border-[#1e293b] bg-[#0d1117] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1e293b] flex items-center justify-between">
            <div>
              <span className="text-sm font-mono font-semibold text-foreground">DPO(500)</span>
              <span className="text-[11px] font-mono text-[#6b7280] ml-2">
                Detrended Price Oscillator · period 500 · shift 251
              </span>
            </div>
            {dpo?.value != null && (
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono text-[#6b7280]">Current:</span>
                <span className={`text-sm font-bold font-mono tabular-nums ${dpo.value >= 0 ? "text-green-400" : "text-red-400"}`}>
                  {dpo.value.toFixed(4)}
                </span>
                {(dpo.cross_up || dpo.cross_down) && (
                  <span className={`text-[11px] font-bold font-mono px-2 py-0.5 rounded border ${
                    dpo.cross_up
                      ? "text-green-400 border-green-500/30 bg-green-500/10"
                      : "text-red-400 border-red-500/30 bg-red-500/10"
                  }`}>
                    {dpo.cross_up ? "↑ Crossed Zero — BUY signal" : "↓ Crossed Zero — SELL signal"}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="px-4 pt-2 pb-1 grid grid-cols-3 gap-3 text-[10px] font-mono">
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">What it measures</div>
              <div className="text-[#9ca3af]">
                Price minus its <span className="text-white">displaced SMA(500)</span>. Removes the long-term trend, leaving cyclical price movement.
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Signal logic</div>
              <div className="text-[#9ca3af]">
                <span className="text-red-400">BOOM SELL</span>: DPO crosses below 0 (positive→negative) ·
                <span className="text-green-400"> CRASH BUY</span>: DPO crosses above 0 (negative→positive)
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Reading the chart</div>
              <div className="text-[#9ca3af]">
                <span className="text-green-400">Above 0</span> = bullish momentum ·
                <span className="text-red-400"> Below 0</span> = bearish momentum ·
                Zero-cross = signal trigger
              </div>
            </div>
          </div>

          <div className="px-4 pt-2 pb-4">
            {dpoChartData.length === 0 ? (
              <Skeleton className="h-[160px] w-full rounded" />
            ) : (
              <ResponsiveContainer width="100%" height={160}>
                <LineChart data={dpoChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="idx" hide />
                  <YAxis
                    domain={[-dpoMax, dpoMax]}
                    tick={{ fill: "#6b7280", fontSize: 10, fontFamily: "monospace" }}
                    tickFormatter={(v) => v.toFixed(0)}
                    width={42}
                  />
                  <ReferenceLine y={0} stroke="#6b7280" strokeWidth={1.5} strokeDasharray="4 2" />
                  <Tooltip content={<DpoTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="dpo"
                    dot={false}
                    stroke="#06b6d4"
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
            <div className="flex items-center gap-4 mt-1 text-[10px] font-mono text-[#4b5563]">
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-cyan-500"></span>
                DPO line
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-gray-500" style={{ borderTop: "1px dashed #6b7280" }}></span>
                Zero line (cross = signal)
              </span>
              <span className="ml-auto">Last {dpoChartData.length} bars</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Aroon Chart ── */}
      <div className="px-5 pb-5">
        <div className="rounded-lg border border-[#1e293b] bg-[#0d1117] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1e293b] flex items-center justify-between">
            <div>
              <span className="text-sm font-mono font-semibold text-foreground">Aroon(350)</span>
              <span className="text-[11px] font-mono text-[#6b7280] ml-2">
                Up (green) / Down (red) · period 350 · scale 0–100
              </span>
            </div>
            {aroon?.up != null && aroon?.down != null && (
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono text-[#6b7280]">Current:</span>
                <span className="text-sm font-bold font-mono text-green-400 tabular-nums">Up {aroon.up.toFixed(1)}</span>
                <span className="text-sm font-bold font-mono text-red-400 tabular-nums">Dn {aroon.down.toFixed(1)}</span>
                <span className={`text-[11px] font-bold font-mono px-2 py-0.5 rounded border ${
                  aroon.up_gt_down
                    ? "text-green-400 border-green-500/30 bg-green-500/10"
                    : aroon.down_gt_up
                    ? "text-red-400 border-red-500/30 bg-red-500/10"
                    : "text-gray-400 border-gray-500/30 bg-gray-500/10"
                }`}>
                  {aroon.up_gt_down ? "Up > Down ✓" : aroon.down_gt_up ? "Down > Up ✓" : "Neutral"}
                </span>
              </div>
            )}
          </div>

          <div className="px-4 pt-2 pb-1 grid grid-cols-3 gap-3 text-[10px] font-mono">
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">What it measures</div>
              <div className="text-[#9ca3af]">
                How recently the <span className="text-green-400">highest high</span> (Up) and <span className="text-red-400">lowest low</span> (Down) occurred within 350 bars (Aroon period).
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Signal logic</div>
              <div className="text-[#9ca3af]">
                <span className="text-red-400">BOOM SELL</span>: Aroon Down &gt; Up (recent lows) ·
                <span className="text-green-400"> CRASH BUY</span>: Aroon Up &gt; Down (recent highs)
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Reading the chart</div>
              <div className="text-[#9ca3af]">
                <span className="text-green-400">Green above red</span> = bullish ·
                <span className="text-red-400"> Red above green</span> = bearish ·
                Crossover = momentum shift
              </div>
            </div>
          </div>

          <div className="px-4 pt-2 pb-4">
            {aroonChartData.length === 0 ? (
              <Skeleton className="h-[160px] w-full rounded" />
            ) : (
              <ResponsiveContainer width="100%" height={160}>
                <LineChart data={aroonChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="idx" hide />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tick={{ fill: "#6b7280", fontSize: 10, fontFamily: "monospace" }}
                    width={30}
                  />
                  <ReferenceLine y={50} stroke="#374151" strokeDasharray="3 2" />
                  <Tooltip content={<AroonTooltip />} />
                  <Legend
                    wrapperStyle={{ fontSize: 10, fontFamily: "monospace", paddingTop: 4 }}
                    formatter={(v) => v === "up" ? "Aroon Up" : "Aroon Down"}
                  />
                  <Line type="monotone" dataKey="up"   dot={false} stroke="#22c55e" strokeWidth={1.5} isAnimationActive={false} />
                  <Line type="monotone" dataKey="down" dot={false} stroke="#ef4444" strokeWidth={1.5} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
            <div className="flex items-center gap-4 mt-1 text-[10px] font-mono text-[#4b5563]">
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-green-500"></span>
                Aroon Up (recent highs)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-red-500"></span>
                Aroon Down (recent lows)
              </span>
              <span className="ml-auto">Last {aroonChartData.length} bars</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── ADX Chart ── */}
      <div className="px-5 pb-5">
        <div className="rounded-lg border border-[#1e293b] bg-[#0d1117] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1e293b] flex items-center justify-between">
            <div>
              <span className="text-sm font-mono font-semibold text-foreground">ADX(120)</span>
              <span className="text-[11px] font-mono text-[#6b7280] ml-2">
                Average Directional Index · period 120 · trade gate: ADX &lt; 10
              </span>
            </div>
            {adx?.value != null && (
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono text-[#6b7280]">Current:</span>
                <span className={`text-sm font-bold font-mono tabular-nums ${adx.below_threshold ? "text-green-400" : "text-yellow-400"}`}>
                  {adx.value.toFixed(2)}
                </span>
                <span className={`text-[11px] font-bold font-mono px-2 py-0.5 rounded border ${
                  adx.below_threshold
                    ? "text-green-400 border-green-500/30 bg-green-500/10"
                    : "text-yellow-400 border-yellow-500/30 bg-yellow-500/10"
                }`}>
                  {adx.below_threshold ? "< 10 ✓ Gate Open" : "≥ 10 ✗ Gate Closed"}
                </span>
              </div>
            )}
          </div>

          <div className="px-4 pt-2 pb-1 grid grid-cols-3 gap-3 text-[10px] font-mono">
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">What it measures</div>
              <div className="text-[#9ca3af]">
                Strength of the current trend (not direction). Uses <span className="text-white">Wilder smoothing</span> over 120 bars. Low ADX = weak/range-bound market.
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Trade gate logic</div>
              <div className="text-[#9ca3af]">
                <span className="text-green-400">ADX &lt; 10</span>: market is range-bound → trade gate <span className="text-green-400">OPEN</span> ·
                <span className="text-yellow-400"> ADX ≥ 10</span>: trending → gate <span className="text-yellow-400">CLOSED</span>, no trade
              </div>
            </div>
            <div className="bg-[#111827] border border-[#1e293b] rounded px-3 py-2">
              <div className="text-[#6b7280] uppercase tracking-wide mb-1">Reading the chart</div>
              <div className="text-[#9ca3af]">
                <span className="text-green-400">Below dashed line</span> = gate open, bot may trade ·
                <span className="text-yellow-400"> Above dashed line</span> = gate closed, no trade fires
              </div>
            </div>
          </div>

          <div className="px-4 pt-2 pb-4">
            {adxChartData.length === 0 ? (
              <Skeleton className="h-[160px] w-full rounded" />
            ) : (
              <ResponsiveContainer width="100%" height={160}>
                <LineChart data={adxChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="idx" hide />
                  <YAxis
                    domain={[0, adxMax]}
                    tick={{ fill: "#6b7280", fontSize: 10, fontFamily: "monospace" }}
                    tickFormatter={(v) => v.toFixed(0)}
                    width={30}
                  />
                  <ReferenceLine y={10} stroke="#22c55e" strokeWidth={1.5} strokeDasharray="4 2" label={{ value: "10", position: "insideTopRight", fill: "#22c55e", fontSize: 10, fontFamily: "monospace" }} />
                  <Tooltip content={<AdxTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="adx"
                    dot={false}
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
            <div className="flex items-center gap-4 mt-1 text-[10px] font-mono text-[#4b5563]">
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-amber-500"></span>
                ADX(120)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-0.5 bg-green-500" style={{ borderTop: "1px dashed #22c55e" }}></span>
                Threshold = 10 (trade gate)
              </span>
              <span className="ml-auto">Last {adxChartData.length} bars</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Footer ── */}
      <div className="px-5 pb-5 text-[10px] font-mono text-[#4b5563]">
        Strategy: DPO(500) + Aroon(350) + ADX(120) &lt; 10 ·
        BOOM=SELL: DPO crosses below 0 + Aroon Down &gt; Up + ADX &lt; 10 ·
        CRASH=BUY: DPO crosses above 0 + Aroon Up &gt; Down + ADX &lt; 10 ·
        SL $0.50 · TP $2.00 · Cooldown 5 min per symbol
      </div>
    </div>
  );
}

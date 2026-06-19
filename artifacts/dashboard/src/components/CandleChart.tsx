import { useRef, useEffect, useState, useCallback } from "react";
import type { Candle } from "@workspace/api-client-react";

interface CandleChartProps {
  candles:       Candle[];
  trend?:        string;
  ema50Values?:  number[];
  ema200Values?: number[];
}

const C = {
  bg:       "#0d1117",
  panel:    "#0f172a",
  grid:     "rgba(255,255,255,0.04)",
  axis:     "rgba(255,255,255,0.10)",
  text:     "#6b7280",
  textBrt:  "#9ca3af",
  bull:     "#22c55e",
  bear:     "#ef4444",
  ema50:    "#f97316",  // orange
  ema200:   "#a855f7",  // purple
  scrollBg: "rgba(255,255,255,0.08)",
  scrollFg: "rgba(255,255,255,0.30)",
};

const VISIBLE  = 300;
const RIGHT    = 120;
const SCROLL_H = 18;
const BOTTOM   = SCROLL_H + 22;

function mapY(v: number, lo: number, hi: number, top: number, h: number) {
  if (hi === lo) return top + h / 2;
  return top + ((hi - v) / (hi - lo)) * h;
}

export function CandleChart({
  candles,
  trend = "",
  ema50Values  = [],
  ema200Values = [],
}: CandleChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const [hoverIdx, setHoverIdx]         = useState<number | null>(null);
  const [scrollOffset, setScrollOffset] = useState(0);

  const scrollOffRef = useRef(0);
  const maxOffRef    = useRef(0);
  const nRef         = useRef(0);
  const totalRef     = useRef(0);

  const dragMode     = useRef<"none" | "chart" | "scrollbar">("none");
  const dragStartX   = useRef(0);
  const dragStartOff = useRef(0);

  const total  = candles.length;
  const maxOff = Math.max(0, total - VISIBLE);
  maxOffRef.current = maxOff;
  totalRef.current  = total;

  const clampedOff = Math.min(Math.max(scrollOffset, 0), maxOff);
  scrollOffRef.current = clampedOff;

  const start   = Math.max(0, total - VISIBLE - clampedOff);
  const visible = candles.slice(start, start + VISIBLE);
  const n       = visible.length;
  nRef.current  = n;

  const visStart = start;
  const visEnd   = start + n;

  function alignIndicator(arr: number[]) {
    const len         = arr.length;
    const candleStart = total - len;
    const overlapS    = Math.max(visStart, candleStart);
    const overlapE    = Math.min(visEnd, total);
    if (overlapS >= overlapE) return { vals: [] as number[], visOff: 0 };
    return {
      vals:   arr.slice(overlapS - candleStart, overlapE - candleStart),
      visOff: overlapS - visStart,
    };
  }

  const { vals: vEma50,  visOff: ema50VisOff  } = alignIndicator(ema50Values);
  const { vals: vEma200, visOff: ema200VisOff } = alignIndicator(ema200Values);

  const getLayout = useCallback((W: number, H: number) => {
    const MAIN_TOP = 10;
    const MAIN_H   = H - BOTTOM - 10;
    const chartW   = W - RIGHT;
    return { MAIN_TOP, MAIN_H, chartW };
  }, []);

  const getScrollbarGeom = useCallback((W: number, H: number, nn: number, tot: number, off: number, mo: number) => {
    const { chartW } = getLayout(W, H);
    const BAR_Y  = H - SCROLL_H + 1;
    const BAR_W  = chartW - 4;
    const thumbW = Math.max((VISIBLE / Math.max(tot, 1)) * BAR_W, 28);
    const thumbX = 2 + (mo > 0 ? (1 - off / mo) * (BAR_W - thumbW) : 0);
    return { BAR_Y, BAR_W, thumbW, thumbX };
  }, [getLayout]);

  const isOnScrollbar = useCallback((clientY: number, rect: DOMRect, H: number) => {
    return (clientY - rect.top) >= H - SCROLL_H;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const cont   = containerRef.current;
    if (!canvas || !cont || n === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const W   = cont.clientWidth;
    const H   = cont.clientHeight;
    canvas.width  = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width  = W + "px";
    canvas.style.height = H + "px";

    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);

    const { MAIN_TOP, MAIN_H, chartW } = getLayout(W, H);
    const cw = chartW / n;
    const bw = Math.max(cw * 0.6, 1);

    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);

    // Price range — include EMA lines so they stay visible
    const pMax0    = Math.max(...visible.map(c => c.high));
    const pMin0    = Math.min(...visible.map(c => c.low));
    const emaPrices = [...vEma50, ...vEma200].filter(v => v > 0);
    const rawMax   = Math.max(pMax0, ...(emaPrices.length ? emaPrices : [pMax0]));
    const rawMin   = Math.min(pMin0, ...(emaPrices.length ? emaPrices : [pMin0]));
    const pad      = (rawMax - rawMin) * 0.06;
    const pMax     = rawMax + pad;
    const pMin     = rawMin - pad;

    // ── Grid ──────────────────────────────────────────────────
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    const gN = 6;
    for (let i = 0; i <= gN; i++) {
      const y = MAIN_TOP + (MAIN_H / gN) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke();
    }

    // ── EMA200 line (purple, drawn first so EMA50 renders on top) ──
    if (vEma200.length > 0) {
      ctx.strokeStyle = C.ema200;
      ctx.lineWidth   = 2;
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      let first = true;
      vEma200.forEach((v, i) => {
        const x = (ema200VisOff + i) * cw + cw / 2;
        const y = mapY(v, pMin, pMax, MAIN_TOP, MAIN_H);
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (vEma200.length > 0) {
        const last = vEma200[vEma200.length - 1];
        ctx.fillStyle = C.ema200;
        ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
        ctx.fillText(`EMA200 ${last.toFixed(4)}`, chartW + 4, mapY(last, pMin, pMax, MAIN_TOP, MAIN_H) + 3);
      }
    }

    // ── EMA50 line (orange) ───────────────────────────────────
    if (vEma50.length > 0) {
      ctx.strokeStyle = C.ema50;
      ctx.lineWidth   = 2;
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      let first = true;
      vEma50.forEach((v, i) => {
        const x = (ema50VisOff + i) * cw + cw / 2;
        const y = mapY(v, pMin, pMax, MAIN_TOP, MAIN_H);
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (vEma50.length > 0) {
        const last = vEma50[vEma50.length - 1];
        ctx.fillStyle = C.ema50;
        ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
        ctx.fillText(`EMA50 ${last.toFixed(4)}`, chartW + 4, mapY(last, pMin, pMax, MAIN_TOP, MAIN_H) + 3);
      }
    }

    // ── Candles ───────────────────────────────────────────────
    for (let i = 0; i < n; i++) {
      const c      = visible[i];
      const isUp   = c.close >= c.open;
      const col    = isUp ? C.bull : C.bear;
      const cx     = i * cw + cw / 2;
      const highY  = mapY(c.high,  pMin, pMax, MAIN_TOP, MAIN_H);
      const lowY   = mapY(c.low,   pMin, pMax, MAIN_TOP, MAIN_H);
      const openY  = mapY(c.open,  pMin, pMax, MAIN_TOP, MAIN_H);
      const closeY = mapY(c.close, pMin, pMax, MAIN_TOP, MAIN_H);
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.globalAlpha = i === hoverIdx ? 1 : 0.88;
      ctx.beginPath(); ctx.moveTo(cx, highY); ctx.lineTo(cx, lowY); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(i * cw + (cw - bw) / 2, Math.min(openY, closeY), bw, Math.max(Math.abs(closeY - openY), 1));
      ctx.globalAlpha = 1;
    }

    // ── Crosshair ─────────────────────────────────────────────
    if (hoverIdx !== null && hoverIdx < n) {
      const c  = visible[hoverIdx];
      const cx = hoverIdx * cw + cw / 2;
      ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(cx, MAIN_TOP); ctx.lineTo(cx, MAIN_TOP + MAIN_H); ctx.stroke();
      ctx.setLineDash([]);
      const closeY = mapY(c.close, pMin, pMax, MAIN_TOP, MAIN_H);
      ctx.fillStyle = c.close >= c.open ? C.bull : C.bear;
      ctx.font = "bold 10px monospace"; ctx.textAlign = "left";
      ctx.fillText(c.close.toFixed(4), chartW + 4, closeY + 3);
    }

    // ── Price axis ────────────────────────────────────────────
    for (let i = 0; i <= gN; i++) {
      const price = pMax - (i / gN) * (pMax - pMin);
      const y     = MAIN_TOP + (MAIN_H / gN) * i;
      ctx.fillStyle = C.text; ctx.font = "9px monospace"; ctx.textAlign = "left";
      ctx.fillText(price.toFixed(3), chartW + 4, y + 3);
    }

    // ── Time axis ─────────────────────────────────────────────
    const interval = Math.max(1, Math.floor(n / 7));
    const timeY    = H - SCROLL_H - 4;
    ctx.fillStyle = C.text; ctx.font = "9px monospace"; ctx.textAlign = "center";
    visible.forEach((c, i) => {
      if (i % interval !== 0) return;
      const x = i * cw + cw / 2;
      const d = new Date(c.time * 1000);
      ctx.fillText(d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), x, timeY);
    });

    // ── Scrollbar ─────────────────────────────────────────────
    if (total > VISIBLE) {
      const { BAR_Y, BAR_W, thumbW, thumbX } = getScrollbarGeom(W, H, n, total, clampedOff, maxOff);
      ctx.fillStyle = C.scrollBg;
      ctx.beginPath(); ctx.roundRect(2, BAR_Y, BAR_W, SCROLL_H - 3, 4); ctx.fill();
      ctx.fillStyle = dragMode.current === "scrollbar" ? "rgba(255,255,255,0.5)" : C.scrollFg;
      ctx.beginPath(); ctx.roundRect(thumbX, BAR_Y, thumbW, SCROLL_H - 3, 4); ctx.fill();
      ctx.fillStyle = clampedOff === 0 ? "#22c55e" : C.textBrt;
      ctx.font = "bold 8px monospace"; ctx.textAlign = "right";
      ctx.fillText(
        clampedOff === 0 ? "LIVE ▶" : `◀ ${clampedOff} bars back`,
        chartW - 4, BAR_Y - 3,
      );
    }
  }, [visible, n, clampedOff, total, maxOff,
      trend,
      vEma50, vEma200,
      ema50VisOff, ema200VisOff,
      hoverIdx, getLayout, getScrollbarGeom]);

  useEffect(() => { draw(); }, [draw]);

  useEffect(() => {
    const obs = new ResizeObserver(() => draw());
    if (containerRef.current) obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, [draw]);

  const applyXDelta = (dx: number) => {
    const cont = containerRef.current;
    if (!cont) return;
    const nn      = nRef.current;
    const chartW  = cont.clientWidth - RIGHT;
    const cwLocal = chartW / Math.max(nn, 1);
    const candleDx = Math.round(-dx / cwLocal);
    setScrollOffset(Math.min(Math.max(dragStartOff.current + candleDx, 0), maxOffRef.current));
  };

  const applyScrollbarX = (clientX: number) => {
    const cont = containerRef.current;
    if (!cont) return;
    const rect  = cont.getBoundingClientRect();
    const W     = cont.clientWidth;
    const H     = cont.clientHeight;
    const tot   = totalRef.current;
    const mo    = maxOffRef.current;
    const nn    = nRef.current;
    const { BAR_W, thumbW } = getScrollbarGeom(W, H, nn, tot, scrollOffRef.current, mo);
    const localX = clientX - rect.left;
    const trackX = localX - 2 - thumbW / 2;
    const ratio  = Math.min(Math.max(trackX / (BAR_W - thumbW), 0), 1);
    const newOff = Math.round((1 - ratio) * mo);
    setScrollOffset(Math.min(Math.max(newOff, 0), mo));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaX !== 0 ? Math.round(e.deltaX / 4) : Math.round(e.deltaY / 4);
      const step  = delta || (e.deltaY > 0 ? 3 : -3);
      setScrollOffset(prev => Math.min(Math.max(prev + step, 0), maxOffRef.current));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const cont = containerRef.current;
    if (!cont) return;
    const rect = cont.getBoundingClientRect();
    const H    = cont.clientHeight;
    if (isOnScrollbar(e.clientY, rect, H) && totalRef.current > VISIBLE) {
      dragMode.current     = "scrollbar";
      dragStartOff.current = scrollOffRef.current;
      applyScrollbarX(e.clientX);
    } else {
      dragMode.current     = "chart";
      dragStartX.current   = e.clientX;
      dragStartOff.current = scrollOffRef.current;
      setHoverIdx(null);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cont = containerRef.current;
    if (!cont) return;
    const rect = cont.getBoundingClientRect();
    if (dragMode.current === "chart") {
      applyXDelta(e.clientX - dragStartX.current);
    } else if (dragMode.current === "scrollbar") {
      applyScrollbarX(e.clientX);
    } else {
      const H = cont.clientHeight;
      if (isOnScrollbar(e.clientY, rect, H)) { setHoverIdx(null); return; }
      const localX  = e.clientX - rect.left;
      const W       = cont.clientWidth;
      const nn      = nRef.current;
      const cwLocal = (W - RIGHT) / Math.max(nn, 1);
      const idx     = Math.floor(localX / cwLocal);
      setHoverIdx(idx >= 0 && idx < nn ? idx : null);
    }
  };

  const handleMouseUp    = () => { dragMode.current = "none"; };
  const handleMouseLeave = () => { dragMode.current = "none"; setHoverIdx(null); };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length !== 1) return;
    dragMode.current     = "chart";
    dragStartX.current   = e.touches[0].clientX;
    dragStartOff.current = scrollOffRef.current;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length !== 1 || dragMode.current !== "chart") return;
    e.preventDefault();
    applyXDelta(e.touches[0].clientX - dragStartX.current);
  };

  const handleTouchEnd = () => { dragMode.current = "none"; };

  return (
    <div
      ref={containerRef}
      className="w-full"
      style={{ height: 580 }}
    >
      <canvas
        ref={canvasRef}
        style={{ display: "block", cursor: "crosshair" }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />
    </div>
  );
}

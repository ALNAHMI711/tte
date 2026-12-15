import { useEffect, useMemo, useRef, useState } from 'react';
import { emaSeries, smaSeries, type CandleLike } from '../lib/indicators';
import { formatDateTime, formatNumber } from '../lib/helpers';
import {
  drawingsStorageKey,
  loadDrawings,
  saveDrawings,
  type ChartDrawing,
  type DrawingMode,
  type DrawingPoint,
} from '../lib/drawings';

const DRAWING_TOOLS: { mode: DrawingMode; label: string }[] = [
  { mode: 'select', label: 'تحديد' },
  { mode: 'trend', label: 'خط اتجاه' },
  { mode: 'horizontal', label: 'خط أفقي' },
  { mode: 'vertical', label: 'خط عمودي' },
  { mode: 'box', label: 'صندوق' },
];

export interface ChartGeometry {
  width: number;
  height: number;
  padding: { top: number; right: number; bottom: number; left: number };
  minPrice: number;
  maxPrice: number;
  maxVolume: number;
  xForIndex: (index: number) => number;
  yForPrice: (price: number) => number;
  candleWidth: number;
}

export function createChartGeometry(candles: CandleLike[], width = 900, height = 360): ChartGeometry {
  const padding = { top: 18, right: 72, bottom: 34, left: 14 };
  const rawMax = candles.length ? Math.max(...candles.map((c) => c.high)) : 1;
  const rawMin = candles.length ? Math.min(...candles.map((c) => c.low)) : 0;
  const span = Math.max(rawMax - rawMin, Math.abs(rawMax) * 0.001, 1e-9);
  const maxPrice = rawMax + span * 0.06;
  const minPrice = Math.max(0, rawMin - span * 0.06);
  const plotWidth = width - padding.left - padding.right;
  const priceHeight = height - padding.top - padding.bottom - 58;
  const step = candles.length ? plotWidth / candles.length : plotWidth;

  return {
    width,
    height,
    padding,
    minPrice,
    maxPrice,
    maxVolume: candles.length ? Math.max(...candles.map((c) => c.volume), 1) : 1,
    xForIndex: (index) => padding.left + step * index + step / 2,
    yForPrice: (price) => padding.top + ((maxPrice - price) / (maxPrice - minPrice)) * priceHeight,
    candleWidth: Math.max(2, Math.min(14, step * 0.62)),
  };
}

function linePoints(values: (number | null)[], geometry: ChartGeometry): string {
  return values
    .map((value, index) => value === null ? null : `${geometry.xForIndex(index)},${geometry.yForPrice(value)}`)
    .filter(Boolean)
    .join(' ');
}

interface CandleChartProps {
  candles: CandleLike[];
  symbol: string;
  timeframe: string;
}

/**
 * Dependency-free SVG candlestick chart with EMA 9/21, SMA 50, volume,
 * price grid, last-price marker, and keyboard/pointer inspection.
 */
export function CandleChart({ candles, symbol, timeframe }: CandleChartProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [drawingMode, setDrawingMode] = useState<DrawingMode>('select');
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [draft, setDraft] = useState<ChartDrawing | null>(null);
  const loadedDrawingsKey = useRef<string | null>(null);

  useEffect(() => {
    setDrawings(loadDrawings(symbol, timeframe));
    setDraft(null);
    setDrawingMode('select');
    loadedDrawingsKey.current = drawingsStorageKey(symbol, timeframe);
  }, [symbol, timeframe]);

  useEffect(() => {
    if (loadedDrawingsKey.current === drawingsStorageKey(symbol, timeframe)) {
      saveDrawings(symbol, timeframe, drawings);
    }
  }, [drawings, symbol, timeframe]);
  const geometry = useMemo(() => createChartGeometry(candles), [candles]);
  const closes = useMemo(() => candles.map((candle) => candle.close), [candles]);
  const ema9 = useMemo(() => emaSeries(closes, 9), [closes]);
  const ema21 = useMemo(() => emaSeries(closes, 21), [closes]);
  const sma50 = useMemo(() => smaSeries(closes, 50), [closes]);

  if (candles.length === 0) return null;
  const activeIndex = selectedIndex === null
    ? candles.length - 1
    : Math.min(selectedIndex, candles.length - 1);
  const active = candles[activeIndex];
  const last = candles[candles.length - 1];
  const gridPrices = Array.from({ length: 5 }, (_, index) => (
    geometry.minPrice + ((geometry.maxPrice - geometry.minPrice) * index) / 4
  ));
  const volumeTop = geometry.height - geometry.padding.bottom - 48;
  const volumeHeight = 42;

  const inspectFromPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * geometry.width;
    const plotWidth = geometry.width - geometry.padding.left - geometry.padding.right;
    const ratio = (x - geometry.padding.left) / plotWidth;
    const index = Math.round(ratio * candles.length - 0.5);
    setSelectedIndex(Math.max(0, Math.min(candles.length - 1, index)));
  };

  const pointFromPointer = (event: React.PointerEvent<SVGSVGElement>): DrawingPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * geometry.width;
    const y = ((event.clientY - rect.top) / rect.height) * geometry.height;
    const plotWidth = geometry.width - geometry.padding.left - geometry.padding.right;
    const priceHeight = geometry.height - geometry.padding.top - geometry.padding.bottom - 58;
    const index = ((x - geometry.padding.left) / plotWidth) * candles.length - 0.5;
    const price = geometry.maxPrice -
      ((y - geometry.padding.top) / priceHeight) * (geometry.maxPrice - geometry.minPrice);
    return {
      index: Math.max(0, Math.min(candles.length - 1, index)),
      price: Math.max(geometry.minPrice, Math.min(geometry.maxPrice, price)),
    };
  };

  const startDrawing = (event: React.PointerEvent<SVGSVGElement>) => {
    if (drawingMode === 'select') return;
    const point = pointFromPointer(event);
    setDraft({ type: drawingMode, p1: point, p2: point });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveDrawing = (event: React.PointerEvent<SVGSVGElement>) => {
    inspectFromPointer(event);
    if (draft) setDraft({ ...draft, p2: pointFromPointer(event) });
  };

  const finishDrawing = () => {
    if (!draft) return;
    const degenerate = (draft.type === 'trend' || draft.type === 'box') &&
      Math.abs(draft.p2.index - draft.p1.index) < 0.5 &&
      Math.abs(draft.p2.price - draft.p1.price) / draft.p1.price < 0.0005;
    if (!degenerate) setDrawings((current) => [...current.slice(-99), draft]);
    setDraft(null);
    setDrawingMode('select');
  };

  const renderDrawing = (drawing: ChartDrawing, key: string, isDraft = false) => {
    const x1 = geometry.xForIndex(Math.max(0, Math.min(candles.length - 1, drawing.p1.index)));
    const x2 = geometry.xForIndex(Math.max(0, Math.min(candles.length - 1, drawing.p2.index)));
    const y1 = geometry.yForPrice(drawing.p1.price);
    const y2 = geometry.yForPrice(drawing.p2.price);
    const common = {
      stroke: '#8fb3d9',
      strokeWidth: 2,
      strokeDasharray: isDraft ? '5 4' : undefined,
      opacity: isDraft ? 0.8 : 1,
    };
    if (drawing.type === 'horizontal') {
      return <line key={key} x1={geometry.padding.left} x2={geometry.width - geometry.padding.right} y1={y1} y2={y1} {...common} />;
    }
    if (drawing.type === 'vertical') {
      return <line key={key} x1={x1} x2={x1} y1={geometry.padding.top} y2={geometry.height - geometry.padding.bottom} {...common} />;
    }
    if (drawing.type === 'box') {
      return (
        <rect
          key={key}
          x={Math.min(x1, x2)}
          y={Math.min(y1, y2)}
          width={Math.abs(x2 - x1)}
          height={Math.abs(y2 - y1)}
          fill="rgba(120,160,220,0.14)"
          {...common}
        />
      );
    }
    return <line key={key} x1={x1} x2={x2} y1={y1} y2={y2} {...common} />;
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400" aria-live="polite">
        <span className="font-bold text-slate-200">{symbol} · {timeframe}</span>
        <span>{active.opened_at ? formatDateTime(active.opened_at) : `شمعة ${activeIndex + 1}`}</span>
        <span>افتتاح <b className="text-slate-200">{formatNumber(active.open, active.open < 10 ? 4 : 2)}</b></span>
        <span>أعلى <b className="text-emerald-400">{formatNumber(active.high, active.high < 10 ? 4 : 2)}</b></span>
        <span>أدنى <b className="text-red-400">{formatNumber(active.low, active.low < 10 ? 4 : 2)}</b></span>
        <span>إغلاق <b className="text-slate-200">{formatNumber(active.close, active.close < 10 ? 4 : 2)}</b></span>
        <span>حجم <b className="text-slate-200">{formatNumber(active.volume, 0)}</b></span>
      </div>
      <div className="mb-2 flex flex-wrap gap-3 text-[11px]">
        <span className="text-sky-400">— EMA 9</span>
        <span className="text-amber-400">— EMA 21</span>
        <span className="text-violet-400">— SMA 50</span>
        <span className="text-slate-500">حرّك المؤشر أو استخدم الأسهم بعد التركيز على الرسم</span>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2" role="toolbar" aria-label="أدوات الرسم على الشموع">
        {DRAWING_TOOLS.map((tool) => (
          <button
            key={tool.mode}
            type="button"
            className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
              drawingMode === tool.mode
                ? 'bg-sky-500/20 text-sky-300'
                : 'bg-dark-800 text-slate-400 hover:text-slate-200'
            }`}
            aria-pressed={drawingMode === tool.mode}
            onClick={() => {
              setDrawingMode(tool.mode);
              setDraft(null);
            }}
          >
            {tool.label}
          </button>
        ))}
        <button
          type="button"
          className="rounded-lg bg-dark-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 hover:text-slate-200 disabled:opacity-40"
          disabled={drawings.length === 0}
          onClick={() => setDrawings((current) => current.slice(0, -1))}
        >
          تراجع
        </button>
        <button
          type="button"
          className="rounded-lg bg-dark-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 hover:text-slate-200 disabled:opacity-40"
          disabled={drawings.length === 0}
          onClick={() => setDrawings([])}
        >
          مسح الرسومات ({drawings.length})
        </button>
        {drawingMode !== 'select' && (
          <span className="text-[11px] text-sky-300" role="status">
            اسحب على الرسم لإنشاء {DRAWING_TOOLS.find((tool) => tool.mode === drawingMode)?.label}، وEscape للإلغاء
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}
        className="h-auto w-full rounded-2xl bg-dark-950/60"
        role="img"
        tabIndex={0}
        aria-label={`رسم شموع ${symbol} على إطار ${timeframe}. آخر إغلاق ${formatNumber(last.close)}.`}
        style={{ touchAction: drawingMode === 'select' ? undefined : 'none' }}
        onPointerDown={startDrawing}
        onPointerMove={moveDrawing}
        onPointerUp={finishDrawing}
        onPointerCancel={() => setDraft(null)}
        onPointerLeave={() => setSelectedIndex(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setDraft(null);
            setDrawingMode('select');
          } else
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setSelectedIndex(Math.min(candles.length - 1, activeIndex + 1));
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setSelectedIndex(Math.max(0, activeIndex - 1));
          } else if (event.key === 'Home') {
            event.preventDefault();
            setSelectedIndex(0);
          } else if (event.key === 'End') {
            event.preventDefault();
            setSelectedIndex(candles.length - 1);
          }
        }}
      >
        {gridPrices.map((price) => {
          const y = geometry.yForPrice(price);
          return (
            <g key={price}>
              <line
                x1={geometry.padding.left}
                x2={geometry.width - geometry.padding.right}
                y1={y}
                y2={y}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="4 5"
              />
              <text x={geometry.width - geometry.padding.right + 8} y={y + 4} fill="#94a3b8" fontSize="11">
                {formatNumber(price, price < 10 ? 4 : 2)}
              </text>
            </g>
          );
        })}

        {candles.map((candle, index) => {
          const x = geometry.xForIndex(index);
          const bullish = candle.close >= candle.open;
          const color = bullish ? '#10b981' : '#ef4444';
          const bodyTop = geometry.yForPrice(Math.max(candle.open, candle.close));
          const bodyBottom = geometry.yForPrice(Math.min(candle.open, candle.close));
          const volumeBarHeight = (candle.volume / geometry.maxVolume) * volumeHeight;
          return (
            <g key={`${candle.opened_at ?? index}-${index}`} opacity={index === activeIndex ? 1 : 0.88}>
              <line x1={x} x2={x} y1={geometry.yForPrice(candle.high)} y2={geometry.yForPrice(candle.low)} stroke={color} strokeWidth="1.2" />
              <rect
                x={x - geometry.candleWidth / 2}
                y={bodyTop}
                width={geometry.candleWidth}
                height={Math.max(1.5, bodyBottom - bodyTop)}
                rx="1"
                fill={color}
              />
              <rect
                x={x - geometry.candleWidth / 2}
                y={volumeTop + volumeHeight - volumeBarHeight}
                width={geometry.candleWidth}
                height={Math.max(1, volumeBarHeight)}
                fill={color}
                opacity="0.35"
              />
            </g>
          );
        })}

        <polyline points={linePoints(ema9, geometry)} fill="none" stroke="#38bdf8" strokeWidth="1.6" />
        <polyline points={linePoints(ema21, geometry)} fill="none" stroke="#f59e0b" strokeWidth="1.6" />
        <polyline points={linePoints(sma50, geometry)} fill="none" stroke="#a78bfa" strokeWidth="1.4" strokeDasharray="5 4" />
        {drawings.map((drawing, index) => renderDrawing(drawing, `drawing-${index}`))}
        {draft && renderDrawing(draft, 'drawing-draft', true)}

        <line
          x1={geometry.padding.left}
          x2={geometry.width - geometry.padding.right}
          y1={geometry.yForPrice(last.close)}
          y2={geometry.yForPrice(last.close)}
          stroke={last.close >= last.open ? '#10b981' : '#ef4444'}
          strokeDasharray="3 4"
          opacity="0.75"
        />
        <line
          x1={geometry.xForIndex(activeIndex)}
          x2={geometry.xForIndex(activeIndex)}
          y1={geometry.padding.top}
          y2={geometry.height - geometry.padding.bottom}
          stroke="rgba(226,232,240,0.45)"
          strokeDasharray="3 4"
        />
        <text x={geometry.padding.left} y={geometry.height - 8} fill="#64748b" fontSize="11">
          {candles[0].opened_at ? formatDateTime(candles[0].opened_at) : ''}
        </text>
        <text
          x={geometry.width - geometry.padding.right}
          y={geometry.height - 8}
          fill="#64748b"
          fontSize="11"
          textAnchor="end"
        >
          {last.opened_at ? formatDateTime(last.opened_at) : ''}
        </text>
      </svg>
    </div>
  );
}

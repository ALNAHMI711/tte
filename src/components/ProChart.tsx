import { useEffect, useRef, useState } from 'react';
import { emaSeries } from '../lib/indicators';

export interface ProChartCandle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  opened_at: string;
}

/**
 * Professional canvas chart (TradingView Lightweight Charts, Apache-2.0),
 * lazy-loaded so it never weighs down the initial bundle. The built-in SVG
 * chart stays the default because it carries drawings and keyboard access;
 * this view adds crosshair/zoom for close inspection. The library's own
 * attribution stays enabled as its license requires.
 */
export default function ProChart({ candles, symbol }: { candles: ProChartCandle[]; symbol: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    const render = async () => {
      const container = containerRef.current;
      if (!container || candles.length === 0) return;
      try {
        const { createChart, CandlestickSeries, HistogramSeries, LineSeries, ColorType } =
          await import('lightweight-charts');
        if (disposed || !containerRef.current) return;

        const chart = createChart(container, {
          height: 420,
          layout: {
            background: { type: ColorType.Solid, color: 'transparent' },
            textColor: '#94a3b8',
            fontFamily: 'Cairo, system-ui, sans-serif',
          },
          grid: {
            vertLines: { color: 'rgba(148,163,184,0.08)' },
            horzLines: { color: 'rgba(148,163,184,0.08)' },
          },
          rightPriceScale: { borderColor: 'rgba(148,163,184,0.25)' },
          timeScale: { borderColor: 'rgba(148,163,184,0.25)', timeVisible: true },
          crosshair: { mode: 0 },
        });

        // Lightweight Charts needs strictly ascending unique timestamps.
        const byTime = new Map<number, ProChartCandle>();
        for (const candle of candles) {
          const time = Math.floor(new Date(candle.opened_at).getTime() / 1000);
          if (Number.isFinite(time) && candle.close > 0) byTime.set(time, candle);
        }
        const sorted = [...byTime.entries()].sort((a, b) => a[0] - b[0]);
        if (sorted.length === 0) {
          chart.remove();
          return;
        }

        const candleSeries = chart.addSeries(CandlestickSeries, {
          upColor: '#10b981',
          downColor: '#ef4444',
          borderUpColor: '#10b981',
          borderDownColor: '#ef4444',
          wickUpColor: '#10b981',
          wickDownColor: '#ef4444',
        });
        candleSeries.setData(sorted.map(([time, candle]) => ({
          time: time as never,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        })));

        const closes = sorted.map(([, candle]) => candle.close);
        const addEma = (period: number, color: string) => {
          const values = emaSeries(closes, period);
          const series = chart.addSeries(LineSeries, {
            color,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          series.setData(sorted.flatMap(([time], index) => {
            const value = values[index];
            return value === null ? [] : [{ time: time as never, value }];
          }));
        };
        addEma(9, '#38bdf8');
        addEma(21, '#f59e0b');

        const volumeSeries = chart.addSeries(HistogramSeries, {
          priceFormat: { type: 'volume' },
          priceScaleId: 'volume',
          lastValueVisible: false,
          priceLineVisible: false,
        });
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        volumeSeries.setData(sorted.map(([time, candle]) => ({
          time: time as never,
          value: candle.volume,
          color: candle.close >= candle.open ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
        })));

        chart.timeScale().fitContent();
        const resize = () => {
          if (containerRef.current) {
            chart.applyOptions({ width: containerRef.current.clientWidth });
          }
        };
        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(container);
        cleanup = () => {
          observer.disconnect();
          chart.remove();
        };
      } catch {
        if (!disposed) setError('تعذر تحميل الرسم الاحترافي. الرسم الأساسي ما زال متاحًا.');
      }
    };

    render();
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [candles]);

  if (error) {
    return <p className="text-sm text-amber-300" role="alert">{error}</p>;
  }
  return (
    <div>
      <div
        ref={containerRef}
        className="w-full"
        role="img"
        aria-label={`رسم شموع احترافي لرمز ${symbol} مع EMA 9 و21 والحجم. الجدول النصي أسفل الرسم يلخص آخر الشموع.`}
      />
      <p className="mt-1 text-[11px] text-slate-600">
        خط أزرق EMA 9 · خط برتقالي EMA 21 · الحجم أسفل الرسم. اسحب للتحريك وعجلة الفأرة أو القرص للتكبير.
      </p>
    </div>
  );
}

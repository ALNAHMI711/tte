import { describe, expect, it } from 'vitest';
import {
  LESSONS,
  parseLearningProgress,
  saveLearningProgress,
  summarizeLearning,
} from '../src/lib/learning';
import { summarizeScreener } from '../src/lib/marketScreener';
import type { LiveTicker } from '../src/lib/liveStream';
import { hashForSection, sectionFromHash } from '../src/lib/nav';

describe('learning center', () => {
  it('ships coherent lessons with valid quizzes', () => {
    expect(LESSONS.length).toBeGreaterThanOrEqual(6);
    const ids = new Set(LESSONS.map((lesson) => lesson.id));
    expect(ids.size).toBe(LESSONS.length);
    for (const lesson of LESSONS) {
      expect(lesson.points.length).toBeGreaterThanOrEqual(4);
      expect(lesson.quiz.options.length).toBeGreaterThanOrEqual(2);
      expect(lesson.quiz.correctIndex).toBeGreaterThanOrEqual(0);
      expect(lesson.quiz.correctIndex).toBeLessThan(lesson.quiz.options.length);
      expect(lesson.quiz.explanation.length).toBeGreaterThan(10);
    }
  });

  it('strictly validates stored progress', () => {
    const raw = JSON.stringify({
      candles: { completedAt: 1000, correct: true },
      rsi: { completedAt: 2000, correct: false },
      unknown: { completedAt: 3000, correct: true },
      basics: { completedAt: -5, correct: true },
      'trend-ma': { completedAt: 4000, correct: 'yes' },
    });
    expect(parseLearningProgress(raw)).toEqual({
      candles: { completedAt: 1000, correct: true },
      rsi: { completedAt: 2000, correct: false },
    });
    expect(parseLearningProgress('not json')).toEqual({});
    expect(parseLearningProgress(null)).toEqual({});
    expect(parseLearningProgress('x'.repeat(20_001))).toEqual({});
  });

  it('summarizes and round-trips progress through storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    const progress = {
      candles: { completedAt: 1000, correct: true },
      rsi: { completedAt: 2000, correct: false },
    };
    expect(saveLearningProgress(storage, progress)).toBe(true);
    expect(parseLearningProgress([...store.values()][0])).toEqual(progress);
    const summary = summarizeLearning(progress);
    expect(summary.completed).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.percent).toBe(Math.round((2 / LESSONS.length) * 100));
  });

  it('routes to the learning section by hash', () => {
    expect(sectionFromHash('#/learn')).toBe('learn');
    expect(hashForSection('learn')).toBe('#/learn');
  });
});

function ticker(partial: Partial<LiveTicker>): LiveTicker {
  return {
    symbol: 'BTCUSDT',
    price: 110,
    open24h: 100,
    high24h: 112,
    low24h: 98,
    volume24h: 1000,
    changePct24h: 10,
    eventTime: 1_700_000_000_000,
    ...partial,
  };
}

describe('watchlist screener', () => {
  it('summarizes breadth, median, range position, and extremes', () => {
    const summary = summarizeScreener(
      ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BTCUSDT', 'XRPUSDT'],
      {
        BTCUSDT: ticker({}),
        ETHUSDT: ticker({
          symbol: 'ETHUSDT', price: 90, open24h: 100, high24h: 105,
          low24h: 89, changePct24h: -10,
        }),
        SOLUSDT: ticker({
          symbol: 'SOLUSDT', price: 100, open24h: 100, high24h: 101,
          low24h: 99, changePct24h: 0,
        }),
      },
    );
    expect(summary.watched).toBe(4);
    expect(summary.covered).toBe(3);
    expect(summary.advancing).toBe(1);
    expect(summary.declining).toBe(1);
    expect(summary.unchanged).toBe(1);
    expect(summary.meanChangePct).toBeCloseTo(0, 10);
    expect(summary.medianChangePct).toBe(0);
    expect(summary.topGainer?.symbol).toBe('BTCUSDT');
    expect(summary.topLoser?.symbol).toBe('ETHUSDT');
    // BTC at 110 in [98,112] -> ~85.7% (not near high); ETH at 90 in
    // [89,105] -> 6.25% (not near low by the 5% rule).
    expect(summary.rows[0].rangePositionPct).toBeCloseTo((12 / 14) * 100, 6);
    expect(summary.rows[0].rangePct).toBeCloseTo(14, 6);
    expect(summary.nearHigh).toBe(0);
    expect(summary.nearLow).toBe(0);
  });

  it('counts symbols pinned to their 24h extremes', () => {
    const summary = summarizeScreener(['AAAUSDT', 'BBBUSDT'], {
      AAAUSDT: ticker({ symbol: 'AAAUSDT', price: 112 }),
      BBBUSDT: ticker({ symbol: 'BBBUSDT', price: 98, changePct24h: -2 }),
    });
    expect(summary.nearHigh).toBe(1);
    expect(summary.nearLow).toBe(1);
  });

  it('ignores unusable tickers and handles empty input', () => {
    const empty = summarizeScreener([], {});
    expect(empty.covered).toBe(0);
    expect(empty.meanChangePct).toBeNull();
    expect(empty.topGainer).toBeNull();

    const summary = summarizeScreener(['BTCUSDT', 'ETHUSDT'], {
      BTCUSDT: ticker({ price: Number.NaN }),
      ETHUSDT: ticker({ symbol: 'ETHUSDT', high24h: 90, low24h: 95 }),
    });
    expect(summary.covered).toBe(0);
    expect(summary.watched).toBe(2);
  });

  it('returns null range position for a flat range', () => {
    const summary = summarizeScreener(['BTCUSDT'], {
      BTCUSDT: ticker({ price: 100, high24h: 100, low24h: 100, changePct24h: 0 }),
    });
    expect(summary.rows[0].rangePositionPct).toBeNull();
    expect(summary.rows[0].rangePct).toBe(0);
  });
});

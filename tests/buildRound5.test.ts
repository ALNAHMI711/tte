import { describe, expect, it } from 'vitest';
import { analyzePaperPortfolioRisk } from '../src/lib/paperPortfolioRisk';
import {
  applyLocalSettingsBackup,
  buildLocalSettingsBackup,
  countLocalSettings,
  parseLocalSettingsBackup,
} from '../src/lib/localSettingsBackup';
import {
  formatSessionWait,
  marketSessionStatuses,
} from '../src/lib/marketSessions';
import type { PaperPosition } from '../src/lib/types';

function position(partial: Partial<PaperPosition>): PaperPosition {
  return {
    id: 'p1',
    symbol: 'BTCUSDT',
    side: 'long',
    quantity: 1000,
    entry_price: 100,
    current_price: 100,
    pnl: 0,
    status: 'open',
    opened_at: '2026-12-15T00:00:00Z',
    closed_at: null,
    stop_loss_price: null,
    take_profit_price: null,
    ...partial,
  };
}

describe('paper portfolio risk', () => {
  it('computes exposure, concentration and planned loss/reward', () => {
    const risk = analyzePaperPortfolioRisk([
      position({ id: 'a', symbol: 'BTCUSDT', quantity: 3000, stop_loss_price: 95, take_profit_price: 110 }),
      position({ id: 'b', symbol: 'ETHUSDT', quantity: 1000, side: 'short', entry_price: 50, stop_loss_price: 55, take_profit_price: 40, pnl: -20 }),
    ], 10_000);
    expect(risk.openPositions).toBe(2);
    expect(risk.grossExposure).toBe(4000);
    expect(risk.grossExposurePct).toBe(40);
    expect(risk.netExposure).toBe(2000);
    expect(risk.largestSymbol).toBe('BTCUSDT');
    expect(risk.largestSharePct).toBe(75);
    // shares 0.75/0.25 -> HHI 6250, effective symbols 1.6
    expect(risk.concentrationHhi).toBe(6250);
    expect(risk.effectiveSymbols).toBe(1.6);
    // BTC: 3000*5% = 150; ETH short: 1000*10% = 100
    expect(risk.plannedLossAtStops).toBe(250);
    expect(risk.plannedLossPct).toBe(2.5);
    // BTC: 3000*10% = 300; ETH: 1000*20% = 200
    expect(risk.plannedGainAtTargets).toBe(500);
    expect(risk.aggregateRewardRisk).toBe(2);
    expect(risk.positionsWithoutStop).toBe(0);
    expect(risk.warnings.some((w) => w.includes('تركيز'))).toBe(true);
  });

  it('flags missing stops and ignores wrong-side stop prices', () => {
    const risk = analyzePaperPortfolioRisk([
      position({ id: 'a', quantity: 500 }),
      position({ id: 'b', symbol: 'ETHUSDT', quantity: 500, stop_loss_price: 120 }),
      position({ id: 'c', symbol: 'SOLUSDT', status: 'closed', quantity: 9999 }),
    ], 0);
    expect(risk.openPositions).toBe(2);
    expect(risk.positionsWithStop).toBe(0);
    expect(risk.positionsWithoutStop).toBe(2);
    expect(risk.exposureWithoutStop).toBe(1000);
    expect(risk.plannedLossAtStops).toBe(0);
    expect(risk.grossExposurePct).toBeNull();
    expect(risk.aggregateRewardRisk).toBeNull();
    expect(risk.warnings.some((w) => w.includes('بلا وقف'))).toBe(true);
  });

  it('handles an empty book', () => {
    const risk = analyzePaperPortfolioRisk([], 10_000);
    expect(risk.grossExposure).toBe(0);
    expect(risk.concentrationHhi).toBeNull();
    expect(risk.effectiveSymbols).toBeNull();
    expect(risk.largestSymbol).toBeNull();
    expect(risk.warnings).toEqual([]);
  });
});

class FakeStorage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
}

describe('local settings backup', () => {
  it('round-trips whitelisted sections and ignores unknown keys', () => {
    const source = new FakeStorage();
    source.setItem('tte-watch-order-v1', JSON.stringify(['ETHUSDT', 'BTCUSDT']));
    source.setItem('tte-paper-journal-v1', JSON.stringify({ pos1: 'سبب الدخول' }));
    source.setItem('tte-drawings:BTCUSDT:1h', JSON.stringify([
      { type: 'horizontal', p1: { index: 1, price: 100 }, p2: { index: 5, price: 100 } },
    ]));
    source.setItem('some-secret-key', 'must-never-be-exported');

    const backup = buildLocalSettingsBackup(source, '2026-12-15T00:00:00Z');
    const text = JSON.stringify(backup);
    expect(text).not.toContain('must-never-be-exported');
    expect(countLocalSettings(backup)).toMatchObject({
      watchOrder: 2, journalNotes: 1, drawingCharts: 1, drawings: 1,
    });

    const parsed = parseLocalSettingsBackup(text);
    expect(parsed).not.toBeNull();
    const target = new FakeStorage();
    target.setItem('tte-drawings:ETHUSDT:4h', JSON.stringify([
      { type: 'trend', p1: { index: 0, price: 10 }, p2: { index: 2, price: 12 } },
    ]));
    target.setItem('unrelated', 'keep-me');
    const counts = applyLocalSettingsBackup(target, parsed!);
    expect(counts.watchOrder).toBe(2);
    expect(target.getItem('tte-watch-order-v1')).toContain('ETHUSDT');
    expect(target.getItem('tte-drawings:BTCUSDT:1h')).toContain('horizontal');
    // Restore replaces drawings: chart absent from backup is removed,
    // unrelated keys outside the whitelist are untouched.
    expect(target.getItem('tte-drawings:ETHUSDT:4h')).toBeNull();
    expect(target.getItem('unrelated')).toBe('keep-me');
  });

  it('rejects foreign or malformed files and drops invalid entries', () => {
    expect(parseLocalSettingsBackup('not json')).toBeNull();
    expect(parseLocalSettingsBackup(JSON.stringify({ kind: 'other', version: 1 }))).toBeNull();
    expect(parseLocalSettingsBackup(JSON.stringify({
      kind: 'tte-local-settings', version: 2, exportedAt: 'x', data: {},
    }))).toBeNull();
    const parsed = parseLocalSettingsBackup(JSON.stringify({
      kind: 'tte-local-settings',
      version: 1,
      exportedAt: '2026-12-15T00:00:00Z',
      data: {
        alerts: [{ bogus: true }],
        watchOrder: ['BTCUSDT', 'bad symbol!', 'BTCUSDT'],
        journalNotes: { ok1: 'ملاحظة', 'bad key!': 'x' },
        drawings: {
          'tte-drawings:BTCUSDT:1h': [{ type: 'nope' }],
          'tte-drawings:../../etc:1h': [{ type: 'trend', p1: { index: 0, price: 1 }, p2: { index: 1, price: 2 } }],
          'evil-key': [],
        },
        customStrategy: { version: 9 },
      },
    }));
    expect(parsed).not.toBeNull();
    expect(parsed!.data.alerts).toEqual([]);
    expect(parsed!.data.watchOrder).toEqual(['BTCUSDT']);
    expect(Object.keys(parsed!.data.journalNotes)).toEqual(['ok1']);
    expect(parsed!.data.drawings).toEqual({});
    expect(parsed!.data.customStrategy).toBeNull();
  });
});

describe('market sessions', () => {
  it('reports London open and Tokyo closed on a weekday morning UTC', () => {
    // Monday 2026-12-14 10:00 UTC: London 10:00 (open), Tokyo 19:00
    // (closed), New York 05:00 (closed), Sydney 21:00 (closed).
    const statuses = marketSessionStatuses(new Date('2026-12-14T10:00:00Z'));
    const byId = Object.fromEntries(statuses.map((s) => [s.id, s]));
    expect(byId.london.open).toBe(true);
    expect(byId.london.localTime).toBe('10:00');
    expect(byId.london.minutesToChange).toBe(390);
    expect(byId.tokyo.open).toBe(false);
    expect(byId['new-york'].open).toBe(false);
    expect(byId['new-york'].minutesToChange).toBe(270);
    expect(byId.sydney.open).toBe(false);
  });

  it('handles weekends and DST-aware New York hours', () => {
    // Saturday 2026-12-12 15:00 UTC: every equity session closed.
    const weekend = marketSessionStatuses(new Date('2026-12-12T15:00:00Z'));
    expect(weekend.every((s) => !s.open)).toBe(true);
    // Monday 2026-07-13 14:00 UTC = 10:00 EDT in New York (open).
    const summer = marketSessionStatuses(new Date('2026-07-13T14:00:00Z'));
    const ny = summer.find((s) => s.id === 'new-york')!;
    expect(ny.localTime).toBe('10:00');
    expect(ny.open).toBe(true);
    // Same UTC time in winter is 09:00 EST, before the 09:30 open.
    const winter = marketSessionStatuses(new Date('2026-12-14T14:00:00Z'));
    const nyWinter = winter.find((s) => s.id === 'new-york')!;
    expect(nyWinter.localTime).toBe('09:00');
    expect(nyWinter.open).toBe(false);
    expect(nyWinter.minutesToChange).toBe(30);
  });

  it('formats waits in Arabic', () => {
    expect(formatSessionWait(45)).toBe('45 دقيقة');
    expect(formatSessionWait(90)).toBe('1 ساعة و30 دقيقة');
    expect(formatSessionWait(1500)).toBe('1 يوم و1 ساعة');
  });
});

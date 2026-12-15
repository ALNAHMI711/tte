import { describe, expect, it } from 'vitest';
import { validateSupabaseConfig } from '../src/lib/config';
import { formatDateTime, formatNumber } from '../src/lib/helpers';
import { hashForSection, sectionFromHash } from '../src/lib/nav';
import { validateRiskLimits } from '../src/lib/trading';

describe('Supabase browser configuration', () => {
  it('accepts an HTTPS project origin and a plausible anon key', () => {
    const config = validateSupabaseConfig(
      'https://abcdefghijklmnopqrst.supabase.co/',
      'public-anon-key-value-123456',
    );
    expect(config.errors).toEqual([]);
    expect(config.url).toBe('https://abcdefghijklmnopqrst.supabase.co');
  });

  it('rejects placeholders, insecure remote URLs, and embedded credentials', () => {
    expect(validateSupabaseConfig(
      'https://your-project-ref.supabase.co',
      'your-supabase-anon-key',
    ).errors.length).toBeGreaterThanOrEqual(2);
    expect(validateSupabaseConfig(
      'http://example.com',
      'public-anon-key-value-123456',
    ).errors.join(' ')).toContain('HTTPS');
    expect(validateSupabaseConfig(
      'https://user:password@example.supabase.co',
      'public-anon-key-value-123456',
    ).errors.join(' ')).toContain('كلمة مرور');
  });

  it('allows HTTP only for local Supabase development', () => {
    expect(validateSupabaseConfig(
      'http://127.0.0.1:54321',
      'public-anon-key-value-123456',
    ).errors).toEqual([]);
  });
});

describe('hash section navigation', () => {
  it('parses known sections and falls back safely', () => {
    expect(sectionFromHash('#/markets')).toBe('markets');
    expect(sectionFromHash('#/security')).toBe('security');
    expect(sectionFromHash('#/unknown')).toBe('home');
    expect(sectionFromHash('')).toBe('home');
    expect(hashForSection('paper')).toBe('#/paper');
    expect(hashForSection('unknown')).toBe('#/home');
  });
});

describe('risk limit validation', () => {
  const valid = {
    max_order_size: 100,
    max_exposure: 500,
    max_daily_loss_pct: 2,
    max_slippage_pct: 0.5,
    max_orders_per_hour: 10,
    circuit_breaker_threshold_pct: 5,
  };

  it('accepts coherent positive limits', () => {
    expect(validateRiskLimits(valid)).toEqual([]);
  });

  it('rejects zero, incoherent, fractional-count, and >100% limits', () => {
    const errors = validateRiskLimits({
      ...valid,
      max_order_size: 0,
      max_exposure: -1,
      max_daily_loss_pct: 101,
      max_orders_per_hour: 1.5,
      circuit_breaker_threshold_pct: 0,
    });
    expect(errors.length).toBeGreaterThanOrEqual(5);
  });
});

describe('display formatting', () => {
  it('does not render invalid dates or numbers as misleading values', () => {
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatNumber(Number.NaN)).toBe('—');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatNumber(1234.5)).toBe('1,234.50');
  });
});

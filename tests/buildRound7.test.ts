import { describe, expect, it } from 'vitest';
import {
  ADMIN_PIN_PBKDF2_MAX_ITERATIONS,
  hashAdminPin,
  verifyAdminPin,
} from '../supabase/functions/_shared/validation';
import {
  convertQuoteToBaseQty,
  floorToStep,
  floorToTick,
  stepDecimals,
} from '../supabase/functions/_shared/orderMath';

describe('admin PIN verification hardening', () => {
  const salt = '00112233445566778899aabbccddeeff';

  it('rejects stored hashes with absurd iteration counts without computing', async () => {
    const hostile = `pbkdf2-sha256$${ADMIN_PIN_PBKDF2_MAX_ITERATIONS + 1}$${'a'.repeat(64)}`;
    await expect(verifyAdminPin('4821', hostile, salt))
      .resolves.toEqual({ ok: false, needsUpgrade: false });
    await expect(verifyAdminPin('4821', 'pbkdf2-sha256$999999999$' + 'a'.repeat(64), salt))
      .resolves.toMatchObject({ ok: false });
  });

  it('rejects malformed stored hash shapes and bad salts instead of throwing', async () => {
    await expect(verifyAdminPin('4821', 'pbkdf2-sha256$1000$xyz', salt))
      .resolves.toMatchObject({ ok: false });
    await expect(verifyAdminPin('4821', 'pbkdf2-sha256$1000$' + 'a'.repeat(64) + '$extra', salt))
      .resolves.toMatchObject({ ok: false });
    await expect(verifyAdminPin('4821', 'a'.repeat(63), salt))
      .resolves.toMatchObject({ ok: false });
    const stored = await hashAdminPin('4821', salt, 1_000);
    await expect(verifyAdminPin('4821', stored, 'not-hex'))
      .resolves.toEqual({ ok: false, needsUpgrade: false });
    await expect(verifyAdminPin('4821', stored, ''))
      .resolves.toMatchObject({ ok: false });
  });

  it('refuses to hash with out-of-range iterations', async () => {
    await expect(hashAdminPin('4821', salt, 0)).rejects.toThrow();
    await expect(hashAdminPin('4821', salt, ADMIN_PIN_PBKDF2_MAX_ITERATIONS + 1))
      .rejects.toThrow();
    await expect(hashAdminPin('4821', salt, 1.5)).rejects.toThrow();
  });
});

describe('Binance order-filter math', () => {
  it('derives step decimals incl. trailing zeros and exponent forms', () => {
    expect(stepDecimals('0.00100000')).toBe(3);
    expect(stepDecimals('0.00001000')).toBe(5);
    expect(stepDecimals('1')).toBe(0);
    expect(stepDecimals('10')).toBe(0);
    expect(stepDecimals('1e-8')).toBe(8);
    expect(stepDecimals('0')).toBeNull();
    expect(stepDecimals('-0.1')).toBeNull();
    expect(stepDecimals('abc')).toBeNull();
    expect(stepDecimals('')).toBeNull();
  });

  it('floors quantities and prices to step/tick', () => {
    expect(floorToStep(0.123456, '0.001')).toBe(0.123);
    expect(floorToStep(123.9, '1')).toBe(123);
    expect(floorToStep(19, '10')).toBe(10);
    expect(floorToTick(65000.37, '0.10')).toBe(65000.3);
    expect(floorToStep(0.0009, '0.001')).toBeNull(); // floors to zero
    expect(floorToStep(-1, '0.001')).toBeNull();
    expect(floorToStep(Number.NaN, '0.001')).toBeNull();
    expect(floorToTick(100, 'bad')).toBeNull();
  });

  const btcFilters = {
    stepSize: '0.00001000',
    minQty: '0.00010000',
    maxQty: '9000.00000000',
    tickSize: '0.01000000',
    minNotional: '5.00000000',
  };

  it('converts a quote value to a step-aligned base quantity', () => {
    const result = convertQuoteToBaseQty({
      quoteValue: 100,
      referencePrice: 65000,
      ...btcFilters,
    });
    expect(result).not.toBeNull();
    expect(result!.baseQty).toBe(0.00153);
    expect(result!.notional).toBeCloseTo(99.45, 2);
    expect(result!.notional).toBeLessThanOrEqual(100);
  });

  it('fails closed below minQty / minNotional and above maxQty', () => {
    expect(convertQuoteToBaseQty({ quoteValue: 1, referencePrice: 65000, ...btcFilters }))
      .toBeNull(); // below min notional and min qty
    expect(convertQuoteToBaseQty({
      quoteValue: 10_000_000,
      referencePrice: 1,
      ...btcFilters,
    })).toBeNull(); // above maxQty
  });

  it('fails closed on invalid filters or inputs', () => {
    const base = { quoteValue: 100, referencePrice: 65000, ...btcFilters };
    expect(convertQuoteToBaseQty({ ...base, stepSize: '' })).toBeNull();
    expect(convertQuoteToBaseQty({ ...base, minQty: 'x' })).toBeNull();
    expect(convertQuoteToBaseQty({ ...base, tickSize: '0' })).toBeNull();
    expect(convertQuoteToBaseQty({ ...base, quoteValue: 0 })).toBeNull();
    expect(convertQuoteToBaseQty({ ...base, referencePrice: Number.NaN })).toBeNull();
  });

  it('works when optional maxQty/minNotional filters are absent', () => {
    const result = convertQuoteToBaseQty({
      quoteValue: 50,
      referencePrice: 100,
      stepSize: '0.01',
      minQty: '0.01',
      tickSize: '0.01',
    });
    expect(result).toEqual({ baseQty: 0.5, notional: 50 });
  });
});

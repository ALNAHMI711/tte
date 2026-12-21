/**
 * Pure Binance order-filter math shared by the place-order Edge Function
 * and the unit tests. No Deno/DOM globals: keep it that way.
 *
 * The operator enters a quote (USDT) value; Binance wants a base-asset
 * quantity aligned to LOT_SIZE.stepSize, and resting prices aligned to
 * PRICE_FILTER.tickSize. Everything here fails closed: invalid inputs
 * return null instead of a guessed number for a real order.
 */

/** Decimal places implied by a step/tick string, incl. exponent forms. */
export function stepDecimals(step: string): number | null {
  const raw = step.trim();
  if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  const [mantissa, exponentRaw] = raw.toLowerCase().split('e');
  const exponent = exponentRaw === undefined ? 0 : Number(exponentRaw);
  const fraction = mantissa.split('.')[1] ?? '';
  // Trailing zeros in the mantissa do not add precision ("0.00100000").
  const significant = fraction.replace(/0+$/, '');
  return Math.max(0, significant.length - exponent);
}

function alignDown(value: number, step: string): number | null {
  const stepValue = Number(step);
  const decimals = stepDecimals(step);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (!Number.isFinite(stepValue) || stepValue <= 0 || decimals === null) return null;
  const aligned = Math.floor(value / stepValue) * stepValue;
  if (!Number.isFinite(aligned) || aligned <= 0) return null;
  // Trim floating-point noise to the step's own precision. Steps >= 1
  // (decimals 0) still align to whole multiples via the floor above.
  return Number(aligned.toFixed(Math.min(decimals, 12)));
}

/** Floor a base-asset quantity to LOT_SIZE.stepSize, or null. */
export function floorToStep(quantity: number, stepSize: string): number | null {
  return alignDown(quantity, stepSize);
}

/** Floor a price to PRICE_FILTER.tickSize, or null. */
export function floorToTick(price: number, tickSize: string): number | null {
  return alignDown(price, tickSize);
}

export interface OrderFilterInput {
  /** Quote-currency value the operator entered (e.g. USDT). */
  quoteValue: number;
  /** Price used for the quote -> base conversion. */
  referencePrice: number;
  stepSize: string;
  minQty: string;
  maxQty?: string;
  tickSize: string;
  minNotional?: string;
}

export interface OrderFilterResult {
  baseQty: number;
  notional: number;
}

/**
 * Convert a quote value to a step-aligned base quantity and check it
 * against LOT_SIZE / NOTIONAL bounds. Returns null (fail closed) when
 * any filter is missing/invalid or the size is out of bounds.
 */
export function convertQuoteToBaseQty(input: OrderFilterInput): OrderFilterResult | null {
  const { quoteValue, referencePrice } = input;
  if (!Number.isFinite(quoteValue) || quoteValue <= 0) return null;
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) return null;
  if (stepDecimals(input.tickSize) === null) return null;

  const minQty = Number(input.minQty);
  if (!Number.isFinite(minQty) || minQty <= 0) return null;
  const maxQty = input.maxQty === undefined ? NaN : Number(input.maxQty);
  const minNotional = input.minNotional === undefined ? NaN : Number(input.minNotional);

  const baseQty = floorToStep(quoteValue / referencePrice, input.stepSize);
  if (baseQty === null || baseQty < minQty) return null;
  if (Number.isFinite(maxQty) && maxQty > 0 && baseQty > maxQty) return null;
  const notional = baseQty * referencePrice;
  if (!Number.isFinite(notional) || notional <= 0) return null;
  if (Number.isFinite(minNotional) && minNotional > 0 && notional < minNotional) return null;
  return { baseQty, notional };
}

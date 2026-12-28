/** Decimal arithmetic mirrors numeric(18,8) in public._order_fx. */
import { minorFactor } from '@/lib/currency/minor-units';

const scale = BigInt(100000000);
function round(n: bigint, d: bigint) {
  return (n + d / BigInt(2)) / d;
}

// Decode the decimal JSON representation, including scientific notation.
function scaled(value: number) {
  const [mantissa, exponent] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const power = Number(exponent ?? 0) + 8 - fraction.length;
  const digits = BigInt(whole + fraction);
  const factor = BigInt(10) ** BigInt(Math.abs(power));
  return power >= 0 ? digits * factor : round(digits, factor);
}

function decimal(n: bigint) {
  return Number(`${n / scale}.${String(n % scale).padStart(8, '0')}`);
}

export function applyMargin(mid: number, bps: number) {
  const units = scaled(mid);
  const rate = round(units * BigInt(10000 + bps), BigInt(10000));
  return { fx_rate_mid: decimal(units), fx_margin_bps: bps, fx_rate: decimal(rate) };
}

/** Input and output in minor units. Compare the uplift before rounding to cents. */
export function convertPrice(
  amount: number,
  base: string,
  target: string,
  rate: number,
  rounding: boolean,
  override?: boolean | null,
): number {
  const from = minorFactor(base);
  const to = BigInt(minorFactor(target));
  const n = BigInt(amount) * scaled(rate) * to;
  const d = BigInt(from) * scale;
  const exact = Number(round(n, d));
  const cents = amount % from;
  if (!rounding || override === false || (cents !== 0 && cents !== 99)) return exact;
  const ending = cents === 99 ? to - BigInt(1) : BigInt(0);
  let candidate = (n / (d * to)) * to + ending;
  if (candidate * d < n) candidate += to;
  return candidate * d * BigInt(20) <= n * BigInt(21) ? Number(candidate) : exact;
}

/** Minimum in buyer minor units, always rounded up. */
export function convertMinimum(amount: number, base: string, target: string, rate: number): number {
  const n = BigInt(amount) * scaled(rate) * BigInt(minorFactor(target));
  const d = BigInt(minorFactor(base)) * scale;
  return Number((n + d - BigInt(1)) / d);
}

/** Convert the actual charge back to base minor units without rounding the inverse rate. */
export function baseAmount(amount: number, base: string, target: string, rate: number): number {
  return Number(round(BigInt(amount) * BigInt(minorFactor(base)) * scale, scaled(rate) * BigInt(minorFactor(target))));
}

import { API_ORIGIN, type Offer } from './generated/openapi-types.ts';

interface ExactDecimal {
  digits: bigint;
  scale: number;
}

function parseDecimal(raw: string): ExactDecimal {
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [mantissa = '0', expText = '0'] = unsigned.split(/[eE]/);
  const [whole = '0', frac = ''] = mantissa.split('.');
  const mag = BigInt(whole + frac);
  const digits = negative ? -mag : mag;
  const scale = frac.length - Number.parseInt(expText, 10);
  return { digits, scale };
}

function formatExactDecimal(dec: ExactDecimal, dp: number): string {
  const negative = dec.digits < 0n;
  const mag = negative ? -dec.digits : dec.digits;
  let units: bigint;
  if (dec.scale <= dp) {
    units = mag * 10n ** BigInt(dp - dec.scale);
  } else {
    const divisor = 10n ** BigInt(dec.scale - dp);
    const remainder = mag % divisor;
    units = mag / divisor + (2n * remainder >= divisor ? 1n : 0n);
  }
  const text = units.toString().padStart(dp + 1, '0');
  const formatted = dp > 0 ? `${text.slice(0, -dp)}.${text.slice(-dp)}` : text;
  return negative && units !== 0n ? `-${formatted}` : formatted;
}

/**
 * Formats a JSON number to fixed decimal places using exact BigInt decimal
 * arithmetic on its string representation (half away from zero, no float math).
 */
export function formatDecimal(value: number, dp: number): string {
  if (!Number.isFinite(value)) return 'unknown';
  if (!Number.isInteger(dp) || dp < 0 || dp > 12) {
    throw new RangeError('Decimal places must be an integer between 0 and 12.');
  }
  return formatExactDecimal(parseDecimal(String(value)), dp);
}

/** Sums finite numbers in exact decimal arithmetic without binary float drift. */
function addExactDecimals(values: readonly number[]): ExactDecimal {
  const parsed = values.map((v) => parseDecimal(String(v)));
  const maxScale = Math.max(0, ...parsed.map((p) => p.scale));
  let total = 0n;
  for (const p of parsed) {
    total += p.digits * 10n ** BigInt(maxScale - p.scale);
  }
  return { digits: total, scale: maxScale };
}

function exactToString(dec: ExactDecimal): string {
  if (dec.scale <= 0) return (dec.digits * 10n ** BigInt(-dec.scale)).toString();
  const negative = dec.digits < 0n;
  const mag = (negative ? -dec.digits : dec.digits).toString().padStart(dec.scale + 1, '0');
  const whole = mag.slice(0, -dec.scale);
  const frac = mag.slice(-dec.scale).replace(/0+$/, '');
  const body = frac ? `${whole}.${frac}` : whole;
  return negative && dec.digits !== 0n ? `-${body}` : body;
}

/** Compares two finite numbers in exact BigInt decimal arithmetic. */
export function compareNumbers(a: number, b: number): -1 | 0 | 1 {
  const left = parseDecimal(String(a));
  const right = parseDecimal(String(b));
  const maxScale = Math.max(left.scale, right.scale);
  const l = left.digits * 10n ** BigInt(maxScale - left.scale);
  const r = right.digits * 10n ** BigInt(maxScale - right.scale);
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Compares a finite number against a decimal string in exact BigInt arithmetic. */
export function compareDecimal(value: number, limitText: string): number {
  const a = parseDecimal(String(value));
  const b = parseDecimal(limitText);
  const maxScale = Math.max(a.scale, b.scale);
  const left = a.digits * 10n ** BigInt(maxScale - a.scale);
  const right = b.digits * 10n ** BigInt(maxScale - b.scale);
  return left < right ? -1 : left > right ? 1 : 0;
}

function signedFormatted(dec: ExactDecimal, dp: number): string {
  const formatted = formatExactDecimal(dec, dp);
  const zero = dp > 0 ? `0.${'0'.repeat(dp)}` : '0';
  if (formatted.startsWith('-') || formatted === zero) return formatted;
  return `+${formatted}`;
}

export interface ExactAmount {
  amount: number;
  formatted: string;
  signed: string;
}

/** Sums finite numbers in exact BigInt decimal arithmetic without float drift. */
export function sumDecimals(values: readonly number[], dp = 2): ExactAmount {
  if (values.length === 0) {
    const zero = dp > 0 ? `0.${'0'.repeat(dp)}` : '0';
    return { amount: 0, formatted: zero, signed: zero };
  }
  const sum = addExactDecimals(values);
  return {
    amount: Number(exactToString(sum)),
    formatted: formatExactDecimal(sum, dp),
    signed: signedFormatted(sum, dp),
  };
}

/** Subtracts two finite numbers (`after - before`) in exact BigInt decimal arithmetic. */
export function diffDecimals(after: number, before: number, dp = 2): ExactAmount {
  const left = parseDecimal(String(after));
  const right = parseDecimal(String(before));
  const maxScale = Math.max(left.scale, right.scale);
  const digits =
    left.digits * 10n ** BigInt(maxScale - left.scale) -
    right.digits * 10n ** BigInt(maxScale - right.scale);
  const dec: ExactDecimal = { digits, scale: maxScale };
  return {
    amount: Number(exactToString(dec)),
    formatted: formatExactDecimal(dec, dp),
    signed: signedFormatted(dec, dp),
  };
}

export interface MonthlyPrice {
  amount: number | null;
  formatted: string;
  currency: string;
}

/**
 * Reads the all-in monthly total without float arithmetic.
 * Prefers `shown.total` (which already includes boot disk and paid IPv4 on the API);
 * falls back to exact decimal sum of EUR components when `shown` is absent.
 */
export function offerMonthlyTotal(offer: Offer): MonthlyPrice {
  if (offer.shown && Number.isFinite(offer.shown.total)) {
    return {
      amount: offer.shown.total,
      formatted: formatDecimal(offer.shown.total, 2),
      currency: offer.shown.currency,
    };
  }
  if (Number.isFinite(offer.priceMonthEur)) {
    const parts: number[] = [offer.priceMonthEur];
    if (offer.diskMonthEur !== null) {
      if (!Number.isFinite(offer.diskMonthEur)) return { amount: null, formatted: 'unknown', currency: 'EUR' };
      parts.push(offer.diskMonthEur);
    }
    if (offer.ipv4MonthEur !== null) {
      if (!Number.isFinite(offer.ipv4MonthEur)) return { amount: null, formatted: 'unknown', currency: 'EUR' };
      parts.push(offer.ipv4MonthEur);
    }
    const sum = addExactDecimals(parts);
    return {
      amount: Number(exactToString(sum)),
      formatted: formatExactDecimal(sum, 2),
      currency: 'EUR',
    };
  }
  return { amount: null, formatted: 'unknown', currency: 'EUR' };
}

const HOURS_A_MONTH = '730';

/**
 * The monthly total of a server billed by the hour: the hourly price for 730 hours in place of the listed
 * monthly price, with the same disk and IPv4 charges. Unknown when the offer has no hourly price.
 */
export function hourlyMonthlyTotal(offer: Offer): MonthlyPrice {
  const { shown } = offer;
  if (!shown || shown.hour === null || ![shown.hour, shown.month, shown.total].every(Number.isFinite)) {
    return { amount: null, formatted: 'unknown', currency: shown?.currency ?? 'EUR' };
  }
  const hour = parseDecimal(String(shown.hour));
  const compute = Number(exactToString({ digits: hour.digits * BigInt(HOURS_A_MONTH), scale: hour.scale }));
  const sum = addExactDecimals([compute, shown.total, -shown.month]);
  return { amount: Number(exactToString(sum)), formatted: formatExactDecimal(sum, 2), currency: shown.currency };
}

export type Ipv4Kind = 'included' | 'charged' | 'unavailable' | 'unknown';

/** IPv4 status for an offer; falls back to `ipv4MonthEur` on older servers without `ipv4Terms`, never guessing. */
export function offerIpv4Kind(offer: Offer): Ipv4Kind {
  if (offer.ipv4Terms !== undefined) return offer.ipv4Terms;
  return offer.ipv4MonthEur !== null ? 'charged' : 'unknown';
}

function positiveScore(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Measured Geekbench 6 single/multi scores; null when unmeasured or absent (never 0). */
export function offerBenchmark(offer: Offer): { single: number | null; multi: number | null } {
  return {
    single: positiveScore(offer.benchmark?.single),
    multi: positiveScore(offer.benchmark?.multi),
  };
}

/** Matches src/lib/offerPath.ts so generated links resolve to real site pages. */
export function typeSlug(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '-');
}

/** The page with two plans side by side, as src/lib/planVersus.ts writes it: the same address whichever comes first. */
export function versusUrl(a: Pick<Offer, 'provider' | 'typeName'>, b: Pick<Offer, 'provider' | 'typeName'>, origin: string = API_ORIGIN): string {
  const part = (o: typeof a) => `${encodeURIComponent(o.provider.toLowerCase())}/${encodeURIComponent(typeSlug(o.typeName))}`;
  return `${origin}/compare/plans/${[part(a), part(b)].sort().join('/')}`;
}

export function offerUrl(
  offer: Pick<Offer, 'provider' | 'typeName' | 'regionCode'>,
  origin: string = API_ORIGIN,
): string {
  const provider = encodeURIComponent(offer.provider.toLowerCase());
  const plan = encodeURIComponent(typeSlug(offer.typeName));
  const region = encodeURIComponent(offer.regionCode.toLowerCase());
  return `${origin}/offers/${provider}/${plan}/${region}`;
}

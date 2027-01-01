import { API_ORIGIN, type Availability, type Offer } from './generated/openapi-types.ts';
import {
  formatDecimal,
  offerBenchmark,
  offerIpv4Kind,
  offerMonthlyTotal,
  offerUrl,
  versusUrl,
  type Ipv4Kind,
} from './format-money.ts';
import type { ComposeNeeds, ServerNeed, ServiceNeed } from './compose.ts';

export const MAX_WIDTH = 80;

export interface RenderOptions {
  color: boolean;
  origin?: string;
}

export interface FindMeta {
  ipv4Only?: boolean;
  leftOutUnknownIpv4?: number;
  checkedCount?: number;
  serverTotal?: number;
}

export interface ComparedPlan {
  query: string;
  offer: Offer;
  regionCount: number;
}

export interface FindJsonRow {
  provider: string;
  providerName: string;
  plan: string;
  vcpu: number;
  cpuKind: Offer['cpuKind'];
  arch: Offer['arch'];
  memoryGib: number;
  diskGb: number | null;
  region: string;
  city: string | null;
  country: string | null;
  monthlyTotal: number | null;
  monthlyTotalFormatted: string;
  currency: string;
  vatIncluded: false;
  ipv4: Ipv4Kind;
  ipv4MonthEur: number | null;
  geekbench6Single: number | null;
  geekbench6Multi: number | null;
  stock: Availability;
  checkedOn: string | null;
  url: string;
}

export interface FindJsonOutput {
  command: 'find';
  source: string;
  currency: string;
  vatIncluded: false;
  ipv4Only: boolean;
  leftOutUnknownIpv4: number;
  total: number;
  returned: number;
  offers: FindJsonRow[];
}

export interface CompareJsonRow extends FindJsonRow {
  query: string;
  regions: number;
}

export interface CompareJsonOutput {
  command: 'compare';
  source: string;
  currency: string;
  vatIncluded: false;
  /** The page with both plans side by side; null unless exactly two different plans are compared. */
  shareUrl: string | null;
  plans: CompareJsonRow[];
}

export interface Estimate {
  file: string;
  compose: ComposeNeeds;
  assumed: { cpu: number | null; memoryGib: number | null };
  need: ServerNeed;
}

export interface EstimateJsonOutput extends Omit<FindJsonOutput, 'command'> {
  command: 'estimate';
  file: string;
  services: ServiceNeed[];
  notStarted: string[];
  notes: string[];
  assumed: Estimate['assumed'];
  need: ServerNeed;
}

export function shouldUseColor(
  isTTY: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return isTTY && !env.NO_COLOR;
}

function ansi(code: string, text: string, color: boolean): string {
  return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function stockText(stock: Availability, width: number, color: boolean): string {
  const padded = stock.padEnd(width);
  if (!color) return padded;
  if (stock === 'available') return ansi('32', padded, true);
  if (stock === 'unavailable') return ansi('31', padded, true);
  return ansi('2', padded, true);
}

function clip(text: string, width: number): string {
  if (text.length <= width) return text;
  if (width <= 3) return text.slice(0, width);
  return `${text.slice(0, width - 3)}...`;
}

function textOrUnknown(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : 'unknown';
}

function placeText(offer: Offer): string {
  const parts = [offer.city, offer.country]
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts.join(', ') : 'unknown';
}

function diskText(diskGb: number | null): string {
  return diskGb === null ? 'unknown' : `${diskGb} GB`;
}

function priceCell(offer: Offer): string {
  const p = offerMonthlyTotal(offer);
  return p.amount === null ? 'unknown' : `${p.formatted} ${p.currency}`;
}

function ipv4Text(offer: Offer): string {
  const kind = offerIpv4Kind(offer);
  if (kind === 'included') return 'included';
  if (kind === 'charged') {
    return offer.ipv4MonthEur !== null ? `${formatDecimal(offer.ipv4MonthEur, 2)} EUR, in the total` : 'charged (fee unknown)';
  }
  return kind;
}

function scoreText(score: number | null): string {
  return score === null ? '-' : String(score);
}

function benchmarkText(offer: Offer): string {
  const b = offerBenchmark(offer);
  return `${scoreText(b.single)} single, ${scoreText(b.multi)} multi`;
}

export function buildFindJson(
  offers: readonly Offer[],
  total: number,
  origin: string = API_ORIGIN,
  meta: FindMeta = {},
): FindJsonOutput {
  const rows: FindJsonRow[] = offers.map((offer) => {
    const p = offerMonthlyTotal(offer);
    const b = offerBenchmark(offer);
    return {
      provider: offer.provider,
      providerName: offer.providerName,
      plan: offer.typeName,
      vcpu: offer.vcpu,
      cpuKind: offer.cpuKind,
      arch: offer.arch,
      memoryGib: offer.memoryGib,
      diskGb: offer.diskGb,
      region: offer.regionCode,
      city: offer.city.trim() || null,
      country: offer.country.trim() || null,
      monthlyTotal: p.amount,
      monthlyTotalFormatted: p.formatted,
      currency: p.currency,
      vatIncluded: false,
      ipv4: offerIpv4Kind(offer),
      ipv4MonthEur: offer.ipv4MonthEur,
      geekbench6Single: b.single,
      geekbench6Multi: b.multi,
      stock: offer.availability,
      checkedOn: offer.asOf,
      url: offerUrl(offer, origin),
    };
  });
  return {
    command: 'find',
    source: `${origin}/api/offers`,
    currency: rows[0]?.currency ?? 'EUR',
    vatIncluded: false,
    ipv4Only: meta.ipv4Only ?? false,
    leftOutUnknownIpv4: meta.leftOutUnknownIpv4 ?? 0,
    total,
    returned: rows.length,
    offers: rows,
  };
}

export function buildCompareJson(
  entries: readonly ComparedPlan[],
  origin: string = API_ORIGIN,
): CompareJsonOutput {
  const plans: CompareJsonRow[] = entries.map(({ query, offer, regionCount }) => {
    const p = offerMonthlyTotal(offer);
    const b = offerBenchmark(offer);
    return {
      query,
      provider: offer.provider,
      providerName: offer.providerName,
      plan: offer.typeName,
      vcpu: offer.vcpu,
      cpuKind: offer.cpuKind,
      arch: offer.arch,
      memoryGib: offer.memoryGib,
      diskGb: offer.diskGb,
      region: offer.regionCode,
      city: offer.city.trim() || null,
      country: offer.country.trim() || null,
      regions: regionCount,
      monthlyTotal: p.amount,
      monthlyTotalFormatted: p.formatted,
      currency: p.currency,
      vatIncluded: false,
      ipv4: offerIpv4Kind(offer),
      ipv4MonthEur: offer.ipv4MonthEur,
      geekbench6Single: b.single,
      geekbench6Multi: b.multi,
      stock: offer.availability,
      checkedOn: offer.asOf,
      url: offerUrl(offer, origin),
    };
  });
  return {
    command: 'compare',
    source: `${origin}/api/offers`,
    currency: plans[0]?.currency ?? 'EUR',
    vatIncluded: false,
    shareUrl: shareUrl(entries, origin),
    plans,
  };
}

function shareUrl(entries: readonly ComparedPlan[], origin: string): string | null {
  const [a, b] = entries;
  if (!a || !b || entries.length !== 2 || offerUrl(a.offer, origin) === offerUrl(b.offer, origin)) return null;
  return versusUrl(a.offer, b.offer, origin);
}

export function buildEstimateJson(
  estimate: Estimate,
  offers: readonly Offer[],
  total: number,
  origin: string = API_ORIGIN,
  meta: FindMeta = {},
): EstimateJsonOutput {
  const { compose, file, assumed, need } = estimate;
  return {
    ...buildFindJson(offers, total, origin, meta),
    command: 'estimate',
    file,
    services: compose.services,
    notStarted: compose.skipped,
    notes: compose.notes,
    assumed,
    need,
  };
}

const RULE = '-'.repeat(78);

export function renderFindTable(
  offers: readonly Offer[],
  total: number,
  options: RenderOptions,
  meta: FindMeta = {},
): string {
  const { color, origin = API_ORIGIN } = options;
  const currency = offers[0] ? offerMonthlyTotal(offers[0]).currency : 'EUR';
  const truncated =
    meta.checkedCount !== undefined &&
    meta.serverTotal !== undefined &&
    meta.serverTotal > meta.checkedCount;
  const lines: string[] = truncated
    ? [
        `Found ${total} matching offers in cheapest ${meta.checkedCount} (showing ${offers.length}).`,
        `Monthly total in ${currency}, excl. VAT.`,
      ]
    : [`Found ${total} matching offers (showing ${offers.length}). Monthly total in ${currency}, excl. VAT.`];
  if (meta.leftOutUnknownIpv4 && meta.leftOutUnknownIpv4 > 0) {
    lines.push(`Left out, IPv4 unknown: ${meta.leftOutUnknownIpv4}.`);
  }
  lines.push(
    '',
    ansi(
      '1',
      `${'Plan'.padEnd(24)}  ${'Region'.padEnd(12)}  ${'Total'.padStart(11)}  ${'Stock'.padEnd(11)}  Checked`,
      color,
    ),
    ansi('2', RULE, color),
  );

  for (let i = 0; i < offers.length; i++) {
    const offer = offers[i];
    if (!offer) continue;
    const planLabel = clip(`${offer.providerName} ${offer.typeName}`, 24).padEnd(24);
    const regionLabel = clip(textOrUnknown(offer.regionCode), 12).padEnd(12);
    const totalLabel = clip(priceCell(offer), 11).padStart(11);
    const stockLabel = stockText(offer.availability, 11, color);
    const checkedLabel = clip(textOrUnknown(offer.asOf), 10);
    lines.push(`${ansi('1', planLabel, color)}  ${regionLabel}  ${totalLabel}  ${stockLabel}  ${checkedLabel}`);

    const specs = `${offer.vcpu} vCPU (${offer.cpuKind}, ${offer.arch}), ${offer.memoryGib} GiB RAM`;
    const specLine = `  ${specs}, ${diskText(offer.diskGb)} disk | ${placeText(offer)}`;
    lines.push(clip(specLine, MAX_WIDTH));
    lines.push(clip(`  IPv4: ${ipv4Text(offer)} | Geekbench 6: ${benchmarkText(offer)}`, MAX_WIDTH));
    lines.push(ansi('2', offerUrl(offer, origin), color));
    if (i < offers.length - 1) lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

const amount = (n: number, unit: string) => `${Number(n.toFixed(2))} ${unit}`;
const memoryText = (mib: number) => (mib >= 1024 ? amount(mib / 1024, 'GiB') : amount(mib, 'MiB'));

/** What the compose file declares, what was assumed and what the total leaves out. The plans follow it. */
export function renderEstimate(estimate: Estimate, options: RenderOptions): string {
  const { compose, assumed, need } = estimate, { color } = options;
  const cell = (value: string | null, from: string | null, guess: string | null) =>
    value !== null ? `${value} (${from})` : guess !== null ? `${guess} (assumed)` : 'not declared';
  const lines = [
    'What the file declares, per copy of each service:',
    '',
    ansi('1', `${'Service'.padEnd(26)}  ${'Copies'.padStart(6)}  ${'CPU'.padEnd(20)}  Memory`, color),
    ansi('2', RULE, color),
    ...compose.services.map((s) => {
      const cpu = cell(s.cpu === null ? null : amount(s.cpu, 'vCPU'), s.cpuFrom, assumed.cpu === null ? null : amount(assumed.cpu, 'vCPU'));
      const memory = cell(s.memoryMib === null ? null : memoryText(s.memoryMib), s.memoryFrom,
        assumed.memoryGib === null ? null : memoryText(assumed.memoryGib * 1024));
      return `${clip(s.name, 26).padEnd(26)}  ${String(s.replicas).padStart(6)}  ${clip(cpu, 22).padEnd(20)}  ${memory}`;
    }),
    '',
    ansi('1', `One server needs at least: ${need.cpu === null ? 'CPU not declared' : amount(need.cpu, 'vCPU')}, ${
      need.memoryGib === null ? 'memory not declared' : amount(need.memoryGib, 'GiB RAM')}`, color),
  ];
  if (need.unknownMemory.length) lines.push(`Memory not counted, not declared: ${need.unknownMemory.join(', ')}`);
  if (need.unknownCpu.length) lines.push(`CPU not counted, not declared: ${need.unknownCpu.join(', ')}`);
  if (compose.skipped.length) lines.push(`Behind a profile, not counted: ${compose.skipped.join(', ')}`);
  lines.push('Not counted: the operating system, Docker itself and disk space.', ...compose.notes);
  return `${lines.join('\n')}\n`;
}

export function renderCompareTable(
  entries: readonly ComparedPlan[],
  options: RenderOptions,
): string {
  const { color, origin = API_ORIGIN } = options;
  const currency = entries[0] ? offerMonthlyTotal(entries[0].offer).currency : 'EUR';
  const header = `Comparing ${entries.length} plans. Monthly total in ${currency}, excl. VAT.`;

  if (entries.length > 3) {
    const offers = entries.map((e) => e.offer);
    const body = renderFindTable(offers, offers.length, options)
      .split('\n')
      .slice(1)
      .join('\n');
    return `${header}\n${body}`;
  }

  const labelWidth = 18;
  const gap = 2;
  const colWidth = Math.floor((MAX_WIDTH - labelWidth - gap * entries.length) / entries.length);

  const row = (label: string, values: string[], bold = false): string => {
    const head = label.padEnd(labelWidth);
    const cells = values.map((v, idx) => {
      const clipped = clip(v, colWidth);
      const text = idx === values.length - 1 ? clipped : clipped.padEnd(colWidth);
      return bold ? ansi('1', text, color) : text;
    });
    return `${bold ? ansi('1', head, color) : head}  ${cells.join('  ')}`;
  };

  const titles = entries.map((e) => `${e.offer.providerName} ${e.offer.typeName}`);
  const lines: string[] = [
    header,
    '',
    row('Field', titles, true),
    ansi('2', RULE, color),
    row('Monthly total', entries.map((e) => priceCell(e.offer))),
    row('VAT', entries.map(() => 'excl. VAT')),
    row('IPv4', entries.map((e) => ipv4Text(e.offer))),
    row('vCPU', entries.map((e) => `${e.offer.vcpu} (${e.offer.cpuKind})`)),
    row('RAM', entries.map((e) => `${e.offer.memoryGib} GiB`)),
    row('Disk', entries.map((e) => diskText(e.offer.diskGb))),
    row('Architecture', entries.map((e) => e.offer.arch)),
    row('Geekbench 6 single', entries.map((e) => scoreText(offerBenchmark(e.offer).single))),
    row('Geekbench 6 multi', entries.map((e) => scoreText(offerBenchmark(e.offer).multi))),
    row('Region', entries.map((e) => `${textOrUnknown(e.offer.regionCode)} (${placeText(e.offer)})`)),
    row('Regions', entries.map((e) => String(e.regionCount))),
    row('Stock', entries.map((e) => e.offer.availability)),
    row('Checked', entries.map((e) => textOrUnknown(e.offer.asOf))),
    '',
    ansi('1', 'Links:', color),
  ];

  for (const entry of entries) {
    lines.push(`${entry.offer.providerName} ${entry.offer.typeName}:`);
    lines.push(ansi('2', offerUrl(entry.offer, origin), color));
  }
  const share = shareUrl(entries, origin);
  if (share) lines.push('Side by side, to share:', ansi('2', share, color));
  return `${lines.join('\n')}\n`;
}

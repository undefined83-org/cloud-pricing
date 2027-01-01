import { API_ORIGIN, type Offer } from './generated/openapi-types.ts';
import { offerIpv4Kind, offerMonthlyTotal, offerUrl } from './format-money.ts';
import { escapeMarkdown, placeOf, safeMarkdownUrl } from './render-diff.ts';

export interface TableOptions {
  links: boolean;
  origin?: string;
}

const IPV4 = { included: 'yes', charged: 'yes', unavailable: 'no', unknown: 'unknown' } as const;

/** The offers as a Markdown table for a README or a guide, with the day the prices were checked. */
export function renderMarkdownTable(offers: readonly Offer[], { links, origin = API_ORIGIN }: TableOptions): string {
  const currency = offers[0] ? offerMonthlyTotal(offers[0]).currency : 'EUR';
  const rows = offers.map((offer) => {
    const name = `${escapeMarkdown(offer.providerName)} ${escapeMarkdown(offer.typeName)}`;
    const price = offerMonthlyTotal(offer);
    return [
      links ? `[${name}](${safeMarkdownUrl(offerUrl(offer, origin))})` : name,
      String(offer.vcpu),
      `${offer.memoryGib} GB`,
      offer.diskGb === null ? 'unknown' : `${offer.diskGb} GB`,
      escapeMarkdown(placeOf(offer)),
      IPV4[offerIpv4Kind(offer)],
      price.formatted,
    ];
  });
  // The oldest check among the rows: no price shown is older than the day named.
  const checked = offers.flatMap((o) => (o.asOf ? [o.asOf.slice(0, 10)] : [])).sort()[0];
  const source = links ? `[Cloud Pricing](${origin})` : 'Cloud Pricing';
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [
    line(['Plan', 'vCPU', 'Memory', 'Disk', 'Location', 'IPv4', `${currency} a month`]),
    '|---|--:|--:|--:|---|---|--:|',
    ...rows.map(line),
    '',
    `Monthly totals without VAT, IPv4 address included where there is one${checked ? `, checked ${checked}` : ''}. Source: ${source}.`,
    '',
  ].join('\n');
}

export const TABLE_START = '<!-- cloud-pricing:start -->';
export const TABLE_END = '<!-- cloud-pricing:end -->';

/** `text` with `table` between the two markers; null unless the file has exactly one pair, in order. */
export function putTable(text: string, table: string): string | null {
  const start = text.indexOf(TABLE_START);
  const end = text.indexOf(TABLE_END);
  const once = text.lastIndexOf(TABLE_START) === start && text.lastIndexOf(TABLE_END) === end;
  if (start < 0 || end < start || !once) return null;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const body = `\n\n${table.trim()}\n\n`.replaceAll('\n', eol);
  return `${text.slice(0, start + TABLE_START.length)}${body}${text.slice(end)}`;
}

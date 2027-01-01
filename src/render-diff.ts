import { API_ORIGIN } from './generated/openapi-types.ts';
import { offerUrl, typeSlug, versusUrl } from './format-money.ts';
import type { RenderOptions } from './render.ts';
import type { CheaperAlternative, DiffReport, DiffServerRow, ServerSide } from './diff.ts';
import type { ServerAction, SupportedProvider, UncoveredGroup } from './terraform.ts';

const MAX_WIDTH = 80;
const RULE = '-'.repeat(78);
const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

const MD_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '@': '&#64;',
  '#': '&#35;',
  '|': '&#124;',
  '`': '&#96;',
  '[': '&#91;',
  ']': '&#93;',
  '(': '&#40;',
  ')': '&#41;',
  '!': '&#33;',
  '\\': '&#92;',
  '*': '&#42;',
  '_': '&#95;',
  '~': '&#126;',
};

export function sanitizeTerminal(text: string): string {
  const stripped = text.replace(ANSI_RE, '');
  let out = '';
  let inSpace = false;
  for (let i = 0; i < stripped.length; i++) {
    const code = stripped.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      if (!inSpace) {
        out += ' ';
        inSpace = true;
      }
    } else {
      out += stripped[i];
      inSpace = false;
    }
  }
  return out.trim();
}

export function escapeMarkdown(text: string): string {
  return sanitizeTerminal(text)
    .replace(/[&<>"@#|`[\]()!\\*_~]/g, (ch) => MD_ENTITIES[ch] ?? ch)
    .replace(/:\/\//g, '&#58;//');
}

export function safeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/** The city, or the provider's own region code where no city is published. */
export function placeOf(offer: { city: string; regionCode: string }): string {
  return offer.city && !/^not published/i.test(offer.city) ? offer.city : offer.regionCode;
}

function ansi(code: string, text: string, color: boolean): string {
  return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function clip(text: string, width: number): string {
  if (text.length <= width) return text;
  if (width <= 3) return text.slice(0, width);
  return `${text.slice(0, width - 3)}...`;
}

function compareLink(
  serverOffer: { provider: string; typeName: string; regionCode: string },
  alt: CheaperAlternative,
  origin: string,
): string | null {
  const samePlan =
    serverOffer.provider.toLowerCase() === alt.offer.provider.toLowerCase() &&
    typeSlug(serverOffer.typeName) === typeSlug(alt.offer.typeName);
  return samePlan ? null : versusUrl(serverOffer, alt.offer, origin);
}

export interface DiffSideJson {
  status: 'priced' | 'unpriced';
  size: string | null;
  region: string | null;
  providerName: string | null;
  plan: string | null;
  vcpu: number | null;
  memoryGib: number | null;
  arch: string | null;
  cpuKind: string | null;
  monthlyEur: number | null;
  monthlyFormatted: string | null;
  reason: string | null;
  url: string | null;
}

export interface DiffAlternativeJson {
  provider: string;
  providerName: string;
  plan: string;
  region: string;
  vcpu: number;
  memoryGib: number;
  arch: string;
  cpuKind: string;
  monthlyEur: number;
  monthlyFormatted: string;
  savingsEur: number;
  savingsFormatted: string;
  geekbench6Single: number | null;
  geekbench6Multi: number | null;
  url: string;
  compareUrl: string | null;
}

export interface DiffServerJson {
  address: string;
  type: string;
  provider: SupportedProvider;
  action: ServerAction;
  before: DiffSideJson | null;
  after: DiffSideJson | null;
  deltaEur: number | null;
  deltaFormatted: string | null;
  alternatives: DiffAlternativeJson[];
}

export interface DiffJsonOutput {
  command: 'diff';
  source: string;
  comparisonUrl: string;
  currency: 'EUR';
  vatIncluded: false;
  incomplete: boolean;
  pricedCount: number;
  unpricedCount: number;
  beforeTotalEur: number | null;
  beforeTotalFormatted: string | null;
  afterTotalEur: number | null;
  afterTotalFormatted: string | null;
  deltaEur: number | null;
  deltaFormatted: string | null;
  servers: DiffServerJson[];
  uncovered: UncoveredGroup[];
}

function buildSideJson(side: ServerSide | null, origin: string): DiffSideJson | null {
  if (side === null) return null;
  if (side.status === 'unpriced') {
    return {
      status: 'unpriced',
      size: side.size,
      region: side.region,
      providerName: null,
      plan: null,
      vcpu: null,
      memoryGib: null,
      arch: null,
      cpuKind: null,
      monthlyEur: null,
      monthlyFormatted: null,
      reason: side.reason,
      url: null,
    };
  }
  return {
    status: 'priced',
    size: side.size,
    region: side.region,
    providerName: side.offer.providerName,
    plan: side.offer.typeName,
    vcpu: side.offer.vcpu,
    memoryGib: side.offer.memoryGib,
    arch: side.offer.arch,
    cpuKind: side.offer.cpuKind,
    monthlyEur: side.monthlyEur,
    monthlyFormatted: side.monthlyFormatted,
    reason: null,
    url: offerUrl(side.offer, origin),
  };
}

export function buildDiffJson(
  report: DiffReport,
  origin: string = API_ORIGIN,
): DiffJsonOutput {
  const servers: DiffServerJson[] = report.servers.map((row) => ({
    address: row.address,
    type: row.type,
    provider: row.provider,
    action: row.action,
    before: buildSideJson(row.before, origin),
    after: buildSideJson(row.after, origin),
    deltaEur: row.delta ? row.delta.amount : null,
    deltaFormatted: row.delta ? row.delta.signed : null,
    alternatives: row.alternatives.map((alt) => ({
      provider: alt.offer.provider,
      providerName: alt.offer.providerName,
      plan: alt.offer.typeName,
      region: alt.offer.regionCode,
      vcpu: alt.offer.vcpu,
      memoryGib: alt.offer.memoryGib,
      arch: alt.offer.arch,
      cpuKind: alt.offer.cpuKind,
      monthlyEur: alt.monthlyEur,
      monthlyFormatted: alt.monthlyFormatted,
      savingsEur: alt.savingsEur,
      savingsFormatted: alt.savingsFormatted,
      geekbench6Single: alt.geekbench6Single,
      geekbench6Multi: alt.geekbench6Multi,
      url: offerUrl(alt.offer, origin),
      compareUrl:
        row.after?.status === 'priced' ? compareLink(row.after.offer, alt, origin) : null,
    })),
  }));

  return {
    command: 'diff',
    source: `${origin}/api/offers`,
    comparisonUrl: `${origin}/`,
    currency: 'EUR',
    vatIncluded: false,
    incomplete: report.incomplete,
    pricedCount: report.pricedCount,
    unpricedCount: report.unpricedCount,
    beforeTotalEur: report.beforeTotal ? report.beforeTotal.amount : null,
    beforeTotalFormatted: report.beforeTotal ? report.beforeTotal.formatted : null,
    afterTotalEur: report.afterTotal ? report.afterTotal.amount : null,
    afterTotalFormatted: report.afterTotal ? report.afterTotal.formatted : null,
    deltaEur: report.deltaTotal ? report.deltaTotal.amount : null,
    deltaFormatted: report.deltaTotal ? report.deltaTotal.signed : null,
    servers,
    uncovered: report.uncovered,
  };
}

function mdPlanLabel(side: ServerSide | null, origin: string): string {
  if (side === null) return '-';
  if (side.status === 'priced') {
    const label = `${escapeMarkdown(side.offer.providerName)} ${escapeMarkdown(side.offer.typeName)}`;
    const url = safeMarkdownUrl(offerUrl(side.offer, origin));
    return `[${label}](${url}) (${escapeMarkdown(side.offer.regionCode)}${side.hourly ? ', billed hourly' : ''})`;
  }
  const size = escapeMarkdown(side.size ?? 'unknown');
  const region = escapeMarkdown(side.region ?? 'unknown');
  return `${size} (${region})`;
}

function mdPriceCell(side: ServerSide | null): string {
  if (side === null) return '-';
  if (side.status === 'priced') return `${side.monthlyFormatted} EUR`;
  return `not priced (${escapeMarkdown(side.reason)})`;
}

function mdRowPlan(row: DiffServerRow, origin: string): string {
  if (row.action === 'create') return mdPlanLabel(row.after, origin);
  if (row.action === 'delete') return mdPlanLabel(row.before, origin);
  if (
    row.before &&
    row.after &&
    row.before.size === row.after.size &&
    row.before.region === row.after.region &&
    row.before.status === row.after.status
  ) {
    return mdPlanLabel(row.after, origin);
  }
  return `${mdPlanLabel(row.before, origin)} -&gt; ${mdPlanLabel(row.after, origin)}`;
}

function mdBenchSuffix(alt: CheaperAlternative): string {
  if (alt.geekbench6Single === null && alt.geekbench6Multi === null) return '';
  const single = alt.geekbench6Single === null ? '-' : String(alt.geekbench6Single);
  const multi = alt.geekbench6Multi === null ? '-' : String(alt.geekbench6Multi);
  return `, Geekbench 6: ${single} single / ${multi} multi`;
}

export function renderDiffMarkdown(
  report: DiffReport,
  origin: string = API_ORIGIN,
): string {
  const lines: string[] = ['### Monthly server cost diff', ''];

  if (report.servers.length === 0) {
    lines.push('No server in this plan changes its cost, as far as cloud-pricing can tell.');
  } else {
    if (report.deltaTotal !== null && report.beforeTotal !== null && report.afterTotal !== null) {
      const note = report.incomplete
        ? `incomplete, not priced: ${report.unpricedCount}; priced: `
        : '';
      lines.push(
        `Monthly change: **${report.deltaTotal.signed} EUR** ` +
          `(${note}${report.beforeTotal.formatted} to ${report.afterTotal.formatted} EUR, excl. VAT).`,
      );
    } else {
      lines.push(
        `Monthly change: **unknown** (incomplete, not priced: ${report.unpricedCount}; ` +
          'prices in EUR, excl. VAT).',
      );
    }

    lines.push(
      '',
      '| Resource | Action | Plan | Before | After | Delta |',
      '| --- | --- | --- | ---: | ---: | ---: |',
    );
    for (const row of report.servers) {
      const deltaCell = row.delta ? `${row.delta.signed} EUR` : 'unknown';
      lines.push(
        `| ${escapeMarkdown(row.address)} | ${row.action} | ${mdRowPlan(row, origin)} | ` +
          `${mdPriceCell(row.before)} | ${mdPriceCell(row.after)} | ${deltaCell} |`,
      );
    }
  }

  const withAlts = report.servers.filter(
    (row) => row.alternatives.length > 0 && row.after?.status === 'priced',
  );
  if (withAlts.length > 0) {
    lines.push(
      '',
      '#### Cheaper in-stock alternatives',
      '',
      'Same continent, CPU architecture and dedicated/shared kind, confirmed in stock, ' +
        'with at least the same vCPU and RAM (EUR/mo, excl. VAT):',
      '',
    );
    for (const row of withAlts) {
      if (row.after?.status !== 'priced') continue;
      const t = row.after;
      lines.push(
        `- **${escapeMarkdown(row.address)}** ` +
          `(${escapeMarkdown(t.offer.providerName)} ${escapeMarkdown(t.offer.typeName)}, ` +
          `${t.offer.vcpu} vCPU, ${t.offer.memoryGib} GiB, ${t.monthlyFormatted} EUR):`,
      );
      for (const alt of row.alternatives) {
        const name = `${escapeMarkdown(alt.offer.providerName)} ${escapeMarkdown(alt.offer.typeName)}`;
        const url = safeMarkdownUrl(offerUrl(alt.offer, origin));
        const cmp = compareLink(t.offer, alt, origin);
        const cmpPart = cmp ? ` · [compare](${safeMarkdownUrl(cmp)})` : '';
        lines.push(
          `  - [${name}](${url}) (${escapeMarkdown(placeOf(alt.offer))}): ` +
            `${alt.offer.vcpu} vCPU, ${alt.offer.memoryGib} GiB — ` +
            `**${alt.monthlyFormatted} EUR** (-${alt.savingsFormatted} EUR)` +
            `${mdBenchSuffix(alt)}${cmpPart}`,
        );
      }
    }
  }

  if (report.uncovered.length > 0) {
    const totalUncovered = report.uncovered.reduce((sum, g) => sum + g.count, 0);
    lines.push(
      '',
      `#### Not covered (${totalUncovered})`,
      '',
      'Other changed resources are not priced (volumes, load balancers, object storage ' +
        'and traffic depend on usage or are unsupported):',
      '',
    );
    for (const group of report.uncovered) {
      lines.push(`- ${escapeMarkdown(group.type)} (${group.count})`);
    }
  }

  const homeUrl = safeMarkdownUrl(`${origin}/`);
  lines.push('', `Live comparison: [cloud-pricing.undefined83.com](${homeUrl})`);
  return `${lines.join('\n')}\n`;
}

function textSide(side: ServerSide | null): string {
  if (side === null) return '-';
  if (side.status === 'priced') {
    const name = `${sanitizeTerminal(side.offer.providerName)} ${sanitizeTerminal(side.offer.typeName)}`;
    return `${name} (${sanitizeTerminal(side.offer.regionCode)}${side.hourly ? ', billed hourly' : ''}): ${side.monthlyFormatted} EUR`;
  }
  const size = sanitizeTerminal(side.size ?? 'unknown');
  const region = sanitizeTerminal(side.region ?? 'unknown');
  return `${size} (${region}): not priced (${sanitizeTerminal(side.reason)})`;
}

export function renderDiffText(
  report: DiffReport,
  options: RenderOptions,
): string {
  const { color, origin = API_ORIGIN } = options;
  const lines: string[] = [];

  if (report.servers.length === 0) {
    lines.push('No server in this plan changes its cost, as far as cloud-pricing can tell.');
  } else {
    if (report.deltaTotal !== null && report.beforeTotal !== null && report.afterTotal !== null) {
      const inc = report.incomplete ? ` (incomplete, not priced: ${report.unpricedCount})` : '';
      lines.push(
        ansi('1', `Monthly change: ${report.deltaTotal.signed} EUR${inc}`, color),
        `Before: ${report.beforeTotal.formatted} EUR | After: ${report.afterTotal.formatted} EUR (excl. VAT)`,
      );
    } else {
      lines.push(
        ansi(
          '1',
          `Monthly change: unknown (incomplete, not priced: ${report.unpricedCount})`,
          color,
        ),
        'Prices in EUR, excl. VAT.',
      );
    }

    lines.push('', ansi('2', RULE, color));
    for (let i = 0; i < report.servers.length; i++) {
      const row = report.servers[i];
      if (!row) continue;
      const addr = sanitizeTerminal(row.address);
      const deltaText = row.delta ? `${row.delta.signed} EUR` : 'unknown';
      const head = clip(`[${row.action}] ${addr}`, 64).padEnd(64);
      lines.push(`${ansi('1', head, color)}  ${deltaText.padStart(12)}`);
      if (row.before !== null) lines.push(clip(`  Before: ${textSide(row.before)}`, MAX_WIDTH));
      if (row.after !== null) lines.push(clip(`  After:  ${textSide(row.after)}`, MAX_WIDTH));
      const linkSide = row.after?.status === 'priced' ? row.after : row.before;
      if (linkSide?.status === 'priced') {
        lines.push(ansi('2', offerUrl(linkSide.offer, origin), color));
      }
      if (row.alternatives.length > 0 && row.after?.status === 'priced') {
        lines.push('  Cheaper in-stock:');
        for (const alt of row.alternatives) {
          const name = `${sanitizeTerminal(alt.offer.providerName)} ${sanitizeTerminal(alt.offer.typeName)}`;
          const specs = `${alt.offer.vcpu} vCPU, ${alt.offer.memoryGib} GiB`;
          const price = `${alt.monthlyFormatted} EUR (-${alt.savingsFormatted} EUR)`;
          lines.push(clip(`    - ${name} (${sanitizeTerminal(placeOf(alt.offer))}): ${price}`, MAX_WIDTH));
          const bench = mdBenchSuffix(alt);
          lines.push(clip(`      ${specs}${bench}`, MAX_WIDTH));
          const cmp = compareLink(row.after.offer, alt, origin);
          lines.push(ansi('2', cmp ?? offerUrl(alt.offer, origin), color));
        }
      }
      if (i < report.servers.length - 1) lines.push('');
    }
  }

  if (report.uncovered.length > 0) {
    const total = report.uncovered.reduce((sum, g) => sum + g.count, 0);
    lines.push('', `Not covered (${total}, usage not in plan or unsupported):`);
    for (const g of report.uncovered) {
      lines.push(clip(`  - ${sanitizeTerminal(g.type)} (${g.count})`, MAX_WIDTH));
    }
  }

  lines.push('', `Live comparison: ${origin}/`);
  return `${lines.join('\n')}\n`;
}

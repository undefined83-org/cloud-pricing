import { API_ORIGIN } from "./generated/openapi-types.js";
import { formatDecimal, offerBenchmark, offerIpv4Kind, offerMonthlyTotal, offerUrl, versusUrl, } from "./format-money.js";
export const MAX_WIDTH = 80;
export function shouldUseColor(isTTY, env) {
    return isTTY && !env.NO_COLOR;
}
function ansi(code, text, color) {
    return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}
function stockText(stock, width, color) {
    const padded = stock.padEnd(width);
    if (!color)
        return padded;
    if (stock === 'available')
        return ansi('32', padded, true);
    if (stock === 'unavailable')
        return ansi('31', padded, true);
    return ansi('2', padded, true);
}
function clip(text, width) {
    if (text.length <= width)
        return text;
    if (width <= 3)
        return text.slice(0, width);
    return `${text.slice(0, width - 3)}...`;
}
function textOrUnknown(value) {
    const trimmed = value?.trim() ?? '';
    return trimmed.length > 0 ? trimmed : 'unknown';
}
function placeText(offer) {
    const parts = [offer.city, offer.country]
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    return parts.length > 0 ? parts.join(', ') : 'unknown';
}
function diskText(diskGb) {
    return diskGb === null ? 'unknown' : `${diskGb} GB`;
}
function priceCell(offer) {
    const p = offerMonthlyTotal(offer);
    return p.amount === null ? 'unknown' : `${p.formatted} ${p.currency}`;
}
function ipv4Text(offer) {
    const kind = offerIpv4Kind(offer);
    if (kind === 'included')
        return 'included';
    if (kind === 'charged') {
        return offer.ipv4MonthEur !== null ? `${formatDecimal(offer.ipv4MonthEur, 2)} EUR, in the total` : 'charged (fee unknown)';
    }
    return kind;
}
function scoreText(score) {
    return score === null ? '-' : String(score);
}
function benchmarkText(offer) {
    const b = offerBenchmark(offer);
    return `${scoreText(b.single)} single, ${scoreText(b.multi)} multi`;
}
export function buildFindJson(offers, total, origin = API_ORIGIN, meta = {}) {
    const rows = offers.map((offer) => {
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
export function buildCompareJson(entries, origin = API_ORIGIN) {
    const plans = entries.map(({ query, offer, regionCount }) => {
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
function shareUrl(entries, origin) {
    const [a, b] = entries;
    if (!a || !b || entries.length !== 2 || offerUrl(a.offer, origin) === offerUrl(b.offer, origin))
        return null;
    return versusUrl(a.offer, b.offer, origin);
}
export function buildEstimateJson(estimate, offers, total, origin = API_ORIGIN, meta = {}) {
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
export function renderFindTable(offers, total, options, meta = {}) {
    const { color, origin = API_ORIGIN } = options;
    const currency = offers[0] ? offerMonthlyTotal(offers[0]).currency : 'EUR';
    const truncated = meta.checkedCount !== undefined &&
        meta.serverTotal !== undefined &&
        meta.serverTotal > meta.checkedCount;
    const lines = truncated
        ? [
            `Found ${total} matching offers in cheapest ${meta.checkedCount} (showing ${offers.length}).`,
            `Monthly total in ${currency}, excl. VAT.`,
        ]
        : [`Found ${total} matching offers (showing ${offers.length}). Monthly total in ${currency}, excl. VAT.`];
    if (meta.leftOutUnknownIpv4 && meta.leftOutUnknownIpv4 > 0) {
        lines.push(`Left out, IPv4 unknown: ${meta.leftOutUnknownIpv4}.`);
    }
    lines.push('', ansi('1', `${'Plan'.padEnd(24)}  ${'Region'.padEnd(12)}  ${'Total'.padStart(11)}  ${'Stock'.padEnd(11)}  Checked`, color), ansi('2', RULE, color));
    for (let i = 0; i < offers.length; i++) {
        const offer = offers[i];
        if (!offer)
            continue;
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
        if (i < offers.length - 1)
            lines.push('');
    }
    return `${lines.join('\n')}\n`;
}
const amount = (n, unit) => `${Number(n.toFixed(2))} ${unit}`;
const memoryText = (mib) => (mib >= 1024 ? amount(mib / 1024, 'GiB') : amount(mib, 'MiB'));
/** What the compose file declares, what was assumed and what the total leaves out. The plans follow it. */
export function renderEstimate(estimate, options) {
    const { compose, assumed, need } = estimate, { color } = options;
    const cell = (value, from, guess) => value !== null ? `${value} (${from})` : guess !== null ? `${guess} (assumed)` : 'not declared';
    const lines = [
        'What the file declares, per copy of each service:',
        '',
        ansi('1', `${'Service'.padEnd(26)}  ${'Copies'.padStart(6)}  ${'CPU'.padEnd(20)}  Memory`, color),
        ansi('2', RULE, color),
        ...compose.services.map((s) => {
            const cpu = cell(s.cpu === null ? null : amount(s.cpu, 'vCPU'), s.cpuFrom, assumed.cpu === null ? null : amount(assumed.cpu, 'vCPU'));
            const memory = cell(s.memoryMib === null ? null : memoryText(s.memoryMib), s.memoryFrom, assumed.memoryGib === null ? null : memoryText(assumed.memoryGib * 1024));
            return `${clip(s.name, 26).padEnd(26)}  ${String(s.replicas).padStart(6)}  ${clip(cpu, 22).padEnd(20)}  ${memory}`;
        }),
        '',
        ansi('1', `One server needs at least: ${need.cpu === null ? 'CPU not declared' : amount(need.cpu, 'vCPU')}, ${need.memoryGib === null ? 'memory not declared' : amount(need.memoryGib, 'GiB RAM')}`, color),
    ];
    if (need.unknownMemory.length)
        lines.push(`Memory not counted, not declared: ${need.unknownMemory.join(', ')}`);
    if (need.unknownCpu.length)
        lines.push(`CPU not counted, not declared: ${need.unknownCpu.join(', ')}`);
    if (compose.skipped.length)
        lines.push(`Behind a profile, not counted: ${compose.skipped.join(', ')}`);
    lines.push('Not counted: the operating system, Docker itself and disk space.', ...compose.notes);
    return `${lines.join('\n')}\n`;
}
export function renderCompareTable(entries, options) {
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
    const row = (label, values, bold = false) => {
        const head = label.padEnd(labelWidth);
        const cells = values.map((v, idx) => {
            const clipped = clip(v, colWidth);
            const text = idx === values.length - 1 ? clipped : clipped.padEnd(colWidth);
            return bold ? ansi('1', text, color) : text;
        });
        return `${bold ? ansi('1', head, color) : head}  ${cells.join('  ')}`;
    };
    const titles = entries.map((e) => `${e.offer.providerName} ${e.offer.typeName}`);
    const lines = [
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
    if (share)
        lines.push('Side by side, to share:', ansi('2', share, color));
    return `${lines.join('\n')}\n`;
}

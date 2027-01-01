import { readFile, stat, writeFile } from 'node:fs/promises';
import { API_ORIGIN } from "./generated/openapi-types.js";
import { ApiRequestError, callerOf, DEFAULT_TIMEOUT_MS, fetchOffers } from "./api.js";
import { apiSizeForLimit, parseCli, UsageError, } from "./args.js";
import { pricePlanDiff } from "./diff.js";
import { compareDecimal, offerIpv4Kind, offerMonthlyTotal, typeSlug } from "./format-money.js";
import { buildCompareJson, buildEstimateJson, buildFindJson, renderCompareTable, renderEstimate, renderFindTable, shouldUseColor, } from "./render.js";
import { buildDiffJson, renderDiffMarkdown, renderDiffText } from "./render-diff.js";
import { putTable, renderMarkdownTable, TABLE_END, TABLE_START } from "./render-table.js";
import { MAX_PLAN_BYTES, PlanError, readTerraformPlan } from "./terraform.js";
import { UnexpectedBodyError } from "./validate.js";
export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;
export const EXIT_NOT_FOUND = 3;
/** True when the API refused the request because of this query parameter. */
function rejects(err, param) {
    return (err instanceof ApiRequestError &&
        err.status === 400 &&
        (err.detail?.includes(`Invalid value for "${param}"`) ?? false));
}
/** Choices the API has no parameter for: the tool asks for as many offers as it can and picks among them. */
const picksHere = (cmd) => cmd.ipv4 || Boolean(cmd.exclude?.length) || Boolean(cmd.onePerProvider);
function buildFindParams(cmd) {
    const params = new URLSearchParams();
    if (cmd.region !== null)
        params.append('loc', cmd.region);
    for (const id of cmd.providers ?? [])
        params.append('prov', id);
    if (cmd.cpu !== null)
        params.set('vcpu', `${cmd.cpu}-`);
    if (cmd.ram !== null)
        params.set('memory', `${cmd.ram}-`);
    if (cmd.maxEur !== null)
        params.set('price', `0-${cmd.maxEur}`);
    if (cmd.available)
        params.set('avail', 'confirmed');
    params.set('cur', 'EUR');
    params.set('sort', 'price');
    params.set('size', String(picksHere(cmd) ? 500 : apiSizeForLimit(cmd.limit)));
    return params;
}
function filterOffers(response, cmd) {
    const kept = [];
    let leftOutUnknownIpv4 = 0;
    const seen = new Set();
    for (const offer of response.offers) {
        if (cmd.exclude?.includes(offer.provider))
            continue;
        if (cmd.onePerProvider && seen.has(offer.provider))
            continue;
        const kind = offerIpv4Kind(offer);
        const price = offerMonthlyTotal(offer);
        if (cmd.maxEur !== null && (cmd.ipv4 || !offer.shown)) {
            if (price.amount === null || (cmd.ipv4 && kind === 'charged' && offer.ipv4MonthEur === null)) {
                continue;
            }
            if (price.currency === 'EUR' && compareDecimal(price.amount, cmd.maxEur) > 0) {
                continue;
            }
        }
        if (cmd.ipv4) {
            if (kind === 'unknown') {
                leftOutUnknownIpv4 += 1;
                continue;
            }
            if (kind === 'unavailable')
                continue;
        }
        seen.add(offer.provider);
        kept.push(offer);
    }
    const filtered = kept.length !== response.offers.length;
    const total = !picksHere(cmd) && !filtered ? response.total : kept.length;
    const meta = {
        ipv4Only: cmd.ipv4,
        leftOutUnknownIpv4,
        ...(picksHere(cmd) && response.total > response.offers.length
            ? { checkedCount: response.offers.length, serverTotal: response.total }
            : {}),
    };
    return { offers: kept, total, meta };
}
function unknownIpv4Suffix(leftOut) {
    if (!leftOut || leftOut <= 0)
        return '';
    return ` Left out, IPv4 unknown: ${leftOut}.`;
}
function buildCompareSearchQuery(plan) {
    const words = plan
        .replace(/-/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length > 0)
        .slice(0, 5);
    return words.join(' ').slice(0, 60);
}
/** Prefer the cheapest available region, else cheapest unknown, else cheapest overall. */
function pickRepresentative(matches) {
    const available = matches.find((o) => o.availability === 'available');
    if (available)
        return available;
    const orderable = matches.find((o) => o.availability !== 'unavailable');
    if (orderable)
        return orderable;
    return matches[0];
}
async function resolvePlan(target, io) {
    const params = new URLSearchParams();
    params.append('prov', target.provider);
    const query = buildCompareSearchQuery(target.plan);
    if (query.length > 0)
        params.set('q', query);
    params.set('cur', 'EUR');
    params.set('sort', 'price');
    params.set('size', '500');
    let response;
    try {
        response = await fetchOffers(params, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
    }
    catch (err) {
        if (rejects(err, 'prov')) {
            return { missing: `${target.raw} (unknown provider "${target.provider}")` };
        }
        throw err;
    }
    const exact = response.offers.filter((offer) => offer.provider.toLowerCase() === target.provider &&
        typeSlug(offer.typeName) === target.slug);
    if (exact.length === 0) {
        return { missing: target.raw };
    }
    return {
        found: {
            query: target.raw,
            offer: pickRepresentative(exact),
            regionCount: exact.length,
        },
    };
}
async function findOffers(cmd, io) {
    const params = buildFindParams(cmd);
    try {
        return await fetchOffers(params, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
    }
    catch (err) {
        // The API answers with every valid id (about 300); one line of help is more useful.
        if (rejects(err, 'loc')) {
            throw new UsageError(`Unknown region "${cmd.region}". Use a continent (eu, na, asia), a country code (de, us) or a location id (de-frankfurt).`);
        }
        if (rejects(err, 'prov')) {
            throw new UsageError(`Unknown provider in "${cmd.providers?.join(',')}". Provider ids are listed at ${io.origin}/api/providers.`);
        }
        throw err;
    }
}
async function writeTable(file, table, io) {
    let text;
    try {
        text = await readFile(file, 'utf8');
    }
    catch (err) {
        throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    const next = putTable(text, table);
    if (next === null) {
        throw new UsageError(`${file}: add one line ${TABLE_START} and below it one line ${TABLE_END} where the table belongs.`);
    }
    if (next === text) {
        io.stderr(`${file} is up to date.\n`);
        return;
    }
    try {
        await writeFile(file, next);
    }
    catch (err) {
        throw new UsageError(`Cannot write ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    io.stderr(`Updated the table in ${file}.\n`);
}
async function executeFind(cmd, io) {
    const response = await findOffers(cmd, io);
    const { offers: matched, total, meta } = filterOffers(response, cmd);
    const offers = matched.slice(0, cmd.limit);
    if (offers.length === 0) {
        if (cmd.json) {
            io.stdout(`${JSON.stringify(buildFindJson([], 0, io.origin, meta), null, 2)}\n`);
        }
        else {
            io.stderr(`No matching offers found.${unknownIpv4Suffix(meta.leftOutUnknownIpv4)}\n`);
        }
        return EXIT_NOT_FOUND;
    }
    if (cmd.json) {
        io.stdout(`${JSON.stringify(buildFindJson(offers, total, io.origin, meta), null, 2)}\n`);
    }
    else if (cmd.markdown) {
        const table = renderMarkdownTable(offers, { links: cmd.links, origin: io.origin });
        if (cmd.into === null)
            io.stdout(table);
        else
            await writeTable(cmd.into, table, io);
    }
    else {
        const color = shouldUseColor(io.isTTY, io.env);
        io.stdout(renderFindTable(offers, total, { color, origin: io.origin }, meta));
    }
    return EXIT_OK;
}
/** Loaded only for `estimate`: the GitHub Action runs the other commands without installing the YAML parser. */
const composeReader = () => import("./compose.js");
async function loadCompose(file, env) {
    let text;
    try {
        text = await readFile(file, 'utf8');
    }
    catch (err) {
        throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    const { ComposeError, readCompose } = await composeReader();
    try {
        return readCompose(text, env);
    }
    catch (err) {
        if (err instanceof ComposeError)
            throw new UsageError(`${file}: ${err.message}`);
        throw err;
    }
}
async function executeEstimate(cmd, io) {
    const compose = await loadCompose(cmd.file, io.env);
    const assumed = {
        cpu: cmd.assumeCpu === null ? null : Number(cmd.assumeCpu),
        memoryGib: cmd.assumeRam === null ? null : Number(cmd.assumeRam),
    };
    const { serverNeed } = await composeReader();
    const need = serverNeed(compose.services, {
        cpu: assumed.cpu,
        memoryMib: assumed.memoryGib === null ? null : assumed.memoryGib * 1024,
    });
    if (need.memoryGib === null) {
        throw new UsageError(`${cmd.file}: no service that starts declares a memory limit or reservation, so there is nothing to size a server by. ` +
            'Add deploy.resources.limits.memory, or pass --assume-ram <GiB per service>.');
    }
    const estimate = { file: cmd.file, compose, assumed, need };
    const response = await findOffers({ ...cmd, cpu: need.cpu === null ? null : String(need.cpu), ram: String(need.memoryGib) }, io);
    const { offers: matched, total, meta } = filterOffers(response, cmd);
    const offers = matched.slice(0, cmd.limit);
    if (cmd.json) {
        io.stdout(`${JSON.stringify(buildEstimateJson(estimate, offers, total, io.origin, meta), null, 2)}\n`);
        return offers.length ? EXIT_OK : EXIT_NOT_FOUND;
    }
    const options = { color: shouldUseColor(io.isTTY, io.env), origin: io.origin };
    io.stdout(renderEstimate(estimate, options));
    if (offers.length === 0) {
        io.stderr(`No single plan this large matches.${unknownIpv4Suffix(meta.leftOutUnknownIpv4)}\n`);
        return EXIT_NOT_FOUND;
    }
    io.stdout(`\n${renderFindTable(offers, total, options, meta)}`);
    return EXIT_OK;
}
async function executeCompare(cmd, io) {
    const results = await Promise.all(cmd.plans.map((target) => resolvePlan(target, io)));
    const missing = [];
    const found = [];
    for (const result of results) {
        if ('missing' in result)
            missing.push(result.missing);
        else
            found.push(result.found);
    }
    if (missing.length > 0) {
        io.stderr(`Plan not found: ${missing.join(', ')}.\n`);
        return EXIT_NOT_FOUND;
    }
    if (cmd.json) {
        io.stdout(`${JSON.stringify(buildCompareJson(found, io.origin), null, 2)}\n`);
    }
    else {
        const color = shouldUseColor(io.isTTY, io.env);
        io.stdout(renderCompareTable(found, { color, origin: io.origin }));
    }
    return EXIT_OK;
}
async function loadTerraformPlan(file) {
    try {
        const info = await stat(file);
        if (info.size > MAX_PLAN_BYTES) {
            throw new UsageError(`${file}: Plan file is too large.`);
        }
    }
    catch (err) {
        if (err instanceof UsageError)
            throw err;
        throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    let text;
    try {
        text = await readFile(file, 'utf8');
    }
    catch (err) {
        throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    try {
        return readTerraformPlan(text);
    }
    catch (err) {
        if (err instanceof PlanError)
            throw new UsageError(`${file}: ${err.message}`);
        throw err;
    }
}
async function executeDiff(cmd, io) {
    const plan = await loadTerraformPlan(cmd.file);
    const report = await pricePlanDiff(plan, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
    if (cmd.json) {
        io.stdout(`${JSON.stringify(buildDiffJson(report, io.origin), null, 2)}\n`);
    }
    else if (cmd.markdown) {
        io.stdout(renderDiffMarkdown(report, io.origin));
    }
    else {
        const color = shouldUseColor(io.isTTY, io.env);
        io.stdout(renderDiffText(report, { color, origin: io.origin }));
    }
    return EXIT_OK;
}
export async function runCli(argv, streams) {
    const io = { ...streams, origin: API_ORIGIN, timeoutMs: DEFAULT_TIMEOUT_MS };
    try {
        const parsed = parseCli(argv);
        if (parsed.kind === 'help' || parsed.kind === 'version') {
            io.stdout(`${parsed.text}\n`);
            return EXIT_OK;
        }
        if (parsed.kind === 'find')
            return await executeFind(parsed, io);
        if (parsed.kind === 'estimate')
            return await executeEstimate(parsed, io);
        if (parsed.kind === 'diff')
            return await executeDiff(parsed, io);
        return await executeCompare(parsed, io);
    }
    catch (err) {
        if (err instanceof UsageError) {
            io.stderr(`${err.message}\n`);
            return EXIT_USAGE;
        }
        if (err instanceof ApiRequestError || err instanceof UnexpectedBodyError) {
            io.stderr(`${err.message}\n`);
            return EXIT_ERROR;
        }
        const reason = err instanceof Error ? err.message : 'Unknown error';
        io.stderr(`Error: ${reason}\n`);
        return EXIT_ERROR;
    }
}

import { readFile, stat, writeFile } from 'node:fs/promises';
import { API_ORIGIN, type Offer } from './generated/openapi-types.ts';
import { ApiRequestError, callerOf, DEFAULT_TIMEOUT_MS, fetchOffers } from './api.ts';
import {
  apiSizeForLimit,
  parseCli,
  UsageError,
  type CompareCommand,
  type DiffCommand,
  type EstimateCommand,
  type FindCommand,
  type PlanTarget,
} from './args.ts';
import type { ComposeNeeds } from './compose.ts';
import { pricePlanDiff } from './diff.ts';
import { compareDecimal, offerIpv4Kind, offerMonthlyTotal, typeSlug } from './format-money.ts';
import {
  buildCompareJson,
  buildEstimateJson,
  buildFindJson,
  renderCompareTable,
  renderEstimate,
  renderFindTable,
  shouldUseColor,
  type ComparedPlan,
  type Estimate,
  type FindMeta,
} from './render.ts';
import { buildDiffJson, renderDiffMarkdown, renderDiffText } from './render-diff.ts';
import { putTable, renderMarkdownTable, TABLE_END, TABLE_START } from './render-table.ts';
import { MAX_PLAN_BYTES, PlanError, readTerraformPlan, type ParsedPlan } from './terraform.ts';
import { UnexpectedBodyError } from './validate.ts';
import type { OffersResponse } from './generated/openapi-types.ts';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;
export const EXIT_NOT_FOUND = 3;

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env: Readonly<Record<string, string | undefined>>;
  origin: string;
  timeoutMs: number;
}

/** True when the API refused the request because of this query parameter. */
function rejects(err: unknown, param: string): boolean {
  return (
    err instanceof ApiRequestError &&
    err.status === 400 &&
    (err.detail?.includes(`Invalid value for "${param}"`) ?? false)
  );
}

type Wanted = Pick<FindCommand, 'region' | 'cpu' | 'ram' | 'maxEur' | 'available' | 'ipv4' | 'limit'> &
  Partial<Pick<FindCommand, 'providers' | 'exclude' | 'onePerProvider'>>;

/** Choices the API has no parameter for: the tool asks for as many offers as it can and picks among them. */
const picksHere = (cmd: Pick<Wanted, 'ipv4' | 'exclude' | 'onePerProvider'>) =>
  cmd.ipv4 || Boolean(cmd.exclude?.length) || Boolean(cmd.onePerProvider);

function buildFindParams(cmd: Wanted): URLSearchParams {
  const params = new URLSearchParams();
  if (cmd.region !== null) params.append('loc', cmd.region);
  for (const id of cmd.providers ?? []) params.append('prov', id);
  if (cmd.cpu !== null) params.set('vcpu', `${cmd.cpu}-`);
  if (cmd.ram !== null) params.set('memory', `${cmd.ram}-`);
  if (cmd.maxEur !== null) params.set('price', `0-${cmd.maxEur}`);
  if (cmd.available) params.set('avail', 'confirmed');
  params.set('cur', 'EUR');
  params.set('sort', 'price');
  params.set('size', String(picksHere(cmd) ? 500 : apiSizeForLimit(cmd.limit)));
  return params;
}

function filterOffers(
  response: OffersResponse,
  cmd: Pick<Wanted, 'ipv4' | 'maxEur' | 'exclude' | 'onePerProvider'>,
): { offers: Offer[]; total: number; meta: FindMeta } {
  const kept: Offer[] = [];
  let leftOutUnknownIpv4 = 0;
  const seen = new Set<string>();
  for (const offer of response.offers) {
    if (cmd.exclude?.includes(offer.provider)) continue;
    if (cmd.onePerProvider && seen.has(offer.provider)) continue;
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
      if (kind === 'unavailable') continue;
    }
    seen.add(offer.provider);
    kept.push(offer);
  }
  const filtered = kept.length !== response.offers.length;
  const total = !picksHere(cmd) && !filtered ? response.total : kept.length;
  const meta: FindMeta = {
    ipv4Only: cmd.ipv4,
    leftOutUnknownIpv4,
    ...(picksHere(cmd) && response.total > response.offers.length
      ? { checkedCount: response.offers.length, serverTotal: response.total }
      : {}),
  };
  return { offers: kept, total, meta };
}

function unknownIpv4Suffix(leftOut: number | undefined): string {
  if (!leftOut || leftOut <= 0) return '';
  return ` Left out, IPv4 unknown: ${leftOut}.`;
}

function buildCompareSearchQuery(plan: string): string {
  const words = plan
    .replace(/-/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 5);
  return words.join(' ').slice(0, 60);
}

/** Prefer the cheapest available region, else cheapest unknown, else cheapest overall. */
function pickRepresentative(matches: readonly Offer[]): Offer {
  const available = matches.find((o) => o.availability === 'available');
  if (available) return available;
  const orderable = matches.find((o) => o.availability !== 'unavailable');
  if (orderable) return orderable;
  return matches[0] as Offer;
}

async function resolvePlan(
  target: PlanTarget,
  io: CliIo,
): Promise<{ found: ComparedPlan } | { missing: string }> {
  const params = new URLSearchParams();
  params.append('prov', target.provider);
  const query = buildCompareSearchQuery(target.plan);
  if (query.length > 0) params.set('q', query);
  params.set('cur', 'EUR');
  params.set('sort', 'price');
  params.set('size', '500');

  let response;
  try {
    response = await fetchOffers(params, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
  } catch (err) {
    if (rejects(err, 'prov')) {
      return { missing: `${target.raw} (unknown provider "${target.provider}")` };
    }
    throw err;
  }

  const exact = response.offers.filter(
    (offer) =>
      offer.provider.toLowerCase() === target.provider &&
      typeSlug(offer.typeName) === target.slug,
  );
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

async function findOffers(cmd: Wanted, io: CliIo): Promise<OffersResponse> {
  const params = buildFindParams(cmd);
  try {
    return await fetchOffers(params, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
  } catch (err) {
    // The API answers with every valid id (about 300); one line of help is more useful.
    if (rejects(err, 'loc')) {
      throw new UsageError(
        `Unknown region "${cmd.region}". Use a continent (eu, na, asia), a country code (de, us) or a location id (de-frankfurt).`,
      );
    }
    if (rejects(err, 'prov')) {
      throw new UsageError(`Unknown provider in "${cmd.providers?.join(',')}". Provider ids are listed at ${io.origin}/api/providers.`);
    }
    throw err;
  }
}

async function writeTable(file: string, table: string, io: CliIo): Promise<void> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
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
  } catch (err) {
    throw new UsageError(`Cannot write ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
  io.stderr(`Updated the table in ${file}.\n`);
}

async function executeFind(cmd: FindCommand, io: CliIo): Promise<number> {
  const response = await findOffers(cmd, io);
  const { offers: matched, total, meta } = filterOffers(response, cmd);
  const offers = matched.slice(0, cmd.limit);
  if (offers.length === 0) {
    if (cmd.json) {
      io.stdout(`${JSON.stringify(buildFindJson([], 0, io.origin, meta), null, 2)}\n`);
    } else {
      io.stderr(`No matching offers found.${unknownIpv4Suffix(meta.leftOutUnknownIpv4)}\n`);
    }
    return EXIT_NOT_FOUND;
  }
  if (cmd.json) {
    io.stdout(`${JSON.stringify(buildFindJson(offers, total, io.origin, meta), null, 2)}\n`);
  } else if (cmd.markdown) {
    const table = renderMarkdownTable(offers, { links: cmd.links, origin: io.origin });
    if (cmd.into === null) io.stdout(table);
    else await writeTable(cmd.into, table, io);
  } else {
    const color = shouldUseColor(io.isTTY, io.env);
    io.stdout(renderFindTable(offers, total, { color, origin: io.origin }, meta));
  }
  return EXIT_OK;
}

/** Loaded only for `estimate`: the GitHub Action runs the other commands without installing the YAML parser. */
const composeReader = () => import('./compose.ts');

async function loadCompose(file: string, env: CliIo['env']): Promise<ComposeNeeds> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
  const { ComposeError, readCompose } = await composeReader();
  try {
    return readCompose(text, env);
  } catch (err) {
    if (err instanceof ComposeError) throw new UsageError(`${file}: ${err.message}`);
    throw err;
  }
}

async function executeEstimate(cmd: EstimateCommand, io: CliIo): Promise<number> {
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
    throw new UsageError(
      `${cmd.file}: no service that starts declares a memory limit or reservation, so there is nothing to size a server by. ` +
        'Add deploy.resources.limits.memory, or pass --assume-ram <GiB per service>.',
    );
  }
  const estimate: Estimate = { file: cmd.file, compose, assumed, need };
  const response = await findOffers(
    { ...cmd, cpu: need.cpu === null ? null : String(need.cpu), ram: String(need.memoryGib) },
    io,
  );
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

async function executeCompare(cmd: CompareCommand, io: CliIo): Promise<number> {
  const results = await Promise.all(cmd.plans.map((target) => resolvePlan(target, io)));
  const missing: string[] = [];
  const found: ComparedPlan[] = [];
  for (const result of results) {
    if ('missing' in result) missing.push(result.missing);
    else found.push(result.found);
  }
  if (missing.length > 0) {
    io.stderr(`Plan not found: ${missing.join(', ')}.\n`);
    return EXIT_NOT_FOUND;
  }
  if (cmd.json) {
    io.stdout(`${JSON.stringify(buildCompareJson(found, io.origin), null, 2)}\n`);
  } else {
    const color = shouldUseColor(io.isTTY, io.env);
    io.stdout(renderCompareTable(found, { color, origin: io.origin }));
  }
  return EXIT_OK;
}

async function loadTerraformPlan(file: string): Promise<ParsedPlan> {
  try {
    const info = await stat(file);
    if (info.size > MAX_PLAN_BYTES) {
      throw new UsageError(`${file}: Plan file is too large.`);
    }
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    throw new UsageError(`Cannot read ${file}: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
  try {
    return readTerraformPlan(text);
  } catch (err) {
    if (err instanceof PlanError) throw new UsageError(`${file}: ${err.message}`);
    throw err;
  }
}

async function executeDiff(cmd: DiffCommand, io: CliIo): Promise<number> {
  const plan = await loadTerraformPlan(cmd.file);
  const report = await pricePlanDiff(plan, { origin: io.origin, timeoutMs: io.timeoutMs, caller: callerOf(io.env, io.isTTY) });
  if (cmd.json) {
    io.stdout(`${JSON.stringify(buildDiffJson(report, io.origin), null, 2)}\n`);
  } else if (cmd.markdown) {
    io.stdout(renderDiffMarkdown(report, io.origin));
  } else {
    const color = shouldUseColor(io.isTTY, io.env);
    io.stdout(renderDiffText(report, { color, origin: io.origin }));
  }
  return EXIT_OK;
}

export async function runCli(
  argv: readonly string[],
  streams: Omit<CliIo, 'origin' | 'timeoutMs'>,
): Promise<number> {
  const io: CliIo = { ...streams, origin: API_ORIGIN, timeoutMs: DEFAULT_TIMEOUT_MS };
  try {
    const parsed = parseCli(argv);
    if (parsed.kind === 'help' || parsed.kind === 'version') {
      io.stdout(`${parsed.text}\n`);
      return EXIT_OK;
    }
    if (parsed.kind === 'find') return await executeFind(parsed, io);
    if (parsed.kind === 'estimate') return await executeEstimate(parsed, io);
    if (parsed.kind === 'diff') return await executeDiff(parsed, io);
    return await executeCompare(parsed, io);
  } catch (err) {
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

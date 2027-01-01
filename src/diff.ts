import { fetchOffers, type FetchOffersOptions } from './api.ts';
import {
  compareNumbers,
  diffDecimals,
  hourlyMonthlyTotal,
  offerBenchmark,
  offerMonthlyTotal,
  sumDecimals,
  typeSlug,
  type ExactAmount,
} from './format-money.ts';
import type { Offer, OffersResponse } from './generated/openapi-types.ts';
import type {
  ParsedPlan,
  PlannedServer,
  ServerAction,
  ServerSpec,
  SupportedProvider,
  UncoveredGroup,
} from './terraform.ts';

const SEARCH_WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}._+-]*/gu;
const MAX_ALTERNATIVES = 3;

const COUNTRY_CONTINENT: Readonly<Record<string, string>> = {
  ae: 'middle-east', at: 'europe', au: 'oceania', az: 'asia', be: 'europe', bg: 'europe',
  bh: 'middle-east', br: 'south-america', bw: 'africa', ca: 'north-america', ch: 'europe',
  cl: 'south-america', cn: 'asia', co: 'south-america', cy: 'europe', cz: 'europe',
  de: 'europe', dk: 'europe', eg: 'africa', es: 'europe', fi: 'europe', fr: 'europe',
  gb: 'europe', hk: 'asia', hr: 'europe', hu: 'europe', id: 'asia', ie: 'europe',
  il: 'middle-east', in: 'asia', is: 'europe', it: 'europe', jp: 'asia', ke: 'africa',
  kr: 'asia', kz: 'asia', lt: 'europe', lu: 'europe', lv: 'europe', ma: 'africa',
  mk: 'europe', mx: 'north-america', my: 'asia', ng: 'africa', nl: 'europe', no: 'europe',
  nz: 'oceania', ph: 'asia', pl: 'europe', pt: 'europe', qa: 'middle-east', ro: 'europe',
  rs: 'europe', ru: 'europe', sa: 'middle-east', se: 'europe', sg: 'asia', th: 'asia',
  tr: 'middle-east', tw: 'asia', tz: 'africa', us: 'north-america', uz: 'asia', vn: 'asia',
  za: 'africa',
};

export function continentOfLocation(locationId: string): string | null {
  const prefix = locationId.trim().toLowerCase().split('-')[0];
  if (!prefix) return null;
  return COUNTRY_CONTINENT[prefix] ?? null;
}

export interface PricedSide {
  status: 'priced';
  size: string;
  region: string;
  offer: Offer;
  monthlyEur: number;
  monthlyFormatted: string;
  /** Priced by the hour, which can differ from the monthly plan the site shows. */
  hourly: boolean;
}

export interface UnpricedSide {
  status: 'unpriced';
  size: string | null;
  region: string | null;
  reason: string;
}

export type ServerSide = PricedSide | UnpricedSide;

export interface CheaperAlternative {
  offer: Offer;
  monthlyEur: number;
  monthlyFormatted: string;
  savingsEur: number;
  savingsFormatted: string;
  geekbench6Single: number | null;
  geekbench6Multi: number | null;
}

export interface DiffServerRow {
  address: string;
  type: string;
  provider: SupportedProvider;
  action: ServerAction;
  before: ServerSide | null;
  after: ServerSide | null;
  delta: ExactAmount | null;
  alternatives: CheaperAlternative[];
}

export interface DiffReport {
  servers: DiffServerRow[];
  uncovered: UncoveredGroup[];
  beforeTotal: ExactAmount | null;
  afterTotal: ExactAmount | null;
  deltaTotal: ExactAmount | null;
  pricedCount: number;
  unpricedCount: number;
  incomplete: boolean;
}

export type OffersFetcher = (
  params: URLSearchParams,
  options?: FetchOffersOptions,
) => Promise<OffersResponse>;

function buildPlanQuery(size: string): string | null {
  const trimmed = size.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return null;
  const words = [...new Set(trimmed.toLowerCase().match(SEARCH_WORD_RE) ?? [])].slice(0, 5);
  if (words.length === 0) return null;
  return words.join(' ').slice(0, 60);
}

function isGrown(before: PricedSide, after: PricedSide): boolean {
  if (compareNumbers(after.monthlyEur, before.monthlyEur) > 0) return true;
  if (after.offer.vcpu > before.offer.vcpu) return true;
  return after.offer.memoryGib > before.offer.memoryGib;
}

export async function pricePlanDiff(
  plan: ParsedPlan,
  options: FetchOffersOptions = {},
  fetcher: OffersFetcher = fetchOffers,
): Promise<DiffReport> {
  const planCache = new Map<string, Promise<Offer[]>>();
  const altCache = new Map<string, Promise<Offer[]>>();

  function lookupPlan(provider: SupportedProvider, size: string): Promise<Offer[]> {
    const slug = typeSlug(size);
    const cacheKey = `${provider}\0${slug}`;
    const existing = planCache.get(cacheKey);
    if (existing) return existing;

    const query = buildPlanQuery(size);
    if (query === null) {
      const empty = Promise.resolve<Offer[]>([]);
      planCache.set(cacheKey, empty);
      return empty;
    }

    const params = new URLSearchParams();
    params.append('prov', provider);
    params.set('q', query);
    params.set('cur', 'EUR');
    params.set('sort', 'price');
    params.set('size', '500');

    const promise = fetcher(params, options).then((res) =>
      res.offers.filter(
        (offer) =>
          offer.provider.toLowerCase() === provider && typeSlug(offer.typeName) === slug,
      ),
    );
    planCache.set(cacheKey, promise);
    return promise;
  }

  function lookupAlternatives(
    continent: string,
    vcpu: number,
    memoryGib: number,
    cpuKind: Offer['cpuKind'],
  ): Promise<Offer[]> {
    const cacheKey = `${continent}\0${vcpu}\0${memoryGib}\0${cpuKind}`;
    const existing = altCache.get(cacheKey);
    if (existing) return existing;

    const params = new URLSearchParams();
    params.append('loc', continent);
    params.set('vcpu', `${vcpu}-`);
    params.set('memory', `${memoryGib}-`);
    params.set('cpu', cpuKind);
    params.set('avail', 'confirmed');
    params.set('cur', 'EUR');
    params.set('sort', 'price');
    params.set('size', '500');

    const promise = fetcher(params, options).then((res) => res.offers);
    altCache.set(cacheKey, promise);
    return promise;
  }

  async function priceSide(
    provider: SupportedProvider,
    spec: ServerSpec | null,
  ): Promise<ServerSide | null> {
    if (spec === null) return null;
    if (spec.reason !== null || spec.size === null || spec.region === null) {
      return {
        status: 'unpriced',
        size: spec.size,
        region: spec.region,
        reason: spec.reason ?? 'not in plan',
      };
    }
    const offers = await lookupPlan(provider, spec.size);
    const regionLower = spec.region.toLowerCase();
    const match = offers.find((o) => o.regionCode.toLowerCase() === regionLower);
    if (!match) {
      return {
        status: 'unpriced',
        size: spec.size,
        region: spec.region,
        reason: 'not in catalogue',
      };
    }
    const price = spec.hourly ? hourlyMonthlyTotal(match) : offerMonthlyTotal(match);
    if (price.amount === null || price.currency !== 'EUR') {
      return {
        status: 'unpriced',
        size: spec.size,
        region: spec.region,
        reason: 'price unavailable',
      };
    }
    return {
      status: 'priced',
      size: spec.size,
      region: spec.region,
      offer: match,
      monthlyEur: price.amount,
      monthlyFormatted: price.formatted,
      hourly: spec.hourly === true,
    };
  }

  async function findAlternatives(target: PricedSide): Promise<CheaperAlternative[]> {
    if (target.offer.gpu) return [];
    const continent = continentOfLocation(target.offer.locationId);
    if (continent === null) return [];

    const candidates = await lookupAlternatives(
      continent,
      target.offer.vcpu,
      target.offer.memoryGib,
      target.offer.cpuKind,
    );

    const eligible: { offer: Offer; monthlyEur: number; monthlyFormatted: string }[] = [];
    for (const offer of candidates) {
      if (offer.availability !== 'available') continue;
      if (offer.gpu) continue;
      if (offer.arch !== target.offer.arch) continue;
      if (offer.cpuKind !== target.offer.cpuKind) continue;
      if (offer.vcpu < target.offer.vcpu) continue;
      if (offer.memoryGib < target.offer.memoryGib) continue;
      const price = offerMonthlyTotal(offer);
      if (price.amount === null || price.currency !== 'EUR') continue;
      if (compareNumbers(price.amount, target.monthlyEur) >= 0) continue;
      eligible.push({ offer, monthlyEur: price.amount, monthlyFormatted: price.formatted });
    }

    eligible.sort((a, b) => compareNumbers(a.monthlyEur, b.monthlyEur));

    // One plan a provider, its cheapest: three sizes of one company are not three alternatives.
    const seenProviders = new Set<string>();
    const picked: CheaperAlternative[] = [];
    for (const item of eligible) {
      const provider = item.offer.provider.toLowerCase();
      if (seenProviders.has(provider)) continue;
      seenProviders.add(provider);
      const savings = diffDecimals(target.monthlyEur, item.monthlyEur);
      const bench = offerBenchmark(item.offer);
      picked.push({
        offer: item.offer,
        monthlyEur: item.monthlyEur,
        monthlyFormatted: item.monthlyFormatted,
        savingsEur: savings.amount,
        savingsFormatted: savings.formatted,
        geekbench6Single: bench.single,
        geekbench6Multi: bench.multi,
      });
      if (picked.length >= MAX_ALTERNATIVES) break;
    }
    return picked;
  }

  async function processServer(server: PlannedServer): Promise<DiffServerRow> {
    const [before, after] = await Promise.all([
      priceSide(server.provider, server.before),
      priceSide(server.provider, server.after),
    ]);

    let delta: ExactAmount | null = null;
    let wantAlternatives = false;

    if (server.action === 'create') {
      if (after?.status === 'priced') {
        delta = diffDecimals(after.monthlyEur, 0);
        wantAlternatives = true;
      }
    } else if (server.action === 'delete') {
      if (before?.status === 'priced') {
        delta = diffDecimals(0, before.monthlyEur);
      }
    } else if (before?.status === 'priced' && after?.status === 'priced') {
      delta = diffDecimals(after.monthlyEur, before.monthlyEur);
      wantAlternatives = isGrown(before, after);
    }

    const alternatives =
      wantAlternatives && after?.status === 'priced' ? await findAlternatives(after) : [];

    return {
      address: server.address,
      type: server.type,
      provider: server.provider,
      action: server.action,
      before,
      after,
      delta,
      alternatives,
    };
  }

  const rows: DiffServerRow[] = [];
  for (const server of plan.servers) rows.push(await processServer(server));

  const beforeAmounts: number[] = [];
  const afterAmounts: number[] = [];
  const deltaAmounts: number[] = [];
  let pricedCount = 0;
  let unpricedCount = 0;

  for (const row of rows) {
    if (row.delta === null) {
      unpricedCount += 1;
      continue;
    }
    pricedCount += 1;
    if (row.before?.status === 'priced') beforeAmounts.push(row.before.monthlyEur);
    if (row.after?.status === 'priced') afterAmounts.push(row.after.monthlyEur);
    deltaAmounts.push(row.delta.amount);
  }

  const incomplete = unpricedCount > 0;
  const hasAnyPriced = pricedCount > 0;

  return {
    servers: rows,
    uncovered: plan.uncovered,
    beforeTotal: hasAnyPriced ? sumDecimals(beforeAmounts) : null,
    afterTotal: hasAnyPriced ? sumDecimals(afterAmounts) : null,
    deltaTotal: hasAnyPriced ? sumDecimals(deltaAmounts) : null,
    pricedCount,
    unpricedCount,
    incomplete,
  };
}

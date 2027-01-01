import { parseArgs } from 'node:util';
import { API_PAGE_SIZES, VERSION } from './generated/openapi-types.ts';
import { typeSlug } from './format-money.ts';

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export const REGION_ALIASES: Readonly<Record<string, string>> = {
  eu: 'europe',
  na: 'north-america',
  sa: 'south-america',
  uk: 'gb',
  me: 'middle-east',
  oc: 'oceania',
  af: 'africa',
};

export interface FindCommand {
  kind: 'find';
  region: string | null;
  cpu: string | null;
  ram: string | null;
  maxEur: string | null;
  available: boolean;
  ipv4: boolean;
  /** Only these providers; empty means all. */
  providers: string[];
  exclude: string[];
  onePerProvider: boolean;
  limit: number;
  json: boolean;
  markdown: boolean;
  links: boolean;
  /** A file whose marked table is replaced; null prints instead. */
  into: string | null;
}

export interface PlanTarget {
  raw: string;
  provider: string;
  plan: string;
  slug: string;
}

export interface CompareCommand {
  kind: 'compare';
  plans: PlanTarget[];
  json: boolean;
}

export interface EstimateCommand {
  kind: 'estimate';
  file: string;
  /** What to assume for services the file gives no figure for; null assumes nothing. */
  assumeRam: string | null;
  assumeCpu: string | null;
  region: string | null;
  maxEur: string | null;
  available: boolean;
  ipv4: boolean;
  limit: number;
  json: boolean;
}

export interface DiffCommand {
  kind: 'diff';
  file: string;
  json: boolean;
  markdown: boolean;
}

export interface HelpCommand {
  kind: 'help';
  text: string;
}

export interface VersionCommand {
  kind: 'version';
  text: string;
}

export type ParsedCommand =
  | FindCommand
  | CompareCommand
  | EstimateCommand
  | DiffCommand
  | HelpCommand
  | VersionCommand;

export const MAIN_HELP = [
  `cloud-pricing ${VERSION} - find and compare cloud VPS prices`,
  '',
  'Usage:',
  '  cloud-pricing find [options]',
  '  cloud-pricing compare <provider>:<plan> <provider>:<plan> [...] [--json]',
  '  cloud-pricing estimate <compose.yaml> [options]',
  '  cloud-pricing diff <plan.json> [--json] [--markdown]',
  '',
  'Commands:',
  '  find      Search active VPS offers from cloud-pricing.undefined83.com',
  '  compare   Compare two or more plans side by side',
  '  estimate  Find servers large enough for a Docker Compose file',
  '  diff      Show monthly server cost changes from a Terraform plan JSON',
  '',
  'Global options:',
  '  -h, --help      Show this help',
  '  -v, --version   Show version',
  '',
  'Run `cloud-pricing <command> --help` for command options.',
].join('\n');

export const FIND_HELP = [
  'Usage: cloud-pricing find [options]',
  '',
  'Search active VPS offers sorted by monthly total (EUR, excl. VAT).',
  '',
  'Options:',
  '  --region <id>     Region filter (e.g. eu, europe, de, us, asia)',
  '  --cpu <n>         Minimum vCPU count (e.g. 4)',
  '  --ram <n>         Minimum memory in GiB (e.g. 8)',
  '  --max-eur <n>     Maximum monthly total in EUR (e.g. 15)',
  '  --available       Only offers with confirmed available stock',
  '  --ipv4            Only offers with a public IPv4 address (total includes fee)',
  '  --provider <ids>  Only these providers, comma-separated (e.g. hetzner,contabo)',
  '  --exclude <ids>   Leave these providers out, comma-separated',
  '  --one-per-provider  Only the cheapest matching plan of each provider',
  '  --limit <n>       Maximum results to show, 1-500 (default: 10)',
  '  --json            Output JSON only',
  '  --markdown        Output a Markdown table for a README or a guide',
  '  --no-links        Leave every link out of the Markdown table',
  '  --into <file>     Put the Markdown table into a file, between the lines',
  '                    <!-- cloud-pricing:start --> and <!-- cloud-pricing:end -->',
  '  -h, --help        Show this help',
].join('\n');

export const COMPARE_HELP = [
  'Usage: cloud-pricing compare <provider>:<plan> <provider>:<plan> [...] [--json]',
  '',
  'Compare two or more plans side by side (monthly total in EUR, excl. VAT).',
  '',
  'Example:',
  '  cloud-pricing compare hetzner:cx33 contabo:cloud-vps-4',
  '',
  'Options:',
  '  --json            Output JSON only',
  '  -h, --help        Show this help',
].join('\n');

export const ESTIMATE_HELP = [
  'Usage: cloud-pricing estimate <compose.yaml> [options]',
  '',
  'Add up the CPU and memory limits (or reservations) a Docker Compose file',
  'declares, and list the cheapest plans that hold all of it on one server.',
  'Services that declare nothing are named and left out of the total.',
  '',
  'Options:',
  '  --assume-ram <n>  GiB to count for a service that declares no memory',
  '  --assume-cpu <n>  vCPUs to count for a service that declares no CPU',
  '  --region <id>     Region filter (e.g. eu, europe, de, us, asia)',
  '  --max-eur <n>     Maximum monthly total in EUR (e.g. 15)',
  '  --available       Only offers with confirmed available stock',
  '  --ipv4            Only offers with a public IPv4 address (total includes fee)',
  '  --limit <n>       Maximum results to show, 1-500 (default: 5)',
  '  --json            Output JSON only',
  '  -h, --help        Show this help',
].join('\n');

export const DIFF_HELP = [
  'Usage: cloud-pricing diff <plan.json> [--json] [--markdown]',
  '',
  'Read the JSON output of `terraform show -json plan.out`, price supported',
  'server changes in EUR (excl. VAT), and list cheaper in-stock plans.',
  '',
  'Options:',
  '  --json            Output JSON only',
  '  --markdown        Output Markdown for a job summary or pull request comment',
  '  -h, --help        Show this help',
].join('\n');

const POSITIVE_DECIMAL = /^(?:\d+(?:\.\d+)?)$/;

function parsePositiveNumber(name: string, raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!POSITIVE_DECIMAL.test(trimmed)) {
    throw new UsageError(`Invalid value for ${name}: "${raw}". Expected a positive number.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    throw new UsageError(`Invalid value for ${name}: "${raw}". Expected a number greater than 0.`);
  }
  return trimmed;
}

function parseLimit(raw: string | undefined, fallback = 10): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new UsageError(`Invalid value for --limit: "${raw}". Expected a whole number 1-500.`);
  }
  const n = Number.parseInt(trimmed, 10);
  if (n < 1 || n > 500) {
    throw new UsageError(`Invalid value for --limit: "${raw}". Expected a whole number 1-500.`);
  }
  return n;
}

export function resolveRegion(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (!key) {
    throw new UsageError('Invalid value for --region: expected a non-empty region id.');
  }
  return REGION_ALIASES[key] ?? key;
}

export function apiSizeForLimit(limit: number): number {
  for (const size of API_PAGE_SIZES) {
    if (size >= limit) return size;
  }
  return API_PAGE_SIZES.at(-1) ?? 500;
}

export function parsePlanTarget(raw: string): PlanTarget {
  const sep = raw.indexOf(':');
  if (sep <= 0 || sep === raw.length - 1) {
    throw new UsageError(
      `Invalid plan "${raw}". Expected <provider>:<plan>, for example hetzner:cx33.`,
    );
  }
  const provider = raw.slice(0, sep).trim().toLowerCase();
  const plan = raw.slice(sep + 1).trim();
  if (!/^[a-z0-9-]+$/.test(provider) || plan.length === 0) {
    throw new UsageError(
      `Invalid plan "${raw}". Expected <provider>:<plan>, for example hetzner:cx33.`,
    );
  }
  return { raw, provider, plan, slug: typeSlug(plan) };
}

function parseProviders(flag: string, raw: readonly string[] = []): string[] {
  const ids = raw.flatMap((list) => list.split(',')).map((id) => id.trim().toLowerCase());
  const wrong = ids.find((id) => !/^[a-z0-9-]{1,40}$/.test(id));
  if (wrong !== undefined) {
    throw new UsageError(`Invalid value for ${flag}: "${wrong}". Expected provider ids, for example hetzner,contabo.`);
  }
  return [...new Set(ids)];
}

function parseFind(args: string[]): FindCommand | HelpCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        region: { type: 'string' },
        cpu: { type: 'string' },
        ram: { type: 'string' },
        'max-eur': { type: 'string' },
        available: { type: 'boolean', default: false },
        ipv4: { type: 'boolean', default: false },
        provider: { type: 'string', multiple: true },
        exclude: { type: 'string', multiple: true },
        'one-per-provider': { type: 'boolean', default: false },
        limit: { type: 'string' },
        json: { type: 'boolean', default: false },
        markdown: { type: 'boolean', default: false },
        'no-links': { type: 'boolean', default: false },
        into: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : 'Invalid arguments for find.');
  }
  if (parsed.values.help) return { kind: 'help', text: FIND_HELP };
  if (parsed.positionals.length > 0) {
    throw new UsageError(`Unexpected argument "${parsed.positionals[0]}" for find.`);
  }
  const into = parsed.values.into ?? null;
  const markdown = parsed.values.markdown || into !== null;
  if (parsed.values.json && markdown) {
    throw new UsageError(`Cannot combine --json and ${into === null ? '--markdown' : '--into'}.`);
  }
  if (parsed.values['no-links'] && !markdown) {
    throw new UsageError('--no-links goes with --markdown or --into.');
  }
  return {
    kind: 'find',
    region: parsed.values.region !== undefined ? resolveRegion(parsed.values.region) : null,
    cpu: parsePositiveNumber('--cpu', parsed.values.cpu),
    ram: parsePositiveNumber('--ram', parsed.values.ram),
    maxEur: parsePositiveNumber('--max-eur', parsed.values['max-eur']),
    available: parsed.values.available,
    ipv4: parsed.values.ipv4,
    providers: parseProviders('--provider', parsed.values.provider),
    exclude: parseProviders('--exclude', parsed.values.exclude),
    onePerProvider: parsed.values['one-per-provider'],
    limit: parseLimit(parsed.values.limit),
    json: parsed.values.json,
    markdown,
    links: !parsed.values['no-links'],
    into,
  };
}

function parseCompare(args: string[]): CompareCommand | HelpCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : 'Invalid arguments for compare.');
  }
  if (parsed.values.help) return { kind: 'help', text: COMPARE_HELP };
  if (parsed.positionals.length < 2) {
    throw new UsageError(
      'compare requires at least two plans, for example: cloud-pricing compare hetzner:cx33 contabo:cloud-vps-4',
    );
  }
  return {
    kind: 'compare',
    plans: parsed.positionals.map(parsePlanTarget),
    json: parsed.values.json,
  };
}

function parseEstimate(args: string[]): EstimateCommand | HelpCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        'assume-ram': { type: 'string' },
        'assume-cpu': { type: 'string' },
        region: { type: 'string' },
        'max-eur': { type: 'string' },
        available: { type: 'boolean', default: false },
        ipv4: { type: 'boolean', default: false },
        limit: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : 'Invalid arguments for estimate.');
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help', text: ESTIMATE_HELP };
  const [file] = positionals;
  if (!file || positionals.length > 1) {
    throw new UsageError('estimate requires one compose file, for example: cloud-pricing estimate compose.yaml');
  }
  return {
    kind: 'estimate',
    file,
    assumeRam: parsePositiveNumber('--assume-ram', values['assume-ram']),
    assumeCpu: parsePositiveNumber('--assume-cpu', values['assume-cpu']),
    region: values.region !== undefined ? resolveRegion(values.region) : null,
    maxEur: parsePositiveNumber('--max-eur', values['max-eur']),
    available: values.available,
    ipv4: values.ipv4,
    limit: parseLimit(values.limit, 5),
    json: values.json,
  };
}

function parseDiff(args: string[]): DiffCommand | HelpCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        markdown: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : 'Invalid arguments for diff.');
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help', text: DIFF_HELP };
  if (values.json && values.markdown) {
    throw new UsageError('Cannot combine --json and --markdown.');
  }
  const [file] = positionals;
  if (!file || positionals.length > 1) {
    throw new UsageError('diff requires one plan JSON file, for example: cloud-pricing diff plan.json');
  }
  return {
    kind: 'diff',
    file,
    json: values.json,
    markdown: values.markdown,
  };
}

export function parseCli(argv: readonly string[]): ParsedCommand {
  if (argv.length === 0) {
    throw new UsageError(`Missing command.\n\n${MAIN_HELP}`);
  }
  const [first, ...rest] = argv;
  if (first === '-h' || first === '--help') {
    return { kind: 'help', text: MAIN_HELP };
  }
  if (first === '-v' || first === '--version') {
    return { kind: 'version', text: `cloud-pricing ${VERSION}` };
  }
  if (first === 'find') return parseFind(rest);
  if (first === 'compare') return parseCompare(rest);
  if (first === 'estimate') return parseEstimate(rest);
  if (first === 'diff') return parseDiff(rest);
  throw new UsageError(`Unknown command "${first}". Expected "find", "compare", "estimate" or "diff".`);
}

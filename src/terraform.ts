import { isPlainObject, missingReason, readAttr, type PlainObject } from './plan-values.ts';
import { flavourNames, isOvhAuthUrl, ovhSpec, type FlavourNames } from './terraform-ovh.ts';

export const MAX_PLAN_BYTES = 20 * 1024 * 1024;
const MAX_MODULE_DEPTH = 64;
const AWS_AZ_RE = /^([a-z]{2}-[a-z]+-\d+)[a-z]$/i;
const HCLOUD_DC_RE = /^([a-z0-9]+)-dc\d+$/i;

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanError';
  }
}

export type ServerAction = 'create' | 'update' | 'delete' | 'replace';

export type SupportedProvider =
  | 'hetzner'
  | 'digitalocean'
  | 'vultr'
  | 'linode'
  | 'scaleway'
  | 'ovh'
  | 'aws';

export interface ServerSpec {
  size: string | null;
  region: string | null;
  /** Present when size or region cannot be resolved from the plan. */
  reason: string | null;
  /** Billed by the hour although the provider also sells a cheaper monthly plan for the same size. */
  hourly?: true;
}

export interface PlannedServer {
  address: string;
  type: string;
  provider: SupportedProvider;
  action: ServerAction;
  before: ServerSpec | null;
  after: ServerSpec | null;
}

export interface UncoveredGroup {
  type: string;
  count: number;
}

export interface ParsedPlan {
  servers: PlannedServer[];
  uncovered: UncoveredGroup[];
}

interface ProviderDefaults {
  name: string;
  region: string | null;
  zone: string | null;
  authUrl: string | null;
}

interface ConfigContext {
  providers: Map<string, ProviderDefaults>;
  byProviderName: Map<string, ProviderDefaults[]>;
  resourceProviders: Map<string, string>;
}

function readConstantString(expressions: unknown, field: string): string | null {
  if (!isPlainObject(expressions)) return null;
  const expr = expressions[field];
  if (!isPlainObject(expr)) return null;
  const val = expr.constant_value;
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function collectModuleResources(
  mod: unknown,
  prefix: string,
  out: Map<string, string>,
  depth: number,
): void {
  if (depth > MAX_MODULE_DEPTH || !isPlainObject(mod)) return;
  if (Array.isArray(mod.resources)) {
    for (const res of mod.resources) {
      if (!isPlainObject(res)) continue;
      if (
        typeof res.type === 'string' &&
        typeof res.name === 'string' &&
        typeof res.provider_config_key === 'string'
      ) {
        out.set(`${prefix}\0${res.type}\0${res.name}`, res.provider_config_key);
      }
    }
  }
  if (isPlainObject(mod.module_calls)) {
    for (const [callName, call] of Object.entries(mod.module_calls)) {
      if (!isPlainObject(call)) continue;
      const nextPrefix = prefix ? `${prefix}.module.${callName}` : `module.${callName}`;
      collectModuleResources(call.module, nextPrefix, out, depth + 1);
    }
  }
}

function readConfigContext(root: PlainObject): ConfigContext {
  const providers = new Map<string, ProviderDefaults>();
  const byProviderName = new Map<string, ProviderDefaults[]>();
  const resourceProviders = new Map<string, string>();
  const config = root.configuration;
  if (!isPlainObject(config)) return { providers, byProviderName, resourceProviders };

  if (isPlainObject(config.provider_config)) {
    for (const [key, entry] of Object.entries(config.provider_config)) {
      if (!isPlainObject(entry) || typeof entry.name !== 'string') continue;
      const defaults: ProviderDefaults = {
        name: entry.name.toLowerCase(),
        region: readConstantString(entry.expressions, 'region'),
        zone: readConstantString(entry.expressions, 'zone'),
        authUrl: readConstantString(entry.expressions, 'auth_url'),
      };
      providers.set(key, defaults);
      const list = byProviderName.get(defaults.name) ?? [];
      list.push(defaults);
      byProviderName.set(defaults.name, list);
    }
  }
  collectModuleResources(config.root_module, '', resourceProviders, 0);
  return { providers, byProviderName, resourceProviders };
}

function resolveProviderDefaults(
  ctx: ConfigContext,
  providerName: string,
  moduleAddress: string,
  type: string,
  name: string | null,
): ProviderDefaults | null {
  if (name !== null) {
    const key = ctx.resourceProviders.get(`${moduleAddress}\0${type}\0${name}`);
    if (key) {
      const direct = ctx.providers.get(key);
      if (direct) return direct;
    }
  }
  const byName = ctx.byProviderName.get(providerName);
  return byName && byName.length === 1 ? (byName[0] ?? null) : null;
}

interface ResourceAdapter {
  provider: SupportedProvider;
  /** The name of the Terraform provider, when it is not the same as ours. */
  terraformProvider?: string;
  /** False for a resource type other clouds use too, when this one is not the provider's. */
  applies?: (defaults: ProviderDefaults | null) => boolean;
  extract: (
    values: unknown,
    sensitiveMask: unknown,
    unknownMask: unknown,
    defaults: ProviderDefaults | null,
    flavours: FlavourNames,
  ) => ServerSpec;
}

function simpleAdapter(
  provider: SupportedProvider,
  sizeKey: string,
  regionKey: string,
  fallbackField?: 'region' | 'zone',
): ResourceAdapter {
  return {
    provider,
    extract(values, sensitiveMask, unknownMask, defaults) {
      const size = readAttr(values, sizeKey, sensitiveMask, unknownMask);
      const region = readAttr(values, regionKey, sensitiveMask, unknownMask);
      let resolvedRegion = region.kind === 'value' ? region.value : null;
      if (resolvedRegion === null && region.kind !== 'sensitive' && fallbackField && defaults) {
        resolvedRegion = defaults[fallbackField];
      }
      if (size.kind !== 'value') {
        return { size: null, region: resolvedRegion, reason: missingReason('size', size) };
      }
      if (resolvedRegion === null) {
        return { size: size.value, region: null, reason: missingReason('region', region) };
      }
      return { size: size.value, region: resolvedRegion, reason: null };
    },
  };
}

function hcloudLocation(raw: string): string {
  const dc = HCLOUD_DC_RE.exec(raw);
  return dc?.[1] ? dc[1].toLowerCase() : raw.toLowerCase();
}

function awsRegionFromAz(az: string): string | null {
  const match = AWS_AZ_RE.exec(az);
  return match?.[1] ? match[1].toLowerCase() : null;
}

const RESOURCE_ADAPTERS: Readonly<Record<string, ResourceAdapter>> = {
  hcloud_server: {
    provider: 'hetzner',
    terraformProvider: 'hcloud',
    extract(values, sensitiveMask, unknownMask) {
      const size = readAttr(values, 'server_type', sensitiveMask, unknownMask);
      const loc = readAttr(values, 'location', sensitiveMask, unknownMask);
      const dc = readAttr(values, 'datacenter', sensitiveMask, unknownMask);
      const region =
        loc.kind === 'value'
          ? loc.value.toLowerCase()
          : dc.kind === 'value'
            ? hcloudLocation(dc.value)
            : null;
      if (size.kind !== 'value') {
        return { size: null, region, reason: missingReason('size', size) };
      }
      if (region === null) {
        const regRead = loc.kind !== 'missing' ? loc : dc;
        return { size: size.value, region: null, reason: missingReason('region', regRead) };
      }
      return { size: size.value, region, reason: null };
    },
  },
  digitalocean_droplet: simpleAdapter('digitalocean', 'size', 'region'),
  vultr_instance: simpleAdapter('vultr', 'plan', 'region'),
  linode_instance: simpleAdapter('linode', 'type', 'region'),
  scaleway_instance_server: simpleAdapter('scaleway', 'type', 'zone', 'zone'),
  ovh_cloud_instance: {
    provider: 'ovh',
    extract: (values, sensitive, unknown, _, flavours) => ovhSpec('instance', { values, sensitive, unknown, region: null }, flavours),
  },
  ovh_cloud_project_instance: {
    provider: 'ovh',
    extract: (values, sensitive, unknown, _, flavours) => ovhSpec('project', { values, sensitive, unknown, region: null }, flavours),
  },
  openstack_compute_instance_v2: {
    provider: 'ovh',
    terraformProvider: 'openstack',
    applies: (defaults) => isOvhAuthUrl(defaults?.authUrl ?? null),
    extract: (values, sensitive, unknown, defaults, flavours) =>
      ovhSpec('openstack', { values, sensitive, unknown, region: defaults?.region ?? null }, flavours),
  },
  aws_instance: {
    provider: 'aws',
    extract(values, sensitiveMask, unknownMask, defaults) {
      const size = readAttr(values, 'instance_type', sensitiveMask, unknownMask);
      const reg = readAttr(values, 'region', sensitiveMask, unknownMask);
      const az = readAttr(values, 'availability_zone', sensitiveMask, unknownMask);

      let region: string | null = null;
      let regionReason: string | null = null;
      if (reg.kind === 'value') {
        region = reg.value.toLowerCase();
      } else if (reg.kind === 'sensitive' || reg.kind === 'unknown') {
        regionReason = missingReason('region', reg);
      } else if (az.kind === 'value') {
        region = awsRegionFromAz(az.value);
        if (region === null) regionReason = 'region not recognised';
      } else if (az.kind === 'sensitive') {
        regionReason = missingReason('region', az);
      } else if (defaults?.region) {
        region = defaults.region.toLowerCase();
      } else {
        regionReason = missingReason('region', az);
      }

      if (size.kind !== 'value') {
        return { size: null, region, reason: missingReason('size', size) };
      }
      if (region === null) {
        return { size: size.value, region: null, reason: regionReason ?? 'region missing' };
      }
      return { size: size.value, region, reason: null };
    },
  },
};

function classifyAction(actions: readonly string[]): ServerAction | 'noop' | 'other' {
  if (actions.length === 0) return 'noop';
  if (actions.length === 1) {
    const [only] = actions;
    if (only === 'no-op' || only === 'read') return 'noop';
    if (only === 'create' || only === 'update' || only === 'delete') return only;
    return 'other';
  }
  if (
    actions.length === 2 &&
    ((actions[0] === 'delete' && actions[1] === 'create') ||
      (actions[0] === 'create' && actions[1] === 'delete'))
  ) {
    return 'replace';
  }
  return 'other';
}

export function readTerraformPlan(text: string, maxBytes: number = MAX_PLAN_BYTES): ParsedPlan {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new PlanError('Plan file is too large.');
  }
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new PlanError('Plan file is not valid JSON.');
  }
  if (!isPlainObject(root)) {
    throw new PlanError('Not a Terraform plan JSON: expected a JSON object.');
  }
  const rawChanges = root.resource_changes;
  if (rawChanges === undefined) {
    if (typeof root.format_version !== 'string') {
      throw new PlanError('Not a Terraform plan JSON: expected a "resource_changes" array.');
    }
    return { servers: [], uncovered: [] };
  }
  if (!Array.isArray(rawChanges)) {
    throw new PlanError('Plan file: "resource_changes" must be an array.');
  }

  const config = readConfigContext(root);
  const flavours = flavourNames(root.prior_state);
  const servers: PlannedServer[] = [];
  const uncoveredCounts = new Map<string, number>();

  for (let i = 0; i < rawChanges.length; i++) {
    const entry = rawChanges[i];
    if (!isPlainObject(entry)) {
      throw new PlanError(`Plan file: resource_changes[${i}] must be an object.`);
    }
    if (typeof entry.address !== 'string' || entry.address.trim().length === 0) {
      throw new PlanError(`Plan file: resource_changes[${i}].address must be a string.`);
    }
    if (typeof entry.type !== 'string' || entry.type.trim().length === 0) {
      throw new PlanError(`Plan file: resource_changes[${i}].type must be a string.`);
    }
    if (entry.mode !== undefined && entry.mode !== 'managed') continue;

    const change = entry.change;
    if (!isPlainObject(change) || !Array.isArray(change.actions)) {
      throw new PlanError(`Plan file: resource_changes[${i}].change.actions must be an array.`);
    }
    const actions: string[] = [];
    for (const act of change.actions) {
      if (typeof act !== 'string') {
        throw new PlanError(`Plan file: resource_changes[${i}].change.actions must hold strings.`);
      }
      actions.push(act);
    }

    const kind = classifyAction(actions);
    if (kind === 'noop') continue;

    const type = entry.type.trim();
    const adapter = Object.hasOwn(RESOURCE_ADAPTERS, type) ? RESOURCE_ADAPTERS[type] : undefined;
    const moduleAddress = typeof entry.module_address === 'string' ? entry.module_address : '';
    const resName = typeof entry.name === 'string' ? entry.name : null;
    const defaults = adapter
      ? resolveProviderDefaults(config, adapter.terraformProvider ?? adapter.provider, moduleAddress, type, resName)
      : null;
    if (!adapter || kind === 'other' || adapter.applies?.(defaults) === false) {
      uncoveredCounts.set(type, (uncoveredCounts.get(type) ?? 0) + 1);
      continue;
    }

    const before =
      kind === 'create'
        ? null
        : adapter.extract(change.before, change.before_sensitive, undefined, defaults, flavours);
    const after =
      kind === 'delete'
        ? null
        : adapter.extract(change.after, change.after_sensitive, change.after_unknown, defaults, flavours);

    if (before && after && !before.reason && !after.reason && before.size === after.size && before.region === after.region
      && before.hourly === after.hourly) continue;

    servers.push({
      address: entry.address.trim(),
      type,
      provider: adapter.provider,
      action: kind,
      before,
      after,
    });
  }

  const uncovered: UncoveredGroup[] = [...uncoveredCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, count]) => ({ type, count }));

  return { servers, uncovered };
}

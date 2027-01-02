// Generates TypeScript response types and runtime validation schemas for cloud-pricing
// directly from the repository root openapi.json and packages/cloud-pricing/package.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgPath = resolve(here, '../package.json');
const specPath = resolve(here, '../../../openapi.json');
const typesOutPath = resolve(here, '../src/generated/openapi-types.ts');
const schemaOutPath = resolve(here, '../src/generated/openapi-schema.ts');

const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
const spec = JSON.parse(await readFile(specPath, 'utf8'));

const offersGet = spec.paths['/api/offers'].get;
const offersResponseSpec = offersGet.responses['200'].content['application/json'].schema;
// Newer than the oldest server this CLI talks to, so an answer without it is still a good one.
const ADDED_LATER = ['nextCursor'];
const offersResponseSchema = { ...offersResponseSpec, required: offersResponseSpec.required.filter((k) => !ADDED_LATER.includes(k)) };
const sizeParam = offersGet.parameters.find((p) => p.name === 'size');
const apiPageSizes = sizeParam.schema.enum;
const apiOrigin = spec.servers[0].url;

const NEEDED_SCHEMAS = ['PriceOption', 'OfferNetwork', 'Offer', 'Error', 'HttpError'];

/**
 * Strip doc-only keys so the generated runtime schema stays compact and readable. `additionalProperties: false` goes
 * too: a field the API adds later must not break copies of the CLI that are already installed.
 */
function compactSchema(node) {
  if (Array.isArray(node)) return node.map(compactSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'description' || k === 'example' || k === 'examples') continue;
    if (k === 'additionalProperties' && v === false) continue;
    out[k] = compactSchema(v);
  }
  return out;
}

/** Format a JSON value on one line when it fits in maxWidth, else wrap cleanly. */
function formatJson(value, indent = 0, maxWidth = 100) {
  const inline = JSON.stringify(value);
  const pad = '  '.repeat(indent);
  if (inline.length + pad.length <= maxWidth) return inline;
  if (Array.isArray(value)) {
    const innerPad = '  '.repeat(indent + 1);
    const items = value.map((item) => `${innerPad}${formatJson(item, indent + 1, maxWidth)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (value && typeof value === 'object') {
    const innerPad = '  '.repeat(indent + 1);
    const entries = Object.entries(value).map(
      ([k, v]) => `${innerPad}${JSON.stringify(k)}: ${formatJson(v, indent + 1, maxWidth)}`,
    );
    return `{\n${entries.join(',\n')}\n${pad}}`;
  }
  return inline;
}

/** Convert a JSON Schema 3.1 node into a TypeScript type string. */
function toTsType(schema, indent = 0) {
  if (schema.$ref) return schema.$ref.split('/').at(-1);
  if (schema.anyOf) return schema.anyOf.map((s) => toTsType(s, indent)).join(' | ');
  if ('const' in schema) return JSON.stringify(schema.const);
  if (schema.enum) {
    const parts = schema.enum.map((v) => JSON.stringify(v));
    const single = parts.join(' | ');
    if (single.length <= 80) return single;
    const pad = '  '.repeat(indent + 1);
    return `\n${parts.map((p) => `${pad}| ${p}`).join('\n')}`;
  }
  if (schema.type === 'null') return 'null';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'string') return 'string';
  if (schema.type === 'array') {
    if (schema.prefixItems) {
      return `[${schema.prefixItems.map((s) => toTsType(s, indent)).join(', ')}]`;
    }
    if (schema.items) {
      const inner = toTsType(schema.items, indent);
      return inner.includes(' | ') ? `(${inner})[]` : `${inner}[]`;
    }
    return 'unknown[]';
  }
  if (schema.type === 'object') {
    const props = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const entries = Object.entries(props);
    if (!entries.length) {
      if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        return `Record<string, ${toTsType(schema.additionalProperties, indent)}>`;
      }
      return 'Record<string, never>';
    }
    const pad = '  '.repeat(indent + 1);
    const closePad = '  '.repeat(indent);
    const lines = entries.map(([k, v]) => {
      const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
      const opt = required.has(k) ? '' : '?';
      return `${pad}${key}${opt}: ${toTsType(v, indent + 1)};`;
    });
    return `{\n${lines.join('\n')}\n${closePad}}`;
  }
  return 'unknown';
}

const defs = Object.fromEntries(
  NEEDED_SCHEMAS.map((name) => [name, compactSchema(spec.components.schemas[name])]),
);
const compactOffersResponse = compactSchema(offersResponseSchema);

const banner = [
  '// Generated from openapi.json by packages/cloud-pricing/scripts/generate-types.mjs.',
  '// Do not edit by hand; run `npm --prefix packages/cloud-pricing run generate:types`.',
  '',
];

const typesContent = [
  ...banner,
  `export const VERSION = ${JSON.stringify(pkg.version)} as const;`,
  `export const API_ORIGIN = ${JSON.stringify(apiOrigin)} as const;`,
  `export const API_PAGE_SIZES = ${JSON.stringify(apiPageSizes)} as const;`,
  '',
  ...NEEDED_SCHEMAS.map((name) => {
    const exportedName = name === 'Error' ? 'ApiErrorBody' : name;
    return `export type ${exportedName} = ${toTsType(spec.components.schemas[name], 0)};\n`;
  }),
  `export type OffersResponse = ${toTsType(offersResponseSchema, 0)};\n`,
  `export type Availability = Offer['availability'];\n`,
].join('\n');

const schemaContent = [
  ...banner,
  'export interface JsonSchemaNode {',
  '  $ref?: string;',
  '  type?: string;',
  '  enum?: readonly (string | number | boolean | null)[];',
  '  const?: string | number | boolean | null;',
  '  anyOf?: readonly JsonSchemaNode[];',
  '  properties?: Readonly<Record<string, JsonSchemaNode>>;',
  '  required?: readonly string[];',
  '  additionalProperties?: boolean | JsonSchemaNode;',
  '  items?: boolean | JsonSchemaNode;',
  '  prefixItems?: readonly JsonSchemaNode[];',
  '  minItems?: number;',
  '  maxItems?: number;',
  '  format?: string;',
  '}',
  '',
  `export const SCHEMA_DEFS: Readonly<Record<string, JsonSchemaNode>> = ${formatJson(defs, 0, 100)};`,
  '',
  `export const OFFERS_RESPONSE_SCHEMA: JsonSchemaNode = ${formatJson(compactOffersResponse, 0, 100)};`,
  '',
].join('\n');

const outputs = [
  [typesOutPath, typesContent],
  [schemaOutPath, schemaContent],
];

if (process.argv.includes('--check')) {
  for (const [file, expected] of outputs) {
    const existing = await readFile(file, 'utf8').catch(() => '');
    if (existing !== expected) {
      process.stderr.write(`${file} is out of date with openapi.json.\n`);
      process.exit(1);
    }
  }
} else {
  for (const [file, content] of outputs) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, 'utf8');
  }
}

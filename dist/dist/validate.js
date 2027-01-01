import { OFFERS_RESPONSE_SCHEMA, SCHEMA_DEFS, } from "./generated/openapi-schema.js";
export class UnexpectedBodyError extends Error {
    constructor(message) {
        super(message);
        this.name = 'UnexpectedBodyError';
    }
}
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validateNode(value, schema, path) {
    if (schema.$ref) {
        const refName = schema.$ref.split('/').at(-1);
        const target = refName ? SCHEMA_DEFS[refName] : undefined;
        if (!target)
            return `${path}: unresolved schema reference ${schema.$ref}`;
        return validateNode(value, target, path);
    }
    if (schema.anyOf) {
        let firstError = `${path}: value did not match any allowed schema`;
        for (const branch of schema.anyOf) {
            const err = validateNode(value, branch, path);
            if (err === null)
                return null;
            firstError = err;
        }
        return firstError;
    }
    if (schema.const !== undefined && value !== schema.const) {
        return `${path}: expected ${JSON.stringify(schema.const)}`;
    }
    if (schema.enum && !schema.enum.includes(value)) {
        return `${path}: unexpected value ${JSON.stringify(value)}`;
    }
    if (schema.type === 'null') {
        return value === null ? null : `${path}: expected null`;
    }
    if (schema.type === 'boolean') {
        return typeof value === 'boolean' ? null : `${path}: expected boolean`;
    }
    if (schema.type === 'integer') {
        return typeof value === 'number' && Number.isInteger(value)
            ? null
            : `${path}: expected integer`;
    }
    if (schema.type === 'number') {
        return typeof value === 'number' && Number.isFinite(value)
            ? null
            : `${path}: expected finite number`;
    }
    if (schema.type === 'string') {
        return typeof value === 'string' ? null : `${path}: expected string`;
    }
    if (schema.type === 'array') {
        if (!Array.isArray(value))
            return `${path}: expected array`;
        if (schema.minItems !== undefined && value.length < schema.minItems) {
            return `${path}: expected at least ${schema.minItems} items`;
        }
        if (schema.maxItems !== undefined && value.length > schema.maxItems) {
            return `${path}: expected at most ${schema.maxItems} items`;
        }
        if (schema.prefixItems) {
            for (let i = 0; i < schema.prefixItems.length; i++) {
                const branch = schema.prefixItems[i];
                if (!branch)
                    continue;
                const err = validateNode(value[i], branch, `${path}[${i}]`);
                if (err)
                    return err;
            }
            if (schema.items === false && value.length > schema.prefixItems.length) {
                return `${path}: expected tuple of length ${schema.prefixItems.length}`;
            }
            return null;
        }
        if (schema.items && typeof schema.items === 'object') {
            for (let i = 0; i < value.length; i++) {
                const err = validateNode(value[i], schema.items, `${path}[${i}]`);
                if (err)
                    return err;
            }
        }
        return null;
    }
    if (schema.type === 'object') {
        if (!isPlainObject(value))
            return `${path}: expected object`;
        for (const key of schema.required ?? []) {
            if (!Object.hasOwn(value, key)) {
                return `${path}.${key}: missing required field`;
            }
        }
        const props = schema.properties ?? {};
        for (const [key, propValue] of Object.entries(value)) {
            const propSchema = props[key];
            if (propSchema) {
                const err = validateNode(propValue, propSchema, `${path}.${key}`);
                if (err)
                    return err;
            }
            else if (schema.additionalProperties === false) {
                return `${path}.${key}: unexpected field`;
            }
            else if (schema.additionalProperties &&
                typeof schema.additionalProperties === 'object') {
                const err = validateNode(propValue, schema.additionalProperties, `${path}.${key}`);
                if (err)
                    return err;
            }
        }
        return null;
    }
    return null;
}
export function parseOffersResponse(data) {
    const err = validateNode(data, OFFERS_RESPONSE_SCHEMA, '$');
    if (err !== null) {
        throw new UnexpectedBodyError(`Unexpected API response: ${err}.`);
    }
    return data;
}
export function extractApiError(data) {
    if (!isPlainObject(data))
        return null;
    if (typeof data.error === 'string' && data.error.trim().length > 0) {
        return data.error.trim();
    }
    if (typeof data.message === 'string' && data.message.trim().length > 0) {
        return data.message.trim();
    }
    return null;
}

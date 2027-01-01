import { parseDocument } from 'yaml';
export class ComposeError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ComposeError';
    }
}
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const at = (v, ...path) => path.reduce((x, key) => (isMap(x) ? x[key] : undefined), v);
/** Fills `${NAME}`, `${NAME:-default}` and `$NAME` as Compose does; null when a value is missing. */
export function fillVariables(text, env) {
    let missing = false;
    const filled = text.replace(/\$(?:\$|\{([A-Za-z_]\w*)(?:(:?[-?+])([^{}]*))?\}|([A-Za-z_]\w*))/g, (whole, braced, op, word = '', bare) => {
        if (whole === '$$')
            return '$';
        const value = env[(braced ?? bare)];
        const set = op?.startsWith(':') ? Boolean(value) : value !== undefined;
        if (op?.endsWith('+'))
            return set ? word : '';
        if (set)
            return value;
        if (op?.endsWith('-'))
            return word;
        missing = true;
        return '';
    });
    return missing || filled.includes('${') ? null : filled.trim();
}
const UNIT_MIB = { b: 1 / 2 ** 20, k: 1 / 2 ** 10, m: 1, g: 2 ** 10, t: 2 ** 20 };
/** "512m", "1.5gb" or plain bytes, in the binary units Docker uses. 0 means "no limit" to Docker. */
function memoryMib(text) {
    const [, amount, unit = 'b'] = /^(\d+(?:\.\d+)?)\s*([bkmgt])?(?:i?b)?$/i.exec(text) ?? [];
    const mib = Number(amount) * (UNIT_MIB[unit.toLowerCase()] ?? NaN);
    return mib > 0 ? mib : null;
}
function cpuCount(text) {
    const n = /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
    return n > 0 ? n : null;
}
/** The first of these fields the file sets to something readable. */
function read(service, where, fields, parse, env) {
    for (const path of fields) {
        const raw = at(service, ...path);
        if (raw === undefined || raw === null)
            continue;
        const field = `${where}.${path.join('.')}`;
        if (typeof raw !== 'string' && typeof raw !== 'number')
            throw new ComposeError(`${field} is not a number or a size.`);
        const text = fillVariables(String(raw), env);
        if (text === null) {
            const hint = 'Set it, or run `docker compose config` and estimate its output.';
            throw new ComposeError(`${field} is "${raw}", but a variable in it is not set. ${hint}`);
        }
        const value = parse(text);
        if (value !== null)
            return value;
        if (!/^0(?:\.0+)?\s*[a-z]*$/i.test(text))
            throw new ComposeError(`${field} is "${text}", which is not a valid amount.`);
    }
    return null;
}
function need(name, service, env) {
    const where = `services.${name}`;
    const pick = (limit, reserved, parse) => {
        const most = read(service, where, limit, parse, env);
        if (most !== null)
            return [most, 'limit'];
        const kept = read(service, where, reserved, parse, env);
        return kept === null ? [null, null] : [kept, 'reservation'];
    };
    const resources = ['deploy', 'resources'];
    const [cpu, cpuFrom] = pick([[...resources, 'limits', 'cpus'], ['cpus']], [[...resources, 'reservations', 'cpus']], cpuCount);
    const [memory, memoryFrom] = pick([[...resources, 'limits', 'memory'], ['mem_limit']], [[...resources, 'reservations', 'memory'], ['mem_reservation']], memoryMib);
    const whole = (text) => (/^\d+$/.test(text) ? Number(text) : null);
    const count = [['deploy', 'replicas'], ['scale']].find((path) => at(service, ...path) !== undefined);
    const replicas = count ? read(service, where, [count], whole, env) ?? 0 : 1;
    return { name, replicas, cpu, memoryMib: memory, cpuFrom, memoryFrom };
}
export function readCompose(text, env) {
    const doc = parseDocument(text, { merge: true });
    if (doc.errors[0])
        throw new ComposeError(`Not valid YAML: ${doc.errors[0].message.split('\n')[0]}`);
    let file;
    try {
        file = doc.toJS();
    }
    catch (err) {
        throw new ComposeError(`Not valid YAML: ${err instanceof Error ? err.message : 'cannot be read'}`);
    }
    const services = at(file, 'services');
    if (!isMap(services) || Object.keys(services).length === 0) {
        throw new ComposeError('No services found. Expected a compose file with a "services" section.');
    }
    const out = { services: [], skipped: [], notes: [] };
    if (at(file, 'include'))
        out.notes.push('Files under "include" are not read.');
    for (const [name, service] of Object.entries(services)) {
        if (!isMap(service))
            throw new ComposeError(`services.${name} is empty or not a mapping.`);
        if (Array.isArray(service.profiles) && service.profiles.length > 0) {
            out.skipped.push(name);
            continue;
        }
        const found = need(name, service, env);
        if (found.replicas > 0)
            out.services.push(found);
        if (service.extends)
            out.notes.push(`${name}: what it takes from "extends" is not read.`);
        const devices = at(service, 'deploy', 'resources', 'reservations', 'devices');
        if (service.gpus || (Array.isArray(devices) && devices.length > 0)) {
            out.notes.push(`${name}: asks for a GPU or another device, which these plans may not have.`);
        }
    }
    return out;
}
const tidy = (n) => Math.ceil(Math.round(n * 1e6) / 1e4) / 100;
/** Adds the services up. A figure the caller assumes stands in only where the file has none. */
export function serverNeed(services, assumed) {
    const sum = (key) => {
        const known = services.filter((s) => (s[key] ?? assumed[key]) !== null);
        return known.length ? known.reduce((total, s) => total + s.replicas * (s[key] ?? assumed[key] ?? 0), 0) : null;
    };
    const without = (key) => services.filter((s) => (s[key] ?? assumed[key]) === null).map((s) => s.name);
    const cpu = sum('cpu'), mib = sum('memoryMib');
    return {
        cpu: cpu === null ? null : tidy(cpu),
        memoryGib: mib === null ? null : tidy(mib / 1024),
        unknownCpu: without('cpu'),
        unknownMemory: without('memoryMib'),
    };
}

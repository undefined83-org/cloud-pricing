/**
 * OVHcloud Public Cloud servers in a Terraform plan. OVHcloud's own resources name the size by an opaque
 * per-region `flavor_id`; its name ("b3-8") is in the plan when the configuration looked the id up with a
 * flavor data source, whose answer `terraform show -json` keeps under `prior_state`.
 */
import { isPlainObject, missingReason, readAttr } from "./plan-values.js";
const MAX_DEPTH = 64;
const LISTS = new Set(['ovh_cloud_instance_flavors', 'ovh_cloud_project_flavors']);
const SINGLES = new Set(['ovh_cloud_instance_flavor', 'openstack_compute_flavor_v2']);
/** OpenStack servers are OVHcloud's only when the provider signs in there. */
export function isOvhAuthUrl(authUrl) {
    if (authUrl === null)
        return false;
    try {
        return /^auth\.cloud\.ovh\.(net|us)$/.test(new URL(authUrl).hostname);
    }
    catch {
        return false;
    }
}
/** The flavors every data source of the plan looked up; values marked sensitive are left out. */
export function flavourNames(priorState) {
    const names = new Map();
    const add = (flavour, sensitive) => {
        const id = readAttr(flavour, 'id', sensitive, undefined), name = readAttr(flavour, 'name', sensitive, undefined);
        if (id.kind === 'value' && name.kind === 'value')
            names.set(id.value, name.value);
    };
    const walk = (mod, depth) => {
        if (depth > MAX_DEPTH || !isPlainObject(mod))
            return;
        for (const res of Array.isArray(mod.resources) ? mod.resources : []) {
            if (!isPlainObject(res) || res.mode !== 'data' || typeof res.type !== 'string' || !isPlainObject(res.values))
                continue;
            const sensitive = isPlainObject(res.sensitive_values) ? res.sensitive_values : undefined;
            if (SINGLES.has(res.type))
                add(res.values, sensitive);
            if (!LISTS.has(res.type) || !Array.isArray(res.values.flavors))
                continue;
            const marks = sensitive?.flavors;
            res.values.flavors.forEach((flavour, i) => add(flavour, Array.isArray(marks) ? marks[i] : marks));
        }
        for (const child of Array.isArray(mod.child_modules) ? mod.child_modules : [])
            walk(child, depth + 1);
    };
    if (isPlainObject(priorState) && isPlainObject(priorState.values))
        walk(priorState.values.root_module, 0);
    return names;
}
/** The first block of a nested list field ("flavor { flavor_id = ... }"), or the marks of that block. */
function firstBlock(holder, key) {
    if (!isPlainObject(holder))
        return holder;
    const blocks = holder[key];
    return Array.isArray(blocks) ? blocks[0] : blocks;
}
export function ovhSpec(kind, side, flavours) {
    const read = (key) => readAttr(side.values, key, side.sensitive, side.unknown);
    const id = kind === 'project'
        ? readAttr(firstBlock(side.values, 'flavor'), 'flavor_id', firstBlock(side.sensitive, 'flavor'), firstBlock(side.unknown, 'flavor'))
        : read('flavor_id');
    // OpenStack takes the name itself; OVHcloud's project resource reports it once the server exists.
    const named = kind === 'instance' ? { kind: 'missing' } : read('flavor_name');
    const found = id.kind === 'value' ? flavours.get(id.value) : undefined;
    const size = found ?? (named.kind === 'value' ? named.value : null);
    const place = read('region');
    const region = place.kind === 'value' ? place.value : place.kind === 'sensitive' ? null : side.region;
    // Hourly is the only billing of the newer resource and the default of an OpenStack server.
    const billing = kind === 'project' ? read('billing_period') : null;
    const hourly = billing?.kind === 'value' && billing.value === 'monthly' ? {} : { hourly: true };
    if (size === null) {
        const reason = id.kind === 'value' ? 'flavor name not in the plan' : missingReason('size', id.kind === 'missing' ? named : id);
        return { size: null, region, reason, ...hourly };
    }
    return { size, region, reason: region === null ? missingReason('region', place) : null, ...hourly };
}

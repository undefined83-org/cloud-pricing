export function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isMarked(mask, key) {
    if (mask === true)
        return true;
    return isPlainObject(mask) && mask[key] === true;
}
export function readAttr(values, key, sensitiveMask, unknownMask) {
    if (isMarked(sensitiveMask, key))
        return { kind: 'sensitive' };
    if (isMarked(unknownMask, key))
        return { kind: 'unknown' };
    if (!isPlainObject(values))
        return { kind: 'missing' };
    const raw = values[key];
    if (typeof raw !== 'string')
        return { kind: 'missing' };
    const trimmed = raw.trim();
    return trimmed.length > 0 ? { kind: 'value', value: trimmed } : { kind: 'missing' };
}
export function missingReason(label, read) {
    if (read.kind === 'sensitive')
        return `${label} marked sensitive`;
    if (read.kind === 'unknown')
        return `${label} known after apply`;
    return `${label} missing`;
}

import type { FoxholeSceneV2BuildSocketMetadata } from './scene-v2-asset-metadata.ts';

const FOUNDATION_MASK = 8n;

export function normalizedName(value: string): string {
    const normalized = value.trim().replace(/_GEN_VARIABLE$/iu, '');
    return (normalized.includes(':') ? normalized.slice(normalized.lastIndexOf(':') + 1) : normalized).toLowerCase();
}

function railCouplerKind(value: string): 'front' | 'rear' | null {
    const name = normalizedName(value);
    if (name.includes('front') && name.includes('coupler')) {
        return 'front';
    }
    if ((name.includes('rear') || name.includes('back')) && name.includes('coupler')) {
        return 'rear';
    }
    return null;
}

function sharedTagCount(left: FoxholeSceneV2BuildSocketMetadata, right: FoxholeSceneV2BuildSocketMetadata): number {
    let count = 0;
    for (const leftTag of left.socketTags ?? []) {
        const leftMask = BigInt(leftTag.mask) & ~FOUNDATION_MASK;
        const leftCategory = BigInt(leftTag.category);
        if (!leftMask || !leftCategory) {
            continue;
        }
        for (const rightTag of right.socketTags ?? []) {
            const rightMask = BigInt(rightTag.mask) & ~FOUNDATION_MASK;
            const rightCategory = BigInt(rightTag.category);
            if (!rightMask || !rightCategory) {
                continue;
            }
            let overlap = 0n;
            if (leftCategory & rightCategory) {
                overlap |= leftMask & rightMask;
            }
            overlap |= leftMask & rightCategory;
            overlap |= rightMask & leftCategory;
            while (overlap > 0n) {
                overlap &= overlap - 1n;
                count += 1;
            }
        }
    }
    return count;
}

export function socketCompatibility(left: FoxholeSceneV2BuildSocketMetadata, right: FoxholeSceneV2BuildSocketMetadata): number {
    const leftCoupler = railCouplerKind(left.name);
    const rightCoupler = railCouplerKind(right.name);
    if (leftCoupler && rightCoupler && leftCoupler !== rightCoupler) {
        return 1;
    }
    return sharedTagCount(left, right);
}

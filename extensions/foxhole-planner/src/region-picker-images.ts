import type { FoxholeSceneV2MapMetadata } from './scene-v2-map-metadata.ts';

// The currently published SDK predates resource access. Replace with Pick<NixieExtensionResources,
// 'acquireUrl'> when the standalone npm pin advances alongside the atlas.
export interface PickerResources {
    acquireUrl(id: string, options?: { signal?: AbortSignal }): Promise<{ url: string; release(): void }>;
}
type PickerMaps = Pick<FoxholeSceneV2MapMetadata, 'regionAtlas' | 'background'>;

export function regionThumbnailStyle(atlas: PickerMaps['regionAtlas'], key: string) {
    if (!atlas || !Object.hasOwn(atlas.frames, key)) return;
    const frame = atlas.frames[key]!;
    // CSS percentages position the image inside the space left after subtracting its size.
    const offset = (start: number, size: number, total: number) => total === size ? 0 : 100 * start / (total - size);
    return {
        backgroundImage: 'var(--region-atlas, none)',
        backgroundSize: `${100 * atlas.width / frame.width}% ${100 * atlas.height / frame.height}%`,
        backgroundPosition: `${offset(frame.x, frame.width, atlas.width)}% ${offset(frame.y, frame.height, atlas.height)}%`,
    };
}

export function loadPickerImages(resources: PickerResources | undefined, maps: PickerMaps,
    style: Pick<CSSStyleDeclaration, 'setProperty'>, signal: AbortSignal): void {
    if (!resources) return;
    const load = async (id: string, property: string) => {
        try {
            const lease = await resources.acquireUrl(id, { signal });
            if (signal.aborted) return lease.release();
            signal.addEventListener('abort', () => lease.release(), { once: true });
            style.setProperty(property, `url("${lease.url}")`);
        } catch (error) {
            // Region labels and controls remain usable offline, even with an empty cache.
            if (!signal.aborted) console.warn('Could not load region picker image', id, error);
        }
    };
    void load(maps.background.light, '--world-map');
    if (maps.regionAtlas) void load(maps.regionAtlas.resourceId, '--region-atlas');
}
